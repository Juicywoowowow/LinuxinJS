/**
 * LinuxJS - LiASM Compiler
 *
 * Compiles AST to bytecode using two-pass assembly:
 *   Pass 1: Collect labels and calculate addresses
 *   Pass 2: Emit bytecode, resolve label references
 *
 * Output format:
 *   - Code section: executable bytecode
 *   - Data section: initialized data
 *   - Symbol table: for debugging
 */

import { NODE, OPERAND, parse } from './parser.js';
import { OP, REG } from './vm.js';
import { VIRT_CODE_START, VIRT_DATA_START } from '@mm/vmem.js';

// Instruction table: maps mnemonic to opcode and encoding info
const INSTRUCTIONS = {
    // System
    'nop':     { op: OP.NOP,     format: '' },
    'halt':    { op: OP.HALT,    format: '' },
    'syscall': { op: OP.SYSCALL, format: '' },

    // Data movement
    'mov':     { op: OP.MOV,     format: 'rr' },    // mov rd, rs
    'movi':    { op: OP.MOVI,    format: 'ri' },    // movi rd, imm64
    'load8':   { op: OP.LOAD8,   format: 'rm' },    // load8 rd, [rs + off]
    'load16':  { op: OP.LOAD16,  format: 'rm' },
    'load32':  { op: OP.LOAD32,  format: 'rm' },
    'load64':  { op: OP.LOAD64,  format: 'rm' },
    'load':    { op: OP.LOAD64,  format: 'rm' },    // alias
    'store8':  { op: OP.STORE8,  format: 'mr' },    // store8 [rd + off], rs
    'store16': { op: OP.STORE16, format: 'mr' },
    'store32': { op: OP.STORE32, format: 'mr' },
    'store64': { op: OP.STORE64, format: 'mr' },
    'store':   { op: OP.STORE64, format: 'mr' },    // alias
    'push':    { op: OP.PUSH,    format: 'r' },
    'pop':     { op: OP.POP,     format: 'r' },
    'lea':     { op: OP.LEA,     format: 'rm' },

    // Arithmetic
    'add':     { op: OP.ADD,     format: 'rrr' },   // add rd, rs1, rs2
    'addi':    { op: OP.ADDI,    format: 'rri' },   // addi rd, rs, imm
    'sub':     { op: OP.SUB,     format: 'rrr' },
    'subi':    { op: OP.SUBI,    format: 'rri' },
    'mul':     { op: OP.MUL,     format: 'rrr' },
    'div':     { op: OP.DIV,     format: 'rrr' },
    'mod':     { op: OP.MOD,     format: 'rrr' },
    'neg':     { op: OP.NEG,     format: 'rr' },
    'inc':     { op: OP.INC,     format: 'r' },
    'dec':     { op: OP.DEC,     format: 'r' },

    // Bitwise
    'and':     { op: OP.AND,     format: 'rrr' },
    'andi':    { op: OP.ANDI,    format: 'rri' },
    'or':      { op: OP.OR,      format: 'rrr' },
    'ori':     { op: OP.ORI,     format: 'rri' },
    'xor':     { op: OP.XOR,     format: 'rrr' },
    'xori':    { op: OP.XORI,    format: 'rri' },
    'not':     { op: OP.NOT,     format: 'rr' },
    'shl':     { op: OP.SHL,     format: 'rri' },
    'shr':     { op: OP.SHR,     format: 'rri' },
    'sar':     { op: OP.SAR,     format: 'rri' },

    // Comparison
    'cmp':     { op: OP.CMP,     format: 'rr' },
    'cmpi':    { op: OP.CMPI,    format: 'ri' },
    'test':    { op: OP.TEST,    format: 'rr' },

    // Control flow
    'jmp':     { op: OP.JMP,     format: 'a' },     // jmp addr/label
    'jz':      { op: OP.JZ,      format: 'a' },
    'jnz':     { op: OP.JNZ,     format: 'a' },
    'je':      { op: OP.JE,      format: 'a' },
    'jne':     { op: OP.JNE,     format: 'a' },
    'jl':      { op: OP.JL,      format: 'a' },
    'jle':     { op: OP.JLE,     format: 'a' },
    'jg':      { op: OP.JG,      format: 'a' },
    'jge':     { op: OP.JGE,     format: 'a' },
    'jb':      { op: OP.JB,      format: 'a' },
    'jbe':     { op: OP.JBE,     format: 'a' },
    'ja':      { op: OP.JA,      format: 'a' },
    'jae':     { op: OP.JAE,     format: 'a' },
    'call':    { op: OP.CALL,    format: 'a' },
    'ret':     { op: OP.RET,     format: '' },
};

/**
 * Compiler class
 */
