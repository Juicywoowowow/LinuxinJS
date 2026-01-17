/**
 * LinuxJS - LiASM Virtual Machine
 *
 * A register-based virtual machine that executes LiASM bytecode.
 *
 * Registers (32 total):
 *   r0      - Syscall number / return value for syscall
 *   r1-r6   - Syscall arguments / function arguments
 *   r7      - Syscall return value / function return
 *   r8-r27  - General purpose
 *   r28     - BP (Base Pointer / Frame Pointer)
 *   r29     - SP (Stack Pointer)
 *   r30     - PC (Program Counter)
 *   r31     - FLAGS (Zero, Carry, Sign, Overflow)
 *
 * Memory:
 *   Programs run in virtual address space (via mm/vmem.js)
 *   Stack grows downward from VIRT_STACK_TOP
 *   Heap grows upward from VIRT_HEAP_START
 *   Code loaded at VIRT_CODE_START
 */

import { NULL } from '@include/types.js';
import { pr_info, pr_debug, pr_warn, pr_err } from '@kernel/printk.js';
import { do_syscall } from './syscall.js';
import {
    mm_get, vm_translate, vm_alloc_page, vm_alloc_pages,
    vm_read_u8, vm_read_u16, vm_read_u32, vm_read_u64,
    vm_write_u8, vm_write_u16, vm_write_u32, vm_write_u64,
    VIRT_CODE_START, VIRT_STACK_TOP, VIRT_STACK_SIZE, VIRT_HEAP_START,
    PTE_PRESENT, PTE_USER, PTE_WRITE, PAGE_SIZE
} from '@mm/vmem.js';
import { PAGE_SIZE as PHYS_PAGE_SIZE } from '@mm/pfalloc.js';
import { get_current, task_get_pid } from '@kernel/task.js';

// ============================================================
// Register Definitions
// ============================================================

export const REG_COUNT = 32;

// Special register indices
export const REG = {
    R0: 0,   // Syscall number
    R1: 1,   // Arg1
    R2: 2,   // Arg2
    R3: 3,   // Arg3
    R4: 4,   // Arg4
    R5: 5,   // Arg5
    R6: 6,   // Arg6
    R7: 7,   // Return value
    // R8-R27: General purpose
    BP: 28,  // Base pointer
    SP: 29,  // Stack pointer
    PC: 30,  // Program counter
    FLAGS: 31, // Flags register
};

// Flags bits
export const FLAG = {
    ZERO:     1n << 0n,   // Result was zero
    CARRY:    1n << 1n,   // Unsigned overflow
    SIGN:     1n << 2n,   // Result was negative
    OVERFLOW: 1n << 3n,   // Signed overflow
};

// ============================================================
// Instruction Opcodes
// ============================================================

