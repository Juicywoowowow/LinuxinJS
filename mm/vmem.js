/**
 * LinuxJS - Virtual Memory System
 *
 * Each process gets its own virtual address space:
 *   - Virtual addresses: 0x00000000 - 0xFFFFFFFF (4GB address space)
 *   - These are translated to physical addresses in our 64MB RAM
 *   - Page tables map virtual pages → physical pages
 *
 * Virtual Address Layout (per process):
 *   0x00001000 - 0x00400000 : Code segment (.text)     - 4MB
 *   0x00400000 - 0x00800000 : Data segment (.data)     - 4MB
 *   0x00800000 - 0x10000000 : Heap (grows up)          - ~247MB
 *   0xBFFF0000 - 0xC0000000 : Stack (grows down)       - 64KB
 *
 * The kernel doesn't live in virtual space - it's always at physical
 * addresses. Only user programs use virtual memory.
 *
 * Key concepts:
 *   - mm_struct: per-process memory descriptor
 *   - Page table: maps virtual page number → physical frame number
 *   - VMA (vm_area_struct): describes a contiguous virtual memory region
 */

import { NULL } from '@include/types.js';
import { ENOMEM, EINVAL, EFAULT } from '@include/errno.js';
import { pr_info, pr_debug, pr_warn, pr_err } from '@kernel/printk.js';
import {
    alloc_frame, alloc_frame_zero, free_frame,
    PAGE_SIZE, PAGE_SHIFT, is_valid_phys_addr
} from './pfalloc.js';
import {
    read_u8, read_u16, read_u32, read_u64,
    write_u8, write_u16, write_u32, write_u64,
    memcpy, memzero
} from '@lib/mem.js';

// ============================================================
// Virtual Address Space Constants
// ============================================================

// Virtual address space is 4GB (32-bit)
export const VIRT_ADDR_BITS = 32n;
export const VIRT_ADDR_SPACE = 1n << VIRT_ADDR_BITS;  // 4GB
export const VIRT_PAGE_MASK = ~(PAGE_SIZE - 1n);

// Virtual memory layout
export const VIRT_NULL_PAGE  = 0x00000000n;           // NULL page (unmapped)
export const VIRT_CODE_START = 0x00001000n;           // Code starts at 4KB
export const VIRT_CODE_END   = 0x00400000n;           // Code ends at 4MB
export const VIRT_DATA_START = 0x00400000n;           // Data at 4MB
export const VIRT_DATA_END   = 0x00800000n;           // Data ends at 8MB
export const VIRT_HEAP_START = 0x00800000n;           // Heap starts at 8MB
export const VIRT_HEAP_END   = 0x10000000n;           // Heap max at 256MB
export const VIRT_STACK_TOP  = 0xC0000000n;           // Stack top at 3GB
export const VIRT_STACK_SIZE = 0x00010000n;           // 64KB stack

// Page table entry flags
export const PTE_PRESENT  = 1n << 0n;    // Page is present/mapped
export const PTE_WRITE    = 1n << 1n;    // Page is writable
export const PTE_USER     = 1n << 2n;    // Page is user-accessible
export const PTE_DIRTY    = 1n << 6n;    // Page has been written
export const PTE_ACCESSED = 1n << 5n;    // Page has been accessed

// VMA permission flags
export const VM_READ    = 1n << 0n;
export const VM_WRITE   = 1n << 1n;
export const VM_EXEC    = 1n << 2n;
export const VM_SHARED  = 1n << 3n;
export const VM_GROWSUP = 1n << 4n;      // Heap grows up
export const VM_GROWSDOWN = 1n << 5n;    // Stack grows down

// ============================================================
// Memory Management Structures (JavaScript objects, not raw memory)
// ============================================================

/**
 * mm_struct - Process memory descriptor
 *
 * Each process has one of these describing its entire virtual address space.
 */
class MMStruct {
    constructor() {
        this.page_table = new Map();  // virt_pfn -> { phys: paddr, flags: flags }
        this.vma_list = [];           // Array of VMAStruct
        this.brk = VIRT_HEAP_START;   // Current heap break
        this.stack_top = VIRT_STACK_TOP;
        this.total_vm = 0n;           // Total pages mapped
        this.rss = 0n;                // Resident set size (physical pages)
        this.refcount = 1n;           // Reference count for sharing
    }
}

