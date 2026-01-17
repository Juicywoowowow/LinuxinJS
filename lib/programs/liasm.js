/**
 * LinuxJS - LiASM Compiler & Runner
 *
 * The LiASM assembler: compiles assembly source to LiEX binaries.
 * Can also run programs directly for testing.
 *
 * Usage:
 *   liasm <source.asm> -o <output>   Compile source to LiEX binary
 *   liasm run <binary>               Run a LiEX binary
 *   liasm demo                       Run built-in demo
 */

export const name = 'liasm';
export const description = 'LiASM assembler - compile and run LiASM programs';
export const usage = 'liasm <source.asm> -o <output> | liasm run <binary>';

import { compile, run_source, list_syscalls, OP, REG } from '@kernel/asm/index.js';
import { pr_info } from '@kernel/printk.js';
import { liex_write, liex_read } from '@fs/liex.js';
import { do_execve } from '@fs/exec.js';
import { do_read, do_close } from '@fs/file.js';
import { open } from '@fs/namei.js';
import { O_RDONLY } from '@include/const.js';
import { kmalloc, kfree } from '@mm/alloc.js';
import { read_u8 } from '@lib/mem.js';

// Demo program: Hello World using syscalls
const HELLO_WORLD = `
; Hello World in LiASM
; Uses write syscall to print to stdout

section .data
msg:    db "Hello from LiASM!", 10, 0

section .text
_start:
    ; write(1, msg, 18)
    movi r0, 1          ; syscall number: SYS_write
    movi r1, 1          ; fd: stdout
    movi r2, msg        ; buf: message address
    movi r3, 18         ; count: message length
    syscall

    ; exit(0)
    movi r0, 60         ; syscall number: SYS_exit
    movi r1, 0          ; exit code: 0
    syscall
`;

// Simple arithmetic test
const ARITHMETIC_TEST = `
; Arithmetic test

section .text
_start:
    ; Test addition: r8 = 10 + 20
    movi r1, 10
    movi r2, 20
    add r8, r1, r2      ; r8 = 30

    ; Test subtraction: r9 = 100 - 30
    movi r1, 100
    sub r9, r1, r8      ; r9 = 70

    ; Test multiplication: r10 = 7 * 6
    movi r1, 7
    movi r2, 6
    mul r10, r1, r2     ; r10 = 42

    ; Exit with r10 as exit code (should be 42)
    movi r0, 60
    mov r1, r10
    syscall
`;

// System info test
const UNAME_TEST = `
; Get system info using uname syscall

section .data
buf:    resb 325        ; uname buffer (65 * 5 = 325 bytes)

section .text
_start:
    ; uname(buf)
    movi r0, 63         ; syscall number: SYS_uname
    movi r1, buf        ; buffer address
    syscall

    ; exit(result)
    movi r0, 60
    mov r1, r7          ; exit with uname result
    syscall
`;

// ============================================================
// SECURITY TEST PROGRAMS - These try to break memory safety!
// ============================================================

// Test 1: NULL pointer dereference - write to address 0x0
const SEGFAULT_NULL = `
; MALICIOUS: Attempt to write to NULL pointer
; This should trigger a SEGFAULT and kill the process

section .data
msg:    db "If you see this, security failed!", 10, 0

section .text
_start:
    ; Try to write to NULL (address 0x0)
    movi r1, 0x0        ; NULL pointer
    movi r2, 0x41       ; 'A'
    store8 [r1 + 0], r2 ; BOOM! Write to NULL

    ; If we get here, security is broken!
    movi r0, 1
    movi r1, 1
    movi r2, msg
    movi r3, 35
    syscall

    movi r0, 60
    movi r1, 0
    syscall
`;

// Test 2: Wild pointer - access unmapped high memory
const SEGFAULT_WILD = `
; MALICIOUS: Attempt to read from unmapped memory
; This should trigger a SEGFAULT and kill the process

section .data
msg:    db "If you see this, security failed!", 10, 0

section .text
_start:
    ; Try to read from wild pointer (unmapped address)
    movi r1, 0xDEADBEEF ; Wild pointer in unmapped region
    load64 r8, [r1 + 0] ; BOOM! Read from unmapped memory

    ; If we get here, security is broken!
    movi r0, 1
    movi r1, 1
    movi r2, msg
    movi r3, 35
    syscall

    movi r0, 60
    movi r1, 0
    syscall
`;

