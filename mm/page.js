/**
 * LinuxJS - Page Management
 * Page-level definitions and utilities
 * (Flat memory model - simplified paging)
 */

import { NULL, u64 } from '@include/types.js';
import { BLOCK_SIZE, BLOCK_SHIFT, RAM_SIZE } from '@include/const.js';
import { align_up, align_down, div_round_up } from '@lib/math.js';

// Page constants (same as block size for simplicity)
export const PAGE_SIZE = BLOCK_SIZE;         // 4KB
export const PAGE_SHIFT = BLOCK_SHIFT;       // 12
export const PAGE_MASK = ~(PAGE_SIZE - 1n);  // 0xFFFFFFFFFFFFF000

// Total pages in system
export const NR_PAGES = RAM_SIZE / PAGE_SIZE; // 16384 pages (64MB / 4KB)

/**
 * Page frame number from address
 */
export function addr_to_pfn(addr) {
    return addr >> PAGE_SHIFT;
}

/**
 * Address from page frame number
 */
export function pfn_to_addr(pfn) {
    return pfn << PAGE_SHIFT;
}

/**
 * Page-align address (round down)
 */
export function page_align_down(addr) {
    return addr & PAGE_MASK;
}

/**
 * Page-align address (round up)
 */
export function page_align_up(addr) {
    return align_up(addr, PAGE_SIZE);
}

/**
 * Check if address is page-aligned
 */
export function is_page_aligned(addr) {
    return (addr & (PAGE_SIZE - 1n)) === 0n;
}

/**
 * Get offset within page
 */
export function page_offset(addr) {
    return addr & (PAGE_SIZE - 1n);
}

/**
 * Number of pages needed for size
 */
export function size_to_pages(size) {
    return div_round_up(size, PAGE_SIZE);
}

/**
 * Convert pages to bytes
 */
export function pages_to_size(pages) {
    return pages * PAGE_SIZE;
}

// Page flags (for future use with page descriptors)
export const PG_locked    = 1n << 0n;   // Page is locked
export const PG_dirty     = 1n << 1n;   // Page has been modified
export const PG_referenced = 1n << 2n;  // Page has been accessed
export const PG_uptodate  = 1n << 3n;   // Page data is valid
export const PG_reserved  = 1n << 4n;   // Page is reserved (kernel)
export const PG_slab      = 1n << 5n;   // Page is used by slab allocator
export const PG_writeback = 1n << 6n;   // Page is being written to disk

/**
 * Page descriptor structure (for future page tracking)
 *
 * struct page {
 *     u64 flags;       // offset 0
 *     u64 refcount;    // offset 8
 *     u64 mapping;     // offset 16 (ptr to address_space)
 *     u64 index;       // offset 24 (offset within mapping)
 *     list_head lru;   // offset 32 (for page lists)
 * };
 *
 * Total: 48 bytes
 */
export const PAGE_STRUCT = {
    size: 48n,
    flags: 0n,
    refcount: 8n,
    mapping: 16n,
    index: 24n,
    lru: 32n,       // list_head (16 bytes)
};
