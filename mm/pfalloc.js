/**
 * LinuxJS - Physical Frame Allocator
 *
 * Manages physical page frames in the USER_START region.
 * This is the lowest level of memory allocation - just raw 4KB pages.
 *
 * Physical memory layout:
 *   0x00000000 - 0x000FFFFF : Kernel (1MB)
 *   0x00100000 - 0x00FFFFFF : Heap (15MB) - managed by alloc.js
 *   0x01000000 - 0x01FFFFFF : Buffer cache (16MB)
 *   0x02000000 - 0x03FFFFFF : User pages (32MB) - managed HERE
 *
 * We have 8192 physical page frames (32MB / 4KB) for user space.
 */

import { NULL } from '@include/types.js';
import { USER_START, USER_SIZE, BLOCK_SIZE } from '@include/const.js';
import { ENOMEM } from '@include/errno.js';
import { pr_info, pr_debug, pr_warn } from '@kernel/printk.js';

// Page size (4KB)
export const PAGE_SIZE = BLOCK_SIZE;
export const PAGE_SHIFT = 12n;

// Physical frame configuration
const PHYS_START = USER_START;                        // 0x02000000
const PHYS_SIZE = USER_SIZE;                          // 32MB
const TOTAL_FRAMES = PHYS_SIZE / PAGE_SIZE;           // 8192 frames

// Frame bitmap - 1 bit per frame
// 8192 frames = 1024 bytes = 256 u32s
const BITMAP_SIZE = Number(TOTAL_FRAMES / 8n);
let frame_bitmap = null;  // Uint8Array

// Statistics
let free_frames = 0n;
let allocated_frames = 0n;
let initialized = false;

/**
 * Initialize the physical frame allocator
 */
export function pfalloc_init() {
    if (initialized) return;

    // Create bitmap (all frames start free = 0)
    frame_bitmap = new Uint8Array(BITMAP_SIZE);
    frame_bitmap.fill(0);

    free_frames = TOTAL_FRAMES;
    allocated_frames = 0n;
    initialized = true;

    pr_info('pfalloc: %d physical frames available (%dMB)',
        TOTAL_FRAMES, PHYS_SIZE / (1024n * 1024n));
}

/**
 * Get frame number from physical address
 */
function addr_to_frame(paddr) {
    return (paddr - PHYS_START) >> PAGE_SHIFT;
}

/**
 * Get physical address from frame number
 */
function frame_to_addr(frame) {
    return PHYS_START + (frame << PAGE_SHIFT);
}

/**
 * Check if frame is allocated
 */
function is_frame_allocated(frame) {
    const byte_idx = Number(frame >> 3n);
    const bit_idx = Number(frame & 7n);
    return (frame_bitmap[byte_idx] & (1 << bit_idx)) !== 0;
}

/**
 * Mark frame as allocated
 */
function set_frame_allocated(frame) {
    const byte_idx = Number(frame >> 3n);
    const bit_idx = Number(frame & 7n);
    frame_bitmap[byte_idx] |= (1 << bit_idx);
}

/**
 * Mark frame as free
 */
function set_frame_free(frame) {
    const byte_idx = Number(frame >> 3n);
    const bit_idx = Number(frame & 7n);
    frame_bitmap[byte_idx] &= ~(1 << bit_idx);
}

/**
 * Allocate a single physical page frame
 * Returns: physical address or NULL on failure
 */
export function alloc_frame() {
    if (!initialized) pfalloc_init();

    if (free_frames === 0n) {
        pr_warn('pfalloc: out of physical frames!');
        return NULL;
    }

    // Linear scan for free frame (simple but O(n))
    for (let frame = 0n; frame < TOTAL_FRAMES; frame++) {
        if (!is_frame_allocated(frame)) {
            set_frame_allocated(frame);
            free_frames--;
            allocated_frames++;

            const paddr = frame_to_addr(frame);
            pr_debug('pfalloc: allocated frame %d at 0x%08x', frame, paddr);
            return paddr;
        }
    }

    return NULL;
}

/**
 * Allocate multiple contiguous physical frames
 * Returns: starting physical address or NULL
 */
export function alloc_frames(count) {
    if (!initialized) pfalloc_init();
    if (count === 0n) return NULL;
    if (count === 1n) return alloc_frame();

    if (free_frames < count) {
        return NULL;
    }

    // Find contiguous run of free frames
    let run_start = 0n;
    let run_length = 0n;

    for (let frame = 0n; frame < TOTAL_FRAMES; frame++) {
        if (!is_frame_allocated(frame)) {
            if (run_length === 0n) {
                run_start = frame;
            }
            run_length++;

            if (run_length === count) {
                // Found enough contiguous frames
                for (let i = 0n; i < count; i++) {
                    set_frame_allocated(run_start + i);
                }
                free_frames -= count;
                allocated_frames += count;

                const paddr = frame_to_addr(run_start);
                pr_debug('pfalloc: allocated %d frames at 0x%08x', count, paddr);
                return paddr;
            }
        } else {
            run_length = 0n;
        }
    }

    pr_warn('pfalloc: cannot find %d contiguous frames', count);
    return NULL;
}

/**
 * Free a single physical page frame
 */
export function free_frame(paddr) {
    if (!initialized) return;
    if (paddr === NULL) return;

    // Validate address is in our range
    if (paddr < PHYS_START || paddr >= PHYS_START + PHYS_SIZE) {
        pr_warn('pfalloc: free_frame invalid address 0x%08x', paddr);
        return;
    }

    const frame = addr_to_frame(paddr);

    if (!is_frame_allocated(frame)) {
        pr_warn('pfalloc: double free of frame %d', frame);
        return;
    }

    set_frame_free(frame);
    free_frames++;
    allocated_frames--;

    pr_debug('pfalloc: freed frame %d at 0x%08x', frame, paddr);
}

/**
 * Free multiple contiguous frames
 */
export function free_frame_range(paddr, count) {
    for (let i = 0n; i < count; i++) {
        free_frame(paddr + i * PAGE_SIZE);
    }
}

/**
 * Zero out a physical frame
 */
export function zero_frame(paddr) {
    if (paddr === NULL) return;

    // Import mem functions
    const { memzero } = require('@lib/mem.js');
    memzero(paddr, PAGE_SIZE);
}

/**
 * Allocate a zeroed frame
 */
export function alloc_frame_zero() {
    const paddr = alloc_frame();
    if (paddr !== NULL) {
        zero_frame(paddr);
    }
    return paddr;
}

/**
 * Get allocator statistics
 */
export function pfalloc_stats() {
    return {
        total_frames: TOTAL_FRAMES,
        free_frames,
        allocated_frames,
        phys_start: PHYS_START,
        phys_size: PHYS_SIZE,
    };
}

/**
 * Check if address is a valid physical user address
 */
export function is_valid_phys_addr(paddr) {
    return paddr >= PHYS_START && paddr < PHYS_START + PHYS_SIZE;
}
