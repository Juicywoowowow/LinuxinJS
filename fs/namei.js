/**
 * LinuxJS - Path Resolution (namei) with persistence
 *
 * Directory entry structure (on disk):
 * struct dirent {
 *     u32 d_ino;          // offset 0: inode number
 *     u16 d_reclen;       // offset 4: record length
 *     u8  d_type;         // offset 6: file type
 *     u8  d_namelen;      // offset 7: name length
 *     u8  d_name[24];     // offset 8: filename (null-terminated)
 * };
 *
 * Total: 32 bytes per entry, 128 entries per block
 */

import { NULL } from '@include/types.js';
import {
    BLOCK_SIZE, NAME_MAX, ROOT_INO, S_IFDIR, S_IFREG,
    S_IRWXU, S_IRGRP, S_IXGRP, S_IROTH, S_IXOTH, O_CREAT
} from '@include/const.js';
import { ENOENT, ENOMEM, ENOTDIR, EEXIST, EINVAL, EISDIR, ENOTEMPTY, ENOSPC } from '@include/errno.js';
import { read_u8, read_u16, read_u32, write_u8, write_u16, write_u32, memzero } from '@lib/mem.js';
import { str_from_js, str_to_js } from '@lib/string.js';
import { kmalloc, kfree } from '@mm/alloc.js';
import { pr_debug, pr_err } from '@kernel/printk.js';
import { bread, brelse, bh_data, mark_buffer_dirty, getblk } from '@block/buffer.js';
import {
    alloc_inode, iget, iput, i_get_ino, i_get_mode, i_get_size,
    i_set_size, i_get_block, i_set_block, i_get_nlink, i_set_nlink,
    i_set_mode, i_touch_mtime, S_ISDIR_inode, sync_inodes, mark_inode_dirty
} from './inode.js';
import { get_root, alloc_block } from './super.js';
import { do_open } from './file.js';

// Directory entry structure (32 bytes, 128 per block)
export const DIRENT = {
    size: 32n,
    d_ino: 0n,       // u32
    d_reclen: 4n,    // u16
    d_type: 6n,      // u8
    d_namelen: 7n,   // u8
    d_name: 8n,      // 24 bytes
};

const DIRENT_NAME_LEN = 24n;
const DIRENTS_PER_BLOCK = BLOCK_SIZE / DIRENT.size;  // 128

// Directory entry types
export const DT_UNKNOWN = 0n;
export const DT_REG     = 1n;
export const DT_DIR     = 2n;
export const DT_LNK     = 7n;

// Block device
let namei_bdev = NULL;

/**
 * Set block device
 */
export function namei_set_bdev(bdev) {
    namei_bdev = bdev;
}

/**
 * Split path into components
 */
function split_path(path) {
    return path.split('/').filter(p => p.length > 0);
}

/**
 * Get parent path and basename
 */
function path_split(path) {
    const parts = split_path(path);
    if (parts.length === 0) {
        return { parent: '/', name: '' };
    }
    const name = parts.pop();
    const parent = '/' + parts.join('/');
    return { parent: parent || '/', name };
}

/**
 * Compare name in dirent with JS string
 */
function dirent_name_matches(data, entry_offset, name) {
    const namelen = read_u8(data + entry_offset + DIRENT.d_namelen);
    if (BigInt(name.length) !== namelen) return false;

    for (let i = 0; i < name.length && i < Number(DIRENT_NAME_LEN); i++) {
        const c = read_u8(data + entry_offset + DIRENT.d_name + BigInt(i));
        if (c !== BigInt(name.charCodeAt(i))) return false;
    }
    return true;
}

/**
 * Find directory entry by name
 * Returns: { ino, type } or null
 */
