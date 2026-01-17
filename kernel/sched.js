/**
 * LinuxJS - Process Scheduler
 *
 * Simple Round-Robin scheduler with priority support.
 * In this JS-based system, we don't have true preemption,
 * so tasks cooperatively yield via async/await boundaries.
 */

import { NULL } from '@include/types.js';
import {
    TASK_RUNNING, TASK_INTERRUPTIBLE, TASK_UNINTERRUPTIBLE,
    TASK_ZOMBIE, TASK_STOPPED, TASK_DEAD,
    DEFAULT_TIMESLICE, SCHED_RR, SCHED_FIFO, SCHED_NORMAL
} from '@include/const.js';
import { pr_info, pr_debug, pr_warn } from '@kernel/printk.js';
import {
    for_each_task, get_current, set_current,
    task_get_pid, task_get_state, task_get_timeslice,
    task_get_priority, task_get_policy,
    task_set_state, task_set_timeslice, task_add_cpu_time
} from './task.js';

// Scheduler state
let sched_initialized = false;
let run_queue = [];              // Tasks ready to run
let wait_queue = [];             // Tasks waiting for events
let sched_tick_count = 0n;       // Scheduler tick counter
let context_switches = 0n;       // Number of context switches
let idle_task = NULL;            // Idle task (when nothing to run)

// Timing
let last_tick_time = 0n;
let tick_interval = 10n;         // 10ms per scheduler tick

/**
 * Initialize scheduler
 */
export function sched_init() {
    if (sched_initialized) return 0n;

    run_queue = [];
    wait_queue = [];
    last_tick_time = BigInt(Date.now());

    sched_initialized = true;
    pr_info('sched: scheduler initialized (Round-Robin)');

    return 0n;
}

/**
 * Add task to run queue
 */
export function enqueue_task(task) {
    if (task === NULL) return;

    const state = task_get_state(task);
    if (state !== TASK_RUNNING) return;

    // Don't add duplicates
    if (!run_queue.includes(task)) {
        // Insert based on priority (lower number = higher priority)
        const priority = task_get_priority(task);
        let inserted = false;

        for (let i = 0; i < run_queue.length; i++) {
            const other_priority = task_get_priority(run_queue[i]);
            if (priority < other_priority) {
                run_queue.splice(i, 0, task);
                inserted = true;
                break;
            }
        }

        if (!inserted) {
            run_queue.push(task);
        }

        pr_debug('sched: enqueued task %d (queue size=%d)', task_get_pid(task), run_queue.length);
    }
}

/**
 * Remove task from run queue
 */
export function dequeue_task(task) {
    const idx = run_queue.indexOf(task);
    if (idx !== -1) {
        run_queue.splice(idx, 1);
        pr_debug('sched: dequeued task %d', task_get_pid(task));
    }
}

/**
 * Wake up a sleeping task
 */
export function wake_up_task(task) {
    if (task === NULL) return;

    const state = task_get_state(task);
    if (state === TASK_INTERRUPTIBLE || state === TASK_UNINTERRUPTIBLE) {
        task_set_state(task, TASK_RUNNING);
        task_set_timeslice(task, DEFAULT_TIMESLICE);
        enqueue_task(task);
        pr_debug('sched: woke up task %d', task_get_pid(task));
    }
}

/**
 * Put current task to sleep
 */
export function sleep_task(task, interruptible = true) {
    if (task === NULL) return;

    dequeue_task(task);
    task_set_state(task, interruptible ? TASK_INTERRUPTIBLE : TASK_UNINTERRUPTIBLE);

    // Add to wait queue
    if (!wait_queue.includes(task)) {
        wait_queue.push(task);
    }

    pr_debug('sched: task %d sleeping', task_get_pid(task));
}

/**
 * Pick next task to run (Round-Robin with priority)
 */
function pick_next_task() {
    // Rebuild run queue from all tasks
    run_queue = [];

    const tasks = for_each_task();
    for (const task of tasks) {
        const state = task_get_state(task);
        if (state === TASK_RUNNING) {
            enqueue_task(task);
        }
    }

    if (run_queue.length === 0) {
        return idle_task;  // Nothing to run
    }

    // For Round-Robin, we rotate the queue
    // Take first task and move it to end
    const next = run_queue.shift();

    // Re-add to end for next round (if still runnable)
    if (task_get_state(next) === TASK_RUNNING) {
        run_queue.push(next);
    }

    return next;
}

