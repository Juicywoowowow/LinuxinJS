/**
 * LinuxJS - File Operations (Process-Aware)
 *
 * Two-level file descriptor system:
 * 1. Per-process FD table: Maps fd numbers -> file object pointers
 * 2. Global file table: Actual file objects (can be shared via fork)
 *
 * When a process opens a file:
 *   - A file object is created in the global table
 *   - An entry in the process's FD table points to it
 *
 * When fork() happens:
 *   - Child gets a copy of parent's FD table (same file object pointers)
 *   - File objects have refcounts incremented
 *
 * When close() happens:
 *   - Process FD table entry cleared
 *   - File object refcount decremented
 *   - If refcount hits 0, file object freed
 */

import { NULL } from '@include/types.js';
import { BLOCK_SIZE, O_RDONLY, O_WRONLY, O_RDWR, O_CREAT, O_TRUNC, O_APPEND, SEEK_SET, SEEK_CUR, SEEK_END, MAX_FD } from '@include/const.js';
import { ENOENT, ENOMEM, EBADF, EISDIR, EINVAL, EMFILE } from '@include/errno.js';
import { memzero, memcpy, read_u64, write_u64 } from '@lib/mem.js';
import { pr_debug, pr_err, pr_warn } from '@kernel/printk.js';
import { emit, KERNEL_EVENTS } from '@kernel/signal.js';
import {
    i_get_ino, i_get_size, i_set_size, i_get_block, i_set_block,
    i_touch_atime, i_touch_mtime, iget, iput, S_ISDIR_inode, mark_inode_dirty
} from './inode.js';
import { bread, brelse, bh_data, mark_buffer_dirty, getblk } from '@block/buffer.js';
import { min } from '@lib/math.js';
import { alloc_block } from './super.js';
import { kmalloc, kfree } from '@mm/alloc.js';

// Import task management for per-process FD tables
import { get_current, task_get_fd_table, FD_ENTRY } from '@kernel/task.js';

// Access modes
export const FMODE_READ  = 1n;
export const FMODE_WRITE = 2n;

// Global file object table (shared between processes)
// Using a Map for flexibility, keyed by file_id
let file_table = new Map();
let next_file_id = 1n;
const MAX_FILES = 1024;

// Block device for file data (set by superblock)
let data_bdev = NULL;

/**
 * Initialize file subsystem
 */
export function file_init() {
    file_table = new Map();
    next_file_id = 1n;
    return 0n;
}

/**
 * Set block device for file data
 */
export function file_set_bdev(bdev) {
    data_bdev = bdev;
}

/**
 * Allocate a file object in global table
 */
function alloc_file_object(inode_data, flags, mode) {
    if (file_table.size >= MAX_FILES) {
        return null;
    }

    const file_id = next_file_id++;
    const file = {
        id: file_id,
        inode: inode_data,
        pos: 0n,
        flags: flags,
        mode: mode,
        refcount: 1n,
    };

    file_table.set(file_id, file);
    return file;
}

/**
 * Get file object by ID
 */
function get_file_by_id(file_id) {
    return file_table.get(file_id) || null;
}

/**
 * Release a file object (decrement refcount, free if 0)
 */
async function release_file_object(file) {
    if (!file) return;

    file.refcount--;

    if (file.refcount <= 0n) {
        // Last reference - release inode
        if (file.inode !== null) {
            await iput(file.inode);
        }
        file_table.delete(file.id);
        pr_debug('file: freed file object %d', file.id);
    }
}

/**
 * Allocate an FD in current process's FD table
 * Returns fd number or negative error
 */
function proc_alloc_fd() {
    const task = get_current();
    if (task === NULL) {
        pr_err('file: no current task for alloc_fd');
        return -EBADF;
    }

    const fd_table = task_get_fd_table(task);
    if (fd_table === NULL) {
        pr_err('file: task has no fd table');
        return -EBADF;
    }

    // Find first free slot (file_ptr == 0)
    for (let fd = 0n; fd < MAX_FD; fd++) {
        const entry = fd_table + fd * FD_ENTRY.size;
        const file_ptr = read_u64(entry + FD_ENTRY.file_ptr);
        if (file_ptr === 0n) {
            return fd;
        }
    }

    return -EMFILE;  // Too many open files
}