export const OP = {
    // System
    NOP:      0x00,   // No operation
    HALT:     0x01,   // Halt execution
    SYSCALL:  0x02,   // System call

    // Data movement
    MOV:      0x10,   // mov rd, rs
    MOVI:     0x11,   // mov rd, imm64
    LOAD8:    0x12,   // load8 rd, [rs + offset]
    LOAD16:   0x13,   // load16 rd, [rs + offset]
    LOAD32:   0x14,   // load32 rd, [rs + offset]
    LOAD64:   0x15,   // load64 rd, [rs + offset]
    STORE8:   0x16,   // store8 [rd + offset], rs
    STORE16:  0x17,   // store16 [rd + offset], rs
    STORE32:  0x18,   // store32 [rd + offset], rs
    STORE64:  0x19,   // store64 [rd + offset], rs
    PUSH:     0x1A,   // push rs (sp -= 8, [sp] = rs)
    POP:      0x1B,   // pop rd (rd = [sp], sp += 8)
    LEA:      0x1C,   // lea rd, [rs + offset] (load effective address)

    // Arithmetic
    ADD:      0x20,   // add rd, rs1, rs2
    ADDI:     0x21,   // add rd, rs, imm
    SUB:      0x22,   // sub rd, rs1, rs2
    SUBI:     0x23,   // sub rd, rs, imm
    MUL:      0x24,   // mul rd, rs1, rs2
    DIV:      0x25,   // div rd, rs1, rs2
    MOD:      0x26,   // mod rd, rs1, rs2
    NEG:      0x27,   // neg rd, rs
    INC:      0x28,   // inc rd
    DEC:      0x29,   // dec rd

    // Bitwise
    AND:      0x30,   // and rd, rs1, rs2
    ANDI:     0x31,   // and rd, rs, imm
    OR:       0x32,   // or rd, rs1, rs2
    ORI:      0x33,   // or rd, rs, imm
    XOR:      0x34,   // xor rd, rs1, rs2
    XORI:     0x35,   // xor rd, rs, imm
    NOT:      0x36,   // not rd, rs
    SHL:      0x37,   // shl rd, rs, count
    SHR:      0x38,   // shr rd, rs, count (logical)
    SAR:      0x39,   // sar rd, rs, count (arithmetic)

    // Comparison
    CMP:      0x40,   // cmp rs1, rs2 (sets flags)
    CMPI:     0x41,   // cmp rs, imm (sets flags)
    TEST:     0x42,   // test rs1, rs2 (and, sets flags, discards result)

    // Control flow
    JMP:      0x50,   // jmp addr
    JZ:       0x51,   // jz addr (jump if zero)
    JNZ:      0x52,   // jnz addr (jump if not zero)
    JE:       0x53,   // je addr (same as jz)
    JNE:      0x54,   // jne addr (same as jnz)
    JL:       0x55,   // jl addr (jump if less, signed)
    JLE:      0x56,   // jle addr (jump if less or equal, signed)
    JG:       0x57,   // jg addr (jump if greater, signed)
    JGE:      0x58,   // jge addr (jump if greater or equal, signed)
    JB:       0x59,   // jb addr (jump if below, unsigned)
    JBE:      0x5A,   // jbe addr (jump if below or equal, unsigned)
    JA:       0x5B,   // ja addr (jump if above, unsigned)
    JAE:      0x5C,   // jae addr (jump if above or equal, unsigned)
    CALL:     0x5D,   // call addr (push pc, jmp addr)
    RET:      0x5E,   // ret (pop pc)

    // Misc
    INT:      0x60,   // int imm8 (software interrupt, like syscall)
};

// ============================================================
// VM Class
// ============================================================

export class VM {
    constructor(pid) {
        this.pid = pid;
        this.registers = new BigInt64Array(REG_COUNT);
        this.halted = false;
        this.exit_code = 0n;
        this.code = null;       // Bytecode Uint8Array
        this.code_base = VIRT_CODE_START;

        // Segfault tracking
        this.segfault = false;
        this.fault_addr = 0n;
        this.fault_reason = '';

        // Initialize stack pointer to top of stack
        this.registers[REG.SP] = VIRT_STACK_TOP;
        this.registers[REG.BP] = VIRT_STACK_TOP;
        this.registers[REG.PC] = VIRT_CODE_START;
    }

    /**
     * Load bytecode into VM
     */
    load(bytecode) {
        this.code = new Uint8Array(bytecode);
        this.registers[REG.PC] = this.code_base;
        pr_debug('vm: loaded %d bytes of code at 0x%08x', this.code.length, this.code_base);
    }

    /**
     * Get register value
     */
    reg(r) {
        return this.registers[r];
    }

    /**
     * Set register value
     */
    set_reg(r, val) {
        this.registers[r] = BigInt.asIntN(64, val);
    }

    /**
     * Get flag
     */
    get_flag(flag) {
        return (this.registers[REG.FLAGS] & flag) !== 0n;
    }

    /**
     * Set flag
     */
    set_flag(flag, val) {
        if (val) {
            this.registers[REG.FLAGS] |= flag;
        } else {
            this.registers[REG.FLAGS] &= ~flag;
        }
    }

    /**
     * Update flags based on result
     */
    update_flags(result) {
        this.set_flag(FLAG.ZERO, result === 0n);
        this.set_flag(FLAG.SIGN, result < 0n);
    }

    /**
     * Halt VM
     */
    halt(code = 0n) {
        this.halted = true;
        this.exit_code = code;
        pr_debug('vm: halted with code %d', code);
    }

    /**
     * Trigger segmentation fault - kill process due to memory violation
     */
    trigger_segfault(addr, reason) {
        this.segfault = true;
        this.fault_addr = addr;
        this.fault_reason = reason;
        this.halted = true;
        this.exit_code = 139n;  // 128 + 11 (SIGSEGV)
        pr_err('vm: SEGFAULT at 0x%08x - %s (pid=%d)', addr, reason, this.pid);
    }

