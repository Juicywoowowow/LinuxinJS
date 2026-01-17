/**
 * LinuxJS - Pre-compiled Hello World Binary
 *
 * This file contains the bytecode for /usr/bin/hello
 * Auto-installed on boot as an example user program.
 */

export const name = 'hello';
export const path = '/usr/bin/hello';
export const description = 'Hello World example program';

// Source code (for reference)
export const source = `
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

// Pre-compiled bytecode
// Opcodes: MOVI=0x11, SYSCALL=0x02
export const code = new Uint8Array([
    // movi r0, 1 (SYS_write)
    0x11, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    // movi r1, 1 (stdout)
    0x11, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    // movi r2, 0x00500000 (msg address in data segment)
    0x11, 0x02, 0x00, 0x00, 0x50, 0x00, 0x00, 0x00, 0x00, 0x00,
    // movi r3, 18 (length)
    0x11, 0x03, 0x12, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    // syscall
    0x02,
    // movi r0, 60 (SYS_exit)
    0x11, 0x00, 0x3C, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    // movi r1, 0 (exit code)
    0x11, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    // syscall
    0x02,
]);

// Data segment: "Hello from LiASM!\n\0"
export const data = new Uint8Array([
    0x48, 0x65, 0x6C, 0x6C, 0x6F, 0x20,  // "Hello "
    0x66, 0x72, 0x6F, 0x6D, 0x20,        // "from "
    0x4C, 0x69, 0x41, 0x53, 0x4D, 0x21,  // "LiASM!"
    0x0A, 0x00,                          // "\n\0"
]);

// Entry point (start of code segment)
export const entry = 0x00001000n;
