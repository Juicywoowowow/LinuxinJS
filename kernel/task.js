/**
 * LinuxJS - Task (Process) Management
 *
 * On-memory task_struct layout (128 bytes):
 * struct task_struct {
 *     u64 pid;              // offset 0: process ID
 *     u64 ppid;             // offset 8: parent process ID
 *     u64 state;            // offset 16: task state
 *     u64 flags;            // offset 24: task flags
 *     u64 exit_code;        // offset 32: exit code
 *     u64 uid;              // offset 40: user ID
 *     u64 gid;              // offset 48: group ID
 *     u64 cwd_ino;          // offset 56: current working directory inode
 *     u64 fd_table;         // offset 64: pointer to file descriptor table
 *     u64 start_time;       // offset 72: process start time
 *     u64 cpu_time;         // offset 80: CPU time used
 *     u64 timeslice;        // offset 88: remaining time slice
 *     u64 priority;         // offset 96: scheduling priority
 *     u64 policy;           // offset 104: scheduling policy
 *     list_head tasks;      // offset 112: task list (16 bytes)
 * };
 */

import { NULL, u64 } from '@include/types.js';
import {
    MAX_TASKS, MAX_FD, INIT_PID, KERNEL_PID, ROOT_INO,
    TASK_RUNNING, TASK_INTERRUPTIBLE, TASK_ZOMBIE, TASK_DEAD,
    TF_KTHREAD, TF_IDLE, TF_EXITING,
    SCHED_NORMAL, DEFAULT_TIMESLICE
} from '@include/const.js';
import { ESRCH, ENOMEM, EAGAIN, EINVAL } from '@include/errno.js';
import { read_u64, write_u64, memzero } from '@lib/mem.js';
import { LIST_HEAD, list_head_init, list_add, list_add_tail, list_del, list_iterate, list_empty } from '@lib/list.js';
import { kmalloc, kfree } from '@mm/alloc.js';
import { pr_info, pr_debug, pr_err, pr_warn } from '@kernel/printk.js';

// Task structure offsets (128 bytes total)
export const TASK_STRUCT = {
    size: 128n,
    pid: 0n,
    ppid: 8n,
    state: 16n,
    flags: 24n,
    exit_code: 32n,
    uid: 40n,
    gid: 48n,
    cwd_ino: 56n,
    fd_table: 64n,
    start_time: 72n,
    cpu_time: 80n,
    timeslice: 88n,
    priority: 96n,
    policy: 104n,
    tasks: 112n,      // list_head (16 bytes)
};

// File descriptor entry (16 bytes)
export const FD_ENTRY = {
    size: 16n,
    file_ptr: 0n,     // Pointer to file structure
    flags: 8n,        // File descriptor flags
};

// Task state names for debugging
const STATE_NAMES = ['RUNNING', 'INTERRUPTIBLE', 'UNINTERRUPTIBLE', 'ZOMBIE', 'STOPPED', 'DEAD'];

// Global task management
let task_list_head = NULL;     // Head of all tasks list
let current_task = NULL;       // Currently running task
let next_pid = 1n;             // Next available PID
let nr_tasks = 0n;             // Number of tasks
let init_task = NULL;          // The init process (PID 1)

// Task hash table for fast PID lookup
let task_hash = new Map();     // pid -> task_struct pointer

// Task name registry (JS strings can't be stored in raw memory)
let task_names = new Map();    // pid -> name string

/**
 * Get current timestamp in milliseconds
 */
function current_time_ms() {
    return BigInt(Date.now());
}

/**
 * Initialize task subsystem
 */
export function task_init() {
    // Allocate task list head
    task_list_head = kmalloc(LIST_HEAD.size);
    if (task_list_head === NULL) {
        pr_err('task: failed to allocate task list head');
        return -ENOMEM;
    }
    list_head_init(task_list_head);

    pr_info('task: task subsystem initialized');
    return 0n;
}

/**
 * Allocate a new PID
 */
