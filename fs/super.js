/**
 * LinuxJS - Superblock and Mount (with persistence)
 *
 * Superblock on disk (block 0):
 * struct super_block {
 *     u64 s_magic;        // offset 0: magic number
 *     u64 s_version;      // offset 8: filesystem version
 *     u64 s_block_size;   // offset 16: block size
 *     u64 s_blocks_count; // offset 24: total blocks
 *     u64 s_inodes_count; // offset 32: total inodes
 *     u64 s_free_blocks;  // offset 40: free blocks
 *     u64 s_free_inodes;  // offset 48: free inodes
 *     u64 s_root_ino;     // offset 56: root inode number
 *     u64 s_mtime;        // offset 64: mount time
 *     u64 s_wtime;        // offset 72: write time
 *     u64 s_state;        // offset 80: filesystem state
 *     u8  s_name[32];     // offset 88: volume name
 * };
 */

import { NULL, u64 } from '@include/types.js';
import {
    BLOCK_SIZE, ROOT_INO, DATA_BLOCK_START, MAX_INODES,
    S_IFDIR, S_IRWXU, S_IRGRP, S_IXGRP, S_IROTH, S_IXOTH
} from '@include/const.js';
import { EIO, EINVAL, ENOMEM } from '@include/errno.js';
import { read_u64, write_u64, memzero } from '@lib/mem.js';
import { str_from_js, str_to_js } from '@lib/string.js';
import { pr_info, pr_err, pr_warn } from '@kernel/printk.js';
import { emit, KERNEL_EVENTS } from '@kernel/signal.js';
import { bread, brelse, bh_data, mark_buffer_dirty, getblk, sync_buffers } from '@block/buffer.js';
import {
    bitmap_set_bdev, init_block_bitmap, init_inode_bitmap,
    alloc_block_bitmap, free_block_bitmap,
    load_block_bitmap_stats, load_inode_bitmap_stats,
    get_free_blocks, get_free_inodes, set_total_blocks
} from './bitmap.js';
import {
    inode_set_bdev, init_inode_table, create_root_inode,
    get_root_inode, sync_inodes, clear_inode_cache, iget
} from './inode.js';
import { file_init, file_set_bdev } from './file.js';
import { namei_set_bdev } from './namei.js';

// Superblock magic number
export const LINUXJS_MAGIC = 0x4C4A5346n;  // "LJSF"

// Superblock structure offsets (on disk)
export const SUPER_BLOCK = {
    size: 120n,
    s_magic: 0n,
    s_version: 8n,
    s_block_size: 16n,
    s_blocks_count: 24n,
    s_inodes_count: 32n,
    s_free_blocks: 40n,
    s_free_inodes: 48n,
    s_root_ino: 56n,
    s_mtime: 64n,
    s_wtime: 72n,
    s_state: 80n,
    s_name: 88n,
};

// Filesystem state
export const FS_VALID = 1n;
export const FS_ERROR = 2n;

// In-memory superblock state
let sb_bdev = NULL;
let sb_mounted = false;
let sb_root_inode = null;

// Superblock data (cached)
let sb_data = {
    magic: 0n,
    version: 1n,
    block_size: BLOCK_SIZE,
    blocks_count: 0n,
    inodes_count: MAX_INODES,
    free_blocks: 0n,
    free_inodes: 0n,
    root_ino: ROOT_INO,
    state: FS_VALID,
    name: 'LinuxJS',
};

function current_time() {
    return BigInt(Math.floor(Date.now() / 1000));
}

/**
 * Read superblock from disk
 */