    // ============================================================
    // Memory Access (through virtual memory)
    // ============================================================

    mem_read_u8(pid, vaddr) {
        return vm_read_u8(pid, vaddr);
    }

    mem_read_u16(pid, vaddr) {
        return vm_read_u16(pid, vaddr);
    }

    mem_read_u32(pid, vaddr) {
        return vm_read_u32(pid, vaddr);
    }

    mem_read_u64(pid, vaddr) {
        return vm_read_u64(pid, vaddr);
    }

    mem_write_u8(pid, vaddr, val) {
        return vm_write_u8(pid, vaddr, val);
    }

    mem_write_u16(pid, vaddr, val) {
        return vm_write_u16(pid, vaddr, val);
    }

    mem_write_u32(pid, vaddr, val) {
        return vm_write_u32(pid, vaddr, val);
    }

    mem_write_u64(pid, vaddr, val) {
        return vm_write_u64(pid, vaddr, val);
    }

    /**
     * Read null-terminated string from memory
     */
    mem_read_string(pid, vaddr, max_len = 4096) {
        const bytes = [];
        for (let i = 0n; i < BigInt(max_len); i++) {
            const byte = vm_read_u8(pid, vaddr + i);
            if (byte < 0n) return null;  // Error
            if (byte === 0n) break;       // Null terminator
            bytes.push(Number(byte));
        }
        return String.fromCharCode(...bytes);
    }

    /**
     * Write string to memory
     */
    mem_write_string(pid, vaddr, str, max_len = null) {
        const len = max_len ? Math.min(str.length, max_len - 1) : str.length;
        for (let i = 0; i < len; i++) {
            vm_write_u8(pid, vaddr + BigInt(i), BigInt(str.charCodeAt(i)));
        }
        vm_write_u8(pid, vaddr + BigInt(len), 0n);  // Null terminator
    }

    // ============================================================
    // Instruction Fetch
    // ============================================================

    /**
     * Fetch byte at PC and advance
     */
    fetch_u8() {
        const pc = this.registers[REG.PC];
        const offset = Number(pc - this.code_base);
        if (offset < 0 || offset >= this.code.length) {
            pr_err('vm: PC out of bounds: 0x%08x', pc);
            this.halt(1n);
            return 0;
        }
        this.registers[REG.PC]++;
        return this.code[offset];
    }

    /**
     * Fetch 16-bit value at PC (little endian)
     */
    fetch_u16() {
        const lo = this.fetch_u8();
        const hi = this.fetch_u8();
        return lo | (hi << 8);
    }

    /**
     * Fetch 32-bit value at PC (little endian)
     */
    fetch_u32() {
        const a = this.fetch_u8();
        const b = this.fetch_u8();
        const c = this.fetch_u8();
        const d = this.fetch_u8();
        return a | (b << 8) | (c << 16) | (d << 24);
    }

    /**
     * Fetch 64-bit value at PC (little endian)
     */
    fetch_u64() {
        let val = 0n;
        for (let i = 0; i < 8; i++) {
            val |= BigInt(this.fetch_u8()) << BigInt(i * 8);
        }
        return BigInt.asIntN(64, val);
    }

    // ============================================================
    // Execution
    // ============================================================