export async function dir_lookup(dir_inode, name) {
    if (!S_ISDIR_inode(dir_inode)) {
        return null;
    }

    const size = i_get_size(dir_inode);
    if (size === 0n) return null;

    const blocks = (size + BLOCK_SIZE - 1n) / BLOCK_SIZE;

    for (let b = 0n; b < blocks; b++) {
        const blk = i_get_block(dir_inode, b);
        if (blk === 0n) continue;

        const bh = await bread(namei_bdev, blk);
        if (bh === NULL) continue;

        const data = bh_data(bh);

        for (let e = 0n; e < DIRENTS_PER_BLOCK; e++) {
            const entry_off = e * DIRENT.size;
            const ino = read_u32(data + entry_off + DIRENT.d_ino);

            if (ino !== 0n && dirent_name_matches(data, entry_off, name)) {
                const dtype = read_u8(data + entry_off + DIRENT.d_type);
                brelse(bh);
                return { ino, type: dtype };
            }
        }

        brelse(bh);
    }

    return null;
}

/**
 * Add entry to directory
 */
export async function dir_add_entry(dir_inode, name, ino, dtype) {
    if (!S_ISDIR_inode(dir_inode)) {
        return -ENOTDIR;
    }

    if (name.length > Number(DIRENT_NAME_LEN) - 1) {
        return -EINVAL;
    }

    // Find a free slot or allocate new block
    let size = i_get_size(dir_inode);
    let blocks = size > 0n ? (size + BLOCK_SIZE - 1n) / BLOCK_SIZE : 0n;

    // Search existing blocks for free slot
    for (let b = 0n; b < blocks; b++) {
        const blk = i_get_block(dir_inode, b);
        if (blk === 0n) continue;

        const bh = await getblk(namei_bdev, blk);
        if (bh === NULL) continue;

        const data = bh_data(bh);

        for (let e = 0n; e < DIRENTS_PER_BLOCK; e++) {
            const entry_off = e * DIRENT.size;
            const entry_ino = read_u32(data + entry_off + DIRENT.d_ino);

            if (entry_ino === 0n) {
                // Found free slot
                write_u32(data + entry_off + DIRENT.d_ino, ino);
                write_u16(data + entry_off + DIRENT.d_reclen, DIRENT.size);
                write_u8(data + entry_off + DIRENT.d_type, dtype);
                write_u8(data + entry_off + DIRENT.d_namelen, BigInt(name.length));

                // Write name
                for (let i = 0; i < name.length && i < Number(DIRENT_NAME_LEN); i++) {
                    write_u8(data + entry_off + DIRENT.d_name + BigInt(i), BigInt(name.charCodeAt(i)));
                }
                write_u8(data + entry_off + DIRENT.d_name + BigInt(name.length), 0n);

                mark_buffer_dirty(bh);
                brelse(bh);

                i_touch_mtime(dir_inode);
                pr_debug('namei: added entry "%s" -> inode %d in existing block', name, ino);
                return 0n;
            }
        }

        brelse(bh);
    }

    // Need to allocate a new block
    const new_blk = await alloc_block();
    if (new_blk < 0n) {
        return -ENOSPC;
    }

    // Set block pointer in inode
    i_set_block(dir_inode, blocks, new_blk);

    // Initialize new block
    const bh = await getblk(namei_bdev, new_blk);
    if (bh === NULL) {
        return -ENOMEM;
    }

    const data = bh_data(bh);
    memzero(data, BLOCK_SIZE);

    // Add entry at start of new block
    write_u32(data + DIRENT.d_ino, ino);
    write_u16(data + DIRENT.d_reclen, DIRENT.size);
    write_u8(data + DIRENT.d_type, dtype);
    write_u8(data + DIRENT.d_namelen, BigInt(name.length));

    for (let i = 0; i < name.length && i < Number(DIRENT_NAME_LEN); i++) {
        write_u8(data + DIRENT.d_name + BigInt(i), BigInt(name.charCodeAt(i)));
    }
    write_u8(data + DIRENT.d_name + BigInt(name.length), 0n);

    mark_buffer_dirty(bh);
    brelse(bh);

    // Update directory size
    i_set_size(dir_inode, (blocks + 1n) * BLOCK_SIZE);
    i_touch_mtime(dir_inode);

    pr_debug('namei: added entry "%s" -> inode %d in new block %d', name, ino, new_blk);
    return 0n;
}

