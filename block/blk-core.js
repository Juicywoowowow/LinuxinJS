/**
 * LinuxJS - Block Device Core
 * Block device registration and I/O dispatch
 *
 * struct block_device {
 *     u64 bd_name;          // offset 0: device name pointer
 *     u64 bd_size;          // offset 8: device size in bytes
 *     u64 bd_block_size;    // offset 16: block size
 *     u64 bd_flags;         // offset 24: flags
 *     u64 bd_ops;           // offset 32: operations table pointer
 *     u64 bd_private;       // offset 40: driver private data
 *     list_head bd_list;    // offset 48: device list
 *     list_head bd_queue;   // offset 64: I/O queue
 * };
 *
 * Total: 80 bytes
 */

import { NULL, u64 } from '@include/types.js';
import { BLOCK_SIZE } from '@include/const.js';
import { ENODEV, EIO, EINVAL } from '@include/errno.js';
import { read_u64, write_u64, memzero } from '@lib/mem.js';
import { str_from_js, str_to_js } from '@lib/string.js';
import { LIST_HEAD, list_head_init, list_add_tail, list_del, list_empty, list_first, list_iterate } from '@lib/list.js';
import { kmalloc, kfree } from '@mm/alloc.js';
import { pr_info, pr_err, pr_debug } from '@kernel/printk.js';
import { emit, KERNEL_EVENTS } from '@kernel/signal.js';
import {
    BIO, bio_get_bdev, bio_get_sector, bio_get_size, bio_get_buffer,
    bio_get_flags, bio_set_status, bio_is_write,
    BIO_STATUS_OK, BIO_STATUS_EIO, BIO_STATUS_NOTSUPP
} from './bio.js';

// Block device structure offsets
export const BLOCK_DEVICE = {
    size: 80n,
    bd_name: 0n,
    bd_size: 8n,
    bd_block_size: 16n,
    bd_flags: 24n,
    bd_ops: 32n,
    bd_private: 40n,
    bd_list: 48n,
    bd_queue: 64n,
};

// Block device flags
export const BDEV_READONLY = 1n << 0n;
export const BDEV_REMOVABLE = 1n << 1n;

/**
 * Block device operations (JavaScript object, not in RAM)
 * {
 *   read: async (bdev, block, buffer) => status
 *   write: async (bdev, block, buffer) => status
 *   sync: async (bdev) => status
 *   open: (bdev) => status
 *   close: (bdev) => status
 * }
 */

// Registered block devices (JavaScript Map for simplicity)
let block_devices = new Map();

// Block device list head (in RAM)
let bdev_list_head = NULL;

/**
 * Initialize block layer
 */
export function blk_init() {
    // Allocate list head for device list
    bdev_list_head = kmalloc(LIST_HEAD.size);
    if (bdev_list_head === NULL) {
        pr_err('blk_init: failed to allocate device list');
        return -1n;
    }
    list_head_init(bdev_list_head);

    pr_info('block: block layer initialized');
    return 0n;
}

/**
 * Register a block device
 * ops is a JavaScript object with read/write/sync methods
 */
export function blk_register(name, size, ops) {
    // Allocate block device structure
    const bdev = kmalloc(BLOCK_DEVICE.size);
    if (bdev === NULL) {
        pr_err('blk_register: out of memory');
        return NULL;
    }

    memzero(bdev, BLOCK_DEVICE.size);

    // Allocate name string in RAM
    const name_ptr = kmalloc(BigInt(name.length) + 1n);
    if (name_ptr === NULL) {
        kfree(bdev);
        return NULL;
    }
    str_from_js(name_ptr, name);

    // Initialize structure
    write_u64(bdev + BLOCK_DEVICE.bd_name, name_ptr);
    write_u64(bdev + BLOCK_DEVICE.bd_size, size);
    write_u64(bdev + BLOCK_DEVICE.bd_block_size, BLOCK_SIZE);
    write_u64(bdev + BLOCK_DEVICE.bd_flags, 0n);
    write_u64(bdev + BLOCK_DEVICE.bd_ops, 0n);  // Ops stored in JS map
    write_u64(bdev + BLOCK_DEVICE.bd_private, 0n);

    list_head_init(bdev + BLOCK_DEVICE.bd_list);
    list_head_init(bdev + BLOCK_DEVICE.bd_queue);

    // Store operations in JS map
    block_devices.set(bdev, ops);

    // Add to device list
    list_add_tail(bdev + BLOCK_DEVICE.bd_list, bdev_list_head);

    pr_info('block: registered device %s (%d bytes)', name, size);

    return bdev;
}

