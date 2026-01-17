/**
 * LinuxJS - Math Library
 * BigInt-only mathematical operations
 */

/**
 * Absolute value
 */
export function abs(n) {
    return n < 0n ? -n : n;
}

/**
 * Minimum of two values
 */
export function min(a, b) {
    return a < b ? a : b;
}

/**
 * Maximum of two values
 */
export function max(a, b) {
    return a > b ? a : b;
}

/**
 * Clamp value between min and max
 */
export function clamp(val, lo, hi) {
    if (val < lo) return lo;
    if (val > hi) return hi;
    return val;
}

/**
 * Sign of number: -1, 0, or 1
 */
export function sign(n) {
    if (n < 0n) return -1n;
    if (n > 0n) return 1n;
    return 0n;
}

/**
 * Integer division (truncates toward zero)
 */
export function div(a, b) {
    if (b === 0n) return 0n; // Avoid division by zero
    return a / b;
}

/**
 * Modulo (always positive result)
 */
export function mod(a, b) {
    if (b === 0n) return 0n;
    const r = a % b;
    return r < 0n ? r + abs(b) : r;
}

/**
 * Power (exponentiation)
 */
export function pow(base, exp) {
    if (exp < 0n) return 0n; // No negative exponents for integers
    if (exp === 0n) return 1n;

    let result = 1n;
    let b = base;
    let e = exp;

    while (e > 0n) {
        if (e & 1n) {
            result = result * b;
        }
        b = b * b;
        e = e >> 1n;
    }

    return result;
}

/**
 * Integer square root (floor)
 */
export function sqrt(n) {
    if (n < 0n) return 0n;
    if (n < 2n) return n;

    // Newton's method
    let x = n;
    let y = (x + 1n) / 2n;

    while (y < x) {
        x = y;
        y = (x + n / x) / 2n;
    }

    return x;
}

/**
 * Greatest common divisor
 */
export function gcd(a, b) {
    a = abs(a);
    b = abs(b);
    while (b !== 0n) {
        const t = b;
        b = a % b;
        a = t;
    }
    return a;
}

/**
 * Least common multiple
 */
export function lcm(a, b) {
    if (a === 0n || b === 0n) return 0n;
    return abs(a * b) / gcd(a, b);
}

/**
 * Check if power of 2
 */
export function is_power_of_2(n) {
    return n > 0n && (n & (n - 1n)) === 0n;
}

/**
 * Round up to next power of 2
 */
export function next_power_of_2(n) {
    if (n <= 1n) return 1n;
    n = n - 1n;
    n = n | (n >> 1n);
    n = n | (n >> 2n);
    n = n | (n >> 4n);
    n = n | (n >> 8n);
    n = n | (n >> 16n);
    n = n | (n >> 32n);
    return n + 1n;
}

/**
 * Log base 2 (floor)
 */
export function log2(n) {
    if (n <= 0n) return -1n;
    let result = 0n;
    while (n > 1n) {
        n = n >> 1n;
        result++;
    }
    return result;
}

/**
 * Count leading zeros (for 64-bit)
 */
export function clz64(n) {
    if (n === 0n) return 64n;
    let count = 0n;
    if ((n & 0xFFFFFFFF00000000n) === 0n) { count += 32n; n <<= 32n; }
    if ((n & 0xFFFF000000000000n) === 0n) { count += 16n; n <<= 16n; }
    if ((n & 0xFF00000000000000n) === 0n) { count += 8n;  n <<= 8n; }
    if ((n & 0xF000000000000000n) === 0n) { count += 4n;  n <<= 4n; }
    if ((n & 0xC000000000000000n) === 0n) { count += 2n;  n <<= 2n; }
    if ((n & 0x8000000000000000n) === 0n) { count += 1n; }
    return count;
}

/**
 * Count trailing zeros
 */
export function ctz64(n) {
    if (n === 0n) return 64n;
    let count = 0n;
    while ((n & 1n) === 0n) {
        count++;
        n >>= 1n;
    }
    return count;
}

/**
 * Population count (count set bits)
 */
export function popcount64(n) {
    let count = 0n;
    while (n > 0n) {
        count += n & 1n;
        n >>= 1n;
    }
    return count;
}

/**
 * Rotate left (64-bit)
 */
export function rotl64(n, shift) {
    shift = shift & 63n;
    return ((n << shift) | (n >> (64n - shift))) & 0xFFFFFFFFFFFFFFFFn;
}

/**
 * Rotate right (64-bit)
 */
export function rotr64(n, shift) {
    shift = shift & 63n;
    return ((n >> shift) | (n << (64n - shift))) & 0xFFFFFFFFFFFFFFFFn;
}

/**
 * Byte swap (reverse byte order) for 16-bit
 */
export function bswap16(n) {
    return ((n & 0xFFn) << 8n) | ((n >> 8n) & 0xFFn);
}

/**
 * Byte swap for 32-bit
 */
export function bswap32(n) {
    return ((n & 0xFFn) << 24n) |
           ((n & 0xFF00n) << 8n) |
           ((n >> 8n) & 0xFF00n) |
           ((n >> 24n) & 0xFFn);
}

/**
 * Byte swap for 64-bit
 */
export function bswap64(n) {
    return ((n & 0xFFn) << 56n) |
           ((n & 0xFF00n) << 40n) |
           ((n & 0xFF0000n) << 24n) |
           ((n & 0xFF000000n) << 8n) |
           ((n >> 8n) & 0xFF000000n) |
           ((n >> 24n) & 0xFF0000n) |
           ((n >> 40n) & 0xFF00n) |
           ((n >> 56n) & 0xFFn);
}

/**
 * Align value up to alignment boundary
 */
export function align_up(n, alignment) {
    const mask = alignment - 1n;
    return (n + mask) & ~mask;
}

/**
 * Align value down to alignment boundary
 */
export function align_down(n, alignment) {
    return n & ~(alignment - 1n);
}

/**
 * Check if value is aligned
 */
export function is_aligned(n, alignment) {
    return (n & (alignment - 1n)) === 0n;
}

/**
 * Divide and round up
 */
export function div_round_up(n, d) {
    if (d === 0n) return 0n;
    return (n + d - 1n) / d;
}