async function read_superblock(bdev) {
    const bh = await bread(bdev, 0n);
    if (bh === NULL) {
        pr_err('super: failed to read superblock');
        return -EIO;
    }

    const data = bh_data(bh);

    sb_data.magic = read_u64(data + SUPER_BLOCK.s_magic);
    sb_data.version = read_u64(data + SUPER_BLOCK.s_version);
    sb_data.block_size = read_u64(data + SUPER_BLOCK.s_block_size);
    sb_data.blocks_count = read_u64(data + SUPER_BLOCK.s_blocks_count);
    sb_data.inodes_count = read_u64(data + SUPER_BLOCK.s_inodes_count);
    sb_data.free_blocks = read_u64(data + SUPER_BLOCK.s_free_blocks);
    sb_data.free_inodes = read_u64(data + SUPER_BLOCK.s_free_inodes);
    sb_data.root_ino = read_u64(data + SUPER_BLOCK.s_root_ino);
    sb_data.state = read_u64(data + SUPER_BLOCK.s_state);
    sb_data.name = str_to_js(data + SUPER_BLOCK.s_name);

    brelse(bh);
    return 0n;
}

/**
 * Write superblock to disk
 */
async function write_superblock() {
    const bh = await getblk(sb_bdev, 0n);
    if (bh === NULL) {
        pr_err('super: failed to get superblock buffer');
        return -EIO;
    }

    const data = bh_data(bh);
    memzero(data, BLOCK_SIZE);

    // Update free counts from bitmap module
    sb_data.free_blocks = get_free_blocks();
    sb_data.free_inodes = get_free_inodes();

    write_u64(data + SUPER_BLOCK.s_magic, sb_data.magic);
    write_u64(data + SUPER_BLOCK.s_version, sb_data.version);
    write_u64(data + SUPER_BLOCK.s_block_size, sb_data.block_size);
    write_u64(data + SUPER_BLOCK.s_blocks_count, sb_data.blocks_count);
    write_u64(data + SUPER_BLOCK.s_inodes_count, sb_data.inodes_count);
    write_u64(data + SUPER_BLOCK.s_free_blocks, sb_data.free_blocks);
    write_u64(data + SUPER_BLOCK.s_free_inodes, sb_data.free_inodes);
    write_u64(data + SUPER_BLOCK.s_root_ino, sb_data.root_ino);
    write_u64(data + SUPER_BLOCK.s_mtime, current_time());
    write_u64(data + SUPER_BLOCK.s_wtime, current_time());
    write_u64(data + SUPER_BLOCK.s_state, sb_data.state);
    str_from_js(data + SUPER_BLOCK.s_name, sb_data.name);

    mark_buffer_dirty(bh);
    brelse(bh);

    return 0n;
}

/**
 * Create a new filesystem (mkfs)
 */
export async function mkfs(bdev, name = 'LinuxJS') {
    pr_info('super: creating new filesystem...');

    sb_bdev = bdev;

    // Set bdev for all subsystems
    bitmap_set_bdev(bdev);
    inode_set_bdev(bdev);
    file_set_bdev(bdev);
    namei_set_bdev(bdev);

    // Initialize superblock data
    const num_blocks = 1024n;  // Initial filesystem size
    sb_data = {
        magic: LINUXJS_MAGIC,
        version: 1n,
        block_size: BLOCK_SIZE,
        blocks_count: num_blocks,
        inodes_count: MAX_INODES,
        free_blocks: num_blocks - DATA_BLOCK_START,
        free_inodes: MAX_INODES - 1n,
        root_ino: ROOT_INO,
        state: FS_VALID,
        name: name,
    };

    set_total_blocks(num_blocks);

    // Initialize block bitmap
    pr_info('super: initializing block bitmap...');
    let err = await init_block_bitmap(num_blocks);
    if (err < 0n) {
        pr_err('super: failed to init block bitmap');
        return err;
    }

    // Initialize inode bitmap
    pr_info('super: initializing inode bitmap...');
    err = await init_inode_bitmap();
    if (err < 0n) {
        pr_err('super: failed to init inode bitmap');
        return err;
    }

    // Initialize inode table
    pr_info('super: initializing inode table...');
    err = await init_inode_table();
    if (err < 0n) {
        pr_err('super: failed to init inode table');
        return err;
    }

    // Create root inode
    pr_info('super: creating root inode...');
    sb_root_inode = await create_root_inode();
    if (sb_root_inode === null) {
        pr_err('super: failed to create root inode');
        return -ENOMEM;
    }

    // Write superblock
    err = await write_superblock();
    if (err < 0n) {
        return err;
    }

    // Sync everything
    await sync_buffers(bdev);

    pr_info('super: filesystem created successfully');
    return 0n;
}