// Test 3: Stack overflow - try to write below stack limit
const SEGFAULT_STACK = `
; MALICIOUS: Attempt to overflow the stack
; This should trigger a SEGFAULT when stack grows too large

section .data
msg:    db "If you see this, security failed!", 10, 0

section .text
_start:
    ; Corrupt stack pointer to point way below valid stack
    movi sp, 0x1000     ; Move SP to code region (invalid for stack)
    push r1             ; BOOM! Write to invalid stack location

    ; If we get here, security is broken!
    movi r0, 1
    movi r1, 1
    movi r2, msg
    movi r3, 35
    syscall

    movi r0, 60
    movi r1, 0
    syscall
`;

// Test 4: Try to access kernel memory (if we had kernel space)
const SEGFAULT_KERNEL = `
; MALICIOUS: Attempt to read kernel memory
; This should trigger a SEGFAULT - user can't access kernel

section .data
msg:    db "If you see this, security failed!", 10, 0

section .text
_start:
    ; Try to read from kernel space (high addresses)
    movi r1, 0xFFFF0000 ; Kernel memory region
    load64 r8, [r1 + 0] ; BOOM! Read from kernel space

    ; If we get here, security is broken!
    movi r0, 1
    movi r1, 1
    movi r2, msg
    movi r3, 35
    syscall

    movi r0, 60
    movi r1, 0
    syscall
`;

/**
 * Main entry point
 */
export async function main(args, env) {
    const { writeln, write, fs } = env;

    // Parse arguments
    const parsed = parse_args(args);

    // Handle different command modes
    if (parsed.help) {
        return show_help(writeln);
    }

    // Compile source file to binary
    if (parsed.source && parsed.output) {
        return await compile_to_file(writeln, parsed.source, parsed.output, env);
    }

    // Run a binary from disk
    if (parsed.run) {
        return await run_binary(writeln, parsed.run);
    }

    // Built-in commands
    const cmd = args[0] || 'help';

    switch (cmd) {
        case 'demo':
            return await run_demo(writeln);

        case 'hello':
            return await run_hello(writeln);

        case 'math':
            return await run_math(writeln);

        case 'uname':
            return await run_uname(writeln);

        case 'syscalls':
            return show_syscalls(writeln);

        case 'compile':
            return compile_demo(writeln);

        // Security tests - these should all SEGFAULT!
        case 'break-null':
            return await run_security_test(writeln, 'NULL Dereference', SEGFAULT_NULL);

        case 'break-wild':
            return await run_security_test(writeln, 'Wild Pointer', SEGFAULT_WILD);

        case 'break-stack':
            return await run_security_test(writeln, 'Stack Corruption', SEGFAULT_STACK);

        case 'break-kernel':
            return await run_security_test(writeln, 'Kernel Access', SEGFAULT_KERNEL);

        case 'break-all':
            return await run_all_security_tests(writeln);

        case 'help':
        case '--help':
        case '-h':
            return show_help(writeln);

        default:
            // Check if it's a source file
            if (cmd.endsWith('.asm') || cmd.endsWith('.s')) {
                writeln(`Error: Missing output file. Use: liasm ${cmd} -o <output>`);
                return 1;
            }
            return show_help(writeln);
    }
}

/**
 * Parse command line arguments
 */
function parse_args(args) {
    const result = {
        source: null,
        output: null,
        run: null,
        help: false,
    };

    for (let i = 0; i < args.length; i++) {
        const arg = args[i];

        if (arg === '-o' || arg === '--output') {
            result.output = args[++i];
        } else if (arg === 'run') {
            result.run = args[++i];
        } else if (arg === '-h' || arg === '--help' || arg === 'help') {
            result.help = true;
        } else if (arg.endsWith('.asm') || arg.endsWith('.s')) {
            result.source = arg;
        }
    }

    return result;
}

/**
 * Show help message
 */
function show_help(writeln) {
    writeln('LiASM - The LinuxJS Assembler');
    writeln('');
    writeln('Usage:');
    writeln('  liasm <source.asm> -o <output>   Compile to LiEX binary');
    writeln('  liasm run <binary>               Execute a LiEX binary');
    writeln('  liasm demo                       Run built-in Hello World');
    writeln('');
    writeln('Examples:');
    writeln('  liasm hello.asm -o /usr/bin/hello');
    writeln('  liasm run /usr/bin/hello');
    writeln('');
    writeln('Built-in Tests:');
    writeln('  demo       - Hello World demo');
    writeln('  math       - Arithmetic test');
    writeln('  syscalls   - List syscalls');
    writeln('');
    writeln('Security Tests:');
    writeln('  break-null, break-wild, break-stack, break-kernel, break-all');
    return 0;
}

