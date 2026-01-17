/**
 * LinuxJS - LiEX Executable Format
 *
 * LiEX (LinuxJS Executable) is the native binary format for LinuxJS.
 * Similar to ELF on Linux or PE on Windows, but simpler.
 *
 * File Layout:
 *   ┌────────────────────────────────────────┐
 *   │ HEADER (64 bytes)                      │
 *   ├────────────────────────────────────────┤
 *   │ STUB (variable, null-terminated)       │
 *   ├────────────────────────────────────────┤
 *   │ CODE SEGMENT (bytecode)                │
 *   ├────────────────────────────────────────┤
 *   │ DATA SEGMENT (initialized data)        │
 *   └────────────────────────────────────────┘
 */

// ============================================================
// Magic Number
// ============================================================

// "LiEX" in ASCII (0x4C 0x69 0x45 0x58)
export const LIEX_MAGIC = 0x5845694C;  // Little-endian: "LiEX"
export const LIEX_MAGIC_BYTES = new Uint8Array([0x4C, 0x69, 0x45, 0x58]);

// ============================================================
// Header Structure (64 bytes total)
// ============================================================

// Header field offsets
export const LIEX_OFF_MAGIC       = 0;   // 4 bytes: Magic number "LiEX"
export const LIEX_OFF_VERSION     = 4;   // 2 bytes: Format version (major.minor)
export const LIEX_OFF_MIN_KERNEL  = 6;   // 2 bytes: Minimum LinuxJS version
export const LIEX_OFF_FLAGS       = 8;   // 4 bytes: Executable flags
export const LIEX_OFF_ENTRY       = 12;  // 8 bytes: Entry point (virtual address)
export const LIEX_OFF_CODE_OFF    = 20;  // 4 bytes: Offset to code segment
export const LIEX_OFF_CODE_SIZE   = 24;  // 4 bytes: Size of code segment
export const LIEX_OFF_DATA_OFF    = 28;  // 4 bytes: Offset to data segment
export const LIEX_OFF_DATA_SIZE   = 32;  // 4 bytes: Size of data segment
export const LIEX_OFF_STUB_OFF    = 36;  // 4 bytes: Offset to stub message
export const LIEX_OFF_STUB_SIZE   = 40;  // 4 bytes: Size of stub message
export const LIEX_OFF_RESERVED    = 44;  // 20 bytes: Reserved for future use

export const LIEX_HEADER_SIZE = 64;

// ============================================================
// Version Numbers
// ============================================================

// LiEX format version
export const LIEX_VERSION_MAJOR = 1;
export const LIEX_VERSION_MINOR = 0;
export const LIEX_VERSION = (LIEX_VERSION_MAJOR << 8) | LIEX_VERSION_MINOR;

// LinuxJS kernel version (for compatibility checking)
export const KERNEL_VERSION_MAJOR = 0;
export const KERNEL_VERSION_MINOR = 1;
export const KERNEL_VERSION = (KERNEL_VERSION_MAJOR << 8) | KERNEL_VERSION_MINOR;

// ============================================================
// Executable Flags
// ============================================================

export const LIEX_FLAG_EXECUTABLE = 1 << 0;   // File is executable
export const LIEX_FLAG_STATIC     = 1 << 1;   // Statically linked (no dynamic deps)
export const LIEX_FLAG_DEBUG      = 1 << 2;   // Contains debug information
export const LIEX_FLAG_STRIPPED   = 1 << 3;   // Symbols stripped

// Default flags for a normal executable
export const LIEX_DEFAULT_FLAGS = LIEX_FLAG_EXECUTABLE | LIEX_FLAG_STATIC;

// ============================================================
// Default Stub Message
// ============================================================

export const LIEX_DEFAULT_STUB =
    "This program requires LinuxJS and cannot be run directly.\n" +
    "Visit: https://github.com/Juicywoowowow/LinuxinJS\n" +
    "Made in Claude Code\n";

// ============================================================
// Virtual Address Layout (must match vmem.js)
// ============================================================

export const LIEX_CODE_BASE = 0x00001000n;    // Code loads at 4KB
export const LIEX_DATA_BASE = 0x00500000n;    // Data loads at 5MB
export const LIEX_STACK_TOP = 0xC0000000n;    // Stack at 3GB

// ============================================================
// Error Codes
// ============================================================

export const LIEX_OK              = 0;
export const LIEX_ERR_NOT_FOUND   = -1;   // File not found
export const LIEX_ERR_BAD_MAGIC   = -2;   // Invalid magic number
export const LIEX_ERR_BAD_VERSION = -3;   // Unsupported format version
export const LIEX_ERR_OLD_KERNEL  = -4;   // Kernel too old for this binary
export const LIEX_ERR_READ_FAIL   = -5;   // Failed to read file
export const LIEX_ERR_NO_MEMORY   = -6;   // Out of memory
export const LIEX_ERR_CORRUPT     = -7;   // File is corrupted

// ============================================================
// Helper Functions
// ============================================================

/**
 * Pack version into 16-bit value
 */
export function pack_version(major, minor) {
    return ((major & 0xFF) << 8) | (minor & 0xFF);
}

/**
 * Unpack version from 16-bit value
 */
export function unpack_version(version) {
    return {
        major: (version >> 8) & 0xFF,
        minor: version & 0xFF,
    };
}

/**
 * Format version as string
 */
export function version_string(version) {
    const { major, minor } = unpack_version(version);
    return `${major}.${minor}`;
}

/**
 * Check if kernel version meets minimum requirement
 */
export function check_kernel_version(min_required) {
    return KERNEL_VERSION >= min_required;
}

/**
 * Create a LiEX header structure
 */
export function create_header(options = {}) {
    return {
        magic: LIEX_MAGIC,
        version: options.version || LIEX_VERSION,
        min_kernel: options.min_kernel || KERNEL_VERSION,
        flags: options.flags || LIEX_DEFAULT_FLAGS,
        entry: options.entry || LIEX_CODE_BASE,
        code_offset: 0,   // Calculated during write
        code_size: options.code_size || 0,
        data_offset: 0,   // Calculated during write
        data_size: options.data_size || 0,
        stub_offset: 0,   // Calculated during write
        stub_size: 0,     // Calculated during write
    };
}

/**
 * Validate a LiEX header
 */
export function validate_header(header) {
    if (header.magic !== LIEX_MAGIC) {
        return { valid: false, error: LIEX_ERR_BAD_MAGIC, message: 'Invalid magic number' };
    }

    if (header.version > LIEX_VERSION) {
        return { valid: false, error: LIEX_ERR_BAD_VERSION, message: 'Unsupported format version' };
    }

    if (!check_kernel_version(header.min_kernel)) {
        return {
            valid: false,
            error: LIEX_ERR_OLD_KERNEL,
            message: `Requires LinuxJS ${version_string(header.min_kernel)} or later`
        };
    }

    return { valid: true };
}
