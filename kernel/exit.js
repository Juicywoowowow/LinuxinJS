/**
 * LinuxJS - Process Termination
 *
 * Handles process exit, zombie reaping, and resource cleanup.
 */

import { NULL } from '@include/types.js';
import {
    MAX_FD, INIT_PID,
    TASK_RUNNING, TASK_ZOMBIE, TASK_DEAD,
    TF_EXITING, SIGCHLD
} from '@include/const.js';
import { ESRCH, EINVAL, ECHILD } from '@include/errno.js';
import { read_u64, write_u64 } from '@lib/mem.js';
import { pr_info, pr_debug, pr_warn } from '@kernel/printk.js';
import {
    get_current, set_current, find_task_by_pid, for_each_task,
    get_init_task, free_task_struct, remove_task,
    task_get_pid, task_get_ppid, task_get_state, task_get_flags,
    task_get_exit_code, task_get_fd_table,
    task_set_state, task_set_flags, task_set_exit_code,
    task_close_fd, TASK_STRUCT, FD_ENTRY
} from './task.js';
import { dequeue_task, schedule } from './sched.js';
import { clear_task_entry } from './fork.js';
import { emit } from './signal.js';

// Track zombie processes for wait()
const zombie_queue = new Map();  // ppid -> [child_pids]

/**
 * Exit current process
 * @param {bigint} exit_code - Exit status
 */
export function do_exit(exit_code) {
    const current = get_current();
    if (current === NULL) {
        pr_warn('exit: no current task');
        return;
    }

    const pid = task_get_pid(current);
    const ppid = task_get_ppid(current);

    pr_debug('exit: task %d exiting with code %d', pid, ppid);

    // Mark as exiting
    const flags = task_get_flags(current);
    task_set_flags(current, flags | TF_EXITING);

    // Close all file descriptors
    const fd_table = task_get_fd_table(current);
    if (fd_table !== NULL) {
        for (let fd = 0n; fd < MAX_FD; fd++) {
            const entry = fd_table + fd * FD_ENTRY.size;
            const file_ptr = read_u64(entry + FD_ENTRY.file_ptr);
            if (file_ptr !== 0n) {
                // In real implementation, we'd call do_close() here TODO:
                task_close_fd(current, fd);
            }
        }
    }

    // Clear task entry point
    clear_task_entry(pid);

    // Set exit code
    task_set_exit_code(current, exit_code);

    // Become a zombie (wait for parent to reap)
    task_set_state(current, TASK_ZOMBIE);
    dequeue_task(current);

    // Add to zombie queue for parent
    if (!zombie_queue.has(ppid)) {
        zombie_queue.set(ppid, []);
    }
    zombie_queue.get(ppid).push(pid);

    // Reparent children to init
    reparent_children(pid);

    // Signal parent (SIGCHLD)
    const parent = find_task_by_pid(ppid);
    if (parent !== NULL) {
        emit('signal.process', { sig: SIGCHLD, pid: ppid, from: pid });
    }

    pr_info('exit: task %d became zombie (code=%d)', pid, exit_code);

    // Schedule another task
    schedule();
}

/**
 * Exit group - exit all threads in thread group
 * For now, same as do_exit
 */
export function do_exit_group(exit_code) {
    do_exit(exit_code);
}

/**
 * Reparent orphaned children to init
 */
function reparent_children(dying_pid) {
    const init_task = get_init_task();
    const init_pid = init_task !== NULL ? task_get_pid(init_task) : INIT_PID;

    const tasks = for_each_task();
    for (const task of tasks) {
        const ppid = task_get_ppid(task);
        if (ppid === dying_pid) {
            // Reparent to init
            write_u64(task + TASK_STRUCT.ppid, init_pid);
            pr_debug('exit: reparented task %d to init', task_get_pid(task));

            // If child is zombie, init needs to reap it
            const state = task_get_state(task);
            if (state === TASK_ZOMBIE) {
                const child_pid = task_get_pid(task);
                if (!zombie_queue.has(init_pid)) {
                    zombie_queue.set(init_pid, []);
                }
                zombie_queue.get(init_pid).push(child_pid);
            }
        }
    }
}

/**
 * Wait for child process
 * @param {bigint} pid - PID to wait for (-1 = any child)
 * @param {bigint} options - Wait options
 * @returns {Object} { pid, status } or error
 */
