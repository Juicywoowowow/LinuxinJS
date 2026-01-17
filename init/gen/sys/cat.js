/**
 * LinuxJS - Pre-compiled cat Binary
 *
 * This file contains the bytecode for /bin/cat
 * System utility to concatenate and display file contents.
 *
 * Usage: cat <filename>
 * Convention: r10 = argc, r11 = argv pointer
 */

export const name = 'cat';
export const path = '/bin/cat';
export const description = 'Concatenate and display file contents';

// Source code (for reference)
export const source = `
; cat - display file contents
; r10 = argc, r11 = argv (set by exec)
;
; Syscalls:
;   SYS_read  = 0
;   SYS_write = 1
;   SYS_open  = 2
;   SYS_close = 3
;   SYS_exit  = 60

section .data
buf:        resb 1024       ; read buffer
err_open:   db "cat: cannot open file", 10, 0
err_usage:  db "usage: cat <file>", 10, 0

section .text
_start:
    cmpi r10, 2             ; need argc >= 2
    jl show_usage

    load64 r12, [r11 + 8]   ; r12 = argv[1]

    ; open(argv[1], O_RDONLY)
    movi r0, 2              ; SYS_open
    mov r1, r12
    movi r2, 0              ; O_RDONLY
    syscall

    cmpi r7, 0
    jl open_error
    mov r20, r7             ; save fd

read_loop:
    movi r0, 0              ; SYS_read
    mov r1, r20
    movi r2, buf
    movi r3, 1024
    syscall

    mov r21, r7
    cmpi r21, 0
    jle close_file

    movi r0, 1              ; SYS_write
    movi r1, 1              ; stdout
    movi r2, buf
    mov r3, r21
    syscall
    jmp read_loop

close_file:
    movi r0, 3              ; SYS_close
    mov r1, r20
    syscall
    movi r0, 60
    movi r1, 0
    syscall

open_error:
    movi r0, 1
    movi r1, 2
    movi r2, err_open
    movi r3, 22
    syscall
    movi r0, 60
    movi r1, 1
    syscall

show_usage:
    movi r0, 1
    movi r1, 2
    movi r2, err_usage
    movi r3, 18
    syscall
    movi r0, 60
    movi r1, 1
    syscall
`;

// Helper to encode little-endian 64-bit value
function le64(val) {
    const n = BigInt(val);
    return [
        Number(n & 0xFFn),
        Number((n >> 8n) & 0xFFn),
        Number((n >> 16n) & 0xFFn),
        Number((n >> 24n) & 0xFFn),
        Number((n >> 32n) & 0xFFn),
        Number((n >> 40n) & 0xFFn),
        Number((n >> 48n) & 0xFFn),
        Number((n >> 56n) & 0xFFn),
    ];
}

// Opcodes
const OP = {
    SYSCALL: 0x02,
    MOV:     0x10,
    MOVI:    0x11,
    LOAD64:  0x15,
    CMPI:    0x41,
    JMP:     0x50,
    JL:      0x55,
    JLE:     0x56,
};

// Addresses (code starts at 0x1000)
const ADDR = {
    READ_LOOP:   0x104C,
    CLOSE_FILE:  0x10AF,
    OPEN_ERROR:  0x10D2,
    SHOW_USAGE:  0x1110,
};

// Data segment addresses
const DATA = {
    BUF:       0x500000,
    ERR_OPEN:  0x500400,
    ERR_USAGE: 0x500417,
};