/**
 * vm_area_struct - Virtual Memory Area
 *
 * Describes a contiguous region of virtual memory.
 */
class VMAStruct {
    constructor(start, end, flags, name = '') {
        this.vm_start = start;        // Start virtual address
        this.vm_end = end;            // End virtual address
        this.vm_flags = flags;        // VM_READ, VM_WRITE, VM_EXEC, etc.
        this.vm_name = name;          // For debugging: "heap", "stack", "code", etc.
    }

    size() {
        return this.vm_end - this.vm_start;
    }

    contains(addr) {
        return addr >= this.vm_start && addr < this.vm_end;
    }
}

// Active memory descriptors (pid -> MMStruct)
const mm_table = new Map();

// ============================================================
// Memory Descriptor Management
// ============================================================

/**
 * Create a new memory descriptor for a process
 */
export function mm_create(pid) {
    if (mm_table.has(pid)) {
        pr_warn('vmem: mm already exists for pid %d', pid);
        return mm_table.get(pid);
    }

    const mm = new MMStruct();

    // Create default VMAs
    // Stack
    const stack_start = VIRT_STACK_TOP - VIRT_STACK_SIZE;
    mm.vma_list.push(new VMAStruct(
        stack_start, VIRT_STACK_TOP,
        VM_READ | VM_WRITE | VM_GROWSDOWN,
        'stack'
    ));

    // Heap (starts empty, grows with brk)
    mm.vma_list.push(new VMAStruct(
        VIRT_HEAP_START, VIRT_HEAP_START,
        VM_READ | VM_WRITE | VM_GROWSUP,
        'heap'
    ));

    mm_table.set(pid, mm);
    pr_debug('vmem: created mm for pid %d', pid);

    return mm;
}

/**
 * Get memory descriptor for a process
 */
export function mm_get(pid) {
    return mm_table.get(pid) || null;
}

/**
 * Destroy memory descriptor and free all pages
 */
export function mm_destroy(pid) {
    const mm = mm_table.get(pid);
    if (!mm) return;

    // Free all physical pages
    for (const [vpfn, entry] of mm.page_table) {
        if (entry.phys !== NULL) {
            free_frame(entry.phys);
        }
    }

    mm.page_table.clear();
    mm.vma_list = [];
    mm_table.delete(pid);

    pr_debug('vmem: destroyed mm for pid %d', pid);
}

/**
 * Fork/copy memory descriptor (for fork())
 * Creates a new mm with copies of all pages (copy-on-write would be better)
 */
export function mm_copy(src_pid, dst_pid) {
    const src_mm = mm_table.get(src_pid);
    if (!src_mm) return null;

    const dst_mm = new MMStruct();

    // Copy page table with new physical pages
    for (const [vpfn, entry] of src_mm.page_table) {
        // Allocate new physical frame
        const new_paddr = alloc_frame_zero();
        if (new_paddr === NULL) {
            // Out of memory - cleanup and fail
            for (const [v, e] of dst_mm.page_table) {
                free_frame(e.phys);
            }
            return null;
        }

        // Copy content from source page
        memcpy(new_paddr, entry.phys, PAGE_SIZE);

        // Add to new page table
        dst_mm.page_table.set(vpfn, {
            phys: new_paddr,
            flags: entry.flags
        });
    }

    // Copy VMAs
    for (const vma of src_mm.vma_list) {
        dst_mm.vma_list.push(new VMAStruct(
            vma.vm_start, vma.vm_end, vma.vm_flags, vma.vm_name
        ));
    }

    // Copy other fields
    dst_mm.brk = src_mm.brk;
    dst_mm.stack_top = src_mm.stack_top;
    dst_mm.total_vm = src_mm.total_vm;
    dst_mm.rss = BigInt(dst_mm.page_table.size);

    mm_table.set(dst_pid, dst_mm);
    pr_debug('vmem: copied mm from pid %d to pid %d', src_pid, dst_pid);

    return dst_mm;
}

// ============================================================
// Page Table Operations
// ============================================================

/**
 * Get virtual page number from virtual address
 */
export function vaddr_to_vpfn(vaddr) {
    return vaddr >> PAGE_SHIFT;
}

