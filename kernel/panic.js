/**
 * LinuxJS - Kernel Panic
 * Handles fatal kernel errors
 */

import { KERNEL_NAME, KERNEL_VERSION_MAJOR, KERNEL_VERSION_MINOR, KERNEL_VERSION_PATCH } from '@include/const.js';

// Panic state
let panicked = false;
let panic_message = '';

// Panic callback (set by console/tty driver)
let panic_callback = null;

/**
 * Set panic output callback
 */
export function set_panic_handler(callback) {
    panic_callback = callback;
}

/**
 * Kernel panic - halt the system
 */
export function panic(msg) {
    if (panicked) {
        // Double panic - just stop
        return;
    }

    panicked = true;
    panic_message = msg;

    const version = `${KERNEL_VERSION_MAJOR}.${KERNEL_VERSION_MINOR}.${KERNEL_VERSION_PATCH}`;

    const output = [
        '',
        '=======================================================',
        `  ${KERNEL_NAME} KERNEL PANIC - NOT SYNCING`,
        '=======================================================',
        '',
        `  Version: ${version}`,
        `  Error: ${msg}`,
        '',
        '  The kernel has encountered a fatal error and cannot',
        '  continue. Please refresh the page to restart.',
        '',
        '=======================================================',
        '',
    ];

    // Output to callback if set
    if (panic_callback) {
        for (const line of output) {
            panic_callback(line);
        }
    }

    // Also log to console
    console.error('KERNEL PANIC:', msg);

    // Throw to halt execution
    throw new Error(`Kernel panic: ${msg}`);
}

/**
 * BUG - should never happen
 */
export function BUG(msg = 'BUG') {
    panic(`BUG: ${msg}`);
}

/**
 * BUG_ON - panic if condition is true
 */
export function BUG_ON(condition, msg = 'BUG_ON') {
    if (condition) {
        panic(`BUG: ${msg}`);
    }
}

/**
 * WARN - non-fatal warning
 */
export function WARN(msg) {
    const warning = `WARNING: ${msg}`;
    if (panic_callback) {
        panic_callback(warning);
    }
    console.warn(warning);
}

/**
 * WARN_ON - warn if condition is true
 */
export function WARN_ON(condition, msg = 'WARN_ON') {
    if (condition) {
        WARN(msg);
    }
    return condition;
}

/**
 * Check if system has panicked
 */
export function has_panicked() {
    return panicked;
}

/**
 * Get panic message
 */
export function get_panic_message() {
    return panic_message;
}

/**
 * Assert (debug only)
 */
export function ASSERT(condition, msg = 'Assertion failed') {
    if (!condition) {
        panic(`ASSERT: ${msg}`);
    }
}
