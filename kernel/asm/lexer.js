/**
 * LinuxJS - LiASM Lexer
 *
 * Tokenizes LiASM assembly source code.
 *
 * LiASM Syntax:
 *   ; comment
 *   label:
 *   instruction operand1, operand2, ...
 *
 * Operands:
 *   r0-r31      - registers
 *   123, 0x1F   - immediate numbers
 *   'c'         - character literal
 *   "string"    - string literal
 *   label       - label reference
 *   [r1 + 8]    - memory reference
 *
 * Example:
 *   section .data
 *   msg: db "Hello, World!", 10, 0
 *
 *   section .text
 *   _start:
 *       movi r0, 1          ; syscall: write
 *       movi r1, 1          ; fd: stdout
 *       movi r2, msg        ; buf: message
 *       movi r3, 14         ; count: length
 *       syscall
 *       movi r0, 60         ; syscall: exit
 *       movi r1, 0          ; code: 0
 *       syscall
 */

// Token types
export const TOKEN = {
    EOF:        'EOF',
    NEWLINE:    'NEWLINE',
    IDENT:      'IDENT',       // label, instruction, directive
    REGISTER:   'REGISTER',    // r0-r31, sp, bp, pc
    NUMBER:     'NUMBER',      // 123, 0x1F, 0b1010
    STRING:     'STRING',      // "hello"
    CHAR:       'CHAR',        // 'c'
    LABEL_DEF:  'LABEL_DEF',   // label:
    COMMA:      'COMMA',       // ,
    LBRACKET:   'LBRACKET',    // [
    RBRACKET:   'RBRACKET',    // ]
    PLUS:       'PLUS',        // +
    MINUS:      'MINUS',       // -
    COLON:      'COLON',       // :
    DOT:        'DOT',         // .
};

// Register name mapping
const REGISTER_MAP = {
    'r0': 0, 'r1': 1, 'r2': 2, 'r3': 3, 'r4': 4, 'r5': 5, 'r6': 6, 'r7': 7,
    'r8': 8, 'r9': 9, 'r10': 10, 'r11': 11, 'r12': 12, 'r13': 13, 'r14': 14, 'r15': 15,
    'r16': 16, 'r17': 17, 'r18': 18, 'r19': 19, 'r20': 20, 'r21': 21, 'r22': 22, 'r23': 23,
    'r24': 24, 'r25': 25, 'r26': 26, 'r27': 27, 'r28': 28, 'r29': 29, 'r30': 30, 'r31': 31,
    'bp': 28, 'sp': 29, 'pc': 30, 'flags': 31,
};

/**
 * Token class
 */
export class Token {
    constructor(type, value, line, col) {
        this.type = type;
        this.value = value;
        this.line = line;
        this.col = col;
    }

    toString() {
        return `Token(${this.type}, ${JSON.stringify(this.value)}, ${this.line}:${this.col})`;
    }
}

/**
 * Lexer class
 */
export class Lexer {
    constructor(source) {
        this.source = source;
        this.pos = 0;
        this.line = 1;
        this.col = 1;
        this.tokens = [];
    }

    /**
     * Current character
     */
    peek(offset = 0) {
        const idx = this.pos + offset;
        return idx < this.source.length ? this.source[idx] : null;
    }

    /**
     * Advance position
     */
    advance() {
        const ch = this.peek();
        this.pos++;
        if (ch === '\n') {
            this.line++;
            this.col = 1;
        } else {
            this.col++;
        }
        return ch;
    }

    /**
     * Skip whitespace (not newlines)
     */
    skip_whitespace() {
        while (this.peek() && this.peek() !== '\n' && /\s/.test(this.peek())) {
            this.advance();
        }
    }

    /**
     * Skip comment (to end of line)
     */
    skip_comment() {
        while (this.peek() && this.peek() !== '\n') {
            this.advance();
        }
    }

    /**
     * Check if character is valid for identifiers
     */
    is_ident_start(ch) {
        return ch && /[a-zA-Z_]/.test(ch);
    }

    is_ident_char(ch) {
        return ch && /[a-zA-Z0-9_]/.test(ch);
    }

    /**
     * Check if character is digit
     */
    is_digit(ch) {
        return ch && /[0-9]/.test(ch);
    }

    is_hex_digit(ch) {
        return ch && /[0-9a-fA-F]/.test(ch);
    }

    /**
     * Read identifier
     */
    read_ident() {
        const start_line = this.line;
        const start_col = this.col;
        let value = '';

        while (this.is_ident_char(this.peek())) {
            value += this.advance();
        }

        // Check if it's a register
        const lower = value.toLowerCase();
        if (REGISTER_MAP.hasOwnProperty(lower)) {
            return new Token(TOKEN.REGISTER, REGISTER_MAP[lower], start_line, start_col);
        }

        // Check if followed by colon (label definition)
        if (this.peek() === ':') {
            this.advance();  // consume colon
            return new Token(TOKEN.LABEL_DEF, value, start_line, start_col);
        }

        return new Token(TOKEN.IDENT, value, start_line, start_col);
    }

