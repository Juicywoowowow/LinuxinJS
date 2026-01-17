/**
 * LinuxJS - Kernel Print
 * Kernel logging and message output
 */

import { str_to_js } from '@lib/string.js';
import { NULL } from '@include/types.js';

// Log levels (like Linux kernel)
export const KERN_EMERG   = 0n;  // System is unusable
export const KERN_ALERT   = 1n;  // Action must be taken immediately
export const KERN_CRIT    = 2n;  // Critical conditions
export const KERN_ERR     = 3n;  // Error conditions
export const KERN_WARNING = 4n;  // Warning conditions
export const KERN_NOTICE  = 5n;  // Normal but significant condition
export const KERN_INFO    = 6n;  // Informational
export const KERN_DEBUG   = 7n;  // Debug-level messages

// Log level names
const level_names = {
    [KERN_EMERG]:   'EMERG',
    [KERN_ALERT]:   'ALERT',
    [KERN_CRIT]:    'CRIT',
    [KERN_ERR]:     'ERROR',
    [KERN_WARNING]: 'WARN',
    [KERN_NOTICE]:  'NOTICE',
    [KERN_INFO]:    'INFO',
    [KERN_DEBUG]:   'DEBUG',
};

// Log level colors (for terminal)
const level_colors = {
    [KERN_EMERG]:   '\x1b[1;31m',  // Bold red
    [KERN_ALERT]:   '\x1b[1;31m',  // Bold red
    [KERN_CRIT]:    '\x1b[31m',    // Red
    [KERN_ERR]:     '\x1b[31m',    // Red
    [KERN_WARNING]: '\x1b[33m',    // Yellow
    [KERN_NOTICE]:  '\x1b[32m',    // Green
    [KERN_INFO]:    '\x1b[37m',    // White
    [KERN_DEBUG]:   '\x1b[90m',    // Gray
};

const COLOR_RESET = '\x1b[0m';

// Current log level (messages below this are suppressed)
let current_log_level = KERN_INFO;

// Output callback (set by console driver)
let output_callback = null;

// Message buffer (ring buffer for dmesg)
const LOG_BUFFER_SIZE = 256;
let log_buffer = [];
let log_index = 0;

// Boot time
let boot_time = 0n;

/**
 * Initialize printk
 */
export function printk_init() {
    boot_time = BigInt(Date.now());
}

/**
 * Set output callback (called by tty driver)
 */
export function set_printk_output(callback) {
    output_callback = callback;
}

/**
 * Set current log level
 */
export function set_log_level(level) {
    current_log_level = level;
}

/**
 * Get timestamp since boot (in seconds)
 */
function get_timestamp() {
    const now = BigInt(Date.now());
    const elapsed_ms = now - boot_time;
    const seconds = elapsed_ms / 1000n;
    const ms = elapsed_ms % 1000n;
    return `${seconds}.${ms.toString().padStart(3, '0')}`;
}

/**
 * Format and output a kernel message
 */
export function printk(level, fmt, ...args) {
    // Check log level
    if (level > current_log_level) {
        return;
    }

    // Format message
    let msg = fmt;

    // Simple argument substitution (like printf %s %d)
    let arg_idx = 0;
    msg = msg.replace(/%([sdxXp])/g, (match, type) => {
        if (arg_idx >= args.length) return match;
        const arg = args[arg_idx++];

        switch (type) {
            case 's':
                // If arg is BigInt pointer, convert from RAM
                if (typeof arg === 'bigint' && arg !== NULL) {
                    return str_to_js(arg);
                }
                return String(arg);
            case 'd':
                return String(arg);
            case 'x':
                return (typeof arg === 'bigint' ? arg : BigInt(arg)).toString(16);
            case 'X':
                return (typeof arg === 'bigint' ? arg : BigInt(arg)).toString(16).toUpperCase();
            case 'p':
                // Pointer
                return '0x' + (typeof arg === 'bigint' ? arg : BigInt(arg)).toString(16).padStart(16, '0');
            default:
                return String(arg);
        }
    });

    // Build log entry
    const timestamp = get_timestamp();
    const level_name = level_names[level] || 'UNKNOWN';
    const color = level_colors[level] || '';

    const entry = {
        timestamp,
        level,
        level_name,
        message: msg,
    };

    // Store in ring buffer
    log_buffer[log_index % LOG_BUFFER_SIZE] = entry;
    log_index++;

    // Format output
    const formatted = `[${timestamp}] ${color}${level_name}${COLOR_RESET}: ${msg}`;

    // Output
    if (output_callback) {
        output_callback(formatted);
    }

    // Also log to browser console
    const console_msg = `[${timestamp}] ${level_name}: ${msg}`;
    switch (level) {
        case KERN_EMERG:
        case KERN_ALERT:
        case KERN_CRIT:
        case KERN_ERR:
            console.error(console_msg);
            break;
        case KERN_WARNING:
            console.warn(console_msg);
            break;
        case KERN_DEBUG:
            console.debug(console_msg);
            break;
        default:
            console.log(console_msg);
    }
}

// Convenience functions
export function pr_emerg(fmt, ...args)   { printk(KERN_EMERG, fmt, ...args); }
export function pr_alert(fmt, ...args)   { printk(KERN_ALERT, fmt, ...args); }
export function pr_crit(fmt, ...args)    { printk(KERN_CRIT, fmt, ...args); }
export function pr_err(fmt, ...args)     { printk(KERN_ERR, fmt, ...args); }
export function pr_warn(fmt, ...args)    { printk(KERN_WARNING, fmt, ...args); }
export function pr_notice(fmt, ...args)  { printk(KERN_NOTICE, fmt, ...args); }
export function pr_info(fmt, ...args)    { printk(KERN_INFO, fmt, ...args); }
export function pr_debug(fmt, ...args)   { printk(KERN_DEBUG, fmt, ...args); }

/**
 * Get log buffer (like dmesg)
 */
export function dmesg() {
    const messages = [];
    const count = Math.min(log_index, LOG_BUFFER_SIZE);
    const start = log_index > LOG_BUFFER_SIZE ? log_index - LOG_BUFFER_SIZE : 0;

    for (let i = start; i < log_index; i++) {
        const entry = log_buffer[i % LOG_BUFFER_SIZE];
        if (entry) {
            messages.push(entry);
        }
    }

    return messages;
}

/**
 * Clear log buffer
 */
export function dmesg_clear() {
    log_buffer = [];
    log_index = 0;
}

/**
 * Raw output (no formatting, for boot messages)
 */
export function printk_raw(msg) {
    if (output_callback) {
        output_callback(msg);
    }
    console.log(msg);
}
