/**
 * LinuxJS - Buffer Cache
 * Caches disk blocks in RAM for faster access
 *
 * struct buffer_head {
 *     u64 b_blocknr;        // offset 0: block number on device
 *     u64 b_bdev;           // offset 8: block device pointer
 *     u64 b_data;           // offset 16: pointer to data in buffer area
 *     u64 b_size;           // offset 24: block size
 *     u64 b_state;          // offset 32: state flags
 *     u64 b_count;          // offset 40: reference count
 *     list_head b_lru;      // offset 48: LRU list
 *     list_head b_hash;     // offset 64: hash bucket list
 * };
 *
 * Total: 80 bytes
 */

import { NULL, u64 } from '@include/types.js';
import { BLOCK_SIZE, BUFFER_START, BUFFER_SIZE } from '@include/const.js';
import { EIO, ENOMEM } from '@include/errno.js';
import { read_u64, write_u64, memzero, memcpy } from '@lib/mem.js';
import { LIST_HEAD, list_head_init, list_add, list_add_tail, list_del, list_empty, list_first, list_iterate, list_move } from '@lib/list.js';
import { kmalloc, kfree } from '@mm/alloc.js';
import { pr_info, pr_debug, pr_warn } from '@kernel/printk.js';
import { bio_alloc, bio_free, bio_set_sector, bio_set_size, bio_set_buffer, bio_set_bdev, bio_set_flags, BIO_READ, BIO_WRITE, block_to_sector } from './bio.js';
import { blk_submit_bio } from './blk-core.js';

// Buffer head structure offsets
export const BUFFER_HEAD = {
    size: 80n,
    b_blocknr: 0n,
    b_bdev: 8n,
    b_data: 16n,
    b_size: 24n,
    b_state: 32n,
    b_count: 40n,
    b_lru: 48n,
    b_hash: 64n,
};

// Buffer states
export const BH_Uptodate   = 1n << 0n;   // Data is valid
export const BH_Dirty      = 1n << 1n;   // Data needs writeback
export const BH_Lock       = 1n << 2n;   // Buffer is locked
export const BH_Req        = 1n << 3n;   // I/O request submitted
export const BH_New        = 1n << 4n;   // Buffer is newly allocated

// Hash table size (power of 2)
const HASH_SIZE = 256n;
const HASH_MASK = HASH_SIZE - 1n;

// Buffer cache state
let buffer_cache_init = false;
let buffer_area_start = NULL;
let buffer_area_end = NULL;
let buffer_area_ptr = NULL;  // Next free position in buffer area

let lru_list = NULL;         // LRU list head
let hash_table = [];         // Hash buckets (array of list heads)
let nr_buffers = 0n;         // Number of allocated buffers
let nr_dirty = 0n;           // Number of dirty buffers

// Cache statistics
let cache_hits = 0n;
let cache_misses = 0n;

/**
 * Initialize buffer cache
 */
export function buffer_init() {
    if (buffer_cache_init) return 0n;

    // Set up buffer area pointers
    buffer_area_start = BUFFER_START;
    buffer_area_end = BUFFER_START + BUFFER_SIZE;
    buffer_area_ptr = buffer_area_start;

    // Allocate LRU list head
    lru_list = kmalloc(LIST_HEAD.size);
    if (lru_list === NULL) {
        pr_warn('buffer: failed to allocate LRU list');
        return -ENOMEM;
    }
    list_head_init(lru_list);

    // Allocate hash table
    for (let i = 0n; i < HASH_SIZE; i++) {
        const bucket = kmalloc(LIST_HEAD.size);
        if (bucket === NULL) {
            pr_warn('buffer: failed to allocate hash table');
            return -ENOMEM;
        }
        list_head_init(bucket);
        hash_table.push(bucket);
    }

    buffer_cache_init = true;
    pr_info('buffer: buffer cache initialized (%d MB)', BUFFER_SIZE / (1024n * 1024n));

    return 0n;
}

/**
 * Hash function for (bdev, block) -> bucket index
 */
function hash_block(bdev, block) {
    // Simple hash combining bdev pointer and block number
    return (bdev + block * 37n) & HASH_MASK;
}

/**
 * Find buffer in cache
 */
