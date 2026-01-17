/**
 * LinuxJS - Block I/O Structure
 * Represents a block I/O request
 *
 * struct bio {
 *     u64 bi_sector;      // offset 0: starting sector
 *     u64 bi_size;        // offset 8: size in bytes
 *     u64 bi_flags;       // offset 16: flags
 *     u64 bi_status;      // offset 24: completion status
 *     u64 bi_bdev;        // offset 32: block device pointer
 *     u64 bi_buffer;      // offset 40: data buffer pointer (in RAM)
 *     u64 bi_private;     // offset 48: private data
 *     list_head bi_list;  // offset 56: for queuing
 * };
 *
 * Total: 72 bytes
 */

import { NULL, u64 } from '@include/types.js';
import { BLOCK_SIZE, SECTOR_SIZE } from '@include/const.js';
import { read_u64, write_u64, memzero } from '@lib/mem.js';
import { LIST_HEAD, list_head_init } from '@lib/list.js';
import { kmalloc, kfree } from '@mm/alloc.js';

// Bio structure offsets
export const BIO = {
    size: 72n,
    bi_sector: 0n,
    bi_size: 8n,
    bi_flags: 16n,
    bi_status: 24n,
    bi_bdev: 32n,
    bi_buffer: 40n,
    bi_private: 48n,
    bi_list: 56n,
};

// Bio flags
export const BIO_READ  = 0n;
export const BIO_WRITE = 1n;
export const BIO_SYNC  = 1n << 1n;  // Synchronous I/O
export const BIO_FUA   = 1n << 2n;  // Force unit access
export const BIO_META  = 1n << 3n;  // Metadata I/O

// Bio status
export const BIO_STATUS_OK       = 0n;
export const BIO_STATUS_EIO      = 1n;  // I/O error
export const BIO_STATUS_NOTSUPP  = 2n;  // Not supported
export const BIO_STATUS_BUSY     = 3n;  // Device busy
export const BIO_STATUS_PENDING  = 255n; // In progress

/**
 * Allocate a new bio
 */
export function bio_alloc() {
    const bio = kmalloc(BIO.size);
    if (bio === NULL) return NULL;

    memzero(bio, BIO.size);
    list_head_init(bio + BIO.bi_list);
    write_u64(bio + BIO.bi_status, BIO_STATUS_PENDING);

    return bio;
}

/**
 * Free a bio
 */
export function bio_free(bio) {
    if (bio !== NULL) {
        kfree(bio);
    }
}

/**
 * Set bio sector
 */
export function bio_set_sector(bio, sector) {
    write_u64(bio + BIO.bi_sector, sector);
}

/**
 * Get bio sector
 */
export function bio_get_sector(bio) {
    return read_u64(bio + BIO.bi_sector);
}

/**
 * Set bio size
 */
export function bio_set_size(bio, size) {
    write_u64(bio + BIO.bi_size, size);
}

/**
 * Get bio size
 */
export function bio_get_size(bio) {
    return read_u64(bio + BIO.bi_size);
}

/**
 * Set bio flags
 */
export function bio_set_flags(bio, flags) {
    write_u64(bio + BIO.bi_flags, flags);
}

/**
 * Get bio flags
 */
export function bio_get_flags(bio) {
    return read_u64(bio + BIO.bi_flags);
}

/**
 * Check if bio is write
 */
export function bio_is_write(bio) {
    return (bio_get_flags(bio) & BIO_WRITE) !== 0n;
}

/**
 * Set bio buffer
 */
export function bio_set_buffer(bio, buffer) {
    write_u64(bio + BIO.bi_buffer, buffer);
}

/**
 * Get bio buffer
 */
export function bio_get_buffer(bio) {
    return read_u64(bio + BIO.bi_buffer);
}

/**
 * Set bio block device
 */
export function bio_set_bdev(bio, bdev) {
    write_u64(bio + BIO.bi_bdev, bdev);
}

/**
 * Get bio block device
 */
export function bio_get_bdev(bio) {
    return read_u64(bio + BIO.bi_bdev);
}

/**
 * Set bio status
 */
export function bio_set_status(bio, status) {
    write_u64(bio + BIO.bi_status, status);
}

/**
 * Get bio status
 */
export function bio_get_status(bio) {
    return read_u64(bio + BIO.bi_status);
}

/**
 * Check if bio is complete
 */
export function bio_is_complete(bio) {
    return bio_get_status(bio) !== BIO_STATUS_PENDING;
}

/**
 * Set bio private data
 */
export function bio_set_private(bio, data) {
    write_u64(bio + BIO.bi_private, data);
}

/**
 * Get bio private data
 */
export function bio_get_private(bio) {
    return read_u64(bio + BIO.bi_private);
}

/**
 * Convert sector to block number
 */
export function sector_to_block(sector) {
    return (sector * SECTOR_SIZE) / BLOCK_SIZE;
}

/**
 * Convert block to sector number
 */
export function block_to_sector(block) {
    return (block * BLOCK_SIZE) / SECTOR_SIZE;
}

/**
 * Calculate number of sectors for size
 */
export function bytes_to_sectors(bytes) {
    return (bytes + SECTOR_SIZE - 1n) / SECTOR_SIZE;
}

/**
 * Calculate number of blocks for size
 */
export function bytes_to_blocks(bytes) {
    return (bytes + BLOCK_SIZE - 1n) / BLOCK_SIZE;
}
