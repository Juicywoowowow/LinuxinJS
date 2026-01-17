/**
 * LinuxJS - Process Status (ps) Program
 * List running processes
 */

export const name = 'ps';
export const description = 'List running processes';
export const usage = 'ps [-a] [-l] [-f]';

import {
    for_each_task, task_get_pid, task_get_ppid,
    task_get_state, task_get_uid, task_get_gid,
    task_get_cpu_time, task_get_priority, task_get_flags,
    task_state_name, get_nr_tasks, task_get_name
} from '@kernel/task.js';
import { TF_KTHREAD } from '@include/const.js';

/**
 * Main entry point
 */
export async function main(args, env) {
    const { writeln } = env;

    // Parse arguments
    let showAll = false;
    let longFormat = false;
    let fullFormat = false;

    for (const arg of args) {
        if (arg === '-a' || arg === '--all') {
            showAll = true;
        } else if (arg === '-l' || arg === '--long') {
            longFormat = true;
        } else if (arg === '-f' || arg === '--full') {
            fullFormat = true;
        } else if (arg === '-h' || arg === '--help') {
            writeln(`Usage: ${usage}`);
            writeln('  -a  Show all processes');
            writeln('  -l  Long format (more details)');
            writeln('  -f  Full format (most details)');
            return 0;
        }
    }

    const tasks = for_each_task();

    if (tasks.length === 0) {
        writeln('No processes');
        return 0;
    }

    if (fullFormat) {
        // Full format: UID PID PPID PRI STAT TIME CMD
        writeln('UID   PID  PPID PRI STAT     TIME CMD');
        writeln('─'.repeat(50));

        for (const task of tasks) {
            const pid = task_get_pid(task);
            const ppid = task_get_ppid(task);
            const uid = task_get_uid(task);
            const state = task_get_state(task);
            const priority = task_get_priority(task);
            const cpu_time = task_get_cpu_time(task);
            const flags = task_get_flags(task);
            const name = task_get_name(pid);

            const stateName = task_state_name(state).slice(0, 1);

            // Format CPU time as HH:MM:SS
            const secs = cpu_time / 1000n;
            const mins = secs / 60n;
            const hours = mins / 60n;
            const timeStr = `${pad2(hours)}:${pad2(mins % 60n)}:${pad2(secs % 60n)}`;

            writeln(`${pad(uid, 5)} ${pad(pid, 4)} ${pad(ppid, 5)} ${pad(priority, 3)} ${stateName.padEnd(4)} ${timeStr} ${name}`);
        }
    } else if (longFormat) {
        // Long format: F S UID PID PPID PRI TIME CMD
        writeln('F S   UID   PID  PPID PRI     TIME CMD');
        writeln('─'.repeat(48));

        for (const task of tasks) {
            const pid = task_get_pid(task);
            const ppid = task_get_ppid(task);
            const uid = task_get_uid(task);
            const state = task_get_state(task);
            const priority = task_get_priority(task);
            const cpu_time = task_get_cpu_time(task);
            const flags = task_get_flags(task);
            const name = task_get_name(pid);

            const flagChar = (flags & TF_KTHREAD) !== 0n ? '1' : '0';
            const stateName = task_state_name(state).slice(0, 1);
            const timeMs = Number(cpu_time);
            const timeSec = (timeMs / 1000).toFixed(1);

            writeln(`${flagChar} ${stateName} ${pad(uid, 5)} ${pad(pid, 5)} ${pad(ppid, 5)} ${pad(priority, 3)} ${timeSec.padStart(8)}s ${name}`);
        }
    } else {
        // Default: PID STAT TIME CMD
        writeln('  PID STAT     TIME CMD');
        writeln('─'.repeat(35));

        for (const task of tasks) {
            const pid = task_get_pid(task);
            const state = task_get_state(task);
            const cpu_time = task_get_cpu_time(task);
            const flags = task_get_flags(task);
            const name = task_get_name(pid);

            // Skip kernel threads unless -a
            if (!showAll && (flags & TF_KTHREAD) !== 0n) {
                continue;
            }

            const stateName = task_state_name(state).slice(0, 4).padEnd(4);
            const timeMs = Number(cpu_time);
            const timeSec = (timeMs / 1000).toFixed(1);

            writeln(`${pad(pid, 5)} ${stateName} ${timeSec.padStart(8)}s ${name}`);
        }
    }

    writeln('');
    writeln(`Total: ${get_nr_tasks()} processes`);

    return 0;
}

/**
 * Pad a bigint to width
 */
function pad(n, width) {
    return n.toString().padStart(width);
}

/**
 * Pad to 2 digits
 */
function pad2(n) {
    return n.toString().padStart(2, '0');
}
