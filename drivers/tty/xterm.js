/**
 * LinuxJS - XTerm.js TTY Driver
 * Terminal driver using xterm.js for display
 */

import { Terminal } from 'xterm';
import { FitAddon } from 'xterm-addon-fit';
import 'xterm/css/xterm.css';
import { NULL } from '@include/types.js';
import { SIGINT, SIGTSTP, SIGQUIT } from '@include/const.js';
import { pr_debug } from '@kernel/printk.js';
import { set_printk_output } from '@kernel/printk.js';
import { set_panic_handler } from '@kernel/panic.js';
import { emit, KERNEL_EVENTS } from '@kernel/signal.js';

// Terminal instance
let term = null;
let fitAddon = null;
let initialized = false;

// Input buffer (line buffer)
let input_buffer = '';
let input_callback = null;
let input_resolve = null;

// Terminal settings
let echo_enabled = true;
let line_mode = true;  // true = canonical mode, false = raw mode

// History
let history = [];
let history_index = -1;
const MAX_HISTORY = 100;

// Current line being edited
let current_line = '';
let cursor_pos = 0;

// Prompt
let prompt = '$ ';

/**
 * Initialize xterm.js terminal
 */
export function tty_init(container_id = 'terminal') {
    if (initialized) return true;

    const container = document.getElementById(container_id);
    if (!container) {
        console.error('Terminal container not found:', container_id);
        return false;
    }

    // Create terminal
    term = new Terminal({
        cursorBlink: true,
        fontSize: 14,
        fontFamily: 'Menlo, Monaco, "Courier New", monospace',
        theme: {
            background: '#1a1a1a',
            foreground: '#f0f0f0',
            cursor: '#f0f0f0',
            cursorAccent: '#1a1a1a',
            selection: 'rgba(255, 255, 255, 0.3)',
            black: '#1a1a1a',
            red: '#ff5555',
            green: '#50fa7b',
            yellow: '#f1fa8c',
            blue: '#6272a4',
            magenta: '#ff79c6',
            cyan: '#8be9fd',
            white: '#f8f8f2',
            brightBlack: '#6272a4',
            brightRed: '#ff6e6e',
            brightGreen: '#69ff94',
            brightYellow: '#ffffa5',
            brightBlue: '#d6acff',
            brightMagenta: '#ff92df',
            brightCyan: '#a4ffff',
            brightWhite: '#ffffff',
        },
        scrollback: 1000,
        convertEol: true,
    });

    // Create fit addon
    fitAddon = new FitAddon();
    term.loadAddon(fitAddon);

    // Open terminal in container
    term.open(container);
    fitAddon.fit();

    // Handle window resize
    window.addEventListener('resize', () => {
        fitAddon.fit();
    });

    // Handle keyboard input
    term.onKey(({ key, domEvent }) => {
        handle_key(key, domEvent);
    });

    // Set up printk output
    set_printk_output((msg) => {
        tty_write(msg + '\r\n');
    });

    // Set up panic handler
    set_panic_handler((msg) => {
        tty_write('\x1b[31m' + msg + '\x1b[0m\r\n');
    });

    initialized = true;
    pr_debug('tty: xterm.js initialized');

    return true;
}

/**
 * Handle keyboard input
 */
function handle_key(key, domEvent) {
    const code = domEvent.keyCode;

    // Emit input event
    emit(KERNEL_EVENTS.TTY_INPUT, { key, code });

    // Handle special keys
    if (domEvent.ctrlKey) {
        switch (domEvent.key.toLowerCase()) {
            case 'c':
                // SIGINT
                tty_write('^C\r\n');
                emit('signal.tty', { sig: SIGINT });
                clear_line();
                show_prompt();
                return;

            case 'z':
                // SIGTSTP
                tty_write('^Z\r\n');
                emit('signal.tty', { sig: SIGTSTP });
                return;

            case '\\':
                // SIGQUIT
                tty_write('^\\\r\n');
                emit('signal.tty', { sig: SIGQUIT });
                return;

            case 'l':
                // Clear screen
                term.clear();
                show_prompt();
                redraw_line();
                return;

            case 'a':
                // Beginning of line
                move_cursor_to(0);
                return;

            case 'e':
                // End of line
                move_cursor_to(current_line.length);
                return;

            case 'u':
                // Clear line
                clear_line();
                redraw_line();
                return;

            case 'w':
                // Delete word
                delete_word();
                return;
        }
    }

    if (line_mode) {
        // Canonical mode - line editing
        handle_line_input(key, domEvent);
    } else {
        // Raw mode - pass through
        if (input_callback) {
            input_callback(key);
        }
    }
}

/**
 * Handle line-mode input
 */