/**
 * Get virtual address from virtual page number
 */
export function vpfn_to_vaddr(vpfn) {
    return vpfn << PAGE_SHIFT;
}

/**
 * Get offset within page
 */
export function page_offset(addr) {
    return addr & (PAGE_SIZE - 1n);
}

/**
 * Map a virtual page to a physical frame
 */
export function vm_map_page(pid, vaddr, paddr, flags = PTE_PRESENT | PTE_USER) {
    const mm = mm_table.get(pid);
    if (!mm) return -EINVAL;

    const vpfn = vaddr_to_vpfn(vaddr);

    // Check if already mapped
    if (mm.page_table.has(vpfn)) {
        pr_warn('vmem: page 0x%08x already mapped for pid %d', vaddr, pid);
        return -EINVAL;
    }

    mm.page_table.set(vpfn, { phys: paddr, flags });
    mm.total_vm++;
    if (paddr !== NULL) mm.rss++;

    pr_debug('vmem: mapped vaddr 0x%08x -> paddr 0x%08x (pid %d)',
        vaddr, paddr, pid);

    return 0n;
}

/**
 * Unmap a virtual page
 */
export function vm_unmap_page(pid, vaddr, free_phys = true) {
    const mm = mm_table.get(pid);
    if (!mm) return -EINVAL;

    const vpfn = vaddr_to_vpfn(vaddr);
    const entry = mm.page_table.get(vpfn);

    if (!entry) {
        return -EINVAL;
    }

    if (free_phys && entry.phys !== NULL) {
        free_frame(entry.phys);
        mm.rss--;
    }

    mm.page_table.delete(vpfn);
    mm.total_vm--;

    pr_debug('vmem: unmapped vaddr 0x%08x (pid %d)', vaddr, pid);

    return 0n;
}

/**
 * Translate virtual address to physical address
 * Returns NULL if not mapped
 */
export function vm_translate(pid, vaddr) {
    const mm = mm_table.get(pid);
    if (!mm) return NULL;

    const vpfn = vaddr_to_vpfn(vaddr);
    const entry = mm.page_table.get(vpfn);

    if (!entry || !(entry.flags & PTE_PRESENT)) {
        return NULL;
    }

    // Physical address = physical frame + offset within page
    return entry.phys + page_offset(vaddr);
}

/**
 * Check if virtual address is mapped
 */
export function vm_is_mapped(pid, vaddr) {
    return vm_translate(pid, vaddr) !== NULL;
}

/**
 * Allocate and map a new page at virtual address
 */
export function vm_alloc_page(pid, vaddr, flags = PTE_PRESENT | PTE_USER | PTE_WRITE) {
    const paddr = alloc_frame_zero();
    if (paddr === NULL) {
        return -ENOMEM;
    }

    const result = vm_map_page(pid, vaddr, paddr, flags);
    if (result < 0n) {
        free_frame(paddr);
        return result;
    }

    return 0n;
}

/**
 * Allocate multiple contiguous virtual pages
 */
export function vm_alloc_pages(pid, vaddr, count, flags = PTE_PRESENT | PTE_USER | PTE_WRITE) {
    for (let i = 0n; i < count; i++) {
        const addr = vaddr + i * PAGE_SIZE;
        const result = vm_alloc_page(pid, addr, flags);
        if (result < 0n) {
            // Cleanup on failure
            for (let j = 0n; j < i; j++) {
                vm_unmap_page(pid, vaddr + j * PAGE_SIZE, true);
            }
            return result;
        }
    }
    return 0n;
}

// ============================================================
// VMA Management
// ============================================================

/**
 * Find VMA containing address
 */
export function vm_find_vma(pid, vaddr) {
    const mm = mm_table.get(pid);
    if (!mm) return null;

    for (const vma of mm.vma_list) {
        if (vma.contains(vaddr)) {
            return vma;
        }
    }
    return null;
}

/**
 * Add a new VMA
 */
export function vm_add_vma(pid, start, end, flags, name = '') {
    const mm = mm_table.get(pid);
    if (!mm) return -EINVAL;

    // Check for overlap with existing VMAs
    for (const vma of mm.vma_list) {
        if (start < vma.vm_end && end > vma.vm_start) {
            pr_warn('vmem: VMA overlap detected');
            return -EINVAL;
        }
    }

    mm.vma_list.push(new VMAStruct(start, end, flags, name));
    return 0n;
}

