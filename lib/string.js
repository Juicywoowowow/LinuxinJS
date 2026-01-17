/**
 * LinuxJS - String Library
 * Null-terminated string operations in RAM
 * All strings are stored as bytes in memory
 */

import { NULL } from '@include/types.js';
import { read_u8, write_u8, memcpy, memset } from './mem.js';

/**
 * strlen - get string length (excluding null terminator)
 */
export function strlen(ptr) {
    if (ptr === NULL) return 0n;
    let len = 0n;
    while (read_u8(ptr + len) !== 0n) {
        len++;
    }
    return len;
}

/**
 * strcpy - copy string (including null terminator)
 * Returns: dest pointer
 */
export function strcpy(dest, src) {
    if (dest === NULL || src === NULL) return dest;
    let i = 0n;
    let byte;
    do {
        byte = read_u8(src + i);
        write_u8(dest + i, byte);
        i++;
    } while (byte !== 0n);
    return dest;
}

/**
 * strncpy - copy string with max length
 * Pads with zeros if src is shorter than n
 */
export function strncpy(dest, src, n) {
    if (dest === NULL || src === NULL || n === 0n) return dest;
    let i = 0n;

    // Copy characters
    while (i < n) {
        const byte = read_u8(src + i);
        write_u8(dest + i, byte);
        i++;
        if (byte === 0n) break;
    }

    // Pad with zeros
    while (i < n) {
        write_u8(dest + i, 0n);
        i++;
    }

    return dest;
}

/**
 * strcmp - compare two strings
 * Returns: 0 if equal, <0 if s1 < s2, >0 if s1 > s2
 */
export function strcmp(s1, s2) {
    if (s1 === NULL && s2 === NULL) return 0n;
    if (s1 === NULL) return -1n;
    if (s2 === NULL) return 1n;

    let i = 0n;
    while (true) {
        const a = read_u8(s1 + i);
        const b = read_u8(s2 + i);
        if (a !== b) return a - b;
        if (a === 0n) return 0n;
        i++;
    }
}

/**
 * strncmp - compare strings with max length
 */
export function strncmp(s1, s2, n) {
    if (n === 0n) return 0n;
    if (s1 === NULL && s2 === NULL) return 0n;
    if (s1 === NULL) return -1n;
    if (s2 === NULL) return 1n;

    let i = 0n;
    while (i < n) {
        const a = read_u8(s1 + i);
        const b = read_u8(s2 + i);
        if (a !== b) return a - b;
        if (a === 0n) return 0n;
        i++;
    }
    return 0n;
}

/**
 * strcat - concatenate strings
 */
export function strcat(dest, src) {
    if (dest === NULL || src === NULL) return dest;
    const dest_len = strlen(dest);
    strcpy(dest + dest_len, src);
    return dest;
}

/**
 * strncat - concatenate strings with max length
 */
export function strncat(dest, src, n) {
    if (dest === NULL || src === NULL || n === 0n) return dest;
    const dest_len = strlen(dest);
    let i = 0n;

    while (i < n) {
        const byte = read_u8(src + i);
        if (byte === 0n) break;
        write_u8(dest + dest_len + i, byte);
        i++;
    }
    write_u8(dest + dest_len + i, 0n);

    return dest;
}

/**
 * strchr - find character in string
 * Returns: pointer to first occurrence or NULL
 */
export function strchr(str, c) {
    if (str === NULL) return NULL;
    let i = 0n;
    const ch = c & 0xFFn;

    while (true) {
        const byte = read_u8(str + i);
        if (byte === ch) return str + i;
        if (byte === 0n) return NULL;
        i++;
    }
}

/**
 * strrchr - find last character in string
 * Returns: pointer to last occurrence or NULL
 */
export function strrchr(str, c) {
    if (str === NULL) return NULL;
    const ch = c & 0xFFn;
    let last = NULL;
    let i = 0n;

    while (true) {
        const byte = read_u8(str + i);
        if (byte === ch) last = str + i;
        if (byte === 0n) break;
        i++;
    }

    return last;
}

/**
 * strstr - find substring
 * Returns: pointer to first occurrence or NULL
 */
export function strstr(haystack, needle) {
    if (haystack === NULL || needle === NULL) return NULL;

    const needle_len = strlen(needle);
    if (needle_len === 0n) return haystack;

    let i = 0n;
    while (read_u8(haystack + i) !== 0n) {
        if (strncmp(haystack + i, needle, needle_len) === 0n) {
            return haystack + i;
        }
        i++;
    }

    return NULL;
}