/**
 * Scheduler tick - called periodically
 * Returns true if a context switch should happen
 */
export function scheduler_tick() {
    const now = BigInt(Date.now());
    const elapsed = now - last_tick_time;
    last_tick_time = now;

    sched_tick_count++;

    const current = get_current();
    if (current === NULL) return true;

    // Account CPU time
    task_add_cpu_time(current, elapsed);

    // Decrease timeslice
    const timeslice = task_get_timeslice(current);
    const new_timeslice = timeslice > elapsed ? timeslice - elapsed : 0n;
    task_set_timeslice(current, new_timeslice);

    // Check if timeslice expired
    if (new_timeslice === 0n) {
        pr_debug('sched: task %d timeslice expired', task_get_pid(current));
        task_set_timeslice(current, DEFAULT_TIMESLICE);
        return true;  // Request context switch
    }

    return false;
}

/**
 * Schedule - pick next task and switch to it
 * In JS, this is cooperative - called when task yields
 */
export function schedule() {
    const prev = get_current();
    const next = pick_next_task();

    if (next === NULL || next === prev) {
        return;  // Nothing to switch to
    }

    // Context switch
    context_switches++;
    set_current(next);

    pr_debug('sched: switch %d -> %d',
        prev !== NULL ? task_get_pid(prev) : 0n,
        task_get_pid(next));
}

/**
 * Yield CPU to another task
 * Called by tasks to give up CPU voluntarily
 */
export function sched_yield() {
    const current = get_current();
    if (current !== NULL) {
        // Reset timeslice and reschedule
        task_set_timeslice(current, DEFAULT_TIMESLICE);
    }
    schedule();
}

/**
 * Set idle task (runs when nothing else to do)
 */
export function set_idle_task(task) {
    idle_task = task;
}

/**
 * Get scheduler statistics
 */
export function sched_stats() {
    return {
        tick_count: sched_tick_count,
        context_switches,
        run_queue_len: run_queue.length,
        wait_queue_len: wait_queue.length,
        current: get_current(),
    };
}

/**
 * Check if task should be preempted
 * In cooperative scheduling, this is just advisory
 */
export function need_resched() {
    const current = get_current();
    if (current === NULL) return true;

    const timeslice = task_get_timeslice(current);
    return timeslice === 0n;
}

/**
 * Wait for event (simple implementation)
 * Task sleeps and wakes when condition becomes true
 */
export async function wait_event(task, condition_fn, timeout_ms = 0n) {
    if (task === NULL) return -1n;

    const start = BigInt(Date.now());

    while (!condition_fn()) {
        // Check timeout
        if (timeout_ms > 0n) {
            const elapsed = BigInt(Date.now()) - start;
            if (elapsed >= timeout_ms) {
                return -110n;  // ETIMEDOUT
            }
        }

        // Sleep briefly to allow other work
        await new Promise(resolve => setTimeout(resolve, 10));

        // Check if task was killed
        const state = task_get_state(task);
        if (state === TASK_ZOMBIE || state === TASK_DEAD) {
            return -1n;
        }
    }

    return 0n;
}

/**
 * Set task nice value (priority adjustment)
 */
export function set_task_nice(task, nice) {
    if (task === NULL) return -1n;

    // Nice values: -20 (highest priority) to 19 (lowest)
    // We store as priority: 0-39 (nice + 20)
    const clamped = nice < -20n ? -20n : (nice > 19n ? 19n : nice);
    const priority = clamped + 20n;

    task_set_timeslice(task, DEFAULT_TIMESLICE);

    // Update position in run queue
    dequeue_task(task);
    enqueue_task(task);

    return 0n;
}

/**
 * Get running task count
 */
export function get_running_count() {
    return BigInt(run_queue.length);
}

/**
 * Debug: print run queue
 */
export function debug_run_queue() {
    pr_debug('sched: run queue (%d tasks):', run_queue.length);
    for (const task of run_queue) {
        const pid = task_get_pid(task);
        const pri = task_get_priority(task);
        const ts = task_get_timeslice(task);
        pr_debug('  PID %d: priority=%d timeslice=%d', pid, pri, ts);
    }
}
