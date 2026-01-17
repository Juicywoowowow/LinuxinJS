/**
 * LinuxJS - System Call Interface
 *
 * This is the "air lock" between user programs and the kernel.
 * Programs running in the VM can ONLY interact with the system through syscalls.
 *
 * Syscall convention (like Linux x86-64):
 *   r0 = syscall number
 *   r1 = arg1
 *   r2 = arg2
 *   r3 = arg3
 *   r4 = arg4
 *   r5 = arg5
 *   r6 = arg6
 *   r7 = return value (set by kernel)
 *
 * Syscall numbers follow Linux x86-64 numbering.
 */

import { NULL } from '@include/types.js';
import {
    O_RDONLY, O_WRONLY, O_RDWR, O_CREAT, O_TRUNC, O_APPEND,
    SEEK_SET, SEEK_CUR, SEEK_END,
    SIGKILL, SIGTERM
} from '@include/const.js';
import { ENOSYS, EBADF, EFAULT, EINVAL } from '@include/errno.js';
import { pr_debug, pr_warn } from '@kernel/printk.js';
import { tty_write } from '@drivers/tty/xterm.js';

// ============================================================
// Real Kernel Imports - These are the actual implementations
// ============================================================

// File system operations
import { do_close, do_read, do_write, do_lseek } from '@fs/file.js';
import { do_mkdir, do_unlink, do_readdir, namei, open } from '@fs/namei.js';
import { get_current, task_get_pid, task_get_ppid, task_get_cwd, task_set_cwd } from '@kernel/task.js';
import { iget } from '@fs/inode.js';

// Process operations
import { spawn_process, exec_process, kill_process } from '@kernel/process.js';
import { do_exit, do_wait } from '@kernel/exit.js';

// Memory operations
import { vm_brk, mm_get } from '@mm/vmem.js';

// ============================================================
// Syscall Numbers (Linux x86-64 compatible)
// ============================================================

export const SYS_read       = 0n;
export const SYS_write      = 1n;
export const SYS_open       = 2n;
export const SYS_close      = 3n;
export const SYS_lseek      = 8n;
export const SYS_brk        = 12n;
export const SYS_getpid     = 39n;
export const SYS_fork       = 57n;
export const SYS_execve     = 59n;
export const SYS_exit       = 60n;
export const SYS_wait4      = 61n;
export const SYS_kill       = 62n;
export const SYS_uname      = 63n;
export const SYS_getcwd     = 79n;
export const SYS_chdir      = 80n;
export const SYS_mkdir      = 83n;
export const SYS_rmdir      = 84n;
export const SYS_unlink     = 87n;
export const SYS_gettimeofday = 96n;
export const SYS_getppid    = 110n;
export const SYS_getdents   = 78n;

// ============================================================
// Syscall Handlers - Real implementations
// ============================================================

/**
 * SYS_read - Read from file descriptor
 * read(fd, buf, count) -> bytes read or error
 */
async function sys_read(vm, fd, buf, count) {
    const result = await do_read(fd, count);
    if (result.error) {
        return result.error;
    }

    // Copy data to VM memory at buf address
    const pid = task_get_pid(get_current());
    for (let i = 0n; i < BigInt(result.data.length); i++) {
        vm.mem_write_u8(pid, buf + i, BigInt(result.data[Number(i)]));
    }

    return BigInt(result.data.length);
}

/**
 * SYS_write - Write to file descriptor
 * write(fd, buf, count) -> bytes written or error
 */
async function sys_write(vm, fd, buf, count) {
    // Read data from VM memory
    const pid = vm.pid;  // Use VM's stored pid for consistency
    const bytes = [];

    for (let i = 0n; i < count; i++) {
        const byte = vm.mem_read_u8(pid, buf + i);
        if (byte < 0n) {
            pr_debug('syscall: write - failed to read byte at 0x%08x (pid=%d)', buf + i, pid);
            return -EFAULT;
        }
        bytes.push(Number(byte));
    }

    // Handle stdout/stderr specially - output to terminal
    if (fd === 1n || fd === 2n) {
        // Convert bytes to string
        const str = String.fromCharCode(...bytes);
        tty_write(str);
        return count;
    }

    // For regular files, use do_write
    const data = new Uint8Array(bytes);
    const result = await do_write(Number(fd), data);
    if (result.error) {
        return BigInt(result.error);
    }

    return BigInt(result.written || count);
}

/**
 * SYS_open - Open a file
 * open(path, flags, mode) -> fd or error
 */
async function sys_open(vm, path_ptr, flags, mode) {
    // Read path string from VM memory
    const pid = task_get_pid(get_current());
    const path = vm.mem_read_string(pid, path_ptr);
    if (!path) return -EFAULT;

    const result = await open(path, flags);
    if (result < 0n) {
        return result;
    }

    return result;  // fd
}

/**
 * SYS_close - Close a file descriptor
 * close(fd) -> 0 or error
 */
async function sys_close(vm, fd) {
    const result = await do_close(fd);
    return result.error || 0n;
}

/**
 * SYS_lseek - Seek in file
 * lseek(fd, offset, whence) -> new position or error
 */