/**
 * Set FD to point to file object
 */
function proc_set_fd(fd, file_id) {
    const task = get_current();
    if (task === NULL) return -EBADF;

    const fd_table = task_get_fd_table(task);
    if (fd_table === NULL) return -EBADF;

    if (fd < 0n || fd >= MAX_FD) return -EBADF;

    const entry = fd_table + fd * FD_ENTRY.size;
    write_u64(entry + FD_ENTRY.file_ptr, file_id);

    return 0n;
}

/**
 * Get file object from current process's fd
 */
function proc_get_file(fd) {
    const task = get_current();
    if (task === NULL) return null;

    const fd_table = task_get_fd_table(task);
    if (fd_table === NULL) return null;

    if (fd < 0n || fd >= MAX_FD) return null;

    const entry = fd_table + fd * FD_ENTRY.size;
    const file_id = read_u64(entry + FD_ENTRY.file_ptr);

    if (file_id === 0n) return null;

    return get_file_by_id(file_id);
}

/**
 * Clear FD in current process
 */
function proc_clear_fd(fd) {
    return proc_set_fd(fd, 0n);
}

// ============================================
// Public File Operations (Process-Aware)
// ============================================

/**
 * Open a file (given inode_data object)
 */
export function do_open(inode_data, flags) {
    if (inode_data === null) return -ENOENT;

    // Check if directory
    if (S_ISDIR_inode(inode_data) && (flags & O_WRONLY || flags & O_RDWR)) {
        return -EISDIR;
    }

    // Allocate fd in process table
    const fd = proc_alloc_fd();
    if (fd < 0n) {
        return fd;  // Error code
    }

    // Set access mode
    let mode = 0n;
    if (flags === O_RDONLY || (flags & O_RDWR)) {
        mode |= FMODE_READ;
    }
    if ((flags & O_WRONLY) || (flags & O_RDWR)) {
        mode |= FMODE_WRITE;
    }

    // Create file object in global table
    const file = alloc_file_object(inode_data, flags, mode);
    if (file === null) {
        return -ENOMEM;
    }

    // Handle O_TRUNC
    if (flags & O_TRUNC) {
        i_set_size(inode_data, 0n);
        i_touch_mtime(inode_data);
    }

    // Handle O_APPEND
    if (flags & O_APPEND) {
        file.pos = i_get_size(inode_data);
    }

    // Increment inode refcount
    inode_data.refcount++;

    // Link fd to file object
    proc_set_fd(fd, file.id);

    pr_debug('file: open fd=%d file_id=%d inode=%d (pid=%d)',
        fd, file.id, i_get_ino(inode_data),
        get_current() ? read_u64(get_current()) : 0n);

    emit(KERNEL_EVENTS.FS_OPEN, { fd, ino: i_get_ino(inode_data) });

    return fd;
}

/**
 * Close a file
 */
export async function do_close(fd) {
    const file = proc_get_file(fd);
    if (file === null) return -EBADF;

    pr_debug('file: close fd=%d file_id=%d', fd, file.id);
    emit(KERNEL_EVENTS.FS_CLOSE, { fd, ino: file.inode ? i_get_ino(file.inode) : 0n });

    // Clear fd in process table
    proc_clear_fd(fd);

    // Release file object (may free if last reference)
    await release_file_object(file);

    return 0n;
}

/**
 * Read from file
 */