function alloc_pid() {
    // Simple linear allocation - find next free PID
    for (let i = 0n; i < MAX_TASKS; i++) {
        const pid = ((next_pid + i - 1n) % (MAX_TASKS - 1n)) + 1n;
        if (!task_hash.has(pid)) {
            next_pid = pid + 1n;
            return pid;
        }
    }
    return -EAGAIN;  // No PIDs available
}

/**
 * Allocate file descriptor table
 */
function alloc_fd_table() {
    const size = MAX_FD * FD_ENTRY.size;
    const table = kmalloc(size);
    if (table !== NULL) {
        memzero(table, size);
    }
    return table;
}

/**
 * Free file descriptor table
 */
function free_fd_table(table) {
    if (table !== NULL) {
        kfree(table);
    }
}

/**
 * Allocate and initialize a new task_struct
 */
export function alloc_task_struct() {
    const task = kmalloc(TASK_STRUCT.size);
    if (task === NULL) {
        pr_err('task: failed to allocate task_struct');
        return NULL;
    }

    memzero(task, TASK_STRUCT.size);

    // Initialize list head
    list_head_init(task + TASK_STRUCT.tasks);

    return task;
}

/**
 * Free task_struct and associated resources
 */
export function free_task_struct(task) {
    if (task === NULL) return;

    // Free FD table
    const fd_table = read_u64(task + TASK_STRUCT.fd_table);
    free_fd_table(fd_table);

    // Free task_struct itself
    kfree(task);
}

/**
 * Create a new task (process)
 * @param {string} name - Task name (for debugging)
 * @param {bigint} flags - Task flags
 * @returns {bigint} task pointer or error
 */
export function task_create(name, flags = 0n) {
    if (nr_tasks >= MAX_TASKS) {
        pr_err('task: maximum tasks reached');
        return -EAGAIN;
    }

    // Allocate task structure
    const task = alloc_task_struct();
    if (task === NULL) {
        return -ENOMEM;
    }

    // Allocate PID
    const pid = alloc_pid();
    if (pid < 0n) {
        free_task_struct(task);
        return pid;
    }

    // Allocate file descriptor table
    const fd_table = alloc_fd_table();
    if (fd_table === NULL) {
        free_task_struct(task);
        return -ENOMEM;
    }

    // Initialize task fields
    const now = current_time_ms();
    const ppid = current_task !== NULL ? task_get_pid(current_task) : 0n;

    write_u64(task + TASK_STRUCT.pid, pid);
    write_u64(task + TASK_STRUCT.ppid, ppid);
    write_u64(task + TASK_STRUCT.state, TASK_RUNNING);
    write_u64(task + TASK_STRUCT.flags, flags);
    write_u64(task + TASK_STRUCT.exit_code, 0n);
    write_u64(task + TASK_STRUCT.uid, 0n);       // root
    write_u64(task + TASK_STRUCT.gid, 0n);       // root
    write_u64(task + TASK_STRUCT.cwd_ino, ROOT_INO);
    write_u64(task + TASK_STRUCT.fd_table, fd_table);
    write_u64(task + TASK_STRUCT.start_time, now);
    write_u64(task + TASK_STRUCT.cpu_time, 0n);
    write_u64(task + TASK_STRUCT.timeslice, DEFAULT_TIMESLICE);
    write_u64(task + TASK_STRUCT.priority, 20n);  // Default nice value
    write_u64(task + TASK_STRUCT.policy, SCHED_NORMAL);

    // Add to task list
    list_add_tail(task + TASK_STRUCT.tasks, task_list_head);

    // Add to hash table and name registry
    task_hash.set(pid, task);
    task_names.set(pid, name);
    nr_tasks++;

    // Track init task
    if (pid === INIT_PID) {
        init_task = task;
    }

    pr_debug('task: created task %d (name=%s, flags=%x)', pid, name, flags);
    return task;
}

/**
 * Get task name by PID
 */
export function task_get_name(pid) {
    return task_names.get(pid) || 'unknown';
}