    /**
     * Execute one instruction
     * Returns true if should continue, false if halted
     */
    async step() {
        if (this.halted) return false;

        const opcode = this.fetch_u8();

        switch (opcode) {
            case OP.NOP:
                break;

            case OP.HALT:
                this.halt(this.reg(REG.R0));
                return false;

            case OP.SYSCALL: {
                const nr = this.reg(REG.R0);
                const args = [
                    this.reg(REG.R1),
                    this.reg(REG.R2),
                    this.reg(REG.R3),
                    this.reg(REG.R4),
                    this.reg(REG.R5),
                    this.reg(REG.R6),
                ];
                const result = await do_syscall(this, nr, args);
                this.set_reg(REG.R7, result);
                if (this.halted) return false;
                break;
            }

            case OP.MOV: {
                const rd = this.fetch_u8();
                const rs = this.fetch_u8();
                this.set_reg(rd, this.reg(rs));
                break;
            }

            case OP.MOVI: {
                const rd = this.fetch_u8();
                const imm = this.fetch_u64();
                this.set_reg(rd, imm);
                break;
            }

            case OP.LOAD8: {
                const rd = this.fetch_u8();
                const rs = this.fetch_u8();
                const offset = this.fetch_u64();
                const addr = this.reg(rs) + offset;
                const val = this.mem_read_u8(this.pid, addr);
                if (val < 0n) {
                    this.trigger_segfault(addr, 'invalid read');
                    return false;
                }
                this.set_reg(rd, val);
                break;
            }

            case OP.LOAD16: {
                const rd = this.fetch_u8();
                const rs = this.fetch_u8();
                const offset = this.fetch_u64();
                const addr = this.reg(rs) + offset;
                const val = this.mem_read_u16(this.pid, addr);
                if (val < 0n) {
                    this.trigger_segfault(addr, 'invalid read');
                    return false;
                }
                this.set_reg(rd, val);
                break;
            }

            case OP.LOAD32: {
                const rd = this.fetch_u8();
                const rs = this.fetch_u8();
                const offset = this.fetch_u64();
                const addr = this.reg(rs) + offset;
                const val = this.mem_read_u32(this.pid, addr);
                if (val < 0n) {
                    this.trigger_segfault(addr, 'invalid read');
                    return false;
                }
                this.set_reg(rd, val);
                break;
            }

            case OP.LOAD64: {
                const rd = this.fetch_u8();
                const rs = this.fetch_u8();
                const offset = this.fetch_u64();
                const addr = this.reg(rs) + offset;
                const val = this.mem_read_u64(this.pid, addr);
                if (val < 0n) {
                    this.trigger_segfault(addr, 'invalid read');
                    return false;
                }
                this.set_reg(rd, val);
                break;
            }

            case OP.STORE8: {
                const rd = this.fetch_u8();
                const offset = this.fetch_u64();
                const rs = this.fetch_u8();
                const addr = this.reg(rd) + offset;
                const result = this.mem_write_u8(this.pid, addr, this.reg(rs));
                if (result < 0n) {
                    this.trigger_segfault(addr, 'invalid write');
                    return false;
                }
                break;
            }

            case OP.STORE16: {
                const rd = this.fetch_u8();
                const offset = this.fetch_u64();
                const rs = this.fetch_u8();
                const addr = this.reg(rd) + offset;
                const result = this.mem_write_u16(this.pid, addr, this.reg(rs));
                if (result < 0n) {
                    this.trigger_segfault(addr, 'invalid write');
                    return false;
                }
                break;
            }

            case OP.STORE32: {
                const rd = this.fetch_u8();
                const offset = this.fetch_u64();
                const rs = this.fetch_u8();
                const addr = this.reg(rd) + offset;
                const result = this.mem_write_u32(this.pid, addr, this.reg(rs));
                if (result < 0n) {
                    this.trigger_segfault(addr, 'invalid write');
                    return false;
                }
                break;
            }

            case OP.STORE64: {
                const rd = this.fetch_u8();
                const offset = this.fetch_u64();
                const rs = this.fetch_u8();
                const addr = this.reg(rd) + offset;
                const result = this.mem_write_u64(this.pid, addr, this.reg(rs));
                if (result < 0n) {
                    this.trigger_segfault(addr, 'invalid write');
                    return false;
                }
                break;
            }

            case OP.PUSH: {
                const rs = this.fetch_u8();
                const sp = this.reg(REG.SP) - 8n;
                this.set_reg(REG.SP, sp);
                const result = this.mem_write_u64(this.pid, sp, this.reg(rs));
                if (result < 0n) {
                    this.trigger_segfault(sp, 'stack overflow');
                    return false;
                }
                break;
            }

            case OP.POP: {
                const rd = this.fetch_u8();
                const sp = this.reg(REG.SP);
                const val = this.mem_read_u64(this.pid, sp);
                if (val < 0n) {
                    this.trigger_segfault(sp, 'stack underflow');
                    return false;
                }
                this.set_reg(rd, val);
                this.set_reg(REG.SP, sp + 8n);
                break;
            }

            case OP.ADD: {
                const rd = this.fetch_u8();
                const rs1 = this.fetch_u8();
                const rs2 = this.fetch_u8();
                const result = this.reg(rs1) + this.reg(rs2);
                this.set_reg(rd, result);
                this.update_flags(result);
                break;
            }

            case OP.ADDI: {
                const rd = this.fetch_u8();
                const rs = this.fetch_u8();
                const imm = this.fetch_u64();
                const result = this.reg(rs) + imm;
                this.set_reg(rd, result);
                this.update_flags(result);
                break;
            }

            case OP.SUB: {
                const rd = this.fetch_u8();
                const rs1 = this.fetch_u8();
                const rs2 = this.fetch_u8();
                const result = this.reg(rs1) - this.reg(rs2);
                this.set_reg(rd, result);
                this.update_flags(result);
                break;
            }

            case OP.SUBI: {
                const rd = this.fetch_u8();
                const rs = this.fetch_u8();
                const imm = this.fetch_u64();
                const result = this.reg(rs) - imm;
                this.set_reg(rd, result);
                this.update_flags(result);
                break;
            }

            case OP.MUL: {
                const rd = this.fetch_u8();
                const rs1 = this.fetch_u8();
                const rs2 = this.fetch_u8();
                const result = this.reg(rs1) * this.reg(rs2);
                this.set_reg(rd, result);
                this.update_flags(result);
                break;
            }

            case OP.DIV: {
                const rd = this.fetch_u8();
                const rs1 = this.fetch_u8();
                const rs2 = this.fetch_u8();
                const divisor = this.reg(rs2);
                if (divisor === 0n) {
                    pr_err('vm: division by zero');
                    this.halt(1n);
                    return false;
                }
                const result = this.reg(rs1) / divisor;
                this.set_reg(rd, result);
                this.update_flags(result);
                break;
            }

            case OP.AND: {
                const rd = this.fetch_u8();
                const rs1 = this.fetch_u8();
                const rs2 = this.fetch_u8();
                const result = this.reg(rs1) & this.reg(rs2);
                this.set_reg(rd, result);
                this.update_flags(result);
                break;
            }

            case OP.OR: {
                const rd = this.fetch_u8();
                const rs1 = this.fetch_u8();
                const rs2 = this.fetch_u8();
                const result = this.reg(rs1) | this.reg(rs2);
                this.set_reg(rd, result);
                this.update_flags(result);
                break;
            }

            case OP.XOR: {
                const rd = this.fetch_u8();
                const rs1 = this.fetch_u8();
                const rs2 = this.fetch_u8();
                const result = this.reg(rs1) ^ this.reg(rs2);
                this.set_reg(rd, result);
                this.update_flags(result);
                break;
            }

            case OP.NOT: {
                const rd = this.fetch_u8();
                const rs = this.fetch_u8();
                const result = ~this.reg(rs);
                this.set_reg(rd, result);
                this.update_flags(result);
                break;
            }

            case OP.SHL: {
                const rd = this.fetch_u8();
                const rs = this.fetch_u8();
                const count = this.fetch_u8();
                const result = this.reg(rs) << BigInt(count);
                this.set_reg(rd, result);
                this.update_flags(result);
                break;
            }

            case OP.SHR: {
                const rd = this.fetch_u8();
                const rs = this.fetch_u8();
                const count = this.fetch_u8();
                const result = BigInt.asUintN(64, this.reg(rs)) >> BigInt(count);
                this.set_reg(rd, result);
                this.update_flags(result);
                break;
            }

            case OP.CMP: {
                const rs1 = this.fetch_u8();
                const rs2 = this.fetch_u8();
                const result = this.reg(rs1) - this.reg(rs2);
                this.update_flags(result);
                this.set_flag(FLAG.CARRY, BigInt.asUintN(64, this.reg(rs1)) < BigInt.asUintN(64, this.reg(rs2)));
                break;
            }

            case OP.CMPI: {
                const rs = this.fetch_u8();
                const imm = this.fetch_u64();
                const result = this.reg(rs) - imm;
                this.update_flags(result);
                this.set_flag(FLAG.CARRY, BigInt.asUintN(64, this.reg(rs)) < BigInt.asUintN(64, imm));
                break;
            }

            case OP.JMP: {
                const addr = this.fetch_u64();
                this.set_reg(REG.PC, addr);
                break;
            }

            case OP.JZ:
            case OP.JE: {
                const addr = this.fetch_u64();
                if (this.get_flag(FLAG.ZERO)) {
                    this.set_reg(REG.PC, addr);
                }
                break;
            }

            case OP.JNZ:
            case OP.JNE: {
                const addr = this.fetch_u64();
                if (!this.get_flag(FLAG.ZERO)) {
                    this.set_reg(REG.PC, addr);
                }
                break;
            }

            case OP.JL: {
                const addr = this.fetch_u64();
                // Signed less: SF != OF
                const sf = this.get_flag(FLAG.SIGN);
                const of = this.get_flag(FLAG.OVERFLOW);
                if (sf !== of) {
                    this.set_reg(REG.PC, addr);
                }
                break;
            }

            case OP.JGE: {
                const addr = this.fetch_u64();
                // Signed greater or equal: SF == OF
                const sf = this.get_flag(FLAG.SIGN);
                const of = this.get_flag(FLAG.OVERFLOW);
                if (sf === of) {
                    this.set_reg(REG.PC, addr);
                }
                break;
            }

            case OP.JB: {
                const addr = this.fetch_u64();
                // Unsigned below: CF == 1
                if (this.get_flag(FLAG.CARRY)) {
                    this.set_reg(REG.PC, addr);
                }
                break;
            }

            case OP.JAE: {
                const addr = this.fetch_u64();
                // Unsigned above or equal: CF == 0
                if (!this.get_flag(FLAG.CARRY)) {
                    this.set_reg(REG.PC, addr);
                }
                break;
            }

            case OP.CALL: {
                const addr = this.fetch_u64();
                const ret_addr = this.reg(REG.PC);
                // Push return address
                const sp = this.reg(REG.SP) - 8n;
                this.set_reg(REG.SP, sp);
                const result = this.mem_write_u64(this.pid, sp, ret_addr);
                if (result < 0n) {
                    this.trigger_segfault(sp, 'call stack overflow');
                    return false;
                }
                // Jump to function
                this.set_reg(REG.PC, addr);
                break;
            }

            case OP.RET: {
                const sp = this.reg(REG.SP);
                const ret_addr = this.mem_read_u64(this.pid, sp);
                if (ret_addr < 0n) {
                    this.trigger_segfault(sp, 'return address read failed');
                    return false;
                }
                this.set_reg(REG.SP, sp + 8n);
                this.set_reg(REG.PC, ret_addr);
                break;
            }

            case OP.INC: {
                const rd = this.fetch_u8();
                const result = this.reg(rd) + 1n;
                this.set_reg(rd, result);
                this.update_flags(result);
                break;
            }

            case OP.DEC: {
                const rd = this.fetch_u8();
                const result = this.reg(rd) - 1n;
                this.set_reg(rd, result);
                this.update_flags(result);
                break;
            }

            default:
                pr_err('vm: unknown opcode 0x%02x at PC 0x%08x', opcode, this.reg(REG.PC) - 1n);
                this.halt(1n);
                return false;
        }

        return true;
    }

