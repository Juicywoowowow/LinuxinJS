/**
 * LinuxJS - Inode Management (with disk persistence)
 *
 * On-disk inode format (64 bytes):
 * struct disk_inode {
 *     u16 i_mode;         // offset 0: file type and permissions
 *     u16 i_uid;          // offset 2: owner user id
 *     u32 i_size;         // offset 4: file size (lower 32 bits)
 *     u32 i_atime;        // offset 8: access time
 *     u32 i_mtime;        // offset 12: modify time
 *     u32 i_ctime;        // offset 16: change time
 *     u16 i_gid;          // offset 20: owner group id
 *     u16 i_nlink;        // offset 22: hard link count
 *     u32 i_blocks;       // offset 24: blocks allocated
 *     u32 i_block[8];     // offset 28: block pointers (32 bytes)
 *     u32 i_flags;        // offset 60: flags
 * };
 *
 * In-memory inode has additional fields for caching
 */

import { NULL, u64 } from '@include/types.js';
import {
    BLOCK_SIZE, ROOT_INO, S_IFDIR, S_IFREG, S_IRWXU, S_IRGRP, S_IXGRP, S_IROTH, S_IXOTH,
    INODE_TABLE_START, INODES_PER_BLOCK, MAX_INODES, INODE_SIZE_DISK
} from '@include/const.js';
import { ENOENT, ENOMEM } from '@include/errno.js';
import { read_u8, read_u16, read_u32, write_u8, write_u16, write_u32, memzero } from '@lib/mem.js';
import { LIST_HEAD, list_head_init, list_add, list_del, list_iterate } from '@lib/list.js';
import { kmalloc, kfree } from '@mm/alloc.js';
import { pr_debug, pr_err, pr_warn } from '@kernel/printk.js';
import { bread, brelse, bh_data, mark_buffer_dirty, getblk } from '@block/buffer.js';
import { alloc_inode_bitmap, free_inode_bitmap } from './bitmap.js';

// On-disk inode offsets (64 bytes total)
export const DISK_INODE = {
    size: 64n,
    i_mode: 0n,      // u16
    i_uid: 2n,       // u16
    i_size: 4n,      // u32
    i_atime: 8n,     // u32
    i_mtime: 12n,    // u32
    i_ctime: 16n,    // u32
    i_gid: 20n,      // u16
    i_nlink: 22n,    // u16
    i_blocks: 24n,   // u32
    i_block: 28n,    // u32[8] = 32 bytes
    i_flags: 60n,    // u32
};

// Number of direct block pointers
export const NR_DIRECT_BLOCKS = 8n;

// In-memory inode structure
// We use a JS Map for the cache, and store metadata in small kmalloc'd structs
let inode_cache = new Map();  // ino -> { ptr, dirty, data }

// Block device (set by super.js)
let inode_bdev = NULL;

/**
 * Set block device for inode operations
 */
export function inode_set_bdev(bdev) {
    inode_bdev = bdev;
}

/**
 * Calculate which block contains an inode
 */
function inode_block(ino) {
    return INODE_TABLE_START + (ino / INODES_PER_BLOCK);
}

/**
 * Calculate offset within block for an inode
 */
function inode_offset(ino) {
    return (ino % INODES_PER_BLOCK) * INODE_SIZE_DISK;
}

/**
 * Get current time (seconds since epoch)
 */
function current_time() {
    return BigInt(Math.floor(Date.now() / 1000));
}

/**
 * Read inode from disk
 */
async function read_inode_from_disk(ino) {
    const block = inode_block(ino);
    const offset = inode_offset(ino);

    const bh = await bread(inode_bdev, block);
    if (bh === NULL) {
        pr_err('inode: failed to read block %d for inode %d', block, ino);
        return null;
    }

    const data = bh_data(bh);
    const base = data + offset;

    // Read on-disk inode fields
    const inode_data = {
        ino: ino,
        mode: read_u16(base + DISK_INODE.i_mode),
        uid: read_u16(base + DISK_INODE.i_uid),
        size: read_u32(base + DISK_INODE.i_size),
        atime: read_u32(base + DISK_INODE.i_atime),
        mtime: read_u32(base + DISK_INODE.i_mtime),
        ctime: read_u32(base + DISK_INODE.i_ctime),
        gid: read_u16(base + DISK_INODE.i_gid),
        nlink: read_u16(base + DISK_INODE.i_nlink),
        blocks: read_u32(base + DISK_INODE.i_blocks),
        block: [],
        flags: read_u32(base + DISK_INODE.i_flags),
        refcount: 0n,
        dirty: false,
    };

    // Read block pointers
    for (let i = 0n; i < NR_DIRECT_BLOCKS; i++) {
        inode_data.block.push(read_u32(base + DISK_INODE.i_block + i * 4n));
    }

    brelse(bh);

    pr_debug('inode: read inode %d from disk (mode=%o, size=%d)', ino, inode_data.mode, inode_data.size);
    return inode_data;
}