    /**
     * Read number (decimal, hex, binary)
     */
    read_number() {
        const start_line = this.line;
        const start_col = this.col;
        let value = '';

        // Check for hex or binary prefix
        if (this.peek() === '0' && this.peek(1) && /[xXbB]/.test(this.peek(1))) {
            value += this.advance();  // 0
            const prefix = this.advance().toLowerCase();  // x or b
            value += prefix;

            if (prefix === 'x') {
                while (this.is_hex_digit(this.peek())) {
                    value += this.advance();
                }
                return new Token(TOKEN.NUMBER, BigInt(value), start_line, start_col);
            } else if (prefix === 'b') {
                while (this.peek() === '0' || this.peek() === '1') {
                    value += this.advance();
                }
                return new Token(TOKEN.NUMBER, BigInt(value), start_line, start_col);
            }
        }

        // Decimal
        while (this.is_digit(this.peek())) {
            value += this.advance();
        }

        return new Token(TOKEN.NUMBER, BigInt(value), start_line, start_col);
    }

    /**
     * Read string literal
     */
    read_string() {
        const start_line = this.line;
        const start_col = this.col;
        const quote = this.advance();  // consume opening quote
        let value = '';

        while (this.peek() && this.peek() !== quote) {
            if (this.peek() === '\\') {
                this.advance();  // consume backslash
                const escape = this.advance();
                switch (escape) {
                    case 'n': value += '\n'; break;
                    case 'r': value += '\r'; break;
                    case 't': value += '\t'; break;
                    case '0': value += '\0'; break;
                    case '\\': value += '\\'; break;
                    case '"': value += '"'; break;
                    case "'": value += "'"; break;
                    default: value += escape; break;
                }
            } else if (this.peek() === '\n') {
                throw new Error(`Unterminated string at line ${start_line}`);
            } else {
                value += this.advance();
            }
        }

        if (!this.peek()) {
            throw new Error(`Unterminated string at line ${start_line}`);
        }

        this.advance();  // consume closing quote

        if (quote === "'") {
            if (value.length !== 1) {
                throw new Error(`Character literal must be single character at line ${start_line}`);
            }
            return new Token(TOKEN.CHAR, value.charCodeAt(0), start_line, start_col);
        }

        return new Token(TOKEN.STRING, value, start_line, start_col);
    }

    /**
     * Get next token
     */
    next_token() {
        this.skip_whitespace();

        if (!this.peek()) {
            return new Token(TOKEN.EOF, null, this.line, this.col);
        }

        const ch = this.peek();
        const start_line = this.line;
        const start_col = this.col;

        // Newline
        if (ch === '\n') {
            this.advance();
            return new Token(TOKEN.NEWLINE, '\n', start_line, start_col);
        }

        // Comment
        if (ch === ';') {
            this.skip_comment();
            return this.next_token();
        }

        // Identifier or register
        if (this.is_ident_start(ch)) {
            return this.read_ident();
        }

        // Number (or negative number)
        if (this.is_digit(ch)) {
            return this.read_number();
        }

        // Negative number
        if (ch === '-' && this.is_digit(this.peek(1))) {
            this.advance();  // consume minus
            const tok = this.read_number();
            tok.value = -tok.value;
            return tok;
        }

        // String or character
        if (ch === '"' || ch === "'") {
            return this.read_string();
        }

        // Single character tokens
        this.advance();
        switch (ch) {
            case ',': return new Token(TOKEN.COMMA, ',', start_line, start_col);
            case '[': return new Token(TOKEN.LBRACKET, '[', start_line, start_col);
            case ']': return new Token(TOKEN.RBRACKET, ']', start_line, start_col);
            case '+': return new Token(TOKEN.PLUS, '+', start_line, start_col);
            case '-': return new Token(TOKEN.MINUS, '-', start_line, start_col);
            case ':': return new Token(TOKEN.COLON, ':', start_line, start_col);
            case '.': return new Token(TOKEN.DOT, '.', start_line, start_col);
            default:
                throw new Error(`Unexpected character '${ch}' at line ${start_line}:${start_col}`);
        }
    }

    /**
     * Tokenize entire source
     */
    tokenize() {
        this.tokens = [];

        while (true) {
            const token = this.next_token();
            this.tokens.push(token);
            if (token.type === TOKEN.EOF) {
                break;
            }
        }

        return this.tokens;
    }
}

/**
 * Tokenize source code
 */
export function tokenize(source) {
    const lexer = new Lexer(source);
    return lexer.tokenize();
}
