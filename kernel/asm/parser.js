/**
 * LinuxJS - LiASM Parser
 *
 * Parses tokens into an AST (Abstract Syntax Tree).
 *
 * AST Node Types:
 *   - Program: { sections: [...] }
 *   - Section: { name: '.text'|'.data', items: [...] }
 *   - Label: { name: 'label_name' }
 *   - Instruction: { op: 'mov', operands: [...] }
 *   - Directive: { name: 'db', operands: [...] }
 *
 * Operand Types:
 *   - Register: { type: 'register', value: 0-31 }
 *   - Immediate: { type: 'immediate', value: bigint }
 *   - Label: { type: 'label', name: 'label_name' }
 *   - Memory: { type: 'memory', base: reg, offset: bigint }
 *   - String: { type: 'string', value: 'hello' }
 */

import { TOKEN, tokenize } from './lexer.js';

// AST node types
export const NODE = {
    PROGRAM:     'PROGRAM',
    SECTION:     'SECTION',
    LABEL:       'LABEL',
    INSTRUCTION: 'INSTRUCTION',
    DIRECTIVE:   'DIRECTIVE',
};

// Operand types
export const OPERAND = {
    REGISTER:  'register',
    IMMEDIATE: 'immediate',
    LABEL:     'label',
    MEMORY:    'memory',
    STRING:    'string',
};

/**
 * Parser class
 */
export class Parser {
    constructor(tokens) {
        this.tokens = tokens;
        this.pos = 0;
    }

    /**
     * Current token
     */
    current() {
        return this.tokens[this.pos] || null;
    }

    /**
     * Peek ahead
     */
    peek(offset = 0) {
        return this.tokens[this.pos + offset] || null;
    }

    /**
     * Advance to next token
     */
    advance() {
        const tok = this.current();
        this.pos++;
        return tok;
    }

    /**
     * Expect token type, throw if mismatch
     */
    expect(type) {
        const tok = this.current();
        if (!tok || tok.type !== type) {
            const got = tok ? tok.type : 'EOF';
            throw new Error(`Expected ${type}, got ${got} at line ${tok?.line || '?'}`);
        }
        return this.advance();
    }

    /**
     * Check if current token is of type
     */
    check(type) {
        const tok = this.current();
        return tok && tok.type === type;
    }

    /**
     * Skip newlines
     */
    skip_newlines() {
        while (this.check(TOKEN.NEWLINE)) {
            this.advance();
        }
    }

    /**
     * Parse entire program
     */
    parse() {
        const sections = [];
        let current_section = { name: '.text', items: [] };

        this.skip_newlines();

        while (!this.check(TOKEN.EOF)) {
            const tok = this.current();

            // Section directive
            if (tok.type === TOKEN.IDENT && tok.value === 'section') {
                this.advance();  // consume 'section'
                this.expect(TOKEN.DOT);
                const name_tok = this.expect(TOKEN.IDENT);

                // Save current section if not empty
                if (current_section.items.length > 0) {
                    sections.push(current_section);
                }

                current_section = { name: '.' + name_tok.value, items: [] };
                this.skip_newlines();
                continue;
            }

            // Label definition
            if (tok.type === TOKEN.LABEL_DEF) {
                current_section.items.push({
                    type: NODE.LABEL,
                    name: tok.value,
                    line: tok.line,
                });
                this.advance();
                this.skip_newlines();
                continue;
            }

            // Directive (starts with .)
            if (tok.type === TOKEN.DOT) {
                this.advance();
                const directive = this.parse_directive();
                current_section.items.push(directive);
                this.skip_newlines();
                continue;
            }

            // Instruction or directive (db, dw, etc.)
            if (tok.type === TOKEN.IDENT) {
                const name = tok.value.toLowerCase();
                this.advance();

                // Check if it's a data directive
                if (['db', 'dw', 'dd', 'dq', 'resb', 'resw', 'resd', 'resq'].includes(name)) {
                    const operands = this.parse_operand_list();
                    current_section.items.push({
                        type: NODE.DIRECTIVE,
                        name: name,
                        operands: operands,
                        line: tok.line,
                    });
                } else {
                    // It's an instruction
                    const operands = this.parse_operand_list();
                    current_section.items.push({
                        type: NODE.INSTRUCTION,
                        op: name,
                        operands: operands,
                        line: tok.line,
                    });
                }
                this.skip_newlines();
                continue;
            }

            // Skip newlines
            if (tok.type === TOKEN.NEWLINE) {
                this.advance();
                continue;
            }

            throw new Error(`Unexpected token ${tok.type} at line ${tok.line}`);
        }

        // Add final section
        if (current_section.items.length > 0) {
            sections.push(current_section);
        }

        return {
            type: NODE.PROGRAM,
            sections: sections,
        };
    }