/**
 * Get name from task pointer
 */
export function task_name(task) {
    if (task === NULL) return 'null';
    const pid = task_get_pid(task);
    return task_names.get(pid) || 'unknown';
}

/**
 * Find task by PID
 */
export function find_task_by_pid(pid) {
    return task_hash.get(pid) || NULL;
}

/**
 * Get current task
 */
export function get_current() {
    return current_task;
}

/**
 * Set current task (called by scheduler)
 */
export function set_current(task) {
    current_task = task;
}

/**
 * Get init task
 */
export function get_init_task() {
    return init_task;
}

// ==========================================
// Task Field Accessors
// ==========================================

export function task_get_pid(task) {
    return task !== NULL ? read_u64(task + TASK_STRUCT.pid) : 0n;
}

export function task_get_ppid(task) {
    return task !== NULL ? read_u64(task + TASK_STRUCT.ppid) : 0n;
}

export function task_get_state(task) {
    return task !== NULL ? read_u64(task + TASK_STRUCT.state) : TASK_DEAD;
}

export function task_get_flags(task) {
    return task !== NULL ? read_u64(task + TASK_STRUCT.flags) : 0n;
}

export function task_get_exit_code(task) {
    return task !== NULL ? read_u64(task + TASK_STRUCT.exit_code) : 0n;
}

export function task_get_uid(task) {
    return task !== NULL ? read_u64(task + TASK_STRUCT.uid) : 0n;
}

export function task_get_gid(task) {
    return task !== NULL ? read_u64(task + TASK_STRUCT.gid) : 0n;
}

export function task_get_cwd(task) {
    return task !== NULL ? read_u64(task + TASK_STRUCT.cwd_ino) : ROOT_INO;
}

export function task_get_fd_table(task) {
    return task !== NULL ? read_u64(task + TASK_STRUCT.fd_table) : NULL;
}

export function task_get_start_time(task) {
    return task !== NULL ? read_u64(task + TASK_STRUCT.start_time) : 0n;
}

export function task_get_cpu_time(task) {
    return task !== NULL ? read_u64(task + TASK_STRUCT.cpu_time) : 0n;
}

export function task_get_timeslice(task) {
    return task !== NULL ? read_u64(task + TASK_STRUCT.timeslice) : 0n;
}

export function task_get_priority(task) {
    return task !== NULL ? read_u64(task + TASK_STRUCT.priority) : 20n;
}

export function task_get_policy(task) {
    return task !== NULL ? read_u64(task + TASK_STRUCT.policy) : SCHED_NORMAL;
}

// ==========================================
// Task Field Setters
// ==========================================

export function task_set_state(task, state) {
    if (task !== NULL) {
        write_u64(task + TASK_STRUCT.state, state);
    }
}

export function task_set_flags(task, flags) {
    if (task !== NULL) {
        write_u64(task + TASK_STRUCT.flags, flags);
    }
}

export function task_set_exit_code(task, code) {
    if (task !== NULL) {
        write_u64(task + TASK_STRUCT.exit_code, code);
    }
}

export function task_set_uid(task, uid) {
    if (task !== NULL) {
        write_u64(task + TASK_STRUCT.uid, uid);
    }
}

export function task_set_gid(task, gid) {
    if (task !== NULL) {
        write_u64(task + TASK_STRUCT.gid, gid);
    }
}

export function task_set_cwd(task, cwd_ino) {
    if (task !== NULL) {
        write_u64(task + TASK_STRUCT.cwd_ino, cwd_ino);
    }
}

export function task_set_timeslice(task, timeslice) {
    if (task !== NULL) {
        write_u64(task + TASK_STRUCT.timeslice, timeslice);
    }
}

export function task_set_priority(task, priority) {
    if (task !== NULL) {
        write_u64(task + TASK_STRUCT.priority, priority);
    }
}