/**
 * Remove entry from directory
 */
export async function dir_remove_entry(dir_inode, name) {
    if (!S_ISDIR_inode(dir_inode)) {
        return -ENOTDIR;
    }

    const size = i_get_size(dir_inode);
    const blocks = (size + BLOCK_SIZE - 1n) / BLOCK_SIZE;

    for (let b = 0n; b < blocks; b++) {
        const blk = i_get_block(dir_inode, b);
        if (blk === 0n) continue;

        const bh = await getblk(namei_bdev, blk);
        if (bh === NULL) continue;

        const data = bh_data(bh);

        for (let e = 0n; e < DIRENTS_PER_BLOCK; e++) {
            const entry_off = e * DIRENT.size;
            const ino = read_u32(data + entry_off + DIRENT.d_ino);

            if (ino !== 0n && dirent_name_matches(data, entry_off, name)) {
                // Clear the entry
                write_u32(data + entry_off + DIRENT.d_ino, 0n);
                mark_buffer_dirty(bh);
                brelse(bh);
                i_touch_mtime(dir_inode);
                return 0n;
            }
        }

        brelse(bh);
    }

    return -ENOENT;
}

/**
 * Resolve path to inode
 */
export async function namei(path) {
    if (!path || path === '') {
        return null;
    }

    // Start from root
    let inode = get_root();
    if (inode === null) {
        pr_err('namei: no root inode');
        return null;
    }

    // Handle root path
    if (path === '/') {
        return inode;
    }

    // Split and traverse
    const parts = split_path(path);

    for (const part of parts) {
        if (!S_ISDIR_inode(inode)) {
            return null;
        }

        const result = await dir_lookup(inode, part);
        if (result === null) {
            return null;
        }

        // Load the inode
        inode = await iget(result.ino);
        if (inode === null) {
            return null;
        }
    }

    return inode;
}

/**
 * Create a file
 */
export async function do_create(path, mode) {
    const { parent, name } = path_split(path);
    if (!name) return -EINVAL;

    const dir = await namei(parent);
    if (dir === null) return -ENOENT;
    if (!S_ISDIR_inode(dir)) return -ENOTDIR;

    // Check if exists
    const existing = await dir_lookup(dir, name);
    if (existing !== null) return -EEXIST;

    // Create new inode
    const inode = await alloc_inode();
    if (inode === null) return -ENOMEM;

    i_set_mode(inode, S_IFREG | (mode & 0o777n));

    // Add to directory
    const err = await dir_add_entry(dir, name, i_get_ino(inode), DT_REG);
    if (err < 0n) {
        return err;
    }

    pr_debug('namei: created file "%s" (inode %d)', path, i_get_ino(inode));
    return i_get_ino(inode);
}

/**
 * Create a directory
 */
export async function do_mkdir(path, mode) {
    const { parent, name } = path_split(path);
    if (!name) return -EINVAL;

    const dir = await namei(parent);
    if (dir === null) return -ENOENT;
    if (!S_ISDIR_inode(dir)) return -ENOTDIR;

    // Check if exists
    const existing = await dir_lookup(dir, name);
    if (existing !== null) return -EEXIST;

    // Create new inode
    const inode = await alloc_inode();
    if (inode === null) return -ENOMEM;

    i_set_mode(inode, S_IFDIR | (mode & 0o777n));
    i_set_nlink(inode, 2n);

    const ino = i_get_ino(inode);

    // Add . and .. entries
    await dir_add_entry(inode, '.', ino, DT_DIR);
    await dir_add_entry(inode, '..', i_get_ino(dir), DT_DIR);

    // Add to parent
    const err = await dir_add_entry(dir, name, ino, DT_DIR);
    if (err < 0n) {
        return err;
    }

    // Increment parent link count
    i_set_nlink(dir, i_get_nlink(dir) + 1n);

    pr_debug('namei: created directory "%s" (inode %d)', path, ino);
    return 0n;
}