export async function do_read(fd, buf, count) {
    const file = proc_get_file(fd);
    if (file === null) return -EBADF;

    if ((file.mode & FMODE_READ) === 0n) return -EBADF;

    const inode_data = file.inode;
    if (inode_data === null) return -EBADF;

    if (S_ISDIR_inode(inode_data)) return -EISDIR;

    const file_size = i_get_size(inode_data);
    let pos = file.pos;

    if (pos >= file_size) return 0n;  // EOF

    // Calculate how much to read
    let to_read = min(count, file_size - pos);
    let total_read = 0n;

    while (to_read > 0n) {
        // Calculate block and offset
        const block_nr = pos / BLOCK_SIZE;
        const block_off = pos % BLOCK_SIZE;
        const chunk = min(to_read, BLOCK_SIZE - block_off);

        // Get block number from inode
        const blk = i_get_block(inode_data, block_nr);

        if (blk === 0n) {
            // Sparse file - zero fill
            memzero(buf + total_read, chunk);
        } else {
            // Read from disk
            const bh = await bread(data_bdev, blk);
            if (bh === NULL) return -1n;

            const data = bh_data(bh);
            memcpy(buf + total_read, data + block_off, chunk);
            brelse(bh);
        }

        pos += chunk;
        total_read += chunk;
        to_read -= chunk;
    }

    // Update file position
    file.pos = pos;

    // Update access time
    i_touch_atime(inode_data);

    pr_debug('file: read fd=%d count=%d', fd, total_read);
    emit(KERNEL_EVENTS.FS_READ, { fd, count: total_read });

    return total_read;
}

/**
 * Write to file
 */
export async function do_write(fd, buf, count) {
    const file = proc_get_file(fd);
    if (file === null) return -EBADF;

    if ((file.mode & FMODE_WRITE) === 0n) return -EBADF;

    const inode_data = file.inode;
    if (inode_data === null) return -EBADF;

    if (S_ISDIR_inode(inode_data)) return -EISDIR;

    let pos = file.pos;
    let total_written = 0n;
    let to_write = count;

    while (to_write > 0n) {
        const block_nr = pos / BLOCK_SIZE;
        const block_off = pos % BLOCK_SIZE;
        const chunk = min(to_write, BLOCK_SIZE - block_off);

        // Get or allocate block
        let blk = i_get_block(inode_data, block_nr);

        if (blk === 0n) {
            // Allocate new block
            blk = await alloc_block();
            if (blk < 0n) {
                pr_err('file: failed to allocate block');
                return total_written > 0n ? total_written : blk;
            }
            i_set_block(inode_data, block_nr, blk);
            inode_data.blocks++;
        }

        // Get buffer
        const bh = await getblk(data_bdev, blk);
        if (bh === NULL) return -1n;

        const data = bh_data(bh);

        // Copy data
        memcpy(data + block_off, buf + total_written, chunk);

        // Mark dirty
        mark_buffer_dirty(bh);
        brelse(bh);

        pos += chunk;
        total_written += chunk;
        to_write -= chunk;
    }

    // Update file position
    file.pos = pos;

    // Update file size if extended
    if (pos > i_get_size(inode_data)) {
        i_set_size(inode_data, pos);
    }

    // Update modify time
    i_touch_mtime(inode_data);

    pr_debug('file: write fd=%d count=%d', fd, total_written);
    emit(KERNEL_EVENTS.FS_WRITE, { fd, count: total_written });

    return total_written;
}

/**
 * Seek in file
 */
export function do_lseek(fd, offset, whence) {
    const file = proc_get_file(fd);
    if (file === null) return -EBADF;

    const inode_data = file.inode;
    let pos = file.pos;
    const size = i_get_size(inode_data);

    switch (whence) {
        case SEEK_SET:
            pos = offset;
            break;
        case SEEK_CUR:
            pos += offset;
            break;
        case SEEK_END:
            pos = size + offset;
            break;
        default:
            return -EINVAL;
    }

    if (pos < 0n) return -EINVAL;

    file.pos = pos;
    return pos;
}

/**
 * Get current position
 */
export function do_tell(fd) {
    const file = proc_get_file(fd);
    if (file === null) return -EBADF;
    return file.pos;
}

/**
 * Duplicate fd within current process
 */
export function do_dup(oldfd) {
    const file = proc_get_file(oldfd);
    if (file === null) return -EBADF;

    const newfd = proc_alloc_fd();
    if (newfd < 0n) return newfd;

    // Increment file refcount (shared between fds)
    file.refcount++;

    // Increment inode refcount
    if (file.inode) {
        file.inode.refcount++;
    }

    // Link new fd to same file object
    proc_set_fd(newfd, file.id);

    return newfd;
}