/**
 * Unregister a block device
 */
export function blk_unregister(bdev) {
    if (bdev === NULL) return;

    // Get name for logging
    const name_ptr = read_u64(bdev + BLOCK_DEVICE.bd_name);
    const name = name_ptr !== NULL ? str_to_js(name_ptr) : 'unknown';

    // Remove from list
    list_del(bdev + BLOCK_DEVICE.bd_list);

    // Remove from JS map
    block_devices.delete(bdev);

    // Free name
    if (name_ptr !== NULL) {
        kfree(name_ptr);
    }

    // Free device structure
    kfree(bdev);

    pr_info('block: unregistered device %s', name);
}

/**
 * Get device by name
 */
export function blk_get_device(name) {
    const devices = list_iterate(bdev_list_head);

    for (const list_ptr of devices) {
        const bdev = list_ptr - BLOCK_DEVICE.bd_list;
        const name_ptr = read_u64(bdev + BLOCK_DEVICE.bd_name);
        if (name_ptr !== NULL && str_to_js(name_ptr) === name) {
            return bdev;
        }
    }

    return NULL;
}

/**
 * Get device operations
 */
export function blk_get_ops(bdev) {
    return block_devices.get(bdev);
}

/**
 * Get device size
 */
export function blk_get_size(bdev) {
    return read_u64(bdev + BLOCK_DEVICE.bd_size);
}

/**
 * Get device block size
 */
export function blk_get_block_size(bdev) {
    return read_u64(bdev + BLOCK_DEVICE.bd_block_size);
}

/**
 * Get device name
 */
export function blk_get_name(bdev) {
    const name_ptr = read_u64(bdev + BLOCK_DEVICE.bd_name);
    return name_ptr !== NULL ? str_to_js(name_ptr) : '';
}

/**
 * Set device private data
 */
export function blk_set_private(bdev, data) {
    write_u64(bdev + BLOCK_DEVICE.bd_private, data);
}

/**
 * Get device private data
 */
export function blk_get_private(bdev) {
    return read_u64(bdev + BLOCK_DEVICE.bd_private);
}

/**
 * Submit bio for processing
 */
export async function blk_submit_bio(bio) {
    const bdev = bio_get_bdev(bio);
    if (bdev === NULL) {
        bio_set_status(bio, BIO_STATUS_EIO);
        return -EIO;
    }

    const ops = blk_get_ops(bdev);
    if (!ops) {
        bio_set_status(bio, BIO_STATUS_NOTSUPP);
        return -ENODEV;
    }

    const sector = bio_get_sector(bio);
    const size = bio_get_size(bio);
    const buffer = bio_get_buffer(bio);
    const block = sector / 8n;  // Assuming 512-byte sectors, 4KB blocks

    pr_debug('block: submit bio: sector=%d size=%d write=%d', sector, size, bio_is_write(bio) ? 1n : 0n);

    let status;
    if (bio_is_write(bio)) {
        if (ops.write) {
            status = await ops.write(bdev, block, buffer, size);
            emit(KERNEL_EVENTS.BLOCK_WRITE, { bdev, block, size });
        } else {
            status = BIO_STATUS_NOTSUPP;
        }
    } else {
        if (ops.read) {
            status = await ops.read(bdev, block, buffer, size);
            emit(KERNEL_EVENTS.BLOCK_READ, { bdev, block, size });
        } else {
            status = BIO_STATUS_NOTSUPP;
        }
    }

    bio_set_status(bio, status);
    return status === BIO_STATUS_OK ? 0n : -EIO;
}

/**
 * Sync block device
 */
export async function blk_sync(bdev) {
    if (bdev === NULL) return -EINVAL;

    const ops = blk_get_ops(bdev);
    if (!ops || !ops.sync) return 0n;  // No sync needed

    const status = await ops.sync(bdev);
    emit(KERNEL_EVENTS.BLOCK_SYNC, { bdev });

    return status === BIO_STATUS_OK ? 0n : -EIO;
}

/**
 * List all block devices
 */
export function blk_list_devices() {
    const devices = [];
    const list = list_iterate(bdev_list_head);

    for (const list_ptr of list) {
        const bdev = list_ptr - BLOCK_DEVICE.bd_list;
        devices.push({
            ptr: bdev,
            name: blk_get_name(bdev),
            size: blk_get_size(bdev),
            block_size: blk_get_block_size(bdev),
        });
    }

    return devices;
}