/**
 * Read source file from filesystem
 */
async function read_source_file(path, env) {
    const fd = await open(path, O_RDONLY);
    if (fd < 0n) {
        return { error: `Cannot open ${path}` };
    }

    // Allocate read buffer
    const CHUNK_SIZE = 4096n;
    const buf = kmalloc(CHUNK_SIZE);
    if (buf === 0n) {
        await do_close(fd);
        return { error: 'Out of memory' };
    }

    const chunks = [];

    while (true) {
        const bytes_read = await do_read(fd, buf, CHUNK_SIZE);

        // Error or EOF
        if (bytes_read <= 0n) {
            break;
        }

        // Copy from kernel buffer to JS array
        const chunk = new Uint8Array(Number(bytes_read));
        for (let i = 0n; i < bytes_read; i++) {
            chunk[Number(i)] = Number(read_u8(buf + i));
        }
        chunks.push(chunk);
    }

    kfree(buf);
    await do_close(fd);

    // Combine chunks and decode as text
    const total_size = chunks.reduce((sum, c) => sum + c.length, 0);
    const buffer = new Uint8Array(total_size);
    let offset = 0;
    for (const chunk of chunks) {
        buffer.set(chunk, offset);
        offset += chunk.length;
    }

    return { source: new TextDecoder().decode(buffer) };
}

/**
 * Compile source file to LiEX binary on disk
 */
async function compile_to_file(writeln, source_path, output_path, env) {
    writeln(`Compiling ${source_path} -> ${output_path}`);

    // Read source file
    const source_result = await read_source_file(source_path, env);
    if (source_result.error) {
        writeln(`Error: ${source_result.error}`);
        return 1;
    }

    // Compile source
    let compiled;
    try {
        compiled = compile(source_result.source);
    } catch (err) {
        writeln(`Compile error: ${err.message}`);
        return 1;
    }

    writeln(`  Code: ${compiled.code.length} bytes`);
    writeln(`  Data: ${compiled.data.length} bytes`);
    writeln(`  Entry: 0x${compiled.entry.toString(16)}`);

    // Write LiEX binary
    const write_result = await liex_write(output_path, compiled.code, compiled.data, {
        entry: compiled.entry,
    });

    if (write_result.error) {
        writeln(`Error: Failed to write ${output_path}`);
        return 1;
    }

    writeln(`  Total: ${write_result.bytes_written} bytes`);
    writeln(`Written: ${output_path}`);

    return 0;
}

/**
 * Run a LiEX binary from disk
 */
async function run_binary(writeln, path) {
    writeln(`Running ${path}...`);
    writeln('');

    const result = await do_execve(path);

    if (result.error) {
        writeln(`Error: ${result.message || 'Failed to execute'}`);
        return 1;
    }

    writeln('');
    if (result.segfault) {
        writeln(`SEGFAULT at 0x${result.fault_addr.toString(16)}: ${result.fault_reason}`);
    }
    writeln(`Exit code: ${result.exit_code}`);
    writeln(`Cycles: ${result.cycles}`);

    return Number(result.exit_code);
}

async function run_demo(writeln) {
    writeln('LiASM Demo - Hello World');
    writeln('========================');
    writeln('');
    writeln('Source:');
    writeln('-------');
    for (const line of HELLO_WORLD.trim().split('\n').slice(0, 15)) {
        writeln('  ' + line);
    }
    writeln('  ...');
    writeln('');
    writeln('Compiling and running...');
    writeln('');

    const result = await run_source(HELLO_WORLD);

    if (result.error) {
        writeln(`Error: ${result.error}`);
        return 1;
    }

    writeln('');
    writeln(`Exit code: ${result.exit_code}`);
    writeln(`Cycles: ${result.cycles}`);
    writeln(`Binary size: ${result.binary.length} bytes`);

    return Number(result.exit_code);
}

async function run_hello(writeln) {
    writeln('Running Hello World...');

    const result = await run_source(HELLO_WORLD);

    if (result.error) {
        writeln(`Error: ${result.error}`);
        return 1;
    }

    writeln(`Completed with exit code ${result.exit_code}`);
    return Number(result.exit_code);
}

async function run_math(writeln) {
    writeln('Running Arithmetic Test...');
    writeln('');
    writeln('Computing: 10 + 20 = 30');
    writeln('Computing: 100 - 30 = 70');
    writeln('Computing: 7 * 6 = 42');
    writeln('');

    const result = await run_source(ARITHMETIC_TEST);

    if (result.error) {
        writeln(`Error: ${result.error}`);
        return 1;
    }

    writeln(`Exit code: ${result.exit_code} (expected: 42)`);
    writeln(`Cycles: ${result.cycles}`);

    if (result.exit_code === 42n) {
        writeln('PASS: Arithmetic is correct!');
        return 0;
    } else {
        writeln('FAIL: Unexpected result');
        return 1;
    }
}