function handle_line_input(key, domEvent) {
    const code = domEvent.keyCode;

    switch (code) {
        case 13: // Enter
            tty_write('\r\n');
            const line = current_line;
            if (line.trim()) {
                history.push(line);
                if (history.length > MAX_HISTORY) {
                    history.shift();
                }
            }
            history_index = history.length;
            current_line = '';
            cursor_pos = 0;

            if (input_resolve) {
                input_resolve(line);
                input_resolve = null;
            } else if (input_callback) {
                input_callback(line);
            }
            break;

        case 8: // Backspace
            if (cursor_pos > 0) {
                current_line = current_line.slice(0, cursor_pos - 1) + current_line.slice(cursor_pos);
                cursor_pos--;
                redraw_line();
            }
            break;

        case 46: // Delete
            if (cursor_pos < current_line.length) {
                current_line = current_line.slice(0, cursor_pos) + current_line.slice(cursor_pos + 1);
                redraw_line();
            }
            break;

        case 37: // Left arrow
            if (cursor_pos > 0) {
                cursor_pos--;
                tty_write('\x1b[D');
            }
            break;

        case 39: // Right arrow
            if (cursor_pos < current_line.length) {
                cursor_pos++;
                tty_write('\x1b[C');
            }
            break;

        case 38: // Up arrow (history)
            if (history_index > 0) {
                history_index--;
                current_line = history[history_index] || '';
                cursor_pos = current_line.length;
                redraw_line();
            }
            break;

        case 40: // Down arrow (history)
            if (history_index < history.length - 1) {
                history_index++;
                current_line = history[history_index] || '';
            } else {
                history_index = history.length;
                current_line = '';
            }
            cursor_pos = current_line.length;
            redraw_line();
            break;

        case 36: // Home
            move_cursor_to(0);
            break;

        case 35: // End
            move_cursor_to(current_line.length);
            break;

        case 9: // Tab (completion placeholder)
            // TODO: Tab completion
            break;

        default:
            // Regular character
            if (key.length === 1 && !domEvent.ctrlKey && !domEvent.altKey) {
                current_line = current_line.slice(0, cursor_pos) + key + current_line.slice(cursor_pos);
                cursor_pos++;

                if (echo_enabled) {
                    if (cursor_pos === current_line.length) {
                        tty_write(key);
                    } else {
                        redraw_line();
                    }
                }
            }
            break;
    }
}

/**
 * Redraw current line
 */
function redraw_line() {
    // Clear line and redraw
    tty_write('\r\x1b[K');  // Carriage return + clear to end
    tty_write(prompt + current_line);

    // Move cursor to position
    if (cursor_pos < current_line.length) {
        const back = current_line.length - cursor_pos;
        tty_write(`\x1b[${back}D`);
    }
}

/**
 * Move cursor to position
 */
function move_cursor_to(pos) {
    cursor_pos = pos;
    tty_write('\r');
    if (prompt.length + pos > 0) {
        tty_write(`\x1b[${prompt.length + pos}C`);
    }
}

/**
 * Clear current line
 */
function clear_line() {
    current_line = '';
    cursor_pos = 0;
}

/**
 * Delete word before cursor
 */
function delete_word() {
    if (cursor_pos === 0) return;

    let end = cursor_pos;
    let start = cursor_pos - 1;

    // Skip whitespace
    while (start > 0 && current_line[start - 1] === ' ') {
        start--;
    }

    // Skip word
    while (start > 0 && current_line[start - 1] !== ' ') {
        start--;
    }

    current_line = current_line.slice(0, start) + current_line.slice(end);
    cursor_pos = start;
    redraw_line();
}

/**
 * Show prompt
 */
function show_prompt() {
    tty_write(prompt);
}

/**
 * Write to terminal
 */
export function tty_write(str) {
    if (term) {
        term.write(str);
        emit(KERNEL_EVENTS.TTY_OUTPUT, { data: str });
    }
}

/**
 * Write line to terminal
 */
export function tty_writeln(str) {
    tty_write(str + '\r\n');
}

/**
 * Read line from terminal (returns promise)
 */
export function tty_readline(prompt_str = '') {
    if (prompt_str) {
        prompt = prompt_str;
    }
    show_prompt();

    return new Promise((resolve) => {
        input_resolve = resolve;
    });
}

/**
 * Set input callback (for raw mode)
 */
export function tty_set_input_callback(callback) {
    input_callback = callback;
}

/**
 * Set prompt string
 */
export function tty_set_prompt(p) {
    prompt = p;
}

/**
 * Enable/disable echo
 */
export function tty_set_echo(enabled) {
    echo_enabled = enabled;
}

/**
 * Set line mode (canonical) or raw mode
 */
export function tty_set_raw(raw) {
    line_mode = !raw;
}

/**
 * Clear terminal
 */
export function tty_clear() {
    if (term) {
        term.clear();
    }
}

/**
 * Get terminal size
 */
export function tty_get_size() {
    if (term) {
        return {
            cols: term.cols,
            rows: term.rows,
        };
    }
    return { cols: 80, rows: 24 };
}

/**
 * Focus terminal
 */
export function tty_focus() {
    if (term) {
        term.focus();
    }
}

/**
 * Check if initialized
 */
export function tty_is_init() {
    return initialized;
}

/**
 * Write boot banner
 */
export function tty_boot_banner(version) {
    const banner = [
        '',
        '\x1b[32m  _     _                    _ ____  \x1b[0m',
        '\x1b[32m | |   (_)_ __  _   ___  __ | / ___| \x1b[0m',
        '\x1b[32m | |   | | \'_ \\| | | \\ \\/ / | \\___ \\ \x1b[0m',
        '\x1b[32m | |___| | | | | |_| |>  < _| |___) |\x1b[0m',
        '\x1b[32m |_____|_|_| |_|\\__,_/_/\\_(_)_|____/ \x1b[0m',
        '',
        `\x1b[33m  Linux Kernel Emulation in JavaScript\x1b[0m`,
        `\x1b[90m  Version ${version}\x1b[0m`,
        '',
    ];

    for (const line of banner) {
        tty_writeln(line);
    }
}
