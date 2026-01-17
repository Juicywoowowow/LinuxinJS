/**
 * LinuxJS - LiASM Assembly System
 *
 * This module provides the complete LiASM toolchain:
 *   - Lexer: Tokenize source code
 *   - Parser: Build AST from tokens
 *   - Compiler: Generate bytecode from AST
 *   - VM: Execute bytecode
 *   - Syscalls: Interface to kernel
 *
 * Usage:
 *   import { assemble, execute, run_source } from '@kernel/asm/index.js';
 *
 *   // Compile and run source
 *   const result = await run_source(source_code);
 *
 *   // Or step by step:
 *   const binary = assemble(source_code);
 *   const result = await execute(binary);
 */

// Re-export everything
export * from './lexer.js';
export * from './parser.js';
export * from './compiler.js';
export * from './vm.js';
export * from './syscall.js';

import { compile } from './compiler.js';
import { VM, REG } from './vm.js';
import { mm_create, mm_get, vm_alloc_pages, vm_write_u8, VIRT_CODE_START, VIRT_STACK_TOP, VIRT_STACK_SIZE } from '@mm/vmem.js';
import { get_current, task_get_pid } from '@kernel/task.js';
import { pr_info, pr_debug, pr_err } from '@kernel/printk.js';
import { PAGE_SIZE } from '@mm/pfalloc.js';

// Data section base (must match compiler.js)
const DATA_BASE = 0x00500000n;

/**
 * Execute bytecode with optional data section
 *
 * @param {Uint8Array} bytecode - Compiled bytecode
 * @param {Object} options - Execution options
 * @returns {Object} { exit_code, cycles }
 */
export async function execute(bytecode, options = {}) {
    const pid = task_get_pid(get_current());
    const data = options.data || new Uint8Array(0);

    // Ensure process has mm
    let mm = mm_get(pid);
    if (!mm) {
        mm = mm_create(pid);
    }

    // Allocate pages for code
    const code_pages = Math.ceil(bytecode.length / Number(PAGE_SIZE)) || 1;
    const code_result = await vm_alloc_pages(pid, VIRT_CODE_START, BigInt(code_pages));
    if (code_result < 0n) {
        pr_err('asm: failed to allocate code pages');
        return { exit_code: 1n, cycles: 0n, error: 'Failed to allocate code' };
    }

    // Copy code to virtual memory
    for (let i = 0; i < bytecode.length; i++) {
        vm_write_u8(pid, VIRT_CODE_START + BigInt(i), BigInt(bytecode[i]));
    }

    // Allocate and load data section if present
    if (data.length > 0) {
        const data_pages = Math.ceil(data.length / Number(PAGE_SIZE)) || 1;
        const data_result = await vm_alloc_pages(pid, DATA_BASE, BigInt(data_pages));
        if (data_result < 0n) {
            pr_err('asm: failed to allocate data pages');
            return { exit_code: 1n, cycles: 0n, error: 'Failed to allocate data' };
        }

        // Copy data to virtual memory
        for (let i = 0; i < data.length; i++) {
            vm_write_u8(pid, DATA_BASE + BigInt(i), BigInt(data[i]));
        }
        pr_debug('asm: loaded %d bytes of data at 0x%08x', data.length, DATA_BASE);
    }

    // Allocate pages for stack
    const stack_base = VIRT_STACK_TOP - VIRT_STACK_SIZE;
    const stack_pages = Number(VIRT_STACK_SIZE / PAGE_SIZE);
    const stack_result = await vm_alloc_pages(pid, stack_base, BigInt(stack_pages));
    if (stack_result < 0n) {
        pr_err('asm: failed to allocate stack pages');
        return { exit_code: 1n, cycles: 0n, error: 'Failed to allocate stack' };
    }

    // Create and initialize VM
    const vm = new VM(pid);
    vm.load(bytecode);

    // Set entry point if provided
    if (options.entry !== undefined) {
        vm.set_reg(REG.PC, options.entry);
    }

    pr_debug('asm: executing %d bytes of code (pid=%d)', bytecode.length, pid);

    // Run VM
    const result = await vm.run(options.max_cycles || 0);

    pr_debug('asm: execution complete (exit=%d, cycles=%d)', result.exit_code, result.cycles);

    return result;
}

/**
 * Compile and execute source code
 *
 * @param {string} source - LiASM source code
 * @param {Object} options - Execution options
 * @returns {Object} { exit_code, cycles, binary }
 */
export async function run_source(source, options = {}) {
    try {
        // Compile
        const compiled = compile(source);
        pr_debug('asm: compiled %d bytes of code, %d bytes of data',
            compiled.code.length, compiled.data.length);

        // Execute with both code and data sections
        const result = await execute(compiled.code, {
            entry: compiled.entry,
            data: compiled.data,
            ...options,
        });

        return {
            ...result,
            binary: compiled.code,
            data: compiled.data,
            symbols: compiled.symbols,
        };
    } catch (err) {
        pr_err('asm: compilation error: %s', err.message);
        return {
            exit_code: 1n,
            cycles: 0n,
            error: err.message,
        };
    }
}

/**
 * Load and execute binary from file path
 *
 * @param {string} path - Path to binary file in virtual FS
 * @returns {Object} { exit_code, cycles }
 */
export async function exec_binary(path) {
    // TODO: Read binary from filesystem
    // const fd = await open(path, O_RDONLY);
    // const data = await read(fd, ...);
    // return execute(data);
    pr_err('asm: exec_binary not yet implemented');
    return { exit_code: 1n, cycles: 0n, error: 'Not implemented' };
}

/**
 * Disassemble bytecode (for debugging)
 */
export function disassemble(bytecode) {
    // TODO: Implement disassembler
    return 'Disassembler not yet implemented';
}
