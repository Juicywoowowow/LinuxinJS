/**
 * LinuxJS - Process Creation (fork/exec)
 *
 * Implements fork() and exec() for creating new processes.
 * In JS, we can't truly fork memory, so fork() creates a new
 * task with copied state, and exec() loads new code.
 */

import { NULL } from '@include/types.js';
import {
    MAX_FD, ROOT_INO,
    TASK_RUNNING, TF_KTHREAD
} from '@include/const.js';
import { ENOMEM, EAGAIN, ENOENT, EINVAL } from '@include/errno.js';
import { read_u64, write_u64, memcpy } from '@lib/mem.js';
import { pr_info, pr_debug, pr_err } from '@kernel/printk.js';
import {
    task_create, get_current, find_task_by_pid,
    task_get_pid, task_get_ppid, task_get_uid, task_get_gid,
    task_get_cwd, task_get_fd_table, task_get_flags,
    task_set_uid, task_set_gid, task_set_cwd,
    TASK_STRUCT, FD_ENTRY
} from './task.js';
import { enqueue_task } from './sched.js';

/**
 * Fork current process
 * Creates a new task with copied state from parent
 *
 * @returns {bigint} In parent: child PID, In child: 0, Error: negative
 */
export function do_fork() {
    const parent = get_current();
    if (parent === NULL) {
        pr_err('fork: no current task');
        return -EINVAL;
    }

    const parent_pid = task_get_pid(parent);
    const parent_flags = task_get_flags(parent);

    // Create child task
    const child = task_create(`fork-${parent_pid}`, parent_flags & ~TF_KTHREAD);
    if (child < 0n) {
        return child;  // Error from task_create
    }

    const child_pid = task_get_pid(child);

    // Copy parent state to child
    task_set_uid(child, task_get_uid(parent));
    task_set_gid(child, task_get_gid(parent));
    task_set_cwd(child, task_get_cwd(parent));

    // Copy file descriptors
    const parent_fdt = task_get_fd_table(parent);
    const child_fdt = task_get_fd_table(child);

    if (parent_fdt !== NULL && child_fdt !== NULL) {
        // Copy entire FD table
        memcpy(child_fdt, parent_fdt, MAX_FD * FD_ENTRY.size);
        // Note: In a real implementation, we'd increment file refcounts
    }

    // Add child to run queue
    enqueue_task(child);

    pr_debug('fork: %d -> %d', parent_pid, child_pid);

    // Return child PID to parent
    // Note: In real fork, we'd return 0 to child, but in JS we can't
    // do that directly - the caller handles this differently
    return child_pid;
}

/**
 * Clone flags for clone() syscall (future use)
 */
export const CLONE_VM      = 0x00000100n;  // Share virtual memory
export const CLONE_FS      = 0x00000200n;  // Share filesystem info
export const CLONE_FILES   = 0x00000400n;  // Share file descriptors
export const CLONE_SIGHAND = 0x00000800n;  // Share signal handlers
export const CLONE_THREAD  = 0x00010000n;  // Same thread group

/**
 * Clone - more flexible process creation
 * @param {bigint} flags - Clone flags
 * @returns {bigint} child PID or error
 */
export function do_clone(flags) {
    const parent = get_current();
    if (parent === NULL) {
        return -EINVAL;
    }

    // Create child
    const child = task_create('clone', flags & TF_KTHREAD);
    if (child < 0n) {
        return child;
    }

    const child_pid = task_get_pid(child);

    // Copy or share based on flags
    task_set_uid(child, task_get_uid(parent));
    task_set_gid(child, task_get_gid(parent));

    if (!(flags & CLONE_FS)) {
        task_set_cwd(child, task_get_cwd(parent));
    }

    if (!(flags & CLONE_FILES)) {
        // Copy file descriptors
        const parent_fdt = task_get_fd_table(parent);
        const child_fdt = task_get_fd_table(child);
        if (parent_fdt !== NULL && child_fdt !== NULL) {
            memcpy(child_fdt, parent_fdt, MAX_FD * FD_ENTRY.size);
        }
    }

    enqueue_task(child);

    pr_debug('clone: created task %d (flags=%x)', child_pid, flags);
    return child_pid;
}

