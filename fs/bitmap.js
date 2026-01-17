/**
 * LinuxJS - Bitmap Management
 * Block and inode bitmap operations for tracking allocation
 */

import { NULL } from '@include/types.js';
import {
    BLOCK_SIZE, BLOCK_BITMAP_BLOCK, INODE_BITMAP_BLOCK,
    DATA_BLOCK_START, MAX_INODES, BITS_PER_BLOCK
} from '@include/const.js';
import { ENOMEM, ENOSPC } from '@include/errno.js';
import { read_u8, write_u8 } from '@lib/mem.js';
import { pr_debug, pr_warn } from '@kernel/printk.js';
import { bread, brelse, bh_data, mark_buffer_dirty, getblk } from '@block/buffer.js';

// Block device (set by super.js)
let bitmap_bdev = NULL;

// Cached bitmap stats
let free_blocks = 0n;
let free_inodes = 0n;
let total_blocks = 0n;
let total_inodes = MAX_INODES;

/**
 * Set block device for bitmap operations
 */
export function bitmap_set_bdev(bdev) {
    bitmap_bdev = bdev;
}

/**
 * Get bit from bitmap buffer
 */
function get_bit(data, bit) {
    const byte_idx = bit / 8n;
    const bit_idx = bit % 8n;
    const byte = read_u8(data + byte_idx);
    return (byte >> bit_idx) & 1n;
}

/**
 * Set bit in bitmap buffer
 */
function set_bit(data, bit) {
    const byte_idx = bit / 8n;
    const bit_idx = bit % 8n;
    const byte = read_u8(data + byte_idx);
    write_u8(data + byte_idx, byte | (1n << bit_idx));
}

/**
 * Clear bit in bitmap buffer
 */
function clear_bit(data, bit) {
    const byte_idx = bit / 8n;
    const bit_idx = bit % 8n;
    const byte = read_u8(data + byte_idx);
    write_u8(data + byte_idx, byte & ~(1n << bit_idx));
}

/**
 * Find first zero bit in bitmap
 */
function find_first_zero(data, max_bits) {
    for (let bit = 0n; bit < max_bits; bit++) {
        if (get_bit(data, bit) === 0n) {
            return bit;
        }
    }
    return -1n;
}

/**
 * Count zero bits in bitmap
 */
function count_free_bits(data, max_bits) {
    let count = 0n;
    for (let bit = 0n; bit < max_bits; bit++) {
        if (get_bit(data, bit) === 0n) {
            count++;
        }
    }
    return count;
}

// ==========================================
// Block Bitmap Operations
// ==========================================

/**
 * Initialize block bitmap (for mkfs)
 */
export async function init_block_bitmap(num_blocks) {
    const bh = await getblk(bitmap_bdev, BLOCK_BITMAP_BLOCK);
    if (bh === NULL) return -ENOMEM;

    const data = bh_data(bh);

    // Clear all bits first (all free)
    for (let i = 0n; i < BLOCK_SIZE; i++) {
        write_u8(data + i, 0n);
    }

    // Mark reserved blocks as used (0 to DATA_BLOCK_START-1)
    for (let i = 0n; i < DATA_BLOCK_START; i++) {
        set_bit(data, i);
    }

    mark_buffer_dirty(bh);
    brelse(bh);

    total_blocks = num_blocks;
    free_blocks = num_blocks - DATA_BLOCK_START;

    pr_debug('bitmap: block bitmap initialized, %d free blocks', free_blocks);
    return 0n;
}

/**
 * Allocate a block
 * Returns block number or -ENOSPC
 */
export async function alloc_block_bitmap() {
    const bh = await bread(bitmap_bdev, BLOCK_BITMAP_BLOCK);
    if (bh === NULL) return -ENOMEM;

    const data = bh_data(bh);

    // Find free block (start from DATA_BLOCK_START)
    let block = -1n;
    for (let bit = DATA_BLOCK_START; bit < BITS_PER_BLOCK; bit++) {
        if (get_bit(data, bit) === 0n) {
            set_bit(data, bit);
            block = bit;
            break;
        }
    }

    if (block >= 0n) {
        mark_buffer_dirty(bh);
        free_blocks--;
        pr_debug('bitmap: allocated block %d', block);
    }

    brelse(bh);

    return block >= 0n ? block : -ENOSPC;
}

/**
 * Free a block
 */
