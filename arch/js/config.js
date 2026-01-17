/**
 * LinuxJS - Architecture Configuration
 * JavaScript "architecture" specific constants
 */

// Architecture name
export const ARCH_NAME = 'js';

// Word size (64-bit)
export const BITS = 64n;
export const WORD_SIZE = 8n;

// Endianness
export const LITTLE_ENDIAN = true;

// Memory constraints
export const MAX_MEMORY = 64n * 1024n * 1024n;  // 64MB

// JavaScript-specific
export const HAS_BIGINT = true;
export const HAS_TYPED_ARRAYS = true;
export const HAS_INDEXEDDB = true;

// Feature flags
export const CONFIG = {
    // Memory
    CONFIG_FLATMEM: true,
    CONFIG_64BIT: true,

    // Block layer
    CONFIG_BLOCK: true,
    CONFIG_BLK_DEV: true,

    // Filesystem
    CONFIG_FS: true,
    CONFIG_LINUXJS_FS: true,

    // Drivers
    CONFIG_INDEXEDDB: true,
    CONFIG_XTERM: true,

    // Debug
    CONFIG_DEBUG: true,
    CONFIG_PRINTK: true,
};

// CPU info (fake)
export const CPU_INFO = {
    vendor: 'JavaScript',
    model: 'V8/SpiderMonkey/JavaScriptCore',
    cores: 1n,
    frequency: '∞ GHz',
};

// Boot parameters
export const BOOT_PARAMS = {
    root: '/dev/hda',
    console: 'tty0',
    init: '/bin/sh',
    loglevel: 6n,
};
