/**
 * LinuxJS - Calculator Program
 * Evaluates mathematical expressions
 */

export const name = 'calc';
export const description = 'Evaluate mathematical expressions';
export const usage = 'calc <expression> | calc (interactive mode)';

/**
 * Safe expression evaluator (no eval!)
 * Supports: +, -, *, /, %, ^, (, ), and numbers
 */
function evaluate(expr) {
    // Tokenize
    const tokens = tokenize(expr);
    if (tokens.length === 0) return NaN;

    // Parse and evaluate
    let pos = 0;

    function peek() {
        return tokens[pos];
    }

    function consume() {
        return tokens[pos++];
    }

    function parseNumber() {
        const token = peek();
        if (token && token.type === 'number') {
            consume();
            return token.value;
        }
        if (token && token.type === 'lparen') {
            consume();
            const result = parseAddSub();
            if (peek() && peek().type === 'rparen') {
                consume();
            }
            return result;
        }
        if (token && token.type === 'minus') {
            consume();
            return -parseNumber();
        }
        return NaN;
    }

    function parsePower() {
        let left = parseNumber();
        while (peek() && peek().type === 'power') {
            consume();
            const right = parseNumber();
            left = Math.pow(left, right);
        }
        return left;
    }

    function parseMulDiv() {
        let left = parsePower();
        while (peek() && (peek().type === 'mul' || peek().type === 'div' || peek().type === 'mod')) {
            const op = consume().type;
            const right = parsePower();
            if (op === 'mul') left *= right;
            else if (op === 'div') left /= right;
            else if (op === 'mod') left %= right;
        }
        return left;
    }

    function parseAddSub() {
        let left = parseMulDiv();
        while (peek() && (peek().type === 'plus' || peek().type === 'minus')) {
            const op = consume().type;
            const right = parseMulDiv();
            if (op === 'plus') left += right;
            else left -= right;
        }
        return left;
    }

    return parseAddSub();
}

function tokenize(expr) {
    const tokens = [];
    let i = 0;

    while (i < expr.length) {
        const c = expr[i];

        // Skip whitespace
        if (/\s/.test(c)) {
            i++;
            continue;
        }

        // Numbers (including decimals)
        if (/[0-9.]/.test(c)) {
            let num = '';
            while (i < expr.length && /[0-9.]/.test(expr[i])) {
                num += expr[i++];
            }
            tokens.push({ type: 'number', value: parseFloat(num) });
            continue;
        }

        // Operators
        switch (c) {
            case '+': tokens.push({ type: 'plus' }); break;
            case '-': tokens.push({ type: 'minus' }); break;
            case '*': tokens.push({ type: 'mul' }); break;
            case '/': tokens.push({ type: 'div' }); break;
            case '%': tokens.push({ type: 'mod' }); break;
            case '^': tokens.push({ type: 'power' }); break;
            case '(': tokens.push({ type: 'lparen' }); break;
            case ')': tokens.push({ type: 'rparen' }); break;
            default:
                // Unknown character, skip
                break;
        }
        i++;
    }

    return tokens;
}

/**
 * Main entry point
 */
export async function main(args, env) {
    const { writeln, readln } = env;

    if (args.length > 0) {
        // Command line mode
        const expr = args.join(' ');
        const result = evaluate(expr);
        if (isNaN(result)) {
            writeln(`calc: invalid expression: ${expr}`);
            return 1;
        }
        writeln(String(result));
        return 0;
    }

    // Interactive mode
    writeln('calc: interactive mode (type "exit" to quit)');
    writeln('Supports: + - * / % ^ ( )');
    writeln('');

    while (true) {
        const line = await readln('calc> ');
        const input = line.trim();

        if (input === 'exit' || input === 'quit' || input === 'q') {
            break;
        }

        if (!input) continue;

        const result = evaluate(input);
        if (isNaN(result)) {
            writeln(`  Error: invalid expression`);
        } else {
            writeln(`  = ${result}`);
        }
    }

    return 0;
}
