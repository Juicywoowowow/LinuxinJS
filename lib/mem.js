/**
 * LinuxJS - Memory Access Library
 * Low-level memory read/write operations
 * All addresses are BigInt, all values are BigInt
 */

import { NULL } from '@include/types.js';
import { RAM_SIZE } from '@include/const.js';

// RAM storage - initialized by mm/memory.js
let ram = null;      // ArrayBuffer
let mem8 = null;     // Uint8Array view

/**
 * Initialize memory system with ArrayBuffer
 */
export function mem_init(buffer) {
    ram = buffer;
    mem8 = new Uint8Array(ram);
}

/**
 * Get raw ArrayBuffer reference
 */
export function mem_get_buffer() {
    return ram;
}

/**
 * Get Uint8Array view
 */
export function mem_get_view() {
    return mem8;
}

// ===========================================
// Read Operations (Little Endian)
// ===========================================

/**
 * Read unsigned 8-bit value
 */
export function read_u8(ptr) {
    if (ptr === NULL) return 0n;
    return BigInt(mem8[Number(ptr)]);
}

/**
 * Read unsigned 16-bit value (little endian)
 */
export function read_u16(ptr) {
    if (ptr === NULL) return 0n;
    const p = Number(ptr);
    return BigInt(mem8[p]) |
           (BigInt(mem8[p + 1]) << 8n);
}

/**
 * Read unsigned 32-bit value (little endian)
 */
export function read_u32(ptr) {
    if (ptr === NULL) return 0n;
    const p = Number(ptr);
    return BigInt(mem8[p]) |
           (BigInt(mem8[p + 1]) << 8n) |
           (BigInt(mem8[p + 2]) << 16n) |
           (BigInt(mem8[p + 3]) << 24n);
}

/**
 * Read unsigned 64-bit value (little endian)
 */
export function read_u64(ptr) {
    if (ptr === NULL) return 0n;
    const p = Number(ptr);
    return BigInt(mem8[p]) |
           (BigInt(mem8[p + 1]) << 8n) |
           (BigInt(mem8[p + 2]) << 16n) |
           (BigInt(mem8[p + 3]) << 24n) |
           (BigInt(mem8[p + 4]) << 32n) |
           (BigInt(mem8[p + 5]) << 40n) |
           (BigInt(mem8[p + 6]) << 48n) |
           (BigInt(mem8[p + 7]) << 56n);
}

/**
 * Read signed 8-bit value
 */
export function read_i8(ptr) {
    const val = read_u8(ptr);
    return val > 127n ? val - 256n : val;
}

/**
 * Read signed 16-bit value
 */
export function read_i16(ptr) {
    const val = read_u16(ptr);
    return val > 32767n ? val - 65536n : val;
}

/**
 * Read signed 32-bit value
 */
export function read_i32(ptr) {
    const val = read_u32(ptr);
    return val > 2147483647n ? val - 4294967296n : val;
}

/**
 * Read signed 64-bit value
 */
export function read_i64(ptr) {
    const val = read_u64(ptr);
    return val > 0x7FFFFFFFFFFFFFFFn ? val - 0x10000000000000000n : val;
}

/**
 * Read pointer (64-bit address)
 */
export function read_ptr(ptr) {
    return read_u64(ptr);
}

// ===========================================
// Write Operations (Little Endian)
// ===========================================

/**
 * Write unsigned 8-bit value
 */
export function write_u8(ptr, val) {
    if (ptr === NULL) return;
    mem8[Number(ptr)] = Number(val & 0xFFn);
}

/**
 * Write unsigned 16-bit value (little endian)
 */
export function write_u16(ptr, val) {
    if (ptr === NULL) return;
    const p = Number(ptr);
    mem8[p]     = Number(val & 0xFFn);
    mem8[p + 1] = Number((val >> 8n) & 0xFFn);
}

/**
 * Write unsigned 32-bit value (little endian)
 */
export function write_u32(ptr, val) {
    if (ptr === NULL) return;
    const p = Number(ptr);
    mem8[p]     = Number(val & 0xFFn);
    mem8[p + 1] = Number((val >> 8n) & 0xFFn);
    mem8[p + 2] = Number((val >> 16n) & 0xFFn);
    mem8[p + 3] = Number((val >> 24n) & 0xFFn);
}

/**
 * Write unsigned 64-bit value (little endian)
 */
export function write_u64(ptr, val) {
    if (ptr === NULL) return;
    const p = Number(ptr);
    mem8[p]     = Number(val & 0xFFn);
    mem8[p + 1] = Number((val >> 8n) & 0xFFn);
    mem8[p + 2] = Number((val >> 16n) & 0xFFn);
    mem8[p + 3] = Number((val >> 24n) & 0xFFn);
    mem8[p + 4] = Number((val >> 32n) & 0xFFn);
    mem8[p + 5] = Number((val >> 40n) & 0xFFn);
    mem8[p + 6] = Number((val >> 48n) & 0xFFn);
    mem8[p + 7] = Number((val >> 56n) & 0xFFn);
}

/**
 * Write signed values (same as unsigned at bit level)
 */
export const write_i8  = write_u8;
export const write_i16 = write_u16;
export const write_i32 = write_u32;
export const write_i64 = write_u64;

/**
 * Write pointer (64-bit address)
 */
export const write_ptr = write_u64;

// ===========================================
// Memory Operations
// ===========================================

/**
 * memset - fill memory with byte value
 */
export function memset(ptr, val, size) {
    if (ptr === NULL || size === 0n) return ptr;
    const byte = Number(val & 0xFFn);
    const p = Number(ptr);
    const end = p + Number(size);
    for (let i = p; i < end; i++) {
        mem8[i] = byte;
    }
    return ptr;
}

/**
 * memcpy - copy memory
 */
export function memcpy(dest, src, size) {
    if (dest === NULL || src === NULL || size === 0n) return dest;
    const d = Number(dest);
    const s = Number(src);
    const n = Number(size);

    // Handle overlapping regions
    if (d < s) {
        for (let i = 0; i < n; i++) {
            mem8[d + i] = mem8[s + i];
        }
    } else {
        for (let i = n - 1; i >= 0; i--) {
            mem8[d + i] = mem8[s + i];
        }
    }
    return dest;
}

/**
 * memmove - copy memory (handles overlap)
 */
export const memmove = memcpy;

/**
 * memcmp - compare memory
 * Returns: 0 if equal, <0 if ptr1 < ptr2, >0 if ptr1 > ptr2
 */
export function memcmp(ptr1, ptr2, size) {
    if (size === 0n) return 0n;
    const p1 = Number(ptr1);
    const p2 = Number(ptr2);
    const n = Number(size);

    for (let i = 0; i < n; i++) {
        const a = mem8[p1 + i];
        const b = mem8[p2 + i];
        if (a !== b) {
            return BigInt(a) - BigInt(b);
        }
    }
    return 0n;
}

/**
 * memzero - zero out memory
 */
export function memzero(ptr, size) {
    return memset(ptr, 0n, size);
}

/**
 * memchr - find byte in memory
 * Returns: pointer to first occurrence or NULL
 */
export function memchr(ptr, val, size) {
    if (ptr === NULL || size === 0n) return NULL;
    const byte = Number(val & 0xFFn);
    const p = Number(ptr);
    const n = Number(size);

    for (let i = 0; i < n; i++) {
        if (mem8[p + i] === byte) {
            return ptr + BigInt(i);
        }
    }
    return NULL;
}