export class Compiler {
    constructor() {
        this.code = [];          // Bytecode output
        this.data = [];          // Data section bytes
        this.symbols = new Map(); // Label -> address
        this.relocations = [];    // Pending label references
        this.code_offset = 0n;    // Current code position
        this.data_offset = 0n;    // Current data position
        this.code_base = VIRT_CODE_START;
        this.data_base = 0x00500000n;  // Data after code
    }

    /**
     * Compile AST to bytecode
     */
    compile(ast) {
        // Pass 1: Calculate addresses
        this.pass1(ast);

        // Pass 2: Emit bytecode
        this.pass2(ast);

        // Resolve relocations
        this.resolve_relocations();

        return {
            code: new Uint8Array(this.code),
            data: new Uint8Array(this.data),
            symbols: this.symbols,
            entry: this.symbols.get('_start') || this.code_base,
        };
    }

    /**
     * Pass 1: Calculate label addresses
     */
    pass1(ast) {
        for (const section of ast.sections) {
            if (section.name === '.text') {
                this.pass1_text(section);
            } else if (section.name === '.data' || section.name === '.rodata') {
                this.pass1_data(section);
            }
        }
    }

    pass1_text(section) {
        for (const item of section.items) {
            if (item.type === NODE.LABEL) {
                this.symbols.set(item.name, this.code_base + this.code_offset);
            } else if (item.type === NODE.INSTRUCTION) {
                this.code_offset += BigInt(this.instruction_size(item));
            }
        }
    }

    pass1_data(section) {
        for (const item of section.items) {
            if (item.type === NODE.LABEL) {
                this.symbols.set(item.name, this.data_base + this.data_offset);
            } else if (item.type === NODE.DIRECTIVE) {
                this.data_offset += BigInt(this.directive_size(item));
            }
        }
    }

    /**
     * Calculate instruction size in bytes
     */
    instruction_size(instr) {
        const info = INSTRUCTIONS[instr.op];
        if (!info) {
            throw new Error(`Unknown instruction: ${instr.op} at line ${instr.line}`);
        }

        let size = 1;  // opcode

        for (const ch of info.format) {
            switch (ch) {
                case 'r': size += 1; break;  // register
                case 'i': size += 8; break;  // immediate 64-bit
                case 'a': size += 8; break;  // address 64-bit
                case 'm': size += 1 + 8; break;  // base reg + offset
            }
        }

        return size;
    }

    /**
     * Calculate directive size in bytes
     */
    directive_size(dir) {
        let size = 0;

        for (const op of dir.operands) {
            switch (dir.name) {
                case 'db':
                    if (op.type === OPERAND.STRING) {
                        size += op.value.length;
                    } else {
                        size += 1;
                    }
                    break;
                case 'dw': size += 2; break;
                case 'dd': size += 4; break;
                case 'dq': size += 8; break;
                case 'resb': size += Number(op.value); break;
                case 'resw': size += Number(op.value) * 2; break;
                case 'resd': size += Number(op.value) * 4; break;
                case 'resq': size += Number(op.value) * 8; break;
            }
        }

        return size;
    }

    /**
     * Pass 2: Emit bytecode
     */
    pass2(ast) {
        this.code = [];
        this.data = [];

        for (const section of ast.sections) {
            if (section.name === '.text') {
                this.pass2_text(section);
            } else if (section.name === '.data' || section.name === '.rodata') {
                this.pass2_data(section);
            }
        }
    }

    pass2_text(section) {
        for (const item of section.items) {
            if (item.type === NODE.INSTRUCTION) {
                this.emit_instruction(item);
            }
            // Labels don't emit anything in pass 2
        }
    }

    pass2_data(section) {
        for (const item of section.items) {
            if (item.type === NODE.DIRECTIVE) {
                this.emit_directive(item);
            }
        }
    }

    /**
     * Emit a single byte
     */
    emit_u8(val) {
        this.code.push(Number(val) & 0xFF);
    }

    /**
     * Emit 64-bit value (little endian)
     */
    emit_u64(val) {
        const v = BigInt(val);
        for (let i = 0; i < 8; i++) {
            this.code.push(Number((v >> BigInt(i * 8)) & 0xFFn));
        }
    }

    /**
     * Emit bytes to data section
     */
    emit_data_u8(val) {
        this.data.push(Number(val) & 0xFF);
    }

    emit_data_u16(val) {
        const v = Number(val);
        this.data.push(v & 0xFF);
        this.data.push((v >> 8) & 0xFF);
    }

    emit_data_u32(val) {
        const v = Number(val);
        this.data.push(v & 0xFF);
        this.data.push((v >> 8) & 0xFF);
        this.data.push((v >> 16) & 0xFF);
        this.data.push((v >> 24) & 0xFF);
    }