/**
 * Expand heap (sbrk/brk)
 */
export function vm_brk(pid, new_brk) {
    const mm = mm_table.get(pid);
    if (!mm) return -EINVAL;

    if (new_brk < VIRT_HEAP_START || new_brk > VIRT_HEAP_END) {
        return -EINVAL;
    }

    const old_brk = mm.brk;

    if (new_brk > old_brk) {
        // Growing heap - allocate new pages
        const old_page = (old_brk + PAGE_SIZE - 1n) >> PAGE_SHIFT;
        const new_page = (new_brk + PAGE_SIZE - 1n) >> PAGE_SHIFT;

        for (let vpfn = old_page; vpfn < new_page; vpfn++) {
            const vaddr = vpfn << PAGE_SHIFT;
            if (!mm.page_table.has(vpfn)) {
                const result = vm_alloc_page(pid, vaddr, PTE_PRESENT | PTE_USER | PTE_WRITE);
                if (result < 0n) {
                    mm.brk = vpfn << PAGE_SHIFT;  // Partial allocation
                    return result;
                }
            }
        }
    } else if (new_brk < old_brk) {
        // Shrinking heap - free pages
        const old_page = (old_brk + PAGE_SIZE - 1n) >> PAGE_SHIFT;
        const new_page = (new_brk + PAGE_SIZE - 1n) >> PAGE_SHIFT;

        for (let vpfn = new_page; vpfn < old_page; vpfn++) {
            const vaddr = vpfn << PAGE_SHIFT;
            vm_unmap_page(pid, vaddr, true);
        }
    }

    mm.brk = new_brk;

    // Update heap VMA
    const heap_vma = mm.vma_list.find(v => v.vm_name === 'heap');
    if (heap_vma) {
        heap_vma.vm_end = new_brk;
    }

    pr_debug('vmem: brk changed from 0x%08x to 0x%08x (pid %d)', old_brk, new_brk, pid);

    return old_brk;
}

// ============================================================
// Memory Access Through Virtual Addresses
// ============================================================

/**
 * Read from virtual address (with translation)
 */
export function vm_read_u8(pid, vaddr) {
    const paddr = vm_translate(pid, vaddr);
    if (paddr === NULL) return -EFAULT;
    return read_u8(paddr);
}

export function vm_read_u16(pid, vaddr) {
    const paddr = vm_translate(pid, vaddr);
    if (paddr === NULL) return -EFAULT;
    return read_u16(paddr);
}

export function vm_read_u32(pid, vaddr) {
    const paddr = vm_translate(pid, vaddr);
    if (paddr === NULL) return -EFAULT;
    return read_u32(paddr);
}

export function vm_read_u64(pid, vaddr) {
    const paddr = vm_translate(pid, vaddr);
    if (paddr === NULL) return -EFAULT;
    return read_u64(paddr);
}

/**
 * Write to virtual address (with translation)
 */
export function vm_write_u8(pid, vaddr, val) {
    const paddr = vm_translate(pid, vaddr);
    if (paddr === NULL) return -EFAULT;
    write_u8(paddr, val);
    return 0n;
}

export function vm_write_u16(pid, vaddr, val) {
    const paddr = vm_translate(pid, vaddr);
    if (paddr === NULL) return -EFAULT;
    write_u16(paddr, val);
    return 0n;
}

export function vm_write_u32(pid, vaddr, val) {
    const paddr = vm_translate(pid, vaddr);
    if (paddr === NULL) return -EFAULT;
    write_u32(paddr, val);
    return 0n;
}

export function vm_write_u64(pid, vaddr, val) {
    const paddr = vm_translate(pid, vaddr);
    if (paddr === NULL) return -EFAULT;
    write_u64(paddr, val);
    return 0n;
}

/**
 * Copy data to virtual memory
 */