/**
 * Mount filesystem
 */
export async function mount(bdev) {
    if (sb_mounted) {
        pr_warn('super: filesystem already mounted');
        return -EINVAL;
    }

    sb_bdev = bdev;

    // Set bdev for all subsystems
    bitmap_set_bdev(bdev);
    inode_set_bdev(bdev);
    namei_set_bdev(bdev);

    // Initialize file subsystem
    let err = file_init();
    if (err < 0n) {
        pr_err('super: failed to initialize files');
        return err;
    }
    file_set_bdev(bdev);

    // Try to read existing superblock
    err = await read_superblock(bdev);

    if (err < 0n || sb_data.magic !== LINUXJS_MAGIC) {
        pr_info('super: no valid filesystem found, creating new');
        err = await mkfs(bdev, 'LinuxJS');
        if (err < 0n) return err;
    } else {
        pr_info('super: found existing filesystem "%s" (v%d)', sb_data.name, sb_data.version);
        pr_info('super: %d blocks, %d inodes', sb_data.blocks_count, sb_data.inodes_count);

        // Load bitmap stats
        await load_block_bitmap_stats();
        await load_inode_bitmap_stats();
        set_total_blocks(sb_data.blocks_count);

        // Load root inode
        sb_root_inode = await iget(ROOT_INO);
        if (sb_root_inode === null) {
            pr_err('super: failed to load root inode');
            return -EIO;
        }
    }

    // Update mount time
    sb_data.state = FS_VALID;
    await write_superblock();

    sb_mounted = true;
    pr_info('super: filesystem mounted');
    emit(KERNEL_EVENTS.FS_MOUNT, { name: sb_data.name });

    return 0n;
}

/**
 * Unmount filesystem
 */
export async function umount() {
    if (!sb_mounted) {
        return -EINVAL;
    }

    // Sync all inodes
    await sync_inodes();

    // Sync all buffers
    await sync_buffers(sb_bdev);

    // Update superblock
    sb_data.state = FS_VALID;
    await write_superblock();
    await sync_buffers(sb_bdev);

    // Clear inode cache
    await clear_inode_cache();

    sb_mounted = false;
    sb_root_inode = null;

    pr_info('super: filesystem unmounted');
    emit(KERNEL_EVENTS.FS_UMOUNT, { name: sb_data.name });

    return 0n;
}

/**
 * Sync filesystem
 */
export async function sync_fs() {
    if (!sb_mounted) return 0n;

    await sync_inodes();
    await write_superblock();
    await sync_buffers(sb_bdev);

    pr_info('super: filesystem synced');
    return 0n;
}

/**
 * Get root inode (from cache)
 */
export function get_root() {
    return sb_root_inode;
}

/**
 * Get superblock info
 */
export function get_super_info() {
    return {
        ...sb_data,
        free_blocks: get_free_blocks(),
        free_inodes: get_free_inodes(),
        mounted: sb_mounted,
    };
}

/**
 * Check if mounted
 */
export function is_mounted() {
    return sb_mounted;
}

/**
 * Allocate a data block
 */
export async function alloc_block() {
    return await alloc_block_bitmap();
}

/**
 * Free a data block
 */
export async function free_block(block) {
    return await free_block_bitmap(block);
}

/**
 * Get filesystem statistics
 */
export function statfs() {
    return {
        type: LINUXJS_MAGIC,
        bsize: sb_data.block_size,
        blocks: sb_data.blocks_count,
        bfree: get_free_blocks(),
        bavail: get_free_blocks(),
        files: sb_data.inodes_count,
        ffree: get_free_inodes(),
        namelen: 255n,
    };
}