/**
 * Duplicate fd to specific number
 */
export async function do_dup2(oldfd, newfd) {
    if (oldfd === newfd) return newfd;

    const file = proc_get_file(oldfd);
    if (file === null) return -EBADF;

    // Close newfd if open
    const existing = proc_get_file(newfd);
    if (existing !== null) {
        await do_close(newfd);
    }

    // Increment file refcount
    file.refcount++;

    // Increment inode refcount
    if (file.inode) {
        file.inode.refcount++;
    }

    proc_set_fd(newfd, file.id);

    return newfd;
}

/**
 * Get file inode data
 */
export function file_get_inode(fd) {
    const file = proc_get_file(fd);
    if (file === null) return null;
    return file.inode;
}

/**
 * Sync file to disk
 */
export async function do_fsync(fd) {
    const file = proc_get_file(fd);
    if (file === null) return -EBADF;

    const inode_data = file.inode;
    if (inode_data && inode_data.dirty) {
        mark_inode_dirty(inode_data);
    }

    return 0n;
}

/**
 * Copy file descriptors from one task to another (for fork)
 * @param {bigint} src_fd_table - Source FD table pointer
 * @param {bigint} dst_fd_table - Destination FD table pointer
 */
export function copy_fd_table(src_fd_table, dst_fd_table) {
    if (src_fd_table === NULL || dst_fd_table === NULL) return;

    for (let fd = 0n; fd < MAX_FD; fd++) {
        const src_entry = src_fd_table + fd * FD_ENTRY.size;
        const dst_entry = dst_fd_table + fd * FD_ENTRY.size;

        const file_id = read_u64(src_entry + FD_ENTRY.file_ptr);
        const flags = read_u64(src_entry + FD_ENTRY.flags);

        if (file_id !== 0n) {
            // Increment file refcount
            const file = get_file_by_id(file_id);
            if (file) {
                file.refcount++;
                if (file.inode) {
                    file.inode.refcount++;
                }
            }
        }

        // Copy entry
        write_u64(dst_entry + FD_ENTRY.file_ptr, file_id);
        write_u64(dst_entry + FD_ENTRY.flags, flags);
    }

    pr_debug('file: copied fd table');
}

/**
 * Close all FDs for a task (for exit)
 * @param {bigint} fd_table - FD table pointer
 */
export async function close_all_fds(fd_table) {
    if (fd_table === NULL) return;

    for (let fd = 0n; fd < MAX_FD; fd++) {
        const entry = fd_table + fd * FD_ENTRY.size;
        const file_id = read_u64(entry + FD_ENTRY.file_ptr);

        if (file_id !== 0n) {
            const file = get_file_by_id(file_id);
            if (file) {
                await release_file_object(file);
            }
            write_u64(entry + FD_ENTRY.file_ptr, 0n);
        }
    }
}

/**
 * List open files for current process (debugging)
 */
export function list_open_files() {
    const files = [];
    const task = get_current();
    if (task === NULL) return files;

    const fd_table = task_get_fd_table(task);
    if (fd_table === NULL) return files;

    for (let fd = 0n; fd < MAX_FD; fd++) {
        const entry = fd_table + fd * FD_ENTRY.size;
        const file_id = read_u64(entry + FD_ENTRY.file_ptr);

        if (file_id !== 0n) {
            const file = get_file_by_id(file_id);
            if (file) {
                files.push({
                    fd,
                    file_id,
                    ino: file.inode ? i_get_ino(file.inode) : 0n,
                    pos: file.pos,
                    flags: file.flags,
                    refcount: file.refcount,
                });
            }
        }
    }

    return files;
}

/**
 * Get global file table stats (debugging)
 */
export function file_table_stats() {
    return {
        open_files: file_table.size,
        max_files: MAX_FILES,
    };
}

// Legacy compatibility - fd_to_file for code that uses it directly
export function fd_to_file(fd) {
    return proc_get_file(fd);
}