/**
 * Vfork - fork with shared address space
 * In our JS model, this is essentially the same as fork
 */
export function do_vfork() {
    return do_fork();
}

/**
 * Spawn a new task to run a function (kernel thread style)
 * This is our JS-friendly way to create processes
 *
 * @param {string} name - Task name
 * @param {Function} entry_fn - Entry point function
 * @param {*} arg - Argument to pass to function
 * @returns {bigint} task PID or error
 */
export function kernel_thread(name, entry_fn, arg = null) {
    const task = task_create(name, TF_KTHREAD);
    if (task < 0n) {
        return task;
    }

    const pid = task_get_pid(task);

    // Store the entry function and arg in a registry
    // (We can't store functions in raw memory)
    task_entry_registry.set(pid, { fn: entry_fn, arg });

    enqueue_task(task);

    pr_debug('fork: created kernel thread %d (%s)', pid, name);
    return pid;
}

// Registry for task entry points (JS functions can't be stored in raw memory)
const task_entry_registry = new Map();

/**
 * Get entry point for task
 */
export function get_task_entry(pid) {
    return task_entry_registry.get(pid);
}

/**
 * Clear entry point when task exits
 */
export function clear_task_entry(pid) {
    task_entry_registry.delete(pid);
}

/**
 * Exec - replace current task's code
 * In JS, we can't truly replace running code, so this
 * sets up a new entry point for the task
 *
 * @param {string} path - Path to executable (future use)
 * @param {Function} entry_fn - Entry function to run
 * @param {Array} args - Arguments
 * @returns {bigint} 0 on success, error otherwise
 */
export function do_exec(path, entry_fn, args = []) {
    const current = get_current();
    if (current === NULL) {
        return -EINVAL;
    }

    const pid = task_get_pid(current);

    // Close any exec-on-close file descriptors (future)

    // Register new entry point
    task_entry_registry.set(pid, { fn: entry_fn, arg: args });

    pr_debug('exec: task %d executing %s', pid, path);

    // In a real exec, we'd load the binary and jump to it
    // Here we just record what should run
    return 0n;
}

/**
 * Execve - exec with environment (stub for future)
 */
export function do_execve(path, argv, envp) {
    // For now, just delegate to exec
    return do_exec(path, null, argv);
}

/**
 * Get parent PID
 */
export function getppid() {
    const current = get_current();
    if (current === NULL) return 0n;
    return task_get_ppid(current);
}

/**
 * Get current PID
 */
export function getpid() {
    const current = get_current();
    if (current === NULL) return 0n;
    return task_get_pid(current);
}

/**
 * Get current UID
 */
export function getuid() {
    const current = get_current();
    if (current === NULL) return 0n;
    return task_get_uid(current);
}

/**
 * Get current GID
 */
export function getgid() {
    const current = get_current();
    if (current === NULL) return 0n;
    return task_get_gid(current);
}

/**
 * Set UID (privileged operation)
 */
export function setuid(uid) {
    const current = get_current();
    if (current === NULL) return -EINVAL;

    // In real Linux, only root can change UID
    const current_uid = task_get_uid(current);
    if (current_uid !== 0n && uid !== current_uid) {
        return -1n;  // EPERM
    }

    task_set_uid(current, uid);
    return 0n;
}

/**
 * Set GID (privileged operation)
 */
export function setgid(gid) {
    const current = get_current();
    if (current === NULL) return -EINVAL;

    const current_uid = task_get_uid(current);
    if (current_uid !== 0n) {
        return -1n;  // EPERM
    }

    task_set_gid(current, gid);
    return 0n;
}