function find_buffer(bdev, block) {
    const hash_idx = hash_block(bdev, block);
    const bucket = hash_table[Number(hash_idx)];

    const entries = list_iterate(bucket);
    for (const list_ptr of entries) {
        const bh = list_ptr - BUFFER_HEAD.b_hash;
        if (read_u64(bh + BUFFER_HEAD.b_bdev) === bdev &&
            read_u64(bh + BUFFER_HEAD.b_blocknr) === block) {
            return bh;
        }
    }

    return NULL;
}

/**
 * Allocate a new buffer from buffer area
 */
function alloc_buffer_data() {
    if (buffer_area_ptr + BLOCK_SIZE > buffer_area_end) {
        // Buffer area full - need to evict
        return NULL;
    }

    const data = buffer_area_ptr;
    buffer_area_ptr += BLOCK_SIZE;
    return data;
}

/**
 * Allocate a new buffer head
 */
function alloc_buffer_head(bdev, block) {
    // Allocate buffer head structure
    const bh = kmalloc(BUFFER_HEAD.size);
    if (bh === NULL) return NULL;

    // Allocate data buffer
    let data = alloc_buffer_data();
    if (data === NULL) {
        // Try to evict an unused buffer
        data = evict_buffer();
        if (data === NULL) {
            kfree(bh);
            return NULL;
        }
    }

    // Initialize buffer head
    memzero(bh, BUFFER_HEAD.size);
    write_u64(bh + BUFFER_HEAD.b_blocknr, block);
    write_u64(bh + BUFFER_HEAD.b_bdev, bdev);
    write_u64(bh + BUFFER_HEAD.b_data, data);
    write_u64(bh + BUFFER_HEAD.b_size, BLOCK_SIZE);
    write_u64(bh + BUFFER_HEAD.b_state, BH_New);
    write_u64(bh + BUFFER_HEAD.b_count, 1n);

    list_head_init(bh + BUFFER_HEAD.b_lru);
    list_head_init(bh + BUFFER_HEAD.b_hash);

    // Add to LRU list (most recently used at front)
    list_add(bh + BUFFER_HEAD.b_lru, lru_list);

    // Add to hash table
    const hash_idx = hash_block(bdev, block);
    list_add(bh + BUFFER_HEAD.b_hash, hash_table[Number(hash_idx)]);

    nr_buffers++;
    return bh;
}

/**
 * Evict a clean, unused buffer to free space
 */
function evict_buffer() {
    // Walk LRU list from tail (least recently used)
    const entries = list_iterate(lru_list);

    for (let i = entries.length - 1; i >= 0; i--) {
        const list_ptr = entries[i];
        const bh = list_ptr - BUFFER_HEAD.b_lru;

        const count = read_u64(bh + BUFFER_HEAD.b_count);
        const state = read_u64(bh + BUFFER_HEAD.b_state);

        // Only evict if not referenced and not dirty
        if (count === 0n && (state & BH_Dirty) === 0n) {
            const data = read_u64(bh + BUFFER_HEAD.b_data);

            // Remove from lists
            list_del(bh + BUFFER_HEAD.b_lru);
            list_del(bh + BUFFER_HEAD.b_hash);

            // Free buffer head (but return data pointer for reuse)
            kfree(bh);
            nr_buffers--;

            return data;
        }
    }

    return NULL;
}

/**
 * Get buffer for block (may read from disk)
 * Returns buffer head with refcount incremented
 */
export async function getblk(bdev, block) {
    if (!buffer_cache_init) buffer_init();

    // Check cache first
    let bh = find_buffer(bdev, block);

    if (bh !== NULL) {
        // Cache hit
        cache_hits++;
        pr_debug('buffer: cache hit block %d', block);

        // Increment refcount
        const count = read_u64(bh + BUFFER_HEAD.b_count);
        write_u64(bh + BUFFER_HEAD.b_count, count + 1n);

        // Move to front of LRU
        list_move(bh + BUFFER_HEAD.b_lru, lru_list);

        return bh;
    }

    // Cache miss - allocate new buffer
    cache_misses++;
    pr_debug('buffer: cache miss block %d', block);

    bh = alloc_buffer_head(bdev, block);
    if (bh === NULL) {
        pr_warn('buffer: out of buffers');
        return NULL;
    }

    return bh;
}

/**
 * Read block from disk into buffer
 */
