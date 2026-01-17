/**
 * LinuxJS - Doubly Linked List
 * Based on Linux kernel's list.h
 *
 * struct list_head {
 *     list_head *next;  // offset 0, 8 bytes
 *     list_head *prev;  // offset 8, 8 bytes
 * };
 *
 * Total size: 16 bytes
 *
 * Lists are circular: empty list points to itself
 */

import { NULL, ptr_t } from '@include/types.js';
import { read_ptr, write_ptr } from './mem.js';

// list_head structure offsets
export const LIST_HEAD = {
    size: 16n,
    next: 0n,     // ptr to next list_head
    prev: 8n,     // ptr to prev list_head
};

/**
 * Initialize a list head (empty circular list)
 */
export function list_head_init(head) {
    if (head === NULL) return;
    write_ptr(head + LIST_HEAD.next, head);
    write_ptr(head + LIST_HEAD.prev, head);
}

/**
 * Internal: insert new entry between prev and next
 */
function __list_add(new_entry, prev, next) {
    write_ptr(next + LIST_HEAD.prev, new_entry);
    write_ptr(new_entry + LIST_HEAD.next, next);
    write_ptr(new_entry + LIST_HEAD.prev, prev);
    write_ptr(prev + LIST_HEAD.next, new_entry);
}

/**
 * Add new entry after head (at front of list)
 */
export function list_add(new_entry, head) {
    const next = read_ptr(head + LIST_HEAD.next);
    __list_add(new_entry, head, next);
}

/**
 * Add new entry before head (at end of list)
 */
export function list_add_tail(new_entry, head) {
    const prev = read_ptr(head + LIST_HEAD.prev);
    __list_add(new_entry, prev, head);
}

/**
 * Internal: delete entry by making prev/next point to each other
 */
function __list_del(prev, next) {
    write_ptr(next + LIST_HEAD.prev, prev);
    write_ptr(prev + LIST_HEAD.next, next);
}

/**
 * Delete entry from list
 */
export function list_del(entry) {
    const prev = read_ptr(entry + LIST_HEAD.prev);
    const next = read_ptr(entry + LIST_HEAD.next);
    __list_del(prev, next);
    // Poison pointers (helps detect bugs)
    write_ptr(entry + LIST_HEAD.next, NULL);
    write_ptr(entry + LIST_HEAD.prev, NULL);
}

/**
 * Delete entry and reinitialize it
 */
export function list_del_init(entry) {
    list_del(entry);
    list_head_init(entry);
}

/**
 * Replace old entry with new entry
 */
export function list_replace(old_entry, new_entry) {
    const next = read_ptr(old_entry + LIST_HEAD.next);
    const prev = read_ptr(old_entry + LIST_HEAD.prev);

    write_ptr(new_entry + LIST_HEAD.next, next);
    write_ptr(next + LIST_HEAD.prev, new_entry);
    write_ptr(new_entry + LIST_HEAD.prev, prev);
    write_ptr(prev + LIST_HEAD.next, new_entry);
}

/**
 * Replace old entry with new and reinitialize old
 */
export function list_replace_init(old_entry, new_entry) {
    list_replace(old_entry, new_entry);
    list_head_init(old_entry);
}

/**
 * Move entry to after head
 */
export function list_move(entry, head) {
    list_del(entry);
    list_add(entry, head);
}

/**
 * Move entry to before head (end of list)
 */
export function list_move_tail(entry, head) {
    list_del(entry);
    list_add_tail(entry, head);
}

/**
 * Check if list is empty
 */
export function list_empty(head) {
    const next = read_ptr(head + LIST_HEAD.next);
    return next === head;
}

/**
 * Check if entry is the only element
 */
export function list_is_singular(head) {
    if (list_empty(head)) return false;
    const next = read_ptr(head + LIST_HEAD.next);
    const prev = read_ptr(head + LIST_HEAD.prev);
    return next === prev;
}

/**
 * Rotate list to the left (first becomes last)
 */
