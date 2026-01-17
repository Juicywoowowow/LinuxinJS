/**
 * LinuxJS - Simple Line Editor
 * A minimal ed-like text editor
 */

export const name = 'edit';
export const description = 'Simple line editor';
export const usage = 'edit <file>';

/**
 * Main entry point
 */
export async function main(args, env) {
    const { writeln, write, readln, fs, resolve } = env;

    if (args.length === 0) {
        writeln(`Usage: ${usage}`);
        return 1;
    }

    const filename = args[0];
    const path = resolve(filename);
    let lines = [];
    let modified = false;

    // Try to load existing file
    const fd = await fs.open(path, 0n);
    if (fd >= 0n) {
        const buf = fs.alloc(4096n);
        if (buf !== 0n) {
            const bytesRead = await fs.read(fd, buf, 4096n);
            if (bytesRead > 0n) {
                const content = fs.readString(buf);
                lines = content.split('\n');
                // Remove trailing empty line if present
                if (lines.length > 0 && lines[lines.length - 1] === '') {
                    lines.pop();
                }
            }
            fs.free(buf);
        }
        await fs.close(fd);
        writeln(`"${filename}" ${lines.length} lines`);
    } else {
        writeln(`"${filename}" [New file]`);
    }

    writeln('Commands: a(ppend), i(nsert), d(elete), p(rint), w(rite), q(uit), h(elp)');
    writeln('');

    // Editor loop
    while (true) {
        const input = await readln(':');
        const cmd = input.trim();

        if (!cmd) continue;

        const cmdChar = cmd[0].toLowerCase();
        const cmdArg = cmd.slice(1).trim();

        switch (cmdChar) {
            case 'h':
                // Help
                writeln('Commands:');
                writeln('  a        - Append lines (end with "." on its own line)');
                writeln('  i <n>    - Insert before line n');
                writeln('  d <n>    - Delete line n');
                writeln('  p        - Print all lines');
                writeln('  p <n>    - Print line n');
                writeln('  p <n>,<m>- Print lines n to m');
                writeln('  w        - Write file');
                writeln('  q        - Quit (warns if unsaved)');
                writeln('  wq       - Write and quit');
                writeln('  q!       - Quit without saving');
                break;

            case 'a':
                // Append mode
                writeln('(Enter lines, "." alone to finish)');
                while (true) {
                    const line = await readln('');
                    if (line === '.') break;
                    lines.push(line);
                    modified = true;
                }
                break;

            case 'i':
                // Insert before line
                const insertAt = parseInt(cmdArg, 10) - 1;
                if (isNaN(insertAt) || insertAt < 0 || insertAt > lines.length) {
                    writeln('?');
                    break;
                }
                writeln('(Enter lines, "." alone to finish)');
                let insertPos = insertAt;
                while (true) {
                    const line = await readln('');
                    if (line === '.') break;
                    lines.splice(insertPos++, 0, line);
                    modified = true;
                }
                break;

            case 'd':
                // Delete line
                const delLine = parseInt(cmdArg, 10) - 1;
                if (isNaN(delLine) || delLine < 0 || delLine >= lines.length) {
                    writeln('?');
                    break;
                }
                lines.splice(delLine, 1);
                modified = true;
                break;

            case 'p':
                // Print
                if (!cmdArg) {
                    // Print all
                    for (let i = 0; i < lines.length; i++) {
                        writeln(`${i + 1}\t${lines[i]}`);
                    }
                } else if (cmdArg.includes(',')) {
                    // Range
                    const [start, end] = cmdArg.split(',').map(s => parseInt(s, 10));
                    for (let i = start - 1; i < end && i < lines.length; i++) {
                        if (i >= 0) writeln(`${i + 1}\t${lines[i]}`);
                    }
                } else {
                    // Single line
                    const n = parseInt(cmdArg, 10) - 1;
                    if (n >= 0 && n < lines.length) {
                        writeln(`${n + 1}\t${lines[n]}`);
                    } else {
                        writeln('?');
                    }
                }
                break;

            case 'w':
                // Write
                if (cmd.toLowerCase() === 'wq') {
                    // Write and quit
                    await writeFile();
                    return 0;
                }
                await writeFile();
                break;

            case 'q':
                if (cmd === 'q!') {
                    return 0;
                }
                if (modified) {
                    writeln('? (file modified, use "wq" to save or "q!" to discard)');
                } else {
                    return 0;
                }
                break;

            default:
                writeln('?');
        }
    }

    async function writeFile() {
        const content = lines.join('\n') + (lines.length > 0 ? '\n' : '');
        const buf = fs.alloc(BigInt(content.length + 1));
        if (buf === 0n) {
            writeln('? (out of memory)');
            return;
        }

        fs.writeString(buf, content);

        // Open for write (O_WRONLY | O_CREAT | O_TRUNC)
        const wfd = await fs.open(path, 0o1101n);
        if (wfd < 0n) {
            fs.free(buf);
            writeln('? (cannot open file for writing)');
            return;
        }

        await fs.write(wfd, buf, BigInt(content.length));
        await fs.close(wfd);
        fs.free(buf);

        modified = false;
        writeln(`"${filename}" ${lines.length} lines written`);
    }

    return 0;
}