export function vm_copy_to(pid, vaddr, src_phys, size) {
    let remaining = size;
    let vptr = vaddr;
    let sptr = src_phys;

    while (remaining > 0n) {
        const paddr = vm_translate(pid, vptr);
        if (paddr === NULL) return -EFAULT;

        // How much can we copy in this page?
        const offset = page_offset(vptr);
        const chunk = remaining < (PAGE_SIZE - offset) ? remaining : (PAGE_SIZE - offset);

        memcpy(paddr, sptr, chunk);

        vptr += chunk;
        sptr += chunk;
        remaining -= chunk;
    }

    return size;
}

/**
 * Copy data from virtual memory
 */
export function vm_copy_from(pid, dst_phys, vaddr, size) {
    let remaining = size;
    let vptr = vaddr;
    let dptr = dst_phys;

    while (remaining > 0n) {
        const paddr = vm_translate(pid, vptr);
        if (paddr === NULL) return -EFAULT;

        const offset = page_offset(vptr);
        const chunk = remaining < (PAGE_SIZE - offset) ? remaining : (PAGE_SIZE - offset);

        memcpy(dptr, paddr, chunk);

        vptr += chunk;
        dptr += chunk;
        remaining -= chunk;
    }

    return size;
}

/**
 * Zero virtual memory region
 */
export function vm_zero(pid, vaddr, size) {
    let remaining = size;
    let vptr = vaddr;

    while (remaining > 0n) {
        const paddr = vm_translate(pid, vptr);
        if (paddr === NULL) return -EFAULT;

        const offset = page_offset(vptr);
        const chunk = remaining < (PAGE_SIZE - offset) ? remaining : (PAGE_SIZE - offset);

        memzero(paddr, chunk);

        vptr += chunk;
        remaining -= chunk;
    }

    return 0n;
}

// ============================================================
// Page Fault Handling
// ============================================================

/**
 * Handle page fault - allocate page on demand
 */
export function vm_page_fault(pid, vaddr, write = false) {
    const mm = mm_table.get(pid);
    if (!mm) {
        pr_err('vmem: page fault for unknown pid %d', pid);
        return -EFAULT;
    }

    const vpfn = vaddr_to_vpfn(vaddr);

    // Check if within a VMA
    const vma = vm_find_vma(pid, vaddr);
    if (!vma) {
        pr_err('vmem: SEGFAULT - address 0x%08x not in any VMA (pid %d)', vaddr, pid);
        return -EFAULT;  // Segmentation fault!
    }

    // Check permissions
    if (write && !(vma.vm_flags & VM_WRITE)) {
        pr_err('vmem: SEGFAULT - write to read-only page 0x%08x (pid %d)', vaddr, pid);
        return -EFAULT;
    }

    // Allocate physical page and map it
    let flags = PTE_PRESENT | PTE_USER;
    if (vma.vm_flags & VM_WRITE) flags |= PTE_WRITE;

    const result = vm_alloc_page(pid, vpfn << PAGE_SHIFT, flags);
    if (result < 0n) {
        pr_err('vmem: out of memory during page fault (pid %d)', pid);
        return -ENOMEM;
    }

    pr_debug('vmem: handled page fault at 0x%08x (pid %d)', vaddr, pid);
    return 0n;
}

// ============================================================
// Statistics and Debugging
// ============================================================

/**
 * Get memory statistics for a process
 */
export function vm_stats(pid) {
    const mm = mm_table.get(pid);
    if (!mm) return null;

    return {
        total_vm: mm.total_vm,
        rss: mm.rss,
        brk: mm.brk,
        vma_count: mm.vma_list.length,
        page_table_size: mm.page_table.size,
    };
}

/**
 * Dump page table (for debugging)
 */
export function vm_dump_page_table(pid) {
    const mm = mm_table.get(pid);
    if (!mm) return [];

    const entries = [];
    for (const [vpfn, entry] of mm.page_table) {
        entries.push({
            vaddr: vpfn << PAGE_SHIFT,
            paddr: entry.phys,
            flags: entry.flags,
        });
    }
    return entries.sort((a, b) => Number(a.vaddr - b.vaddr));
}

/**
 * Dump VMAs (for debugging)
 */
export function vm_dump_vmas(pid) {
    const mm = mm_table.get(pid);
    if (!mm) return [];

    return mm.vma_list.map(vma => ({
        start: vma.vm_start,
        end: vma.vm_end,
        size: vma.size(),
        flags: vma.vm_flags,
        name: vma.vm_name,
    }));
}
