/**
 * LinuxJS - Virtual Memory Inspector (vmem) Program
 * Shows virtual memory statistics and mappings per process
 */

export const name = 'vmem';
export const description = 'Display virtual memory information';
export const usage = 'vmem [-p pid] [-m] [-v]';

import {
    for_each_task, task_get_pid, task_get_name
} from '@kernel/task.js';
import {
    mm_get, vm_stats, vm_dump_vmas, vm_dump_page_table,
    VIRT_CODE_START, VIRT_HEAP_START, VIRT_STACK_TOP
} from '@mm/vmem.js';
import { pfalloc_stats, PAGE_SIZE } from '@mm/pfalloc.js';

/**
 * Format address as hex
 */
function hex(n, pad = 8) {
    return '0x' + n.toString(16).padStart(pad, '0');
}

/**
 * Format size with units
 */
function formatSize(bytes) {
    const b = BigInt(bytes);
    if (b >= 1024n * 1024n) {
        return `${b / (1024n * 1024n)}MB`;
    } else if (b >= 1024n) {
        return `${b / 1024n}KB`;
    }
    return `${b}B`;
}

/**
 * Format VMA flags
 */
function formatVmaFlags(flags) {
    let str = '';
    str += (flags & 1n) ? 'r' : '-';  // VM_READ
    str += (flags & 2n) ? 'w' : '-';  // VM_WRITE
    str += (flags & 4n) ? 'x' : '-';  // VM_EXEC
    str += (flags & 8n) ? 's' : 'p';  // VM_SHARED / private
    return str;
}

/**
 * Main entry point
 */
export async function main(args, env) {
    const { writeln } = env;

    // Parse arguments
    let filterPid = null;
    let showMappings = false;
    let showVmas = false;

    for (let i = 0; i < args.length; i++) {
        if (args[i] === '-p' && args[i + 1]) {
            filterPid = BigInt(args[i + 1]);
            i++;
        } else if (args[i] === '-m') {
            showMappings = true;
        } else if (args[i] === '-v') {
            showVmas = true;
        } else if (args[i] === '-h' || args[i] === '--help') {
            writeln(`Usage: ${usage}`);
            writeln('  -p pid  Show only info for specified PID');
            writeln('  -m      Show page table mappings');
            writeln('  -v      Show virtual memory areas');
            return 0;
        }
    }

    // Show physical memory stats
    const pstats = pfalloc_stats();
    writeln('Physical Memory:');
    writeln(`  Total frames: ${pstats.total_frames} (${formatSize(pstats.total_frames * PAGE_SIZE)})`);
    writeln(`  Free frames:  ${pstats.free_frames} (${formatSize(pstats.free_frames * PAGE_SIZE)})`);
    writeln(`  Used frames:  ${pstats.allocated_frames} (${formatSize(pstats.allocated_frames * PAGE_SIZE)})`);
    writeln('');

    // Virtual address space layout
    writeln('Virtual Address Layout:');
    writeln(`  Code:  ${hex(VIRT_CODE_START)} - ${hex(0x00400000n)}`);
    writeln(`  Data:  ${hex(0x00400000n)} - ${hex(0x00800000n)}`);
    writeln(`  Heap:  ${hex(VIRT_HEAP_START)} - ${hex(0x10000000n)}`);
    writeln(`  Stack: ${hex(VIRT_STACK_TOP - 0x10000n)} - ${hex(VIRT_STACK_TOP)}`);
    writeln('');

    // Per-process virtual memory
    const tasks = for_each_task();
    writeln('Process Virtual Memory:');
    writeln('  PID  NAME        TOTAL_VM   RSS     BRK         VMAS  PAGES');
    writeln('  ' + '-'.repeat(60));

    for (const task of tasks) {
        const pid = task_get_pid(task);

        if (filterPid !== null && pid !== filterPid) {
            continue;
        }

        const name = task_get_name(pid);
        const stats = vm_stats(pid);

        if (!stats) {
            // No mm for this process (kernel thread?)
            writeln(`  ${pid.toString().padStart(3)}  ${name.padEnd(10)}  (no mm)`);
            continue;
        }

        const totalVm = stats.total_vm.toString().padStart(6);
        const rss = stats.rss.toString().padStart(5);
        const brk = hex(stats.brk);
        const vmaCount = stats.vma_count.toString().padStart(4);
        const pageCount = stats.page_table_size.toString().padStart(5);

        writeln(`  ${pid.toString().padStart(3)}  ${name.padEnd(10)}  ${totalVm}  ${rss}   ${brk}  ${vmaCount}  ${pageCount}`);

        // Show VMAs if requested
        if (showVmas && (filterPid === null || filterPid === pid)) {
            const vmas = vm_dump_vmas(pid);
            for (const vma of vmas) {
                const flags = formatVmaFlags(vma.flags);
                const size = formatSize(vma.size).padStart(8);
                writeln(`        ${hex(vma.start)}-${hex(vma.end)} ${flags} ${size}  [${vma.name || 'anon'}]`);
            }
        }

        // Show page mappings if requested
        if (showMappings && (filterPid === null || filterPid === pid)) {
            const pages = vm_dump_page_table(pid);
            if (pages.length === 0) {
                writeln('        (no mapped pages)');
            } else {
                writeln(`        Mapped pages (${pages.length}):`);
                for (const p of pages.slice(0, 20)) {  // Limit to first 20
                    writeln(`          ${hex(p.vaddr)} -> ${hex(p.paddr)}`);
                }
                if (pages.length > 20) {
                    writeln(`          ... and ${pages.length - 20} more`);
                }
            }
        }
    }

    return 0;
}