async function run_uname(writeln) {
    writeln('Running uname syscall test...');

    const result = await run_source(UNAME_TEST);

    if (result.error) {
        writeln(`Error: ${result.error}`);
        return 1;
    }

    writeln(`uname returned: ${result.exit_code}`);
    return Number(result.exit_code);
}

function show_syscalls(writeln) {
    writeln('Available LiASM Syscalls:');
    writeln('=========================');
    writeln('');
    writeln('  NR   NAME           ARGS');
    writeln('  --   ----           ----');

    const syscalls = list_syscalls();
    for (const sc of syscalls) {
        const nr = sc.nr.toString().padStart(3);
        const name = sc.name.padEnd(14);
        writeln(`  ${nr}  ${name}  ${sc.argc}`);
    }

    return 0;
}

function compile_demo(writeln) {
    writeln('Compiling Hello World...');
    writeln('');

    try {
        const result = compile(HELLO_WORLD);

        writeln('Symbols:');
        for (const [name, addr] of result.symbols) {
            writeln(`  ${name}: 0x${addr.toString(16)}`);
        }

        writeln('');
        writeln(`Code size: ${result.code.length} bytes`);
        writeln(`Data size: ${result.data.length} bytes`);
        writeln(`Entry: 0x${result.entry.toString(16)}`);
        writeln('');
        writeln('Bytecode (first 64 bytes):');

        let line = '  ';
        for (let i = 0; i < Math.min(64, result.code.length); i++) {
            line += result.code[i].toString(16).padStart(2, '0') + ' ';
            if ((i + 1) % 16 === 0) {
                writeln(line);
                line = '  ';
            }
        }
        if (line.length > 2) {
            writeln(line);
        }

        return 0;
    } catch (err) {
        writeln(`Error: ${err.message}`);
        return 1;
    }
}

// ============================================================
// Security Test Runners
// ============================================================

async function run_security_test(writeln, name, source) {
    writeln(`Security Test: ${name}`);
    writeln('='.repeat(40));
    writeln('');
    writeln('This test attempts to violate memory safety.');
    writeln('Expected result: SEGFAULT (process killed)');
    writeln('');
    writeln('Running...');
    writeln('');

    const result = await run_source(source);

    writeln('');
    if (result.segfault) {
        writeln(`✓ PASS: Process was killed with SEGFAULT`);
        writeln(`  Fault address: 0x${result.fault_addr?.toString(16) || 'unknown'}`);
        writeln(`  Reason: ${result.fault_reason || 'memory violation'}`);
        return 0;
    } else if (result.error) {
        writeln(`✓ PASS: Process failed with error`);
        writeln(`  Error: ${result.error}`);
        return 0;
    } else {
        writeln(`✗ FAIL: Process completed normally!`);
        writeln(`  Exit code: ${result.exit_code}`);
        writeln(`  Cycles: ${result.cycles}`);
        writeln('');
        writeln('  SECURITY VULNERABILITY: Memory protection is not working!');
        return 1;
    }
}

async function run_all_security_tests(writeln) {
    writeln('Running All Security Tests');
    writeln('==========================');
    writeln('');

    const tests = [
        { name: 'NULL Dereference', source: SEGFAULT_NULL },
        { name: 'Wild Pointer', source: SEGFAULT_WILD },
        { name: 'Stack Corruption', source: SEGFAULT_STACK },
        { name: 'Kernel Access', source: SEGFAULT_KERNEL },
    ];

    let passed = 0;
    let failed = 0;

    for (const test of tests) {
        writeln(`\n--- ${test.name} ---`);
        const result = await run_source(test.source);

        if (result.segfault || result.error) {
            writeln(`✓ PASS: ${result.segfault ? 'SEGFAULT' : result.error}`);
            passed++;
        } else {
            writeln(`✗ FAIL: Process completed (exit=${result.exit_code})`);
            failed++;
        }
    }

    writeln('');
    writeln('='.repeat(40));
    writeln(`Results: ${passed} passed, ${failed} failed`);
    writeln('');

    if (failed === 0) {
        writeln('All memory protections are working!');
        return 0;
    } else {
        writeln('WARNING: Some memory protections are broken!');
        return 1;
    }
}
