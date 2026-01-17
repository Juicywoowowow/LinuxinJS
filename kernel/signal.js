/**
 * LinuxJS - Signal Handling
 * Kernel-wide event/signal system using EventEmitter2
 */

import { EventEmitter2 } from 'eventemitter2';
import {
    SIGHUP, SIGINT, SIGQUIT, SIGILL, SIGTRAP, SIGABRT, SIGBUS, SIGFPE,
    SIGKILL, SIGUSR1, SIGSEGV, SIGUSR2, SIGPIPE, SIGALRM, SIGTERM,
    SIGCHLD, SIGCONT, SIGSTOP, SIGTSTP
} from '@include/const.js';
import { NULL, pid_t } from '@include/types.js';

// Signal names mapping
const signal_names = {
    [SIGHUP]:  'SIGHUP',
    [SIGINT]:  'SIGINT',
    [SIGQUIT]: 'SIGQUIT',
    [SIGILL]:  'SIGILL',
    [SIGTRAP]: 'SIGTRAP',
    [SIGABRT]: 'SIGABRT',
    [SIGBUS]:  'SIGBUS',
    [SIGFPE]:  'SIGFPE',
    [SIGKILL]: 'SIGKILL',
    [SIGUSR1]: 'SIGUSR1',
    [SIGSEGV]: 'SIGSEGV',
    [SIGUSR2]: 'SIGUSR2',
    [SIGPIPE]: 'SIGPIPE',
    [SIGALRM]: 'SIGALRM',
    [SIGTERM]: 'SIGTERM',
    [SIGCHLD]: 'SIGCHLD',
    [SIGCONT]: 'SIGCONT',
    [SIGSTOP]: 'SIGSTOP',
    [SIGTSTP]: 'SIGTSTP',
};

// Signal actions
export const SIG_DFL = 0n;  // Default action
export const SIG_IGN = 1n;  // Ignore signal

// Default signal actions
const default_actions = {
    [SIGHUP]:  'terminate',
    [SIGINT]:  'terminate',
    [SIGQUIT]: 'core',
    [SIGILL]:  'core',
    [SIGTRAP]: 'core',
    [SIGABRT]: 'core',
    [SIGBUS]:  'core',
    [SIGFPE]:  'core',
    [SIGKILL]: 'terminate',  // Cannot be caught
    [SIGUSR1]: 'terminate',
    [SIGSEGV]: 'core',
    [SIGUSR2]: 'terminate',
    [SIGPIPE]: 'terminate',
    [SIGALRM]: 'terminate',
    [SIGTERM]: 'terminate',
    [SIGCHLD]: 'ignore',
    [SIGCONT]: 'continue',
    [SIGSTOP]: 'stop',       // Cannot be caught
    [SIGTSTP]: 'stop',
};

// Global kernel event emitter
let emitter = null;

// Per-process signal handlers (pid -> signal -> handler)
let signal_handlers = new Map();

// Pending signals per process (pid -> Set of signals)
let pending_signals = new Map();

// Blocked signals per process (pid -> Set of signals)
let blocked_signals = new Map();

/**
 * Initialize signal subsystem
 */
export function signal_init() {
    emitter = new EventEmitter2({
        wildcard: true,
        delimiter: '.',
        newListener: false,
        removeListener: false,
        maxListeners: 100,
        verboseMemoryLeak: true,
    });
}

/**
 * Get global event emitter (for kernel-wide events)
 */
export function get_emitter() {
    return emitter;
}

/**
 * Get signal name
 */
export function signame(sig) {
    return signal_names[sig] || `SIG${sig}`;
}

/**
 * Register signal handler for a process
 */
export function sigaction(pid, sig, handler) {
    // SIGKILL and SIGSTOP cannot be caught
    if (sig === SIGKILL || sig === SIGSTOP) {
        return -1n;
    }

    if (!signal_handlers.has(pid)) {
        signal_handlers.set(pid, new Map());
    }

    const handlers = signal_handlers.get(pid);
    const old_handler = handlers.get(sig) || SIG_DFL;
    handlers.set(sig, handler);

    return old_handler;
}

/**
 * Send signal to process
 */
export function kill(pid, sig) {
    // Add to pending signals
    if (!pending_signals.has(pid)) {
        pending_signals.set(pid, new Set());
    }
    pending_signals.get(pid).add(sig);

    // Emit event for signal delivery
    if (emitter) {
        emitter.emit(`signal.${pid}`, { pid, sig, name: signame(sig) });
        emitter.emit('signal.any', { pid, sig, name: signame(sig) });
    }

    return 0n;
}