/**
 * strdup - duplicate string (requires allocator - returns new pointer)
 * Note: This is a placeholder - actual implementation needs kmalloc
 */
export function strdup(str, alloc_fn) {
    if (str === NULL) return NULL;
    const len = strlen(str) + 1n;
    const new_str = alloc_fn(len);
    if (new_str === NULL) return NULL;
    strcpy(new_str, str);
    return new_str;
}

// ===========================================
// Conversion Functions
// ===========================================

/**
 * Write JS string to RAM (null-terminated)
 * Returns: bytes written (including null terminator)
 */
export function str_from_js(ptr, js_str) {
    if (ptr === NULL) return 0n;
    let i = 0n;
    for (let j = 0; j < js_str.length; j++) {
        write_u8(ptr + i, BigInt(js_str.charCodeAt(j) & 0xFF));
        i++;
    }
    write_u8(ptr + i, 0n);
    return i + 1n;
}

/**
 * Read null-terminated string from RAM to JS string
 */
export function str_to_js(ptr) {
    if (ptr === NULL) return '';
    let result = '';
    let i = 0n;
    while (true) {
        const byte = read_u8(ptr + i);
        if (byte === 0n) break;
        result += String.fromCharCode(Number(byte));
        i++;
    }
    return result;
}

/**
 * Read fixed-length string from RAM to JS string (no null terminator needed)
 */
export function str_to_js_n(ptr, len) {
    if (ptr === NULL || len === 0n) return '';
    let result = '';
    for (let i = 0n; i < len; i++) {
        const byte = read_u8(ptr + i);
        if (byte === 0n) break;
        result += String.fromCharCode(Number(byte));
    }
    return result;
}

// ===========================================
// Number Conversion
// ===========================================

/**
 * Convert BigInt to decimal string in RAM
 * Returns: bytes written (excluding null terminator)
 */
export function itoa(ptr, num) {
    if (ptr === NULL) return 0n;

    let n = num;
    let negative = false;

    if (n < 0n) {
        negative = true;
        n = -n;
    }

    // Build digits in reverse
    let digits = [];
    if (n === 0n) {
        digits.push(48n); // '0'
    } else {
        while (n > 0n) {
            digits.push(48n + (n % 10n)); // '0' + digit
            n = n / 10n;
        }
    }

    // Write to memory
    let i = 0n;
    if (negative) {
        write_u8(ptr + i, 45n); // '-'
        i++;
    }

    for (let j = digits.length - 1; j >= 0; j--) {
        write_u8(ptr + i, digits[j]);
        i++;
    }
    write_u8(ptr + i, 0n); // null terminator

    return i;
}

/**
 * Convert BigInt to hex string in RAM
 * Returns: bytes written (excluding null terminator)
 */
export function itoa_hex(ptr, num, prefix = true) {
    if (ptr === NULL) return 0n;

    const hex_chars = '0123456789abcdef';
    let n = num < 0n ? -num : num;

    // Build hex digits in reverse
    let digits = [];
    if (n === 0n) {
        digits.push(48n); // '0'
    } else {
        while (n > 0n) {
            const digit = Number(n & 0xFn);
            digits.push(BigInt(hex_chars.charCodeAt(digit)));
            n = n >> 4n;
        }
    }

    // Write to memory
    let i = 0n;
    if (prefix) {
        write_u8(ptr + i, 48n);  // '0'
        i++;
        write_u8(ptr + i, 120n); // 'x'
        i++;
    }

    for (let j = digits.length - 1; j >= 0; j--) {
        write_u8(ptr + i, digits[j]);
        i++;
    }
    write_u8(ptr + i, 0n);

    return i;
}

/**
 * Parse decimal string from RAM to BigInt
 */
export function atoi(ptr) {
    if (ptr === NULL) return 0n;

    let i = 0n;
    let sign = 1n;
    let result = 0n;

    // Skip whitespace
    while (read_u8(ptr + i) === 32n || read_u8(ptr + i) === 9n) {
        i++;
    }

    // Check sign
    let byte = read_u8(ptr + i);
    if (byte === 45n) { // '-'
        sign = -1n;
        i++;
    } else if (byte === 43n) { // '+'
        i++;
    }

    // Parse digits
    while (true) {
        byte = read_u8(ptr + i);
        if (byte < 48n || byte > 57n) break; // not 0-9
        result = result * 10n + (byte - 48n);
        i++;
    }

    return sign * result;
}
