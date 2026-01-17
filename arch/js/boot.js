/**
 * LinuxJS - Boot Sequence
 * Low-level initialization before kernel_main
 */

import { ARCH_NAME, BITS, CONFIG, CPU_INFO } from './config.js';
import { RAM_SIZE, KERNEL_NAME, KERNEL_VERSION_MAJOR, KERNEL_VERSION_MINOR, KERNEL_VERSION_PATCH } from '@include/const.js';

// Boot state
let boot_start_time = 0n;
let boot_complete = false;

/**
 * Get kernel version string
 */
export function get_version() {
    return `${KERNEL_VERSION_MAJOR}.${KERNEL_VERSION_MINOR}.${KERNEL_VERSION_PATCH}`;
}

/**
 * Get full banner string
 */
export function get_banner() {
    const version = get_version();
    return `${KERNEL_NAME} version ${version} (${ARCH_NAME})`;
}

/**
 * Early boot initialization
 * Called before any other subsystem
 */
export function early_boot_init() {
    boot_start_time = BigInt(Date.now());

    // Check environment
    check_environment();

    return 0n;
}

/**
 * Check JavaScript environment capabilities
 */
function check_environment() {
    const errors = [];

    // Check BigInt support
    if (typeof BigInt === 'undefined') {
        errors.push('BigInt not supported');
    }

    // Check ArrayBuffer support
    if (typeof ArrayBuffer === 'undefined') {
        errors.push('ArrayBuffer not supported');
    }

    // Check IndexedDB support
    if (typeof indexedDB === 'undefined') {
        errors.push('IndexedDB not supported (persistence unavailable)');
    }

    // Check Uint8Array support
    if (typeof Uint8Array === 'undefined') {
        errors.push('Uint8Array not supported');
    }

    if (errors.length > 0) {
        console.error('LinuxJS: Environment check failed:');
        errors.forEach(e => console.error('  -', e));
        throw new Error('Unsupported JavaScript environment');
    }
}

/**
 * Print boot info to console
 */
export function print_boot_info() {
    const info = [
        '',
        get_banner(),
        `Architecture: ${ARCH_NAME} (${BITS}-bit)`,
        `Memory: ${RAM_SIZE / (1024n * 1024n)} MB`,
        `CPU: ${CPU_INFO.vendor} ${CPU_INFO.model}`,
        '',
        'Boot configuration:',
        `  CONFIG_FLATMEM: ${CONFIG.CONFIG_FLATMEM}`,
        `  CONFIG_64BIT: ${CONFIG.CONFIG_64BIT}`,
        `  CONFIG_BLOCK: ${CONFIG.CONFIG_BLOCK}`,
        `  CONFIG_FS: ${CONFIG.CONFIG_FS}`,
        `  CONFIG_DEBUG: ${CONFIG.CONFIG_DEBUG}`,
        '',
    ];

    info.forEach(line => console.log(line));
}

/**
 * Get boot time in milliseconds
 */
export function get_boot_time_ms() {
    if (boot_start_time === 0n) return 0n;
    return BigInt(Date.now()) - boot_start_time;
}

/**
 * Mark boot as complete
 */
export function boot_complete_mark() {
    boot_complete = true;
}

/**
 * Check if boot is complete
 */
export function is_boot_complete() {
    return boot_complete;
}

/**
 * Halt the system
 */
export function halt() {
    console.log('System halted.');
    // In browser, we can't really halt - just stop processing
}

/**
 * Reboot (refresh page)
 */
export function reboot() {
    console.log('Rebooting...');
    if (typeof window !== 'undefined') {
        window.location.reload();
    }
}