    /**
     * Run until halted
     * @param {number} max_cycles - Maximum instructions to execute (0 = unlimited)
     */
    async run(max_cycles = 0) {
        let cycles = 0n;

        while (!this.halted) {
            const ok = await this.step();
            if (!ok) break;

            cycles++;
            if (max_cycles > 0 && cycles >= BigInt(max_cycles)) {
                pr_warn('vm: max cycles reached (%d)', max_cycles);
                break;
            }
        }

        return {
            exit_code: this.exit_code,
            cycles,
            segfault: this.segfault,
            fault_addr: this.fault_addr,
            fault_reason: this.fault_reason,
        };
    }

    /**
     * Dump registers for debugging
     */
    dump_registers() {
        const lines = [];
        for (let i = 0; i < REG_COUNT; i += 4) {
            const regs = [];
            for (let j = 0; j < 4 && i + j < REG_COUNT; j++) {
                const r = i + j;
                const name = r === REG.BP ? 'BP' :
                            r === REG.SP ? 'SP' :
                            r === REG.PC ? 'PC' :
                            r === REG.FLAGS ? 'FL' : `r${r}`;
                const val = this.registers[r];
                regs.push(`${name.padStart(3)}=0x${val.toString(16).padStart(16, '0')}`);
            }
            lines.push(regs.join('  '));
        }
        return lines.join('\n');
    }
}

/**
 * Create a VM for the current process
 */
export function create_vm() {
    const pid = task_get_pid(get_current());
    return new VM(pid);
}