    emit_data_u64(val) {
        const v = BigInt(val);
        for (let i = 0; i < 8; i++) {
            this.data.push(Number((v >> BigInt(i * 8)) & 0xFFn));
        }
    }

    /**
     * Emit instruction
     */
    emit_instruction(instr) {
        const info = INSTRUCTIONS[instr.op];
        if (!info) {
            throw new Error(`Unknown instruction: ${instr.op} at line ${instr.line}`);
        }

        this.emit_u8(info.op);

        let op_idx = 0;
        for (const ch of info.format) {
            const operand = instr.operands[op_idx++];

            switch (ch) {
                case 'r':
                    this.emit_register(operand, instr.line);
                    break;
                case 'i':
                    this.emit_immediate(operand, instr.line);
                    break;
                case 'a':
                    this.emit_address(operand, instr.line);
                    break;
                case 'm':
                    this.emit_memory(operand, instr.line);
                    break;
            }
        }
    }

    /**
     * Emit register operand
     */
    emit_register(operand, line) {
        if (operand.type !== OPERAND.REGISTER) {
            throw new Error(`Expected register at line ${line}`);
        }
        this.emit_u8(operand.value);
    }

    /**
     * Emit immediate operand (64-bit)
     */
    emit_immediate(operand, line) {
        if (operand.type === OPERAND.IMMEDIATE) {
            this.emit_u64(operand.value);
        } else if (operand.type === OPERAND.LABEL) {
            // Add relocation, emit placeholder
            this.relocations.push({
                offset: this.code.length,
                label: operand.name,
                line: line,
            });
            this.emit_u64(0n);
        } else {
            throw new Error(`Expected immediate or label at line ${line}`);
        }
    }

    /**
     * Emit address operand (64-bit, for jumps)
     */
    emit_address(operand, line) {
        if (operand.type === OPERAND.IMMEDIATE) {
            this.emit_u64(operand.value);
        } else if (operand.type === OPERAND.LABEL) {
            this.relocations.push({
                offset: this.code.length,
                label: operand.name,
                line: line,
            });
            this.emit_u64(0n);
        } else {
            throw new Error(`Expected address or label at line ${line}`);
        }
    }

    /**
     * Emit memory operand [base + offset]
     */
    emit_memory(operand, line) {
        if (operand.type !== OPERAND.MEMORY) {
            throw new Error(`Expected memory operand at line ${line}`);
        }
        this.emit_u8(operand.base);
        this.emit_u64(operand.offset);
    }

    /**
     * Emit directive (data)
     */
    emit_directive(dir) {
        for (const op of dir.operands) {
            switch (dir.name) {
                case 'db':
                    if (op.type === OPERAND.STRING) {
                        for (const ch of op.value) {
                            this.emit_data_u8(ch.charCodeAt(0));
                        }
                    } else if (op.type === OPERAND.IMMEDIATE) {
                        this.emit_data_u8(op.value);
                    }
                    break;
                case 'dw':
                    this.emit_data_u16(op.value);
                    break;
                case 'dd':
                    this.emit_data_u32(op.value);
                    break;
                case 'dq':
                    this.emit_data_u64(op.value);
                    break;
                case 'resb':
                    for (let i = 0; i < Number(op.value); i++) {
                        this.emit_data_u8(0);
                    }
                    break;
                case 'resw':
                    for (let i = 0; i < Number(op.value) * 2; i++) {
                        this.emit_data_u8(0);
                    }
                    break;
                case 'resd':
                    for (let i = 0; i < Number(op.value) * 4; i++) {
                        this.emit_data_u8(0);
                    }
                    break;
                case 'resq':
                    for (let i = 0; i < Number(op.value) * 8; i++) {
                        this.emit_data_u8(0);
                    }
                    break;
            }
        }
    }

    /**
     * Resolve label relocations
     */
    resolve_relocations() {
        for (const reloc of this.relocations) {
            const addr = this.symbols.get(reloc.label);
            if (addr === undefined) {
                throw new Error(`Undefined label: ${reloc.label} at line ${reloc.line}`);
            }

            // Patch the address into the code
            const v = BigInt(addr);
            for (let i = 0; i < 8; i++) {
                this.code[reloc.offset + i] = Number((v >> BigInt(i * 8)) & 0xFFn);
            }
        }
    }
}

/**
 * Compile source code to bytecode
 */
export function compile(source) {
    const ast = parse(source);
    const compiler = new Compiler();
    return compiler.compile(ast);
}

/**
 * Compile AST to bytecode
 */
export function compile_ast(ast) {
    const compiler = new Compiler();
    return compiler.compile(ast);
}

/**
 * Assemble and return binary
 */
export function assemble(source) {
    const result = compile(source);
    return result.code;
}