export function task_add_cpu_time(task, time) {
    if (task !== NULL) {
        const current = read_u64(task + TASK_STRUCT.cpu_time);
        write_u64(task + TASK_STRUCT.cpu_time, current + time);
    }
}

// ==========================================
// File Descriptor Management
// ==========================================

/**
 * Allocate a file descriptor for task
 * @returns {bigint} fd number or -EMFILE
 */
export function task_alloc_fd(task) {
    if (task === NULL) return -EINVAL;

    const fd_table = task_get_fd_table(task);
    if (fd_table === NULL) return -EINVAL;

    // Find first free fd
    for (let fd = 0n; fd < MAX_FD; fd++) {
        const entry = fd_table + fd * FD_ENTRY.size;
        const file_ptr = read_u64(entry + FD_ENTRY.file_ptr);
        if (file_ptr === 0n) {
            return fd;
        }
    }

    return -24n;  // EMFILE - too many open files
}

/**
 * Get file pointer for fd
 */
export function task_get_file(task, fd) {
    if (task === NULL || fd < 0n || fd >= MAX_FD) return NULL;

    const fd_table = task_get_fd_table(task);
    if (fd_table === NULL) return NULL;

    const entry = fd_table + fd * FD_ENTRY.size;
    return read_u64(entry + FD_ENTRY.file_ptr);
}

/**
 * Set file pointer for fd
 */
export function task_set_file(task, fd, file_ptr) {
    if (task === NULL || fd < 0n || fd >= MAX_FD) return -EINVAL;

    const fd_table = task_get_fd_table(task);
    if (fd_table === NULL) return -EINVAL;

    const entry = fd_table + fd * FD_ENTRY.size;
    write_u64(entry + FD_ENTRY.file_ptr, file_ptr);
    return 0n;
}

/**
 * Close fd
 */
export function task_close_fd(task, fd) {
    return task_set_file(task, fd, 0n);
}

// ==========================================
// Task Iteration
// ==========================================

/**
 * Iterate over all tasks
 * @returns {Array} Array of task pointers
 */
export function for_each_task() {
    const tasks = [];
    const entries = list_iterate(task_list_head);

    for (const list_ptr of entries) {
        const task = list_ptr - TASK_STRUCT.tasks;
        tasks.push(task);
    }

    return tasks;
}

/**
 * Count runnable tasks
 */
export function count_runnable_tasks() {
    let count = 0n;
    const tasks = for_each_task();

    for (const task of tasks) {
        const state = task_get_state(task);
        if (state === TASK_RUNNING) {
            count++;
        }
    }

    return count;
}

/**
 * Get number of tasks
 */
export function get_nr_tasks() {
    return nr_tasks;
}

/**
 * Get task state name
 */
export function task_state_name(state) {
    return STATE_NAMES[Number(state)] || 'UNKNOWN';
}

/**
 * Get task statistics for debugging
 */
export function task_stats() {
    return {
        nr_tasks,
        nr_runnable: count_runnable_tasks(),
        current_pid: current_task !== NULL ? task_get_pid(current_task) : 0n,
    };
}

/**
 * Print task info (for debugging)
 */
export function task_debug_info(task) {
    if (task === NULL) return null;

    return {
        pid: task_get_pid(task),
        ppid: task_get_ppid(task),
        state: task_state_name(task_get_state(task)),
        uid: task_get_uid(task),
        gid: task_get_gid(task),
        cwd: task_get_cwd(task),
        cpu_time: task_get_cpu_time(task),
        priority: task_get_priority(task),
    };
}

/**
 * Remove a task from the task list and cleanup registries
 * Called when reaping a zombie
 */
export function remove_task(task, pid) {
    if (task === NULL) return;

    // Remove from linked list
    list_del(task + TASK_STRUCT.tasks);

    // Remove from hash table
    task_hash.delete(pid);

    // Remove from name registry
    task_names.delete(pid);

    // Decrement task count
    nr_tasks--;

    // Free task memory
    free_task_struct(task);

    pr_debug('task: removed task %d from system', pid);
}