export function do_wait(pid, options = 0n) {
    const current = get_current();
    if (current === NULL) {
        return { error: -EINVAL };
    }

    const my_pid = task_get_pid(current);

    // Get zombies for this parent
    const zombies = zombie_queue.get(my_pid) || [];

    if (pid === -1n) {
        // Wait for any child
        if (zombies.length === 0) {
            // Check if we have any children at all
            const has_children = for_each_task().some(
                task => task_get_ppid(task) === my_pid
            );

            if (!has_children) {
                return { error: -ECHILD };
            }

            // No zombies yet - would block (return EAGAIN for non-blocking)
            if (options & 1n) {  // WNOHANG
                return { pid: 0n, status: 0n };
            }

            // In real implementation, we'd sleep here
            return { error: -ECHILD };
        }

        // Reap first zombie
        const child_pid = zombies.shift();
        return reap_zombie(child_pid);

    } else if (pid > 0n) {
        // Wait for specific child
        const idx = zombies.indexOf(pid);
        if (idx === -1) {
            // Check if this child exists
            const child = find_task_by_pid(pid);
            if (child === NULL) {
                return { error: -ECHILD };
            }

            // Child exists but not zombie yet
            if (options & 1n) {  // WNOHANG
                return { pid: 0n, status: 0n };
            }

            return { error: -ECHILD };
        }

        // Reap this specific zombie
        zombies.splice(idx, 1);
        return reap_zombie(pid);

    } else if (pid === 0n) {
        // Wait for any child in same process group (treat as -1)
        return do_wait(-1n, options);

    } else {
        // Wait for any child in process group |pid|
        return do_wait(-1n, options);
    }
}

/**
 * Reap a zombie process and free its resources
 */
export function reap_zombie(pid) {
    const zombie = find_task_by_pid(pid);
    if (zombie === NULL) {
        return { error: -ESRCH };
    }

    const state = task_get_state(zombie);
    if (state !== TASK_ZOMBIE) {
        return { error: -EINVAL };
    }

    const exit_code = task_get_exit_code(zombie);

    // Mark as dead and remove from task list
    task_set_state(zombie, TASK_DEAD);

    // Actually remove from the task management
    remove_task(zombie, pid);

    pr_debug('exit: reaped zombie %d (code=%d)', pid, exit_code);

    // Construct wait status
    // Low 8 bits = signal if killed, high 8 bits = exit code if exited normally
    const status = (exit_code & 0xFFn) << 8n;

    return { pid, status };
}

/**
 * Waitpid - wait for specific process
 */
export function do_waitpid(pid, options) {
    return do_wait(pid, options);
}

/**
 * Wait options
 */
export const WNOHANG   = 1n;   // Don't block
export const WUNTRACED = 2n;   // Also report stopped children
export const WCONTINUED = 8n; // Also report continued children

/**
 * Wait status macros
 */
export function WIFEXITED(status) {
    return (status & 0x7Fn) === 0n;
}

export function WEXITSTATUS(status) {
    return (status >> 8n) & 0xFFn;
}

export function WIFSIGNALED(status) {
    return (status & 0x7Fn) !== 0n && (status & 0x7Fn) !== 0x7Fn;
}

export function WTERMSIG(status) {
    return status & 0x7Fn;
}

export function WIFSTOPPED(status) {
    return (status & 0xFFn) === 0x7Fn;
}

export function WSTOPSIG(status) {
    return (status >> 8n) & 0xFFn;
}

/**
 * Kill a process
 */
export function do_kill(pid, sig) {
    if (pid <= 0n) {
        // Process group kill - not implemented
        return -EINVAL;
    }

    const task = find_task_by_pid(pid);
    if (task === NULL) {
        return -ESRCH;
    }

    // For SIGKILL, force exit
    if (sig === 9n) {  // SIGKILL
        const current = get_current();
        set_current(task);
        do_exit(128n + sig);  // Exit code for killed by signal
        set_current(current);
        return 0n;
    }

    // Emit signal
    emit('signal.process', { sig, pid, from: task_get_pid(get_current()) });

    return 0n;
}

/**
 * Get number of zombie children
 */
export function count_zombies(ppid) {
    const zombies = zombie_queue.get(ppid);
    return zombies ? BigInt(zombies.length) : 0n;
}

/**
 * Auto-reap zombies (for init process)
 * Init should periodically call this to clean up orphaned zombies
 */
export function reap_orphaned_zombies() {
    const init_pid = INIT_PID;
    const zombies = zombie_queue.get(init_pid) || [];

    while (zombies.length > 0) {
        const pid = zombies.shift();
        reap_zombie(pid);
    }
}