export function list_rotate_left(head) {
    if (!list_empty(head)) {
        const first = read_ptr(head + LIST_HEAD.next);
        list_move_tail(first, head);
    }
}

/**
 * Check if entry is first in list
 */
export function list_is_first(entry, head) {
    return read_ptr(head + LIST_HEAD.next) === entry;
}

/**
 * Check if entry is last in list
 */
export function list_is_last(entry, head) {
    return read_ptr(entry + LIST_HEAD.next) === head;
}

/**
 * Check if entry is the head itself
 */
export function list_is_head(entry, head) {
    return entry === head;
}

/**
 * Get first entry (or NULL if empty)
 */
export function list_first(head) {
    if (list_empty(head)) return NULL;
    return read_ptr(head + LIST_HEAD.next);
}

/**
 * Get last entry (or NULL if empty)
 */
export function list_last(head) {
    if (list_empty(head)) return NULL;
    return read_ptr(head + LIST_HEAD.prev);
}

/**
 * Get next entry
 */
export function list_next(entry) {
    return read_ptr(entry + LIST_HEAD.next);
}

/**
 * Get previous entry
 */
export function list_prev(entry) {
    return read_ptr(entry + LIST_HEAD.prev);
}

/**
 * Iterate over list (returns array of entry pointers)
 * Note: Don't modify list while iterating with this
 */
export function list_iterate(head) {
    const entries = [];
    let pos = read_ptr(head + LIST_HEAD.next);

    while (pos !== head) {
        entries.push(pos);
        pos = read_ptr(pos + LIST_HEAD.next);
    }

    return entries;
}

/**
 * Count entries in list
 */
export function list_count(head) {
    let count = 0n;
    let pos = read_ptr(head + LIST_HEAD.next);

    while (pos !== head) {
        count++;
        pos = read_ptr(pos + LIST_HEAD.next);
    }

    return count;
}

/**
 * Splice: join two lists
 * Moves all entries from list to after head
 */
export function list_splice(list, head) {
    if (!list_empty(list)) {
        const first = read_ptr(list + LIST_HEAD.next);
        const last = read_ptr(list + LIST_HEAD.prev);
        const at = read_ptr(head + LIST_HEAD.next);

        write_ptr(first + LIST_HEAD.prev, head);
        write_ptr(head + LIST_HEAD.next, first);

        write_ptr(last + LIST_HEAD.next, at);
        write_ptr(at + LIST_HEAD.prev, last);
    }
}

/**
 * Splice and reinitialize the emptied list
 */
export function list_splice_init(list, head) {
    if (!list_empty(list)) {
        list_splice(list, head);
        list_head_init(list);
    }
}

/**
 * Calculate container address from list_head member
 * Given: ptr to list_head, offset of list_head in container struct
 * Returns: ptr to container struct
 *
 * This is like Linux's container_of / list_entry macro
 */
export function list_entry(ptr, list_offset) {
    if (ptr === NULL) return NULL;
    return ptr - list_offset;
}

/**
 * Get first entry's container (or NULL if empty)
 */
export function list_first_entry(head, list_offset) {
    if (list_empty(head)) return NULL;
    return list_entry(read_ptr(head + LIST_HEAD.next), list_offset);
}

/**
 * Get last entry's container (or NULL if empty)
 */
export function list_last_entry(head, list_offset) {
    if (list_empty(head)) return NULL;
    return list_entry(read_ptr(head + LIST_HEAD.prev), list_offset);
}

/**
 * Get next entry's container
 */
export function list_next_entry(pos, list_offset) {
    const list_head = pos + list_offset;
    const next = read_ptr(list_head + LIST_HEAD.next);
    return list_entry(next, list_offset);
}

/**
 * Get previous entry's container
 */
export function list_prev_entry(pos, list_offset) {
    const list_head = pos + list_offset;
    const prev = read_ptr(list_head + LIST_HEAD.prev);
    return list_entry(prev, list_offset);
}
