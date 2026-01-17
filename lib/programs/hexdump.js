/**
 * LinuxJS - Hexdump Program
 * Display file contents in hexadecimal
 */

export const name = 'hexdump';
export const description = 'Display file contents in hex';
export const usage = 'hexdump <file> [-n bytes]';

/**
 * Main entry point
 */
export async function main(args, env) {
    const { writeln, fs, resolve } = env;

    if (args.length === 0) {
        writeln(`Usage: ${usage}`);
        return 1;
    }

    // Parse arguments
    let filename = null;
    let maxBytes = 256;  // Default to 256 bytes

    for (let i = 0; i < args.length; i++) {
        if (args[i] === '-n' && args[i + 1]) {
            maxBytes = parseInt(args[++i], 10);
        } else if (!args[i].startsWith('-')) {
            filename = args[i];
        }
    }

    if (!filename) {
        writeln('hexdump: missing file operand');
        return 1;
    }

    const path = resolve(filename);

    // Open file
    const fd = await fs.open(path, 0n);  // O_RDONLY
    if (fd < 0n) {
        writeln(`hexdump: ${filename}: No such file or directory`);
        return 1;
    }

    // Read file
    const buf = fs.alloc(BigInt(maxBytes));
    if (buf === 0n) {
        await fs.close(fd);
        writeln('hexdump: out of memory');
        return 1;
    }

    const bytesRead = await fs.read(fd, buf, BigInt(maxBytes));
    await fs.close(fd);

    if (bytesRead <= 0n) {
        fs.free(buf);
        writeln('(empty file)');
        return 0;
    }

    // Format hexdump output
    const bytes = fs.readBytes(buf, Number(bytesRead));
    fs.free(buf);

    let offset = 0;
    while (offset < bytes.length) {
        // Offset
        let line = offset.toString(16).padStart(8, '0') + '  ';

        // Hex bytes
        const lineBytes = bytes.slice(offset, offset + 16);
        for (let i = 0; i < 16; i++) {
            if (i < lineBytes.length) {
                line += lineBytes[i].toString(16).padStart(2, '0') + ' ';
            } else {
                line += '   ';
            }
            if (i === 7) line += ' ';
        }

        line += ' |';

        // ASCII representation
        for (let i = 0; i < lineBytes.length; i++) {
            const b = lineBytes[i];
            if (b >= 32 && b < 127) {
                line += String.fromCharCode(b);
            } else {
                line += '.';
            }
        }

        line += '|';

        writeln(line);
        offset += 16;
    }

    writeln(bytes.length.toString(16).padStart(8, '0'));

    return 0;
}
