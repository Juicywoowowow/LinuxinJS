/**
 * LinuxJS - Word Count Program
 * Count lines, words, and characters in files
 */

export const name = 'wc';
export const description = 'Count lines, words, and characters';
export const usage = 'wc <file> [-l] [-w] [-c]';

/**
 * Main entry point
 */
export async function main(args, env) {
    const { writeln, fs, resolve } = env;

    if (args.length === 0) {
        writeln(`Usage: ${usage}`);
        writeln('  -l  Lines only');
        writeln('  -w  Words only');
        writeln('  -c  Characters only');
        return 1;
    }

    // Parse arguments
    let filename = null;
    let showLines = false;
    let showWords = false;
    let showChars = false;

    for (const arg of args) {
        if (arg === '-l') {
            showLines = true;
        } else if (arg === '-w') {
            showWords = true;
        } else if (arg === '-c') {
            showChars = true;
        } else if (!arg.startsWith('-')) {
            filename = arg;
        }
    }

    // Default: show all
    if (!showLines && !showWords && !showChars) {
        showLines = showWords = showChars = true;
    }

    if (!filename) {
        writeln('wc: missing file operand');
        return 1;
    }

    const path = resolve(filename);

    // Open file
    const fd = await fs.open(path, 0n);
    if (fd < 0n) {
        writeln(`wc: ${filename}: No such file or directory`);
        return 1;
    }

    // Read file
    const buf = fs.alloc(8192n);
    if (buf === 0n) {
        await fs.close(fd);
        writeln('wc: out of memory');
        return 1;
    }

    const bytesRead = await fs.read(fd, buf, 8192n);
    await fs.close(fd);

    if (bytesRead <= 0n) {
        fs.free(buf);
        // Empty file
        let output = '';
        if (showLines) output += '0 ';
        if (showWords) output += '0 ';
        if (showChars) output += '0 ';
        writeln(output + filename);
        return 0;
    }

    const content = fs.readString(buf);
    fs.free(buf);

    // Count
    const lines = content.split('\n').length - (content.endsWith('\n') ? 1 : 0);
    const words = content.split(/\s+/).filter(w => w.length > 0).length;
    const chars = content.length;

    // Output
    let output = '';
    if (showLines) output += `${lines} `;
    if (showWords) output += `${words} `;
    if (showChars) output += `${chars} `;
    output += filename;

    writeln(output);
    return 0;
}
