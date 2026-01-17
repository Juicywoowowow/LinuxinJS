/**
 * LinuxJS - Pre-compiled Binary Registry
 *
 * This module exports all pre-compiled binaries that should be
 * installed to the filesystem on boot.
 */

// User programs (/usr/bin)
import * as hello from './usr/hello.js';

// System utilities (/bin)
import * as cat from './sys/cat.js';

// All user binaries
export const usr_binaries = [
    hello,
];

// All system binaries
export const sys_binaries = [
    cat,
];

// Combined list
export const all_binaries = [
    ...sys_binaries,
    ...usr_binaries,
];

/**
 * Get binary by name
 */
export function get_binary(name) {
    return all_binaries.find(b => b.name === name);
}

/**
 * List all available pre-compiled binaries
 */
export function list_binaries() {
    return all_binaries.map(b => ({
        name: b.name,
        path: b.path,
        description: b.description,
    }));
}
