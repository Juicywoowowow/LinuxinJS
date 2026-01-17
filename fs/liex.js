/**
 * LinuxJS - LiEX File Operations
 *
 * Read and write LiEX executable files to the filesystem.
 */

import { NULL } from '@include/types.js';
import { O_RDONLY, O_WRONLY, O_CREAT, O_TRUNC } from '@include/const.js';
import { ENOENT, EIO } from '@include/errno.js';
import { pr_info, pr_debug, pr_err } from '@kernel/printk.js';
import { kmalloc, kfree } from '@mm/alloc.js';
import { read_u8, write_u8 } from '@lib/mem.js';

import {
    LIEX_MAGIC, LIEX_MAGIC_BYTES,
    LIEX_HEADER_SIZE,
    LIEX_OFF_MAGIC, LIEX_OFF_VERSION, LIEX_OFF_MIN_KERNEL,
    LIEX_OFF_FLAGS, LIEX_OFF_ENTRY, LIEX_OFF_CODE_OFF,
    LIEX_OFF_CODE_SIZE, LIEX_OFF_DATA_OFF, LIEX_OFF_DATA_SIZE,
    LIEX_OFF_STUB_OFF, LIEX_OFF_STUB_SIZE,
    LIEX_VERSION, KERNEL_VERSION, LIEX_DEFAULT_FLAGS,
    LIEX_DEFAULT_STUB, LIEX_CODE_BASE, LIEX_DATA_BASE,
    LIEX_OK, LIEX_ERR_NOT_FOUND, LIEX_ERR_BAD_MAGIC,
    LIEX_ERR_BAD_VERSION, LIEX_ERR_OLD_KERNEL, LIEX_ERR_READ_FAIL,
    validate_header, version_string,
} from '@include/liex.js';

import { do_close, do_read, do_write } from './file.js';
import { open } from './namei.js';

// ============================================================
// Binary Writing Helpers
// ============================================================

/**
 * Write a 16-bit little-endian value to buffer
 */
function write_u16(buf, offset, value) {
    buf[offset] = value & 0xFF;
    buf[offset + 1] = (value >> 8) & 0xFF;
}

/**
 * Write a 32-bit little-endian value to buffer
 */
function write_u32(buf, offset, value) {
    buf[offset] = value & 0xFF;
    buf[offset + 1] = (value >> 8) & 0xFF;
    buf[offset + 2] = (value >> 16) & 0xFF;
    buf[offset + 3] = (value >> 24) & 0xFF;
}

/**
 * Write a 64-bit little-endian value to buffer
 */
function write_u64(buf, offset, value) {
    const val = BigInt(value);
    for (let i = 0; i < 8; i++) {
        buf[offset + i] = Number((val >> BigInt(i * 8)) & 0xFFn);
    }
}

/**
 * Read a 16-bit little-endian value from buffer
 */
function read_u16(buf, offset) {
    return buf[offset] | (buf[offset + 1] << 8);
}

/**
 * Read a 32-bit little-endian value from buffer
 */
function read_u32(buf, offset) {
    return buf[offset] |
           (buf[offset + 1] << 8) |
           (buf[offset + 2] << 16) |
           (buf[offset + 3] << 24);
}

/**
 * Read a 64-bit little-endian value from buffer
 */
function read_u64(buf, offset) {
    let val = 0n;
    for (let i = 0; i < 8; i++) {
        val |= BigInt(buf[offset + i]) << BigInt(i * 8);
    }
    return val;
}

// ============================================================
// LiEX Writer
// ============================================================

/**
 * Write a LiEX executable to the filesystem
 *
 * @param {string} path - Destination path (e.g., "/usr/bin/hello")
 * @param {Uint8Array} code - Compiled bytecode
 * @param {Uint8Array} data - Data segment
 * @param {Object} options - Optional settings
 * @returns {Object} { error, bytes_written }
 */
