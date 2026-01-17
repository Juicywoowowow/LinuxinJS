/**
 * LinuxJS - Binary Execution (execve)
 *
 * Load and execute LiEX binaries from the filesystem.
 * This is the core of the exec() system call.
 */

import { NULL } from '@include/types.js';
import { ENOENT, ENOEXEC, ENOMEM } from '@include/errno.js';
import { pr_info, pr_debug, pr_err } from '@kernel/printk.js';

import {
    LIEX_ERR_NOT_FOUND, LIEX_ERR_BAD_MAGIC, LIEX_ERR_OLD_KERNEL,
    LIEX_CODE_BASE, LIEX_DATA_BASE,
} from '@include/liex.js';

import { liex_read } from './liex.js';

import { get_current, task_get_pid } from '@kernel/task.js';
import {
    mm_get, mm_create, mm_destroy,
    vm_alloc_pages, vm_write_u8,
    VIRT_CODE_START, VIRT_STACK_TOP, VIRT_STACK_SIZE,
} from '@mm/vmem.js';
import { PAGE_SIZE } from '@mm/pfalloc.js';
import { VM, REG } from '@kernel/asm/vm.js';
import { tty_write } from '@drivers/tty/xterm.js';

// ============================================================
// Binary Execution
// ============================================================

/**
 * Load and execute a LiEX binary
 *
 * This is the internal implementation of execve().
 * It loads a binary from disk, sets up the virtual memory,
 * and runs it in the VM.
 *
 * @param {string} path - Path to the executable
 * @param {string[]} argv - Argument vector (optional)
 * @param {Object} envp - Environment variables (optional)
 * @returns {Object} { exit_code, cycles, segfault, ... }
 */