/**
 * Write inode to disk
 */
async function write_inode_to_disk(inode_data) {
    const ino = inode_data.ino;
    const block = inode_block(ino);
    const offset = inode_offset(ino);

    // Use bread to read existing block (multiple inodes per block!)
    const bh = await bread(inode_bdev, block);
    if (bh === NULL) {
        pr_err('inode: failed to get block %d for inode %d', block, ino);
        return -1n;
    }

    const data = bh_data(bh);
    const base = data + offset;

    // Write on-disk inode fields
    write_u16(base + DISK_INODE.i_mode, inode_data.mode);
    write_u16(base + DISK_INODE.i_uid, inode_data.uid);
    write_u32(base + DISK_INODE.i_size, inode_data.size);
    write_u32(base + DISK_INODE.i_atime, inode_data.atime);
    write_u32(base + DISK_INODE.i_mtime, inode_data.mtime);
    write_u32(base + DISK_INODE.i_ctime, inode_data.ctime);
    write_u16(base + DISK_INODE.i_gid, inode_data.gid);
    write_u16(base + DISK_INODE.i_nlink, inode_data.nlink);
    write_u32(base + DISK_INODE.i_blocks, inode_data.blocks);
    write_u32(base + DISK_INODE.i_flags, inode_data.flags);

    // Write block pointers
    for (let i = 0n; i < NR_DIRECT_BLOCKS; i++) {
        write_u32(base + DISK_INODE.i_block + i * 4n, inode_data.block[Number(i)] || 0n);
    }

    mark_buffer_dirty(bh);
    brelse(bh);

    inode_data.dirty = false;
    pr_debug('inode: wrote inode %d to disk', ino);

    return 0n;
}

/**
 * Initialize inode table (for mkfs)
 */
export async function init_inode_table() {
    // Zero out all inode table blocks
    for (let b = 0n; b < 64n; b++) {
        const block = INODE_TABLE_START + b;
        const bh = await getblk(inode_bdev, block);
        if (bh !== NULL) {
            memzero(bh_data(bh), BLOCK_SIZE);
            mark_buffer_dirty(bh);
            brelse(bh);
        }
    }
    pr_debug('inode: inode table initialized');
    return 0n;
}

/**
 * Allocate a new inode (allocates on disk, returns inode data)
 */
export async function alloc_inode() {
    // Get inode number from bitmap
    const ino = await alloc_inode_bitmap();
    if (ino < 0n) {
        pr_err('inode: no free inodes');
        return null;
    }

    const now = current_time();

    // Create in-memory inode data
    const inode_data = {
        ino: ino,
        mode: 0n,
        uid: 0n,
        gid: 0n,
        size: 0n,
        atime: now,
        mtime: now,
        ctime: now,
        nlink: 1n,
        blocks: 0n,
        block: [0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n],
        flags: 0n,
        refcount: 1n,
        dirty: true,
    };

    // Add to cache
    inode_cache.set(ino, inode_data);

    // Write to disk
    await write_inode_to_disk(inode_data);

    pr_debug('inode: allocated inode %d', ino);
    return inode_data;
}

/**
 * Get inode by number (loads from disk if not cached)
 */
export async function iget(ino) {
    if (ino === 0n || ino >= MAX_INODES) {
        return null;
    }

    // Check cache first
    if (inode_cache.has(ino)) {
        const inode_data = inode_cache.get(ino);
        inode_data.refcount++;
        pr_debug('inode: iget %d from cache (ref=%d)', ino, inode_data.refcount);
        return inode_data;
    }

    // Load from disk
    const inode_data = await read_inode_from_disk(ino);
    if (inode_data === null) {
        return null;
    }

    // Check if it's actually allocated (mode != 0)
    if (inode_data.mode === 0n) {
        pr_debug('inode: iget %d - not allocated', ino);
        return null;
    }

    inode_data.refcount = 1n;
    inode_data.dirty = false;

    // Add to cache
    inode_cache.set(ino, inode_data);

    pr_debug('inode: iget %d from disk', ino);
    return inode_data;
}

/**
 * Release inode (decrements refcount, writes if dirty)
 */
export async function iput(inode_data) {
    if (inode_data === null) return;

    inode_data.refcount--;
    pr_debug('inode: iput %d (ref=%d, dirty=%s)', inode_data.ino, inode_data.refcount, inode_data.dirty);

    if (inode_data.refcount <= 0n) {
        // Write to disk if dirty
        if (inode_data.dirty) {
            await write_inode_to_disk(inode_data);
        }

        // Check if inode should be freed (nlink == 0)
        if (inode_data.nlink === 0n) {
            await free_inode_bitmap(inode_data.ino);
            inode_cache.delete(inode_data.ino);
            pr_debug('inode: freed inode %d', inode_data.ino);
        }
    }
}