export async function liex_write(path, code, data, options = {}) {
    const entry = options.entry || LIEX_CODE_BASE;
    const stub = options.stub || LIEX_DEFAULT_STUB;
    const stub_bytes = new TextEncoder().encode(stub + '\0');

    // Calculate offsets
    const stub_offset = LIEX_HEADER_SIZE;
    const code_offset = stub_offset + stub_bytes.length;
    const data_offset = code_offset + code.length;
    const total_size = data_offset + data.length;

    pr_debug('liex: writing %d bytes to %s', total_size, path);
    pr_debug('liex: code=%d bytes, data=%d bytes, stub=%d bytes',
        code.length, data.length, stub_bytes.length);

    // Create file buffer
    const file_data = new Uint8Array(total_size);

    // Write header
    // Magic
    file_data[0] = LIEX_MAGIC_BYTES[0];
    file_data[1] = LIEX_MAGIC_BYTES[1];
    file_data[2] = LIEX_MAGIC_BYTES[2];
    file_data[3] = LIEX_MAGIC_BYTES[3];

    // Version
    write_u16(file_data, LIEX_OFF_VERSION, options.version || LIEX_VERSION);

    // Minimum kernel version
    write_u16(file_data, LIEX_OFF_MIN_KERNEL, options.min_kernel || KERNEL_VERSION);

    // Flags
    write_u32(file_data, LIEX_OFF_FLAGS, options.flags || LIEX_DEFAULT_FLAGS);

    // Entry point
    write_u64(file_data, LIEX_OFF_ENTRY, entry);

    // Code segment
    write_u32(file_data, LIEX_OFF_CODE_OFF, code_offset);
    write_u32(file_data, LIEX_OFF_CODE_SIZE, code.length);

    // Data segment
    write_u32(file_data, LIEX_OFF_DATA_OFF, data_offset);
    write_u32(file_data, LIEX_OFF_DATA_SIZE, data.length);

    // Stub
    write_u32(file_data, LIEX_OFF_STUB_OFF, stub_offset);
    write_u32(file_data, LIEX_OFF_STUB_SIZE, stub_bytes.length);

    // Write stub
    file_data.set(stub_bytes, stub_offset);

    // Write code segment
    file_data.set(code, code_offset);

    // Write data segment
    file_data.set(data, data_offset);

    // Open file for writing
    const fd = await open(path, O_WRONLY | O_CREAT | O_TRUNC);
    if (fd < 0n) {
        pr_err('liex: failed to open %s for writing: %d', path, fd);
        return { error: fd };
    }

    // Allocate kernel buffer and copy data
    const buf = kmalloc(BigInt(total_size));
    if (buf === 0n) {
        await do_close(fd);
        pr_err('liex: failed to allocate write buffer');
        return { error: -1 };
    }

    // Copy file_data to kernel buffer
    for (let i = 0; i < total_size; i++) {
        write_u8(buf + BigInt(i), BigInt(file_data[i]));
    }

    // Write file contents
    const bytes_written = await do_write(fd, buf, BigInt(total_size));
    kfree(buf);
    await do_close(fd);

    if (bytes_written < 0n) {
        pr_err('liex: failed to write to %s: %d', path, bytes_written);
        return { error: bytes_written };
    }

    pr_info('liex: wrote %s (%d bytes)', path, total_size);

    return {
        error: null,
        bytes_written: total_size,
        entry: entry,
    };
}

// ============================================================
// LiEX Reader
// ============================================================

/**
 * Read and parse a LiEX executable from the filesystem
 *
 * @param {string} path - Source path (e.g., "/usr/bin/hello")
 * @returns {Object} { error, header, code, data, stub } or { error, stub_message }
 */
export async function liex_read(path) {
    pr_debug('liex: reading %s', path);

    // Open file for reading
    const fd = await open(path, O_RDONLY);
    if (fd < 0n) {
        pr_debug('liex: failed to open %s: %d', path, fd);
        return { error: LIEX_ERR_NOT_FOUND };
    }

    // Allocate read buffer
    const CHUNK_SIZE = 4096n;
    const buf = kmalloc(CHUNK_SIZE);
    if (buf === 0n) {
        await do_close(fd);
        return { error: LIEX_ERR_READ_FAIL };
    }

    // Read entire file in chunks
    const chunks = [];
    let total_size = 0;

    while (true) {
        const bytes_read = await do_read(fd, buf, CHUNK_SIZE);

        // Error check
        if (bytes_read < 0n) {
            kfree(buf);
            await do_close(fd);
            return { error: LIEX_ERR_READ_FAIL };
        }

        // EOF check
        if (bytes_read === 0n) {
            break;
        }

        // Copy data from kernel buffer to JS array
        const chunk = new Uint8Array(Number(bytes_read));
        for (let i = 0n; i < bytes_read; i++) {
            chunk[Number(i)] = Number(read_u8(buf + i));
        }
        chunks.push(chunk);
        total_size += Number(bytes_read);
    }

    kfree(buf);
    await do_close(fd);

    if (total_size < LIEX_HEADER_SIZE) {
        pr_err('liex: file too small (%d bytes)', total_size);
        return { error: LIEX_ERR_BAD_MAGIC };
    }

    // Combine chunks into single buffer
    const file_data = new Uint8Array(total_size);
    let offset = 0;
    for (const chunk of chunks) {
        file_data.set(chunk, offset);
        offset += chunk.length;
    }

    // Parse header
    const header = parse_header(file_data);

    // Validate header
    const validation = validate_header(header);
    if (!validation.valid) {
        // If kernel too old, read and return the stub message
        if (validation.error === LIEX_ERR_OLD_KERNEL) {
            const stub = read_stub(file_data, header);
            return {
                error: validation.error,
                stub_message: stub || validation.message,
            };
        }
        return { error: validation.error, message: validation.message };
    }

    // Extract code segment
    const code = file_data.slice(header.code_offset, header.code_offset + header.code_size);

    // Extract data segment
    const data = file_data.slice(header.data_offset, header.data_offset + header.data_size);

    // Extract stub (for reference)
    const stub = read_stub(file_data, header);

    pr_debug('liex: loaded %s (code=%d, data=%d, entry=0x%08x)',
        path, code.length, data.length, header.entry);

    return {
        error: null,
        header,
        code: new Uint8Array(code),
        data: new Uint8Array(data),
        stub,
    };
}