export async function do_execve(path, argv = [], envp = {}) {
    const pid = task_get_pid(get_current());

    pr_debug('exec: loading %s (pid=%d)', path, pid);

    // Read the LiEX binary
    const liex = await liex_read(path);

    if (liex.error) {
        switch (liex.error) {
            case LIEX_ERR_NOT_FOUND:
                pr_debug('exec: %s not found', path);
                return { error: -ENOENT, message: 'File not found' };

            case LIEX_ERR_BAD_MAGIC:
                pr_debug('exec: %s is not a valid executable', path);
                return { error: -ENOEXEC, message: 'Not a valid executable' };

            case LIEX_ERR_OLD_KERNEL:
                // Print the stub message to terminal
                if (liex.stub_message) {
                    tty_write(liex.stub_message + '\n');
                }
                return { error: -ENOEXEC, message: liex.stub_message };

            default:
                return { error: -ENOEXEC, message: 'Failed to load executable' };
        }
    }

    // Get or create memory descriptor
    let mm = mm_get(pid);
    if (mm) {
        // Clear existing memory mappings (exec replaces the process)
        mm_destroy(pid);
    }
    mm = mm_create(pid);

    // Allocate pages for code
    const code_pages = Math.ceil(liex.code.length / Number(PAGE_SIZE)) || 1;
    const code_result = await vm_alloc_pages(pid, VIRT_CODE_START, BigInt(code_pages));
    if (code_result < 0n) {
        pr_err('exec: failed to allocate code pages');
        return { error: -ENOMEM, message: 'Out of memory' };
    }

    // Copy code to virtual memory
    for (let i = 0; i < liex.code.length; i++) {
        vm_write_u8(pid, VIRT_CODE_START + BigInt(i), BigInt(liex.code[i]));
    }

    // Allocate and load data section if present
    if (liex.data.length > 0) {
        const data_pages = Math.ceil(liex.data.length / Number(PAGE_SIZE)) || 1;
        const data_result = await vm_alloc_pages(pid, LIEX_DATA_BASE, BigInt(data_pages));
        if (data_result < 0n) {
            pr_err('exec: failed to allocate data pages');
            return { error: -ENOMEM, message: 'Out of memory' };
        }

        // Copy data to virtual memory
        for (let i = 0; i < liex.data.length; i++) {
            vm_write_u8(pid, LIEX_DATA_BASE + BigInt(i), BigInt(liex.data[i]));
        }

        pr_debug('exec: loaded %d bytes of data at 0x%08x', liex.data.length, LIEX_DATA_BASE);
    }

    // Allocate pages for stack
    const stack_base = VIRT_STACK_TOP - VIRT_STACK_SIZE;
    const stack_pages = Number(VIRT_STACK_SIZE / PAGE_SIZE);
    const stack_result = await vm_alloc_pages(pid, stack_base, BigInt(stack_pages));
    if (stack_result < 0n) {
        pr_err('exec: failed to allocate stack pages');
        return { error: -ENOMEM, message: 'Out of memory' };
    }

    pr_debug('exec: loaded %d bytes of code, entry=0x%08x', liex.code.length, liex.header.entry);

    // Create VM and run
    const vm = new VM(pid);
    vm.load(liex.code);
    vm.set_reg(REG.PC, liex.header.entry);

    // Set up argv in data segment after existing data
    // Layout:
    //   argv_base: [ptr to arg0] [ptr to arg1] ... [NULL]
    //   strings:   "arg0\0" "arg1\0" ...
    const full_argv = [path, ...argv];  // argv[0] is always the program path
    const argc = full_argv.length;

    // Calculate where to put argv (after existing data, aligned to 8 bytes)
    const argv_base = LIEX_DATA_BASE + BigInt(((liex.data.length + 7) & ~7));  // 8-byte aligned
    const ptrs_size = (argc + 1) * 8;  // argc pointers + NULL terminator
    const strings_base = argv_base + BigInt(ptrs_size);

    // First pass: write strings and collect their addresses
    let string_offset = 0n;
    const string_addrs = [];

    for (const arg of full_argv) {
        const addr = strings_base + string_offset;
        string_addrs.push(addr);

        // Write string bytes
        for (let i = 0; i < arg.length; i++) {
            vm_write_u8(pid, addr + BigInt(i), BigInt(arg.charCodeAt(i)));
        }
        // Null terminator
        vm_write_u8(pid, addr + BigInt(arg.length), 0n);

        string_offset += BigInt(arg.length + 1);
    }

    // Second pass: write argv pointer array
    for (let i = 0; i < argc; i++) {
        const ptr_addr = argv_base + BigInt(i * 8);
        // Write 64-bit pointer (little-endian)
        const addr = string_addrs[i];
        for (let b = 0; b < 8; b++) {
            vm_write_u8(pid, ptr_addr + BigInt(b), (addr >> BigInt(b * 8)) & 0xFFn);
        }
    }
    // NULL terminator
    const null_ptr_addr = argv_base + BigInt(argc * 8);
    for (let b = 0; b < 8; b++) {
        vm_write_u8(pid, null_ptr_addr + BigInt(b), 0n);
    }

    // Set argc and argv in registers
    // Convention: r10 = argc, r11 = argv
    vm.set_reg(10, BigInt(argc));
    vm.set_reg(11, argv_base);

    pr_debug('exec: set up argc=%d, argv=0x%08x', argc, argv_base);

    // Run the program
    const result = await vm.run();

    pr_debug('exec: %s finished (exit=%d, cycles=%d)', path, result.exit_code, result.cycles);

    return result;
}

/**
 * Check if a file is executable
 */
export async function is_executable(path) {
    const liex = await liex_read(path);
    return liex.error === null;
}

/**
 * Execute a command by searching PATH
 *
 * Tries to find and execute a command in standard locations:
 *   1. If path contains '/', use it directly
 *   2. Otherwise, try /bin/<cmd>, then /usr/bin/<cmd>
 *
 * @param {string} cmd - Command name or path
 * @param {string[]} argv - Arguments
 * @returns {Object} { executed, result } or { executed: false, error }
 */
export async function exec_command(cmd, argv = []) {
    let path;

    if (cmd.includes('/')) {
        // Absolute or relative path - use directly
        path = cmd;
    } else {
        // Search PATH
        const search_paths = ['/bin/', '/usr/bin/'];

        for (const dir of search_paths) {
            const try_path = dir + cmd;
            const liex = await liex_read(try_path);
            if (!liex.error) {
                path = try_path;
                break;
            }
        }

        if (!path) {
            return {
                executed: false,
                error: -ENOENT,
                message: `${cmd}: command not found`,
            };
        }
    }

    // Execute the binary
    const result = await do_execve(path, argv);

    if (result.error) {
        return {
            executed: false,
            error: result.error,
            message: result.message,
        };
    }

    return {
        executed: true,
        result,
    };
}

/**
 * Get program name from path
 */
export function program_name(path) {
    const parts = path.split('/');
    return parts[parts.length - 1] || path;
}
