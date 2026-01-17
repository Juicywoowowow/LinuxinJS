/**
 * LinuxJS - Process Execution
 *
 * Unified API for spawning and managing processes.
 * This is the bridge between the shell and the task system.
 *
 * Process lifecycle:
 *   1. spawn_process() - creates task, sets up FDs, runs entry function
 *   2. Process runs to completion or is killed
 *   3. Process exits -> becomes zombie
 *   4. Parent calls wait() -> zombie reaped
 */

import { NULL } from '@include/types.js';
import {
    TASK_RUNNING, TASK_ZOMBIE, TASK_DEAD,
    TF_KTHREAD, MAX_FD, ROOT_INO
} from '@include/const.js';
import { ECHILD, EINVAL, ENOMEM } from '@include/errno.js';
import { read_u64, write_u64 } from '@lib/mem.js';
import { pr_info, pr_debug, pr_err } from '@kernel/printk.js';

import {
    task_create, get_current, set_current, find_task_by_pid,
    task_get_pid, task_get_ppid, task_get_state, task_get_fd_table,
    task_get_cwd, task_set_cwd, task_set_state,
    FD_ENTRY
} from './task.js';
import { enqueue_task, dequeue_task, schedule } from './sched.js';
import { do_exit, do_wait, reap_zombie, WNOHANG } from './exit.js';
import { kernel_thread, get_task_entry, clear_task_entry } from './fork.js';
import { copy_fd_table, close_all_fds } from '@fs/file.js';
import { mm_create, mm_destroy, mm_copy } from '@mm/vmem.js';

// Process execution registry - maps PID to execution context
const process_contexts = new Map();

/**
 * Process context - tracks running process state
 */
class ProcessContext {
    constructor(pid, name, entry_fn, args, env) {
        this.pid = pid;
        this.name = name;
        this.entry_fn = entry_fn;
        this.args = args;
        this.env = env;
        this.promise = null;
        this.exit_code = 0n;
        this.started = false;
        this.finished = false;
    }
}

/**
 * Spawn a new process to run a function
 *
 * @param {string} name - Process name
 * @param {Function} entry_fn - Entry point function(args, env)
 * @param {Array} args - Arguments to pass
 * @param {Object} env - Environment object
 * @param {Object} options - Options { inherit_fds: true, inherit_cwd: true }
 * @returns {bigint} Child PID or negative error
 */
export function spawn_process(name, entry_fn, args = [], env = {}, options = {}) {
    const parent = get_current();
    if (parent === NULL) {
        pr_err('process: no current task to spawn from');
        return -EINVAL;
    }

    const parent_pid = task_get_pid(parent);

    // Create child task
    const child = task_create(name, 0n);
    if (child < 0n) {
        return child;
    }

    const child_pid = task_get_pid(child);

    // Inherit CWD from parent
    if (options.inherit_cwd !== false) {
        const parent_cwd = task_get_cwd(parent);
        task_set_cwd(child, parent_cwd);
    }

    // Inherit file descriptors from parent
    if (options.inherit_fds !== false) {
        const parent_fdt = task_get_fd_table(parent);
        const child_fdt = task_get_fd_table(child);
        copy_fd_table(parent_fdt, child_fdt);
    }

    // Create virtual address space for the process
    mm_create(child_pid);

    // Create process context
    const ctx = new ProcessContext(child_pid, name, entry_fn, args, env);
    process_contexts.set(child_pid, ctx);

    // Add to scheduler
    enqueue_task(child);

    pr_debug('process: spawned %s (PID %d) from PID %d', name, child_pid, parent_pid);

    return child_pid;
}

/**
 * Run a spawned process (called by scheduler or explicitly)
 * This actually executes the entry function
 *
 * @param {bigint} pid - Process ID to run
 * @returns {Promise} Resolves when process exits
 */