/**
 * Parse header from file data
 */
function parse_header(buf) {
    return {
        magic: read_u32(buf, LIEX_OFF_MAGIC),
        version: read_u16(buf, LIEX_OFF_VERSION),
        min_kernel: read_u16(buf, LIEX_OFF_MIN_KERNEL),
        flags: read_u32(buf, LIEX_OFF_FLAGS),
        entry: read_u64(buf, LIEX_OFF_ENTRY),
        code_offset: read_u32(buf, LIEX_OFF_CODE_OFF),
        code_size: read_u32(buf, LIEX_OFF_CODE_SIZE),
        data_offset: read_u32(buf, LIEX_OFF_DATA_OFF),
        data_size: read_u32(buf, LIEX_OFF_DATA_SIZE),
        stub_offset: read_u32(buf, LIEX_OFF_STUB_OFF),
        stub_size: read_u32(buf, LIEX_OFF_STUB_SIZE),
    };
}

/**
 * Read stub message from file
 */
function read_stub(buf, header) {
    if (header.stub_size === 0) return null;

    const stub_bytes = buf.slice(header.stub_offset, header.stub_offset + header.stub_size);
    // Remove null terminator
    const end = stub_bytes.indexOf(0);
    const text_bytes = end >= 0 ? stub_bytes.slice(0, end) : stub_bytes;
    return new TextDecoder().decode(text_bytes);
}

/**
 * Quick check if a file is a valid LiEX executable
 */
export async function liex_check(path) {
    const fd = await open(path, O_RDONLY);
    if (fd < 0n) {
        return { valid: false, error: LIEX_ERR_NOT_FOUND };
    }

    // Allocate buffer for magic number
    const buf = kmalloc(4n);
    if (buf === 0n) {
        await do_close(fd);
        return { valid: false, error: LIEX_ERR_READ_FAIL };
    }

    // Read the magic number
    const bytes_read = await do_read(fd, buf, 4n);
    await do_close(fd);

    if (bytes_read < 4n) {
        kfree(buf);
        return { valid: false, error: LIEX_ERR_READ_FAIL };
    }

    // Read magic from buffer
    const magic_bytes = new Uint8Array(4);
    for (let i = 0n; i < 4n; i++) {
        magic_bytes[Number(i)] = Number(read_u8(buf + i));
    }
    kfree(buf);

    const magic = read_u32(magic_bytes, 0);
    if (magic !== LIEX_MAGIC) {
        return { valid: false, error: LIEX_ERR_BAD_MAGIC };
    }

    return { valid: true };
}

/**
 * Get info about a LiEX file without loading code/data
 */
export async function liex_info(path) {
    const fd = await open(path, O_RDONLY);
    if (fd < 0n) {
        return { error: LIEX_ERR_NOT_FOUND };
    }

    // Allocate buffer for header
    const buf = kmalloc(BigInt(LIEX_HEADER_SIZE));
    if (buf === 0n) {
        await do_close(fd);
        return { error: LIEX_ERR_READ_FAIL };
    }

    // Read just the header
    const bytes_read = await do_read(fd, buf, BigInt(LIEX_HEADER_SIZE));
    await do_close(fd);

    if (bytes_read < BigInt(LIEX_HEADER_SIZE)) {
        kfree(buf);
        return { error: LIEX_ERR_READ_FAIL };
    }

    // Copy header data from buffer
    const header_data = new Uint8Array(LIEX_HEADER_SIZE);
    for (let i = 0n; i < BigInt(LIEX_HEADER_SIZE); i++) {
        header_data[Number(i)] = Number(read_u8(buf + i));
    }
    kfree(buf);

    const header = parse_header(header_data);
    const validation = validate_header(header);

    return {
        error: validation.valid ? null : validation.error,
        valid: validation.valid,
        message: validation.message,
        version: version_string(header.version),
        min_kernel: version_string(header.min_kernel),
        entry: header.entry,
        code_size: header.code_size,
        data_size: header.data_size,
        flags: header.flags,
    };
}
