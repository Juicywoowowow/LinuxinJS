/**
 * LinuxJS - Heap Allocator
 * Simple first-fit free-list allocator for kernel heap
 *
 * Block header structure:
 * struct block_header {
 *     u64 size;        // offset 0: size of this block (including header)
 *     u64 flags;       // offset 8: flags (bit 0 = allocated)
 *     u64 next;        // offset 16: pointer to next free block
 *     u64 prev;        // offset 24: pointer to prev free block
 * };
 *
 * Total header: 32 bytes
 * Minimum allocation: 32 bytes (header only, for empty free block)
 */

import { NULL, u64 } from '@include/types.js';
import { HEAP_START, HEAP_SIZE } from '@include/const.js';
import { ENOMEM } from '@include/errno.js';
import { read_u64, write_u64, memset } from '@lib/mem.js';
import { align_up, max } from '@lib/math.js';

// Block header offsets
const BLOCK = {
    size: 0n,     // Total block size
    flags: 8n,    // Bit 0: allocated
    next: 16n,    // Next free block (only used when free)
    prev: 24n,    // Prev free block (only used when free)
};

const HEADER_SIZE = 32n;
const MIN_BLOCK_SIZE = HEADER_SIZE;
const ALIGNMENT = 16n;  // Align to 16 bytes

// Flag bits
const FLAG_ALLOCATED = 1n;

// Allocator state
let heap_start = NULL;
let heap_end = NULL;
let free_list = NULL;  // Head of free list
let initialized = false;

// Statistics
let total_allocated = 0n;
let total_free = 0n;
let alloc_count = 0n;
let free_count = 0n;

/**
 * Initialize the heap allocator
 */
export function alloc_init() {
    if (initialized) return;

    heap_start = HEAP_START;
    heap_end = HEAP_START + HEAP_SIZE;

    // Create one big free block
    write_u64(heap_start + BLOCK.size, HEAP_SIZE);
    write_u64(heap_start + BLOCK.flags, 0n);  // Not allocated
    write_u64(heap_start + BLOCK.next, NULL);
    write_u64(heap_start + BLOCK.prev, NULL);

    free_list = heap_start;
    total_free = HEAP_SIZE - HEADER_SIZE;
    initialized = true;
}

/**
 * Get block size
 */
function block_size(ptr) {
    return read_u64(ptr + BLOCK.size);
}

/**
 * Check if block is allocated
 */
function is_allocated(ptr) {
    return (read_u64(ptr + BLOCK.flags) & FLAG_ALLOCATED) !== 0n;
}

/**
 * Set block as allocated
 */
function set_allocated(ptr, allocated) {
    let flags = read_u64(ptr + BLOCK.flags);
    if (allocated) {
        flags |= FLAG_ALLOCATED;
    } else {
        flags &= ~FLAG_ALLOCATED;
    }
    write_u64(ptr + BLOCK.flags, flags);
}

/**
 * Get next free block
 */
function block_next(ptr) {
    return read_u64(ptr + BLOCK.next);
}

/**
 * Get prev free block
 */
function block_prev(ptr) {
    return read_u64(ptr + BLOCK.prev);
}

/**
 * Remove block from free list
 */
function remove_from_free_list(ptr) {
    const prev = block_prev(ptr);
    const next = block_next(ptr);

    if (prev !== NULL) {
        write_u64(prev + BLOCK.next, next);
    } else {
        free_list = next;
    }

    if (next !== NULL) {
        write_u64(next + BLOCK.prev, prev);
    }

    write_u64(ptr + BLOCK.next, NULL);
    write_u64(ptr + BLOCK.prev, NULL);
}

/**
 * Add block to free list (at front)
 */
function add_to_free_list(ptr) {
    write_u64(ptr + BLOCK.prev, NULL);
    write_u64(ptr + BLOCK.next, free_list);

    if (free_list !== NULL) {
        write_u64(free_list + BLOCK.prev, ptr);
    }

    free_list = ptr;
}

/**
 * Split block if it's big enough
 * Returns: true if split occurred
 */
function try_split_block(ptr, needed_size) {
    const current_size = block_size(ptr);
    const remaining = current_size - needed_size;

    // Only split if remaining is enough for a new block
    if (remaining >= MIN_BLOCK_SIZE + ALIGNMENT) {
        // Shrink current block
        write_u64(ptr + BLOCK.size, needed_size);

        // Create new free block after
        const new_block = ptr + needed_size;
        write_u64(new_block + BLOCK.size, remaining);
        write_u64(new_block + BLOCK.flags, 0n);
        add_to_free_list(new_block);

        return true;
    }

    return false;
}