// Pre-compiled bytecode
export const code = new Uint8Array([
    // 0x1000: cmpi r10, 2
    OP.CMPI, 10, ...le64(2),
    // 0x100A: jl show_usage (0x1110)
    OP.JL, ...le64(ADDR.SHOW_USAGE),
    // 0x1013: load64 r12, [r11 + 8]
    OP.LOAD64, 12, 11, ...le64(8),
    // 0x101E: movi r0, 2 (SYS_open)
    OP.MOVI, 0, ...le64(2),
    // 0x1028: mov r1, r12
    OP.MOV, 1, 12,
    // 0x102B: movi r2, 0 (O_RDONLY)
    OP.MOVI, 2, ...le64(0),
    // 0x1035: syscall
    OP.SYSCALL,
    // 0x1036: cmpi r7, 0
    OP.CMPI, 7, ...le64(0),
    // 0x1040: jl open_error (0x10D2)
    OP.JL, ...le64(ADDR.OPEN_ERROR),
    // 0x1049: mov r20, r7
    OP.MOV, 20, 7,

    // read_loop (0x104C):
    // 0x104C: movi r0, 0 (SYS_read)
    OP.MOVI, 0, ...le64(0),
    // 0x1056: mov r1, r20
    OP.MOV, 1, 20,
    // 0x1059: movi r2, buf (0x500000)
    OP.MOVI, 2, ...le64(DATA.BUF),
    // 0x1063: movi r3, 1024
    OP.MOVI, 3, ...le64(1024),
    // 0x106D: syscall
    OP.SYSCALL,
    // 0x106E: mov r21, r7
    OP.MOV, 21, 7,
    // 0x1071: cmpi r21, 0
    OP.CMPI, 21, ...le64(0),
    // 0x107B: jle close_file (0x10AF)
    OP.JLE, ...le64(ADDR.CLOSE_FILE),
    // 0x1084: movi r0, 1 (SYS_write)
    OP.MOVI, 0, ...le64(1),
    // 0x108E: movi r1, 1 (stdout)
    OP.MOVI, 1, ...le64(1),
    // 0x1098: movi r2, buf (0x500000)
    OP.MOVI, 2, ...le64(DATA.BUF),
    // 0x10A2: mov r3, r21
    OP.MOV, 3, 21,
    // 0x10A5: syscall
    OP.SYSCALL,
    // 0x10A6: jmp read_loop (0x104C)
    OP.JMP, ...le64(ADDR.READ_LOOP),

    // close_file (0x10AF):
    // 0x10AF: movi r0, 3 (SYS_close)
    OP.MOVI, 0, ...le64(3),
    // 0x10B9: mov r1, r20
    OP.MOV, 1, 20,
    // 0x10BC: syscall
    OP.SYSCALL,
    // 0x10BD: movi r0, 60 (SYS_exit)
    OP.MOVI, 0, ...le64(60),
    // 0x10C7: movi r1, 0
    OP.MOVI, 1, ...le64(0),
    // 0x10D1: syscall
    OP.SYSCALL,

    // open_error (0x10D2):
    // 0x10D2: movi r0, 1 (SYS_write)
    OP.MOVI, 0, ...le64(1),
    // 0x10DC: movi r1, 2 (stderr)
    OP.MOVI, 1, ...le64(2),
    // 0x10E6: movi r2, err_open (0x500400)
    OP.MOVI, 2, ...le64(DATA.ERR_OPEN),
    // 0x10F0: movi r3, 22
    OP.MOVI, 3, ...le64(22),
    // 0x10FA: syscall
    OP.SYSCALL,
    // 0x10FB: movi r0, 60
    OP.MOVI, 0, ...le64(60),
    // 0x1105: movi r1, 1
    OP.MOVI, 1, ...le64(1),
    // 0x110F: syscall
    OP.SYSCALL,

    // show_usage (0x1110):
    // 0x1110: movi r0, 1 (SYS_write)
    OP.MOVI, 0, ...le64(1),
    // 0x111A: movi r1, 2 (stderr)
    OP.MOVI, 1, ...le64(2),
    // 0x1124: movi r2, err_usage (0x500417)
    OP.MOVI, 2, ...le64(DATA.ERR_USAGE),
    // 0x112E: movi r3, 18
    OP.MOVI, 3, ...le64(18),
    // 0x1138: syscall
    OP.SYSCALL,
    // 0x1139: movi r0, 60
    OP.MOVI, 0, ...le64(60),
    // 0x1143: movi r1, 1
    OP.MOVI, 1, ...le64(1),
    // 0x114D: syscall
    OP.SYSCALL,
]);

// Data segment layout:
// 0x000-0x3FF: buf (1024 bytes read buffer)
// 0x400-0x416: err_open "cat: cannot open file\n\0" (23 bytes)
// 0x417-0x429: err_usage "usage: cat <file>\n\0" (19 bytes)
export const data = new Uint8Array([
    // buf: 1024 bytes of zeros (read buffer)
    ...new Array(1024).fill(0),
    // err_open: "cat: cannot open file\n\0"
    ...Array.from("cat: cannot open file\n\0").map(c => c.charCodeAt(0)),
    // err_usage: "usage: cat <file>\n\0"
    ...Array.from("usage: cat <file>\n\0").map(c => c.charCodeAt(0)),
]);

// Entry point
export const entry = 0x00001000n;