async function sys_lseek(vm, fd, offset, whence) {
    const result = await do_lseek(fd, offset, whence);
    if (result.error) {
        return result.error;
    }
    return result.position;
}

/**
 * SYS_brk - Change heap break
 * brk(addr) -> new break or error
 */
function sys_brk(vm, addr) {
    const pid = task_get_pid(get_current());
    return vm_brk(pid, addr);
}

/**
 * SYS_getpid - Get process ID
 * getpid() -> pid
 */
function sys_getpid(vm) {
    const current = get_current();
    return task_get_pid(current);
}

/**
 * SYS_getppid - Get parent process ID
 * getppid() -> ppid
 */
function sys_getppid(vm) {
    const current = get_current();
    return task_get_ppid(current);
}

/**
 * SYS_fork - Fork process
 * fork() -> child pid in parent, 0 in child, or error
 */
async function sys_fork(vm) {
    // For now, return error - fork needs special VM handling
    // The child needs its own VM instance with copied state
    pr_warn('syscall: fork not yet implemented for VM');
    return -ENOSYS;
}

/**
 * SYS_execve - Execute program
 * execve(path, argv, envp) -> doesn't return on success, error on failure
 */
async function sys_execve(vm, path_ptr, argv_ptr, envp_ptr) {
    const pid = task_get_pid(get_current());
    const path = vm.mem_read_string(pid, path_ptr);
    if (!path) return -EFAULT;

    // TODO: Load binary from path, reset VM state, start execution
    // For now, this is a placeholder
    pr_warn('syscall: execve not yet fully implemented');
    return -ENOSYS;
}

/**
 * SYS_exit - Exit process
 * exit(code) -> doesn't return
 */
function sys_exit(vm, code) {
    vm.halt(code);
    return 0n;  // Never reached
}

/**
 * SYS_wait4 - Wait for child process
 * wait4(pid, status, options, rusage) -> pid or error
 */
async function sys_wait4(vm, pid, status_ptr, options) {
    const result = await do_wait(pid, options);
    if (result.error) {
        return result.error;
    }

    // Write status to memory if pointer provided
    if (status_ptr !== 0n) {
        const current_pid = task_get_pid(get_current());
        vm.mem_write_u32(current_pid, status_ptr, result.status);
    }

    return result.pid;
}

/**
 * SYS_kill - Send signal to process
 * kill(pid, sig) -> 0 or error
 */
async function sys_kill(vm, pid, sig) {
    const result = await kill_process(pid, sig);
    return result;
}

/**
 * SYS_uname - Get system information
 * uname(buf) -> 0 or error
 *
 * buf layout (65 bytes each field, like Linux):
 *   0: sysname
 *   65: nodename
 *   130: release
 *   195: version
 *   260: machine
 */
function sys_uname(vm, buf) {
    const pid = task_get_pid(get_current());

    const sysname = 'LinuxJS';
    const nodename = 'localhost';
    const release = '0.0.1';
    const version = '#1 LiASM VM';
    const machine = 'liasm64';

    vm.mem_write_string(pid, buf + 0n, sysname, 65);
    vm.mem_write_string(pid, buf + 65n, nodename, 65);
    vm.mem_write_string(pid, buf + 130n, release, 65);
    vm.mem_write_string(pid, buf + 195n, version, 65);
    vm.mem_write_string(pid, buf + 260n, machine, 65);

    return 0n;
}

/**
 * SYS_getcwd - Get current working directory
 * getcwd(buf, size) -> buf or error
 */
function sys_getcwd(vm, buf, size) {
    const current = get_current();
    const cwd_ino = task_get_cwd(current);

    // For now, return "/" - would need to traverse path
    // TODO: Implement proper inode-to-path resolution
    const cwd = '/';

    const pid = task_get_pid(current);
    if (BigInt(cwd.length + 1) > size) {
        return -EINVAL;
    }

    vm.mem_write_string(pid, buf, cwd, Number(size));
    return buf;
}

/**
 * SYS_chdir - Change directory
 * chdir(path) -> 0 or error
 */
async function sys_chdir(vm, path_ptr) {
    const pid = task_get_pid(get_current());
    const path = vm.mem_read_string(pid, path_ptr);
    if (!path) return -EFAULT;

    // Resolve path to inode
    const result = await namei(path);
    if (result.error) {
        return result.error;
    }

    // Set new cwd
    const current = get_current();
    task_set_cwd(current, result.ino);

    return 0n;
}

/**
 * SYS_mkdir - Create directory
 * mkdir(path, mode) -> 0 or error
 */
async function sys_mkdir(vm, path_ptr, mode) {
    const pid = task_get_pid(get_current());
    const path = vm.mem_read_string(pid, path_ptr);
    if (!path) return -EFAULT;

    const result = await do_mkdir(path, mode);
    return result;
}

/**
 * SYS_rmdir - Remove directory
 * rmdir(path) -> 0 or error
 */
async function sys_rmdir(vm, path_ptr) {
    const pid = task_get_pid(get_current());
    const path = vm.mem_read_string(pid, path_ptr);
    if (!path) return -EFAULT;

    // TODO: Implement do_rmdir
    return -ENOSYS;
}