export async function bread(bdev, block) {
    const bh = await getblk(bdev, block);
    if (bh === NULL) return NULL;

    const state = read_u64(bh + BUFFER_HEAD.b_state);

    // If already uptodate, return
    if (state & BH_Uptodate) {
        return bh;
    }

    // Read from disk
    const bio = bio_alloc();
    if (bio === NULL) {
        brelse(bh);
        return NULL;
    }

    const data = read_u64(bh + BUFFER_HEAD.b_data);
    bio_set_bdev(bio, bdev);
    bio_set_sector(bio, block_to_sector(block));
    bio_set_size(bio, BLOCK_SIZE);
    bio_set_buffer(bio, data);
    bio_set_flags(bio, BIO_READ);

    const err = await blk_submit_bio(bio);
    bio_free(bio);

    if (err !== 0n) {
        brelse(bh);
        return NULL;
    }

    // Mark as uptodate
    write_u64(bh + BUFFER_HEAD.b_state, (state | BH_Uptodate) & ~BH_New);

    return bh;
}

/**
 * Release buffer (decrement refcount)
 */
export function brelse(bh) {
    if (bh === NULL) return;

    const count = read_u64(bh + BUFFER_HEAD.b_count);
    if (count > 0n) {
        write_u64(bh + BUFFER_HEAD.b_count, count - 1n);
    }
}

/**
 * Mark buffer as dirty (also marks as uptodate since dirty data is valid)
 */
export function mark_buffer_dirty(bh) {
    if (bh === NULL) return;

    const state = read_u64(bh + BUFFER_HEAD.b_state);
    if ((state & BH_Dirty) === 0n) {
        // Set both Dirty and Uptodate - dirty data is by definition valid
        write_u64(bh + BUFFER_HEAD.b_state, state | BH_Dirty | BH_Uptodate);
        nr_dirty++;
    }
}

/**
 * Write dirty buffer to disk
 */
export async function bwrite(bh) {
    if (bh === NULL) return -1n;

    const state = read_u64(bh + BUFFER_HEAD.b_state);
    if ((state & BH_Dirty) === 0n) {
        return 0n;  // Not dirty, nothing to do
    }

    const bdev = read_u64(bh + BUFFER_HEAD.b_bdev);
    const block = read_u64(bh + BUFFER_HEAD.b_blocknr);
    const data = read_u64(bh + BUFFER_HEAD.b_data);

    const bio = bio_alloc();
    if (bio === NULL) return -ENOMEM;

    bio_set_bdev(bio, bdev);
    bio_set_sector(bio, block_to_sector(block));
    bio_set_size(bio, BLOCK_SIZE);
    bio_set_buffer(bio, data);
    bio_set_flags(bio, BIO_WRITE);

    const err = await blk_submit_bio(bio);
    bio_free(bio);

    if (err === 0n) {
        // Clear dirty flag
        write_u64(bh + BUFFER_HEAD.b_state, state & ~BH_Dirty);
        nr_dirty--;
    }

    return err;
}

/**
 * Sync all dirty buffers
 */
export async function sync_buffers(bdev) {
    const entries = list_iterate(lru_list);

    for (const list_ptr of entries) {
        const bh = list_ptr - BUFFER_HEAD.b_lru;
        const buf_bdev = read_u64(bh + BUFFER_HEAD.b_bdev);
        const state = read_u64(bh + BUFFER_HEAD.b_state);

        // Skip if not for this device (or sync all if bdev is NULL)
        if (bdev !== NULL && buf_bdev !== bdev) continue;

        // Write if dirty
        if (state & BH_Dirty) {
            await bwrite(bh);
        }
    }
}

/**
 * Get buffer data pointer
 */
export function bh_data(bh) {
    return read_u64(bh + BUFFER_HEAD.b_data);
}

/**
 * Get buffer block number
 */
export function bh_blocknr(bh) {
    return read_u64(bh + BUFFER_HEAD.b_blocknr);
}

/**
 * Get buffer statistics
 */
export function buffer_stats() {
    return {
        nr_buffers,
        nr_dirty,
        cache_hits,
        cache_misses,
        hit_ratio: cache_hits + cache_misses > 0n
            ? Number(cache_hits * 100n / (cache_hits + cache_misses))
            : 0,
        buffer_area_used: buffer_area_ptr - buffer_area_start,
        buffer_area_total: BUFFER_SIZE,
    };
}
