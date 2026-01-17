/**
 * LinuxJS - Program Registry and Loader
 *
 * Programs are simple modules that export:
 *   - name: string - program name
 *   - description: string - short description
 *   - usage: string - usage string
 *   - main(args, env): async function - entry point
 *
 * The env object provides access to kernel APIs:
 *   - writeln(str) - write line to terminal
 *   - write(str) - write to terminal
 *   - readln(prompt) - read line from terminal
 *   - fs.open, fs.read, fs.write, fs.close, etc.
 *   - cwd - current working directory
 *   - resolve(path) - resolve path relative to cwd
 */

import { pr_info, pr_warn, pr_err } from '@kernel/printk.js';

// Import all built-in programs
import * as calc from './calc.js';
import * as format from './format.js';
import * as hexdump from './hexdump.js';
import * as edit from './edit.js';
import * as grep from './grep.js';
import * as wc from './wc.js';
import * as ps from './ps.js';
import * as lsof from './lsof.js';
import * as vmem from './vmem.js';
import * as liasm from './liasm.js';

// Program registry
const programs = new Map();

// Built-in programs list
const builtins = [calc, format, hexdump, edit, grep, wc, ps, lsof, vmem, liasm];

/**
 * Initialize program registry with built-ins
 */
export function programs_init() {
    for (const prog of builtins) {
        if (prog.name && prog.main) {
            programs.set(prog.name, prog);
            pr_info('programs: registered "%s"', prog.name);
        }
    }
    return programs.size;
}

/**
 * Get a program by name
 */
export function get_program(name) {
    return programs.get(name) || null;
}

/**
 * Get program's main function
 */
export function get_program_main(name) {
    const prog = programs.get(name);
    return prog ? prog.main : null;
}

/**
 * Check if program exists
 */
export function has_program(name) {
    return programs.has(name);
}

/**
 * List all available programs
 */
export function list_programs() {
    const list = [];
    for (const [name, prog] of programs) {
        list.push({
            name,
            description: prog.description || '',
            usage: prog.usage || name,
        });
    }
    return list;
}

/**
 * Run a program
 */
export async function run_program(name, args, env) {
    const prog = programs.get(name);
    if (!prog) {
        return { code: 127, error: `${name}: program not found` };
    }

    try {
        const code = await prog.main(args, env);
        return { code: code || 0 };
    } catch (err) {
        pr_err('programs: %s crashed: %s', name, err.message);
        return { code: 1, error: err.message };
    }
}

/**
 * Register a new program dynamically
 */
export function register_program(prog) {
    if (!prog.name || !prog.main) {
        return false;
    }
    programs.set(prog.name, prog);
    return true;
}
