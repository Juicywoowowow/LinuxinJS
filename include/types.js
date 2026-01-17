/**
 * LinuxJS - Type Definitions
 * All sizes in bytes, all values are BigInt
 */

// Primitive type sizes
export const u8  = 1n;
export const u16 = 2n;
export const u32 = 4n;
export const u64 = 8n;
export const i8  = 1n;
export const i16 = 2n;
export const i32 = 4n;
export const i64 = 8n;

// Pointer size (64-bit architecture)
export const ptr_t = 8n;

// Null pointer
export const NULL = 0n;

// Boolean
export const TRUE  = 1n;
export const FALSE = 0n;

// Size type
export const size_t = u64;

// Offset type (for file operations)
export const off_t = i64;

// Mode type (file permissions)
export const mode_t = u16;

// User/Group ID
export const uid_t = u16;
export const gid_t = u16;

// Process ID
export const pid_t = u32;

// Time type (seconds since epoch)
export const time_t = u64;

// Block number
export const blk_t = u64;

// Inode number
export const ino_t = u64;

// Device numbers
export const dev_t = u32;

// Max values
export const U8_MAX  = 0xFFn;
export const U16_MAX = 0xFFFFn;
export const U32_MAX = 0xFFFFFFFFn;
export const U64_MAX = 0xFFFFFFFFFFFFFFFFn;

// Signed max/min
export const I8_MAX  = 0x7Fn;
export const I8_MIN  = -0x80n;
export const I16_MAX = 0x7FFFn;
export const I16_MIN = -0x8000n;
export const I32_MAX = 0x7FFFFFFFn;
export const I32_MIN = -0x80000000n;
export const I64_MAX = 0x7FFFFFFFFFFFFFFFn;
export const I64_MIN = -0x8000000000000000n;
