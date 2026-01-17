/**
 * LinuxJS - Memory Subsystem
 * Initializes the 64MB RAM ArrayBuffer
 */

import { RAM_SIZE, KERNEL_START, HEAP_START, BUFFER_START, USER_START, RAM_END } from '@include/const.js';
import { mem_init } from '@lib/mem.js';

// The RAM - global ArrayBuffer
let ram = null;

// Memory initialized flag
let initialized = false;

/**
 * Initialize system memory
 */
export function memory_init() {
    if (initialized) return;

    // Allocate 64MB RAM
    ram = new ArrayBuffer(Number(RAM_SIZE));

    // Initialize memory library with buffer
    mem_init(ram);

    initialized = true;
}

/**
 * Get RAM buffer reference
 */
export function get_ram() {
    return ram;
}

/**
 * Check if memory is initialized
 */
export function memory_is_init() {
    return initialized;
}

/**
 * Get memory statistics
 */
export function memory_stats() {
    return {
        total: RAM_SIZE,
        kernel_start: KERNEL_START,
        heap_start: HEAP_START,
        buffer_start: BUFFER_START,
        user_start: USER_START,
        ram_end: RAM_END,
    };
}

/**
 * Memory region check functions
 */
export function is_kernel_addr(ptr) {
    return ptr >= KERNEL_START && ptr < HEAP_START;
}

export function is_heap_addr(ptr) {
    return ptr >= HEAP_START && ptr < BUFFER_START;
}

export function is_buffer_addr(ptr) {
    return ptr >= BUFFER_START && ptr < USER_START;
}

export function is_user_addr(ptr) {
    return ptr >= USER_START && ptr < RAM_END;
}

export function is_valid_addr(ptr) {
    return ptr >= KERNEL_START && ptr < RAM_END;
}
