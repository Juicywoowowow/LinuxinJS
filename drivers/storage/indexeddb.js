/**
 * LinuxJS - IndexedDB Block Driver
 * Provides persistent block storage using browser IndexedDB
 */

import { NULL } from '@include/types.js';
import { BLOCK_SIZE } from '@include/const.js';
import { memcpy, mem_get_view } from '@lib/mem.js';
import { pr_info, pr_err, pr_debug } from '@kernel/printk.js';
import { blk_register, blk_set_private, blk_get_private } from '@block/blk-core.js';
import { BIO_STATUS_OK, BIO_STATUS_EIO } from '@block/bio.js';

// Database configuration
const DB_NAME = 'linuxjs_disk';
const DB_VERSION = 1;
const STORE_NAME = 'blocks';

// Driver state
let db = null;
let initialized = false;
let disk_bdev = NULL;

// Disk configuration
let disk_size = 0n;  // Grows dynamically

/**
 * Open IndexedDB database
 */
function open_database() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onerror = () => {
            reject(new Error('Failed to open IndexedDB'));
        };

        request.onsuccess = (event) => {
            db = event.target.result;
            resolve(db);
        };

        request.onupgradeneeded = (event) => {
            const database = event.target.result;

            // Create blocks object store
            if (!database.objectStoreNames.contains(STORE_NAME)) {
                const store = database.createObjectStore(STORE_NAME, { keyPath: 'block' });
                store.createIndex('block', 'block', { unique: true });
            }
        };
    });
}

/**
 * Read block from IndexedDB
 */
async function idb_read_block(block) {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([STORE_NAME], 'readonly');
        const store = transaction.objectStore(STORE_NAME);
        const request = store.get(Number(block));

        request.onsuccess = () => {
            if (request.result) {
                resolve(request.result.data);
            } else {
                // Block doesn't exist - return zeros
                resolve(new ArrayBuffer(Number(BLOCK_SIZE)));
            }
        };

        request.onerror = () => {
            reject(new Error('IndexedDB read error'));
        };
    });
}

/**
 * Write block to IndexedDB
 */
async function idb_write_block(block, data) {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([STORE_NAME], 'readwrite');
        const store = transaction.objectStore(STORE_NAME);

        const record = {
            block: Number(block),
            data: data,
            timestamp: Date.now(),
        };

        const request = store.put(record);

        request.onsuccess = () => {
            resolve();
        };

        request.onerror = () => {
            reject(new Error('IndexedDB write error'));
        };
    });
}

/**
 * Get disk statistics from IndexedDB
 */
async function idb_get_stats() {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([STORE_NAME], 'readonly');
        const store = transaction.objectStore(STORE_NAME);
        const request = store.count();

        request.onsuccess = () => {
            resolve({
                block_count: request.result,
                size: BigInt(request.result) * BLOCK_SIZE,
            });
        };

        request.onerror = () => {
            reject(new Error('IndexedDB stats error'));
        };
    });
}

/**
 * Block device read operation
 */
async function disk_read(bdev, block, buffer, size) {
    try {
        pr_debug('idb: read block %d', block);

        // Read from IndexedDB
        const data = await idb_read_block(block);
        const src = new Uint8Array(data);

        // Copy to RAM buffer
        const mem8 = mem_get_view();
        const dest_offset = Number(buffer);

        for (let i = 0; i < Number(size) && i < src.length; i++) {
            mem8[dest_offset + i] = src[i];
        }

        return BIO_STATUS_OK;
    } catch (err) {
        pr_err('idb: read error: %s', err.message);
        return BIO_STATUS_EIO;
    }
}

/**
 * Block device write operation
 */
async function disk_write(bdev, block, buffer, size) {
    try {
        pr_debug('idb: write block %d', block);

        // Copy from RAM buffer
        const mem8 = mem_get_view();
        const src_offset = Number(buffer);
        const data = new ArrayBuffer(Number(BLOCK_SIZE));
        const dest = new Uint8Array(data);

        for (let i = 0; i < Number(size) && i < dest.length; i++) {
            dest[i] = mem8[src_offset + i];
        }

        // Write to IndexedDB
        await idb_write_block(block, data);

        // Update disk size if needed
        const block_end = (block + 1n) * BLOCK_SIZE;
        if (block_end > disk_size) {
            disk_size = block_end;
        }

        return BIO_STATUS_OK;
    } catch (err) {
        pr_err('idb: write error: %s', err.message);
        return BIO_STATUS_EIO;
    }
}

/**
 * Block device sync operation
 */
async function disk_sync(bdev) {
    // IndexedDB transactions are already durable
    pr_debug('idb: sync');
    return BIO_STATUS_OK;
}

/**
 * Initialize IndexedDB driver
 */
export async function indexeddb_init() {
    if (initialized) return disk_bdev;

    try {
        // Open database
        await open_database();
        pr_info('idb: IndexedDB opened');

        // Get current disk stats
        const stats = await idb_get_stats();
        disk_size = stats.size;

        pr_info('idb: found %d blocks (%d bytes)', stats.block_count, stats.size);

        // Register block device
        const ops = {
            read: disk_read,
            write: disk_write,
            sync: disk_sync,
        };

        // Initial size 0 (grows dynamically)
        disk_bdev = blk_register('hda', disk_size, ops);

        if (disk_bdev === NULL) {
            pr_err('idb: failed to register block device');
            return NULL;
        }

        initialized = true;
        pr_info('idb: driver initialized');

        return disk_bdev;
    } catch (err) {
        pr_err('idb: init failed: %s', err.message);
        return NULL;
    }
}

/**
 * Get disk device
 */
export function indexeddb_get_device() {
    return disk_bdev;
}

/**
 * Get disk size (current, grows dynamically)
 */
export function indexeddb_get_size() {
    return disk_size;
}

/**
 * Format disk (clear all data)
 */
export async function indexeddb_format() {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([STORE_NAME], 'readwrite');
        const store = transaction.objectStore(STORE_NAME);
        const request = store.clear();

        request.onsuccess = () => {
            disk_size = 0n;
            pr_info('idb: disk formatted');
            resolve();
        };

        request.onerror = () => {
            reject(new Error('Format failed'));
        };
    });
}

/**
 * Get driver statistics
 */
export async function indexeddb_stats() {
    const stats = await idb_get_stats();
    return {
        device: 'hda',
        block_count: stats.block_count,
        size: stats.size,
        block_size: BLOCK_SIZE,
        initialized,
    };
}