export async function run_process(pid) {
    const ctx = process_contexts.get(pid);
    if (!ctx) {
        pr_err('process: no context for PID %d', pid);
        return -EINVAL;
    }

    if (ctx.started) {
        pr_debug('process: PID %d already started', pid);
        return ctx.promise;
    }

    const task = find_task_by_pid(pid);
    if (task === NULL) {
        pr_err('process: task %d not found', pid);
        return -EINVAL;
    }

    ctx.started = true;

    // Switch to child context
    const saved_current = get_current();
    set_current(task);

    pr_debug('process: running %s (PID %d)', ctx.name, pid);

    // Run the entry function
    ctx.promise = (async () => {
        try {
            const result = await ctx.entry_fn(ctx.args, ctx.env);
            ctx.exit_code = BigInt(result || 0);
        } catch (err) {
            pr_err('process: %s (PID %d) crashed: %s', ctx.name, pid, err.message);
            ctx.exit_code = 1n;
        }

        ctx.finished = true;

        // Process exit
        const current_task = find_task_by_pid(pid);
        if (current_task !== NULL) {
            // Close file descriptors
            const fdt = task_get_fd_table(current_task);
            await close_all_fds(fdt);

            // Destroy virtual address space
            mm_destroy(pid);

            // Mark as zombie
            task_set_state(current_task, TASK_ZOMBIE);
            dequeue_task(current_task);
        }

        // Clean up context
        process_contexts.delete(pid);
        clear_task_entry(pid);

        pr_debug('process: %s (PID %d) exited with code %d', ctx.name, pid, ctx.exit_code);

        return ctx.exit_code;
    })();

    // Restore parent context
    set_current(saved_current);

    return ctx.promise;
}

/**
 * Spawn and immediately run a process, waiting for it to complete
 * This is the main API for running commands from the shell
 *
 * @param {string} name - Process name
 * @param {Function} entry_fn - Entry function
 * @param {Array} args - Arguments
 * @param {Object} env - Environment
 * @returns {Promise<Object>} { pid, exit_code }
 */
export async function exec_process(name, entry_fn, args = [], env = {}) {
    const pid = spawn_process(name, entry_fn, args, env);
    if (pid < 0n) {
        return { pid, exit_code: 127n, error: 'Failed to spawn process' };
    }

    // Run and wait for completion
    const exit_code = await run_process(pid);

    // Reap the zombie - the child is now in ZOMBIE state, clean it up
    reap_zombie(pid);

    return { pid, exit_code };
}

/**
 * Wait for a child process to complete
 *
 * @param {bigint} pid - PID to wait for (-1 = any child)
 * @returns {Object} { pid, status } or { error }
 */
export async function wait_for_process(pid) {
    const current = get_current();
    if (current === NULL) {
        return { error: -EINVAL };
    }

    // If specific pid, check if it's still running
    if (pid > 0n) {
        const ctx = process_contexts.get(pid);
        if (ctx && ctx.promise) {
            // Wait for it to finish
            await ctx.promise;
        }
    }

    // Now do the actual wait() to reap zombie
    return do_wait(pid, 0n);
}

/**
 * Check if a process is still running
 */
export function is_process_running(pid) {
    const task = find_task_by_pid(pid);
    if (task === NULL) return false;

    const state = task_get_state(task);
    return state === TASK_RUNNING;
}

/**
 * Get process info
 */
export function get_process_info(pid) {
    const ctx = process_contexts.get(pid);
    const task = find_task_by_pid(pid);

    if (task === NULL) {
        return null;
    }

    return {
        pid,
        name: ctx ? ctx.name : 'unknown',
        state: task_get_state(task),
        started: ctx ? ctx.started : false,
        finished: ctx ? ctx.finished : false,
        exit_code: ctx ? ctx.exit_code : 0n,
    };
}

/**
 * Kill a process
 */
export async function kill_process(pid, signal = 9n) {
    const task = find_task_by_pid(pid);
    if (task === NULL) {
        return -EINVAL;
    }

    const ctx = process_contexts.get(pid);

    // Close FDs
    const fdt = task_get_fd_table(task);
    await close_all_fds(fdt);

    // Destroy virtual address space
    mm_destroy(pid);

    // Mark as zombie
    task_set_state(task, TASK_ZOMBIE);
    dequeue_task(task);

    if (ctx) {
        ctx.finished = true;
        ctx.exit_code = 128n + signal;
        process_contexts.delete(pid);
    }

    clear_task_entry(pid);

    pr_debug('process: killed PID %d with signal %d', pid, signal);

    // Reap the zombie immediately
    reap_zombie(pid);

    return 0n;
}

/**
 * Get count of running processes
 */
export function running_process_count() {
    let count = 0n;
    for (const [pid, ctx] of process_contexts) {
        if (ctx.started && !ctx.finished) {
            count++;
        }
    }
    return count;
}

/**
 * List all process contexts (debugging)
 */
export function list_processes() {
    const list = [];
    for (const [pid, ctx] of process_contexts) {
        list.push({
            pid,
            name: ctx.name,
            started: ctx.started,
            finished: ctx.finished,
        });
    }
    return list;
}