export async function free_block_bitmap(block) {
    if (block < DATA_BLOCK_START) {
        pr_warn('bitmap: trying to free reserved block %d', block);
        return -1n;
    }

    const bh = await bread(bitmap_bdev, BLOCK_BITMAP_BLOCK);
    if (bh === NULL) return -ENOMEM;

    const data = bh_data(bh);
    clear_bit(data, block);
    mark_buffer_dirty(bh);
    brelse(bh);

    free_blocks++;
    pr_debug('bitmap: freed block %d', block);

    return 0n;
}

/**
 * Check if block is allocated
 */
export async function is_block_used(block) {
    const bh = await bread(bitmap_bdev, BLOCK_BITMAP_BLOCK);
    if (bh === NULL) return true;  // Assume used on error

    const data = bh_data(bh);
    const used = get_bit(data, block) === 1n;
    brelse(bh);

    return used;
}

/**
 * Load block bitmap stats
 */
export async function load_block_bitmap_stats() {
    const bh = await bread(bitmap_bdev, BLOCK_BITMAP_BLOCK);
    if (bh === NULL) return;

    const data = bh_data(bh);
    free_blocks = count_free_bits(data, BITS_PER_BLOCK);
    brelse(bh);
}

// ==========================================
// Inode Bitmap Operations
// ==========================================

/**
 * Initialize inode bitmap (for mkfs)
 */
export async function init_inode_bitmap() {
    const bh = await getblk(bitmap_bdev, INODE_BITMAP_BLOCK);
    if (bh === NULL) return -ENOMEM;

    const data = bh_data(bh);

    // Clear all bits (all free)
    for (let i = 0n; i < BLOCK_SIZE; i++) {
        write_u8(data + i, 0n);
    }

    // Mark inode 0 as used (reserved)
    set_bit(data, 0n);

    mark_buffer_dirty(bh);
    brelse(bh);

    free_inodes = MAX_INODES - 1n;

    pr_debug('bitmap: inode bitmap initialized, %d free inodes', free_inodes);
    return 0n;
}

/**
 * Allocate an inode number
 * Returns inode number or -ENOSPC
 */
export async function alloc_inode_bitmap() {
    const bh = await bread(bitmap_bdev, INODE_BITMAP_BLOCK);
    if (bh === NULL) return -ENOMEM;

    const data = bh_data(bh);

    // Find free inode (start from 1, 0 is reserved)
    let ino = -1n;
    for (let bit = 1n; bit < MAX_INODES; bit++) {
        if (get_bit(data, bit) === 0n) {
            set_bit(data, bit);
            ino = bit;
            break;
        }
    }

    if (ino >= 0n) {
        mark_buffer_dirty(bh);
        free_inodes--;
        pr_debug('bitmap: allocated inode %d', ino);
    }

    brelse(bh);

    return ino >= 0n ? ino : -ENOSPC;
}

/**
 * Free an inode number
 */
export async function free_inode_bitmap(ino) {
    if (ino === 0n) {
        pr_warn('bitmap: trying to free reserved inode 0');
        return -1n;
    }

    const bh = await bread(bitmap_bdev, INODE_BITMAP_BLOCK);
    if (bh === NULL) return -ENOMEM;

    const data = bh_data(bh);
    clear_bit(data, ino);
    mark_buffer_dirty(bh);
    brelse(bh);

    free_inodes++;
    pr_debug('bitmap: freed inode %d', ino);

    return 0n;
}

/**
 * Check if inode is allocated
 */
export async function is_inode_used(ino) {
    const bh = await bread(bitmap_bdev, INODE_BITMAP_BLOCK);
    if (bh === NULL) return true;  // Assume used on error

    const data = bh_data(bh);
    const used = get_bit(data, ino) === 1n;
    brelse(bh);

    return used;
}

/**
 * Load inode bitmap stats
 */
export async function load_inode_bitmap_stats() {
    const bh = await bread(bitmap_bdev, INODE_BITMAP_BLOCK);
    if (bh === NULL) return;

    const data = bh_data(bh);
    free_inodes = count_free_bits(data, MAX_INODES);
    brelse(bh);
}

// ==========================================
// Stats
// ==========================================

export function get_free_blocks() { return free_blocks; }
export function get_free_inodes() { return free_inodes; }
export function get_total_blocks() { return total_blocks; }
export function get_total_inodes() { return total_inodes; }

export function set_total_blocks(n) { total_blocks = n; }
