/**
 * LinuxJS - List Open Files (lsof) Program
 * Shows open file descriptors per process
 */

export const name = 'lsof';
export const description = 'List open files per process';
export const usage = 'lsof [-p pid]';

import {
    for_each_task, task_get_pid, task_get_fd_table, task_get_name,
    FD_ENTRY
} from '@kernel/task.js';
import { MAX_FD } from '@include/const.js';
import { read_u64 } from '@lib/mem.js';
import { NULL } from '@include/types.js';
import { list_open_files, file_table_stats } from '@fs/file.js';

/**
 * Main entry point
 */
export async function main(args, env) {
    const { writeln } = env;

    // Parse arguments
    let filterPid = null;

    for (let i = 0; i < args.length; i++) {
        if (args[i] === '-p' && args[i + 1]) {
            filterPid = BigInt(args[i + 1]);
            i++;
        } else if (args[i] === '-h' || args[i] === '--help') {
            writeln(`Usage: ${usage}`);
            writeln('  -p pid  Show only files for specified PID');
            return 0;
        }
    }

    const tasks = for_each_task();

    writeln('COMMAND     PID    FD  TYPE    SIZE/OFF  NAME');
    writeln('─'.repeat(55));

    let totalFds = 0;

    for (const task of tasks) {
        const pid = task_get_pid(task);

        if (filterPid !== null && pid !== filterPid) {
            continue;
        }

        const name = task_get_name(pid);
        const fd_table = task_get_fd_table(task);

        if (fd_table === NULL) {
            continue;
        }

        // Scan FD table for open files
        for (let fd = 0n; fd < MAX_FD; fd++) {
            const entry = fd_table + fd * FD_ENTRY.size;
            const file_id = read_u64(entry + FD_ENTRY.file_ptr);

            if (file_id !== 0n) {
                totalFds++;

                // Format: COMMAND PID FD TYPE SIZE NAME
                const cmdPad = name.padEnd(10).slice(0, 10);
                const pidPad = pid.toString().padStart(5);
                const fdPad = fd.toString().padStart(4);
                const typeStr = 'REG'.padEnd(6);  // Regular file (simplified)
                const sizeStr = '-'.padStart(8);  // Size not tracked at FD level

                writeln(`${cmdPad} ${pidPad} ${fdPad}  ${typeStr}  ${sizeStr}  file:${file_id}`);
            }
        }
    }

    if (totalFds === 0) {
        writeln('(no open files)');
    }

    writeln('');

    // Show file table stats
    const stats = file_table_stats();
    writeln(`Global file table: ${stats.open_files}/${stats.max_files} entries used`);

    return 0;
}