    /**
     * Parse directive after dot
     */
    parse_directive() {
        const tok = this.expect(TOKEN.IDENT);
        const name = tok.value.toLowerCase();

        if (['text', 'data', 'bss', 'rodata'].includes(name)) {
            // Section pseudo-directive
            return {
                type: NODE.SECTION,
                name: '.' + name,
                line: tok.line,
            };
        }

        // Other directives
        const operands = this.parse_operand_list();
        return {
            type: NODE.DIRECTIVE,
            name: '.' + name,
            operands: operands,
            line: tok.line,
        };
    }

    /**
     * Parse comma-separated operand list
     */
    parse_operand_list() {
        const operands = [];

        // Check if there are any operands
        if (this.check(TOKEN.NEWLINE) || this.check(TOKEN.EOF)) {
            return operands;
        }

        // First operand
        operands.push(this.parse_operand());

        // Additional operands
        while (this.check(TOKEN.COMMA)) {
            this.advance();  // consume comma
            operands.push(this.parse_operand());
        }

        return operands;
    }

    /**
     * Parse single operand
     */
    parse_operand() {
        const tok = this.current();

        // Register
        if (tok.type === TOKEN.REGISTER) {
            this.advance();
            return { type: OPERAND.REGISTER, value: tok.value };
        }

        // Number
        if (tok.type === TOKEN.NUMBER) {
            this.advance();
            return { type: OPERAND.IMMEDIATE, value: tok.value };
        }

        // Character literal
        if (tok.type === TOKEN.CHAR) {
            this.advance();
            return { type: OPERAND.IMMEDIATE, value: BigInt(tok.value) };
        }

        // String literal
        if (tok.type === TOKEN.STRING) {
            this.advance();
            return { type: OPERAND.STRING, value: tok.value };
        }

        // Memory reference [base + offset]
        if (tok.type === TOKEN.LBRACKET) {
            return this.parse_memory_operand();
        }

        // Label reference (identifier not a register)
        if (tok.type === TOKEN.IDENT) {
            this.advance();
            return { type: OPERAND.LABEL, name: tok.value };
        }

        throw new Error(`Unexpected operand token ${tok.type} at line ${tok.line}`);
    }

    /**
     * Parse memory operand [base + offset]
     */
    parse_memory_operand() {
        this.expect(TOKEN.LBRACKET);

        let base = null;
        let offset = 0n;

        // Base register
        if (this.check(TOKEN.REGISTER)) {
            base = this.advance().value;
        }

        // + or - offset
        if (this.check(TOKEN.PLUS)) {
            this.advance();
            if (this.check(TOKEN.NUMBER)) {
                offset = this.advance().value;
            } else if (this.check(TOKEN.REGISTER)) {
                // Index register - not fully supported yet
                throw new Error('Index registers not yet supported');
            }
        } else if (this.check(TOKEN.MINUS)) {
            this.advance();
            if (this.check(TOKEN.NUMBER)) {
                offset = -this.advance().value;
            }
        }

        this.expect(TOKEN.RBRACKET);

        return {
            type: OPERAND.MEMORY,
            base: base,
            offset: offset,
        };
    }
}

/**
 * Parse source code into AST
 */
export function parse(source) {
    const tokens = tokenize(source);
    const parser = new Parser(tokens);
    return parser.parse();
}

/**
 * Parse from tokens
 */
export function parse_tokens(tokens) {
    const parser = new Parser(tokens);
    return parser.parse();
}