/**
 * Try to merge with adjacent free blocks
 */
function try_merge(ptr) {
    const size = block_size(ptr);

    // Try merge with next block (if it's free and adjacent)
    const next_block = ptr + size;
    if (next_block < heap_end && !is_allocated(next_block)) {
        // Remove next from free list
        remove_from_free_list(next_block);

        // Expand current block
        const next_size = block_size(next_block);
        write_u64(ptr + BLOCK.size, size + next_size);
    }

    // Note: Merging with previous block would require more bookkeeping
    // For simplicity, we only merge forward
}

/**
 * Allocate memory from heap
 * Returns: pointer to usable memory (after header), or NULL on failure
 */
export function kmalloc(size) {
    if (!initialized) alloc_init();
    if (size === 0n) return NULL;

    // Align size and add header
    const aligned_size = align_up(size, ALIGNMENT);
    const total_size = max(aligned_size + HEADER_SIZE, MIN_BLOCK_SIZE);

    // First-fit search
    let block = free_list;
    while (block !== NULL) {
        const blk_size = block_size(block);

        if (blk_size >= total_size) {
            // Found a fit
            remove_from_free_list(block);

            // Try to split if much bigger
            try_split_block(block, total_size);

            // Mark as allocated
            set_allocated(block, true);

            // Update stats
            const actual_size = block_size(block);
            total_allocated += actual_size;
            total_free -= actual_size;
            alloc_count++;

            // Return pointer past header
            return block + HEADER_SIZE;
        }

        block = block_next(block);
    }

    // No free block found
    return NULL;
}

/**
 * Allocate zeroed memory
 */
export function kzalloc(size) {
    const ptr = kmalloc(size);
    if (ptr !== NULL) {
        memset(ptr, 0n, size);
    }
    return ptr;
}

/**
 * Allocate array of elements
 */
export function kcalloc(count, elem_size) {
    const size = count * elem_size;
    return kzalloc(size);
}

/**
 * Free allocated memory
 */
export function kfree(ptr) {
    if (ptr === NULL) return;
    if (!initialized) return;

    // Get block header
    const block = ptr - HEADER_SIZE;

    // Sanity checks
    if (block < heap_start || block >= heap_end) return;
    if (!is_allocated(block)) return;  // Double free

    // Get size before marking free
    const size = block_size(block);

    // Mark as free
    set_allocated(block, false);

    // Update stats
    total_allocated -= size;
    total_free += size;
    free_count++;

    // Add to free list
    add_to_free_list(block);

    // Try to merge with neighbors
    try_merge(block);
}

/**
 * Reallocate memory
 */
export function krealloc(ptr, new_size) {
    if (ptr === NULL) {
        return kmalloc(new_size);
    }

    if (new_size === 0n) {
        kfree(ptr);
        return NULL;
    }

    // Get current size
    const block = ptr - HEADER_SIZE;
    const current_size = block_size(block) - HEADER_SIZE;

    // If shrinking or same size, just return
    if (new_size <= current_size) {
        return ptr;
    }

    // Allocate new block
    const new_ptr = kmalloc(new_size);
    if (new_ptr === NULL) {
        return NULL;
    }

    // Copy old data (manual byte copy)
    const mem8 = new Uint8Array(
        // We need the RAM buffer here - this is a bit of a cheat
        // In a real implementation, we'd use memcpy
    );

    // Use memcpy
    const { memcpy } = require('@lib/mem.js');
    memcpy(new_ptr, ptr, current_size);

    // Free old block
    kfree(ptr);

    return new_ptr;
}

/**
 * Get allocation statistics
 */
export function alloc_stats() {
    return {
        heap_start,
        heap_end,
        heap_size: HEAP_SIZE,
        total_allocated,
        total_free,
        alloc_count,
        free_count,
        initialized,
    };
}

/**
 * Debug: dump free list
 */
export function dump_free_list() {
    const blocks = [];
    let block = free_list;

    while (block !== NULL) {
        blocks.push({
            addr: block,
            size: block_size(block),
        });
        block = block_next(block);
    }

    return blocks;
}