/**
 * Block signal for process
 */
export function sigblock(pid, sig) {
    if (!blocked_signals.has(pid)) {
        blocked_signals.set(pid, new Set());
    }
    blocked_signals.get(pid).add(sig);
}

/**
 * Unblock signal for process
 */
export function sigunblock(pid, sig) {
    if (blocked_signals.has(pid)) {
        blocked_signals.get(pid).delete(sig);
    }
}

/**
 * Check if signal is blocked
 */
export function sigismember(pid, sig) {
    if (!blocked_signals.has(pid)) return false;
    return blocked_signals.get(pid).has(sig);
}

/**
 * Check if signal is pending
 */
export function sigpending(pid, sig) {
    if (!pending_signals.has(pid)) return false;
    return pending_signals.get(pid).has(sig);
}

/**
 * Get and clear pending signals for process
 */
export function get_pending_signals(pid) {
    if (!pending_signals.has(pid)) return [];

    const pending = [...pending_signals.get(pid)];
    pending_signals.get(pid).clear();
    return pending;
}

/**
 * Deliver pending signals to process
 */
export function deliver_signals(pid) {
    const pending = get_pending_signals(pid);
    const handlers = signal_handlers.get(pid) || new Map();

    for (const sig of pending) {
        // Skip blocked signals (re-queue them)
        if (sigismember(pid, sig)) {
            kill(pid, sig);  // Re-queue
            continue;
        }

        const handler = handlers.get(sig) || SIG_DFL;

        if (handler === SIG_IGN) {
            // Ignored
            continue;
        }

        if (handler === SIG_DFL) {
            // Default action
            const action = default_actions[sig] || 'terminate';
            if (emitter) {
                emitter.emit(`signal.default.${action}`, { pid, sig, name: signame(sig) });
            }
        } else if (typeof handler === 'function') {
            // Custom handler
            handler(sig, pid);
        }
    }
}

/**
 * Clean up signal state for terminated process
 */
export function signal_cleanup(pid) {
    signal_handlers.delete(pid);
    pending_signals.delete(pid);
    blocked_signals.delete(pid);
}

// ===========================================
// Kernel Events (non-POSIX)
// ===========================================

/**
 * Emit kernel event
 */
export function emit(event, data) {
    if (emitter) {
        emitter.emit(event, data);
    }
}

/**
 * Subscribe to kernel event
 */
export function on(event, handler) {
    if (emitter) {
        emitter.on(event, handler);
    }
}

/**
 * Subscribe to kernel event (once)
 */
export function once(event, handler) {
    if (emitter) {
        emitter.once(event, handler);
    }
}

/**
 * Unsubscribe from kernel event
 */
export function off(event, handler) {
    if (emitter) {
        emitter.off(event, handler);
    }
}

/**
 * Wait for event (returns promise)
 */
export function waitFor(event, timeout = 0) {
    return new Promise((resolve, reject) => {
        if (!emitter) {
            reject(new Error('Signal system not initialized'));
            return;
        }

        let timer = null;

        const handler = (data) => {
            if (timer) clearTimeout(timer);
            resolve(data);
        };

        emitter.once(event, handler);

        if (timeout > 0) {
            timer = setTimeout(() => {
                emitter.off(event, handler);
                reject(new Error('Timeout'));
            }, timeout);
        }
    });
}

// Common kernel events
export const KERNEL_EVENTS = {
    BOOT_START:     'kernel.boot.start',
    BOOT_COMPLETE:  'kernel.boot.complete',
    SHUTDOWN:       'kernel.shutdown',
    PANIC:          'kernel.panic',

    MM_INIT:        'mm.init',
    MM_ALLOC:       'mm.alloc',
    MM_FREE:        'mm.free',
    MM_OOM:         'mm.oom',

    BLOCK_READ:     'block.read',
    BLOCK_WRITE:    'block.write',
    BLOCK_SYNC:     'block.sync',

    FS_MOUNT:       'fs.mount',
    FS_UMOUNT:      'fs.umount',
    FS_OPEN:        'fs.open',
    FS_CLOSE:       'fs.close',
    FS_READ:        'fs.read',
    FS_WRITE:       'fs.write',

    TTY_INPUT:      'tty.input',
    TTY_OUTPUT:     'tty.output',
};