/**
 * Mark inode as dirty
 */
export function mark_inode_dirty(inode_data) {
    if (inode_data) {
        inode_data.dirty = true;
    }
}

/**
 * Sync all dirty inodes to disk
 */
export async function sync_inodes() {
    for (const [ino, inode_data] of inode_cache) {
        if (inode_data.dirty) {
            await write_inode_to_disk(inode_data);
        }
    }
    pr_debug('inode: synced all dirty inodes');
}

// ==========================================
// Inode Field Accessors
// ==========================================

export function i_get_ino(inode)   { return inode ? inode.ino : 0n; }
export function i_get_mode(inode)  { return inode ? inode.mode : 0n; }
export function i_get_size(inode)  { return inode ? inode.size : 0n; }
export function i_get_uid(inode)   { return inode ? inode.uid : 0n; }
export function i_get_gid(inode)   { return inode ? inode.gid : 0n; }
export function i_get_nlink(inode) { return inode ? inode.nlink : 0n; }
export function i_get_atime(inode) { return inode ? inode.atime : 0n; }
export function i_get_mtime(inode) { return inode ? inode.mtime : 0n; }
export function i_get_ctime(inode) { return inode ? inode.ctime : 0n; }
export function i_get_blocks(inode) { return inode ? inode.blocks : 0n; }

export function i_set_mode(inode, mode) {
    if (inode) { inode.mode = mode; inode.dirty = true; }
}
export function i_set_size(inode, size) {
    if (inode) { inode.size = size; inode.dirty = true; }
}
export function i_set_uid(inode, uid) {
    if (inode) { inode.uid = uid; inode.dirty = true; }
}
export function i_set_gid(inode, gid) {
    if (inode) { inode.gid = gid; inode.dirty = true; }
}
export function i_set_nlink(inode, nlink) {
    if (inode) { inode.nlink = nlink; inode.dirty = true; }
}

export function i_touch_atime(inode) {
    if (inode) {
        inode.atime = current_time();
        inode.dirty = true;
    }
}

export function i_touch_mtime(inode) {
    if (inode) {
        const now = current_time();
        inode.mtime = now;
        inode.ctime = now;
        inode.dirty = true;
    }
}

/**
 * Get block pointer at index
 */
export function i_get_block(inode, index) {
    if (!inode || index >= NR_DIRECT_BLOCKS) return 0n;
    return inode.block[Number(index)] || 0n;
}

/**
 * Set block pointer at index
 */
export function i_set_block(inode, index, block) {
    if (!inode || index >= NR_DIRECT_BLOCKS) return -1n;
    inode.block[Number(index)] = block;
    inode.dirty = true;
    return 0n;
}

/**
 * Check if inode is directory
 */
export function S_ISDIR_inode(inode) {
    if (!inode) return false;
    return (inode.mode & 0o170000n) === S_IFDIR;
}

/**
 * Check if inode is regular file
 */
export function S_ISREG_inode(inode) {
    if (!inode) return false;
    return (inode.mode & 0o170000n) === S_IFREG;
}

/**
 * Create root inode (for mkfs)
 */
export async function create_root_inode() {
    // Allocate inode 1 specifically for root
    // First, manually mark it in bitmap
    const inode_data = await alloc_inode();
    if (inode_data === null) return null;

    // Set as directory with standard permissions (755)
    const mode = S_IFDIR | S_IRWXU | S_IRGRP | S_IXGRP | S_IROTH | S_IXOTH;
    inode_data.mode = mode;
    inode_data.nlink = 2n;  // . and ..
    inode_data.dirty = true;

    await write_inode_to_disk(inode_data);

    pr_debug('inode: created root inode %d', inode_data.ino);
    return inode_data;
}

/**
 * Get cached root inode (after mount)
 */
export async function get_root_inode() {
    return await iget(ROOT_INO);
}

/**
 * Clear inode cache (for umount)
 */
export async function clear_inode_cache() {
    // Sync all dirty inodes first
    await sync_inodes();
    inode_cache.clear();
}

/**
 * List cached inodes (for debugging)
 */
export function list_cached_inodes() {
    const inodes = [];
    for (const [ino, data] of inode_cache) {
        inodes.push({
            ino: data.ino,
            mode: data.mode,
            size: data.size,
            nlink: data.nlink,
            refcount: data.refcount,
            dirty: data.dirty,
        });
    }
    return inodes;
}
