/**
 * LinuxJS - Grep Program
 * Search for patterns in files
 */

export const name = 'grep';
export const description = 'Search for patterns in files';
export const usage = 'grep <pattern> <file> [-i] [-n] [-v]';

/**
 * Main entry point
 */
export async function main(args, env) {
    const { writeln, fs, resolve } = env;

    if (args.length < 2) {
        writeln(`Usage: ${usage}`);
        writeln('  -i  Ignore case');
        writeln('  -n  Show line numbers');
        writeln('  -v  Invert match (show non-matching lines)');
        return 1;
    }

    // Parse arguments
    let pattern = null;
    let filename = null;
    let ignoreCase = false;
    let showLineNumbers = false;
    let invertMatch = false;

    for (const arg of args) {
        if (arg === '-i') {
            ignoreCase = true;
        } else if (arg === '-n') {
            showLineNumbers = true;
        } else if (arg === '-v') {
            invertMatch = true;
        } else if (pattern === null) {
            pattern = arg;
        } else if (filename === null) {
            filename = arg;
        }
    }

    if (!pattern || !filename) {
        writeln('grep: missing pattern or file');
        return 1;
    }

    const path = resolve(filename);

    // Open file
    const fd = await fs.open(path, 0n);
    if (fd < 0n) {
        writeln(`grep: ${filename}: No such file or directory`);
        return 1;
    }

    // Read file
    const buf = fs.alloc(8192n);
    if (buf === 0n) {
        await fs.close(fd);
        writeln('grep: out of memory');
        return 1;
    }

    const bytesRead = await fs.read(fd, buf, 8192n);
    await fs.close(fd);

    if (bytesRead <= 0n) {
        fs.free(buf);
        return 0;  // Empty file, no matches
    }

    const content = fs.readString(buf);
    fs.free(buf);

    // Create regex
    let regex;
    try {
        regex = new RegExp(pattern, ignoreCase ? 'i' : '');
    } catch (e) {
        writeln(`grep: invalid pattern: ${pattern}`);
        return 1;
    }

    // Search lines
    const lines = content.split('\n');
    let matchCount = 0;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const matches = regex.test(line);
        const shouldShow = invertMatch ? !matches : matches;

        if (shouldShow) {
            matchCount++;
            if (showLineNumbers) {
                writeln(`${i + 1}:${line}`);
            } else {
                writeln(line);
            }
        }
    }

    return matchCount > 0 ? 0 : 1;
}