/**
 * SYS_unlink - Delete file
 * unlink(path) -> 0 or error
 */
async function sys_unlink(vm, path_ptr) {
    const pid = task_get_pid(get_current());
    const path = vm.mem_read_string(pid, path_ptr);
    if (!path) return -EFAULT;

    const result = await do_unlink(path);
    return result;
}

/**
 * SYS_getdents - Get directory entries
 * getdents(fd, buf, count) -> bytes read or error
 */
async function sys_getdents(vm, fd, buf, count) {
    // TODO: Implement via do_readdir
    return -ENOSYS;
}

/**
 * SYS_gettimeofday - Get current time
 * gettimeofday(tv, tz) -> 0 or error
 *
 * tv layout:
 *   0: tv_sec (8 bytes)
 *   8: tv_usec (8 bytes)
 */
function sys_gettimeofday(vm, tv, tz) {
    if (tv !== 0n) {
        const now = Date.now();
        const sec = BigInt(Math.floor(now / 1000));
        const usec = BigInt((now % 1000) * 1000);

        const pid = task_get_pid(get_current());
        vm.mem_write_u64(pid, tv, sec);
        vm.mem_write_u64(pid, tv + 8n, usec);
    }
    // tz is deprecated, ignore
    return 0n;
}

// ============================================================
// Syscall Dispatch Table
// ============================================================

const syscall_table = new Map([
    [SYS_read,        { name: 'read',        handler: sys_read,        argc: 3 }],
    [SYS_write,       { name: 'write',       handler: sys_write,       argc: 3 }],
    [SYS_open,        { name: 'open',        handler: sys_open,        argc: 3 }],
    [SYS_close,       { name: 'close',       handler: sys_close,       argc: 1 }],
    [SYS_lseek,       { name: 'lseek',       handler: sys_lseek,       argc: 3 }],
    [SYS_brk,         { name: 'brk',         handler: sys_brk,         argc: 1 }],
    [SYS_getpid,      { name: 'getpid',      handler: sys_getpid,      argc: 0 }],
    [SYS_getppid,     { name: 'getppid',     handler: sys_getppid,     argc: 0 }],
    [SYS_fork,        { name: 'fork',        handler: sys_fork,        argc: 0 }],
    [SYS_execve,      { name: 'execve',      handler: sys_execve,      argc: 3 }],
    [SYS_exit,        { name: 'exit',        handler: sys_exit,        argc: 1 }],
    [SYS_wait4,       { name: 'wait4',       handler: sys_wait4,       argc: 3 }],
    [SYS_kill,        { name: 'kill',        handler: sys_kill,        argc: 2 }],
    [SYS_uname,       { name: 'uname',       handler: sys_uname,       argc: 1 }],
    [SYS_getcwd,      { name: 'getcwd',      handler: sys_getcwd,      argc: 2 }],
    [SYS_chdir,       { name: 'chdir',       handler: sys_chdir,       argc: 1 }],
    [SYS_mkdir,       { name: 'mkdir',       handler: sys_mkdir,       argc: 2 }],
    [SYS_rmdir,       { name: 'rmdir',       handler: sys_rmdir,       argc: 1 }],
    [SYS_unlink,      { name: 'unlink',      handler: sys_unlink,      argc: 1 }],
    [SYS_getdents,    { name: 'getdents',    handler: sys_getdents,    argc: 3 }],
    [SYS_gettimeofday,{ name: 'gettimeofday',handler: sys_gettimeofday,argc: 2 }],
]);

// ============================================================
// Syscall Entry Point
// ============================================================

/**
 * Handle a syscall from the VM
 *
 * @param {VM} vm - The VM instance
 * @param {bigint} nr - Syscall number (from r0)
 * @param {bigint[]} args - Arguments [r1, r2, r3, r4, r5, r6]
 * @returns {bigint} Return value (goes in r7)
 */
export async function do_syscall(vm, nr, args) {
    const entry = syscall_table.get(nr);

    if (!entry) {
        pr_warn('syscall: unknown syscall %d', nr);
        return -ENOSYS;
    }

    pr_debug('syscall: %s(%s)', entry.name,
        args.slice(0, entry.argc).map(a => '0x' + a.toString(16)).join(', '));

    try {
        const result = await entry.handler(vm, ...args.slice(0, entry.argc));
        pr_debug('syscall: %s returned %d', entry.name, result);
        return result;
    } catch (err) {
        pr_warn('syscall: %s threw error: %s', entry.name, err.message);
        return -EINVAL;
    }
}

/**
 * Get syscall name by number
 */
export function syscall_name(nr) {
    const entry = syscall_table.get(nr);
    return entry ? entry.name : `unknown(${nr})`;
}

/**
 * List all syscalls (for debugging)
 */
export function list_syscalls() {
    const list = [];
    for (const [nr, entry] of syscall_table) {
        list.push({ nr, name: entry.name, argc: entry.argc });
    }
    return list.sort((a, b) => Number(a.nr - b.nr));
}