/**
 * Remove a file
 */
export async function do_unlink(path) {
    const { parent, name } = path_split(path);
    if (!name) return -EINVAL;

    const dir = await namei(parent);
    if (dir === null) return -ENOENT;

    const result = await dir_lookup(dir, name);
    if (result === null) return -ENOENT;

    const inode = await iget(result.ino);
    if (inode === null) return -ENOENT;

    if (S_ISDIR_inode(inode)) {
        await iput(inode);
        return -EISDIR;
    }

    // Remove from directory
    const err = await dir_remove_entry(dir, name);
    if (err < 0n) {
        await iput(inode);
        return err;
    }

    // Decrement link count
    i_set_nlink(inode, i_get_nlink(inode) - 1n);
    await iput(inode);

    pr_debug('namei: unlinked "%s"', path);
    return 0n;
}

/**
 * Remove a directory
 */
export async function do_rmdir(path) {
    const { parent, name } = path_split(path);
    if (!name || name === '.' || name === '..') return -EINVAL;

    const dir = await namei(parent);
    if (dir === null) return -ENOENT;

    const result = await dir_lookup(dir, name);
    if (result === null) return -ENOENT;

    const inode = await iget(result.ino);
    if (inode === null) return -ENOENT;

    if (!S_ISDIR_inode(inode)) {
        await iput(inode);
        return -ENOTDIR;
    }

    // Check if empty (only . and ..)
    const size = i_get_size(inode);
    if (size > 2n * DIRENT.size) {
        await iput(inode);
        return -ENOTEMPTY;
    }

    // Remove from parent
    const err = await dir_remove_entry(dir, name);
    if (err < 0n) {
        await iput(inode);
        return err;
    }

    // Decrement parent link count
    i_set_nlink(dir, i_get_nlink(dir) - 1n);

    // Mark inode for deletion
    i_set_nlink(inode, 0n);
    await iput(inode);

    pr_debug('namei: removed directory "%s"', path);
    return 0n;
}

/**
 * List directory contents
 */
export async function do_readdir(path) {
    const inode = await namei(path);
    if (inode === null) return [];
    if (!S_ISDIR_inode(inode)) return [];

    const entries = [];
    const size = i_get_size(inode);
    if (size === 0n) return entries;

    const blocks = (size + BLOCK_SIZE - 1n) / BLOCK_SIZE;

    for (let b = 0n; b < blocks; b++) {
        const blk = i_get_block(inode, b);
        if (blk === 0n) continue;

        const bh = await bread(namei_bdev, blk);
        if (bh === NULL) continue;

        const data = bh_data(bh);

        for (let e = 0n; e < DIRENTS_PER_BLOCK; e++) {
            const entry_off = e * DIRENT.size;
            const ino = read_u32(data + entry_off + DIRENT.d_ino);

            if (ino !== 0n) {
                const namelen = Number(read_u8(data + entry_off + DIRENT.d_namelen));
                let name = '';
                for (let i = 0; i < namelen; i++) {
                    name += String.fromCharCode(Number(read_u8(data + entry_off + DIRENT.d_name + BigInt(i))));
                }
                const dtype = read_u8(data + entry_off + DIRENT.d_type);

                entries.push({
                    name,
                    ino,
                    type: dtype === DT_DIR ? 'dir' : 'file',
                });
            }
        }

        brelse(bh);
    }

    return entries;
}

/**
 * Open file by path
 */
export async function open(path, flags) {
    let inode = await namei(path);

    if (inode === null) {
        if (flags & O_CREAT) {
            const ino = await do_create(path, S_IRWXU);
            if (ino < 0n) return ino;
            inode = await iget(ino);
        } else {
            return -ENOENT;
        }
    }

    return do_open(inode, flags);
}
