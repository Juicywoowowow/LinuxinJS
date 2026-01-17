/**
 * LinuxJS - Kernel Entry Point
 * Main initialization sequence
 */

// Architecture
import { early_boot_init, print_boot_info, get_version, get_boot_time_ms, boot_complete_mark } from '@arch/js/boot.js';

// Include
import { KERNEL_NAME } from '@include/const.js';

// Memory Management
import { memory_init } from '@mm/memory.js';
import { alloc_init } from '@mm/alloc.js';
import { pfalloc_init } from '@mm/pfalloc.js';

// Kernel Core
import { printk_init, pr_info, pr_err, pr_warn, set_log_level, KERN_DEBUG } from '@kernel/printk.js';
import { signal_init, emit, KERNEL_EVENTS } from '@kernel/signal.js';
import { panic, set_panic_handler } from '@kernel/panic.js';

// Process Management
import {
    task_init, task_create, get_current, set_current, for_each_task,
    task_get_pid, task_get_state, task_get_cwd, task_set_cwd,
    task_state_name, get_nr_tasks, TASK_STRUCT
} from '@kernel/task.js';
import { sched_init, enqueue_task, schedule, sched_yield } from '@kernel/sched.js';
import { kernel_thread, getpid, getppid } from '@kernel/fork.js';
import { do_exit, do_wait, reap_orphaned_zombies } from '@kernel/exit.js';
import { exec_process, kill_process } from '@kernel/process.js';
import { TF_KTHREAD, TASK_RUNNING } from '@include/const.js';

// Block Layer
import { blk_init } from '@block/blk-core.js';
import { buffer_init } from '@block/buffer.js';

// Drivers
import { indexeddb_init, indexeddb_get_device } from '@drivers/storage/indexeddb.js';
import { tty_init, tty_boot_banner, tty_writeln, tty_readline, tty_set_prompt, tty_focus } from '@drivers/tty/xterm.js';

// Filesystem
import { mount, umount, sync_fs, get_super_info, statfs, mkfs } from '@fs/super.js';
import { namei_set_bdev, do_mkdir, do_readdir, open, do_create, do_unlink, namei } from '@fs/namei.js';
import { EEXIST, ENOENT, ENOTDIR } from '@include/errno.js';
import { do_close, do_read, do_write, do_lseek } from '@fs/file.js';
import { exec_command } from '@fs/exec.js';
import { liex_write } from '@fs/liex.js';
import { S_ISDIR_inode } from '@fs/inode.js';

// Pre-compiled binaries
import { all_binaries } from './gen/index.js';
import { on } from '@kernel/signal.js';
import { SIGINT } from '@include/const.js';

// Lib
import { str_from_js, str_to_js } from '@lib/string.js';
import { kmalloc, kfree, alloc_stats } from '@mm/alloc.js';
import { read_u8 } from '@lib/mem.js';

// Programs
import { programs_init, has_program, run_program, list_programs, get_program_main } from '@lib/programs/index.js';

// Storage driver reference for format
import { indexeddb_format } from '@drivers/storage/indexeddb.js';

// Shell state
let cwd = '/';
let interrupted = false;
let disk = null;  // Reference to disk device for format command

/**
 * Resolve a path relative to cwd
 * - Absolute paths (starting with /) returned as-is
 * - Relative paths combined with cwd
 * - Handles . and .. components
 */
function resolve_path(path) {
    if (!path) return cwd;

    // Start from cwd for relative paths, or root for absolute
    let base = path.startsWith('/') ? '' : cwd;
    let full = base + '/' + path;

    // Normalize: split, handle . and .., rejoin
    const parts = full.split('/').filter(p => p && p !== '.');
    const result = [];

    for (const part of parts) {
        if (part === '..') {
            result.pop();  // Go up one level
        } else {
            result.push(part);
        }
    }

    return '/' + result.join('/') || '/';
}

/**
 * Update shell prompt to show cwd
 */
function update_prompt() {
    const dir = cwd === '/' ? '/' : cwd.split('/').pop();
    tty_set_prompt(`linuxjs:${dir}$ `);
}

/**
 * Create environment object for programs
 */
function create_program_env() {
    return {
        // Terminal I/O
        writeln: tty_writeln,
        write: (str) => tty_writeln(str.replace(/\n$/, '')),
        readln: tty_readline,

        // Current directory
        cwd,
        resolve: resolve_path,

        // Filesystem operations
        fs: {
            open,
            read: do_read,
            write: do_write,
            close: do_close,
            mkdir: do_mkdir,
            readdir: do_readdir,
            unlink: do_unlink,
            stat: namei,

            // Memory helpers for programs
            alloc: kmalloc,
            free: kfree,

            readString: (ptr) => str_to_js(ptr),
            writeString: (ptr, str) => str_from_js(ptr, str),
            readBytes: (ptr, len) => {
                const bytes = [];
                for (let i = 0; i < len; i++) {
                    bytes.push(Number(read_u8(ptr + BigInt(i))));
                }
                return bytes;
            },
        },

        // Kernel operations (for format, etc.)
        kernel: {
            mount: async () => await mount(disk),
            umount,
            mkfs: async () => await mkfs(disk),
            clearDisk: indexeddb_format,
            mkdir: async (path) => await do_mkdir(path, 0o755n),
            sync: sync_fs,
        },

        // Check if interrupted
        isInterrupted: () => interrupted,
    };
}

/**
 * Kernel main entry point
 */
async function kernel_main() {
    console.log('LinuxJS: Starting kernel...');

    try {
        // ======================================
        // Phase 1: Early Boot
        // ======================================
        early_boot_init();
        print_boot_info();

        // ======================================
        // Phase 2: Memory Initialization
        // ======================================
        console.log('LinuxJS: Initializing memory...');
        memory_init();
        alloc_init();
        pfalloc_init();  // Physical frame allocator for virtual memory

        // ======================================
        // Phase 3: Kernel Core
        // ======================================
        console.log('LinuxJS: Initializing kernel core...');
        printk_init();
        signal_init();

        // Enable debug logging
        set_log_level(KERN_DEBUG);

        emit(KERNEL_EVENTS.BOOT_START, {});

        pr_info('LinuxJS version %s', get_version());
        pr_info('Memory initialized: 64 MB');

        // ======================================
        // Phase 3.5: Process Management
        // ======================================
        pr_info('Initializing process management...');
        task_init();
        sched_init();

        // Create init task (PID 1) - the first user process
        const init_task = task_create('init', TF_KTHREAD);
        if (init_task < 0n) {
            panic('Failed to create init task');
        }
        set_current(init_task);
        enqueue_task(init_task);
        pr_info('Created init task (PID %d)', task_get_pid(init_task));

        // ======================================
        // Phase 4: TTY Driver
        // ======================================
        pr_info('Initializing TTY driver...');
        const tty_ok = tty_init('terminal');
        if (!tty_ok) {
            panic('Failed to initialize TTY');
        }

        // Show boot banner
        tty_boot_banner(get_version());

        // ======================================
        // Phase 5: Block Layer
        // ======================================
        pr_info('Initializing block layer...');
        blk_init();
        buffer_init();

        // ======================================
        // Phase 6: Storage Driver
        // ======================================
        pr_info('Initializing storage driver...');
        disk = await indexeddb_init();
        if (disk === null) {
            pr_warn('Storage driver failed - running in memory-only mode');
        }

        // ======================================
        // Phase 6.5: Initialize Programs
        // ======================================
        pr_info('Loading programs...');
        const prog_count = programs_init();
        pr_info('Loaded %d programs', prog_count);

        // ======================================
        // Phase 7: Mount Filesystem
        // ======================================
        if (disk !== null) {
            pr_info('Mounting root filesystem...');
            namei_set_bdev(disk);

            const mount_err = await mount(disk);
            if (mount_err < 0n) {
                pr_err('Failed to mount filesystem: %d', mount_err);
            } else {
                pr_info('Root filesystem mounted');

                // Create initial directories if they don't exist
                const init_dirs = [
                    ['/bin', 0o755n],
                    ['/usr', 0o755n],
                    ['/usr/bin', 0o755n],
                    ['/etc', 0o755n],
                    ['/home', 0o755n],
                    ['/tmp', 0o777n],
                    ['/var', 0o755n],
                ];

                for (const [dir, mode] of init_dirs) {
                    const err = await do_mkdir(dir, mode);
                    // Ignore EEXIST - directory already exists from previous boot
                    if (err < 0n && err !== -EEXIST) {
                        pr_warn('Failed to create %s: %d', dir, err);
                    }
                }

                // Sync filesystem to persist initial directories
                await sync_fs();
                pr_info('Filesystem synced after initialization');

                // Install pre-compiled binaries
                pr_info('Installing pre-compiled binaries...');
                for (const binary of all_binaries) {
                    const result = await liex_write(binary.path, binary.code, binary.data, {
                        entry: binary.entry,
                    });
                    if (result.error) {
                        pr_warn('Failed to install %s: %d', binary.path, result.error);
                    } else {
                        pr_info('Installed %s (%d bytes)', binary.path, result.bytes_written);
                    }
                }
                await sync_fs();
            }
        }

        // ======================================
        // Phase 8: Boot Complete
        // ======================================
        boot_complete_mark();

        const boot_time = get_boot_time_ms();
        pr_info('Boot complete in %d ms', boot_time);

        emit(KERNEL_EVENTS.BOOT_COMPLETE, { time: boot_time });

        tty_writeln('');
        tty_writeln('\x1b[32mWelcome to LinuxJS!\x1b[0m');
        tty_writeln('Type "help" for available commands.');
        tty_writeln('');

        // ======================================
        // Phase 9: Shell Loop
        // ======================================
        await shell_loop();

    } catch (err) {
        console.error('Kernel panic:', err);
        panic(err.message);
    }
}

/**
 * Simple shell command processor
 * Now runs as a task with its own PID
 */
async function shell_loop() {
    // Create shell task (child of init)
    const shell_task = task_create('sh', 0n);
    if (shell_task >= 0n) {
        set_current(shell_task);
        enqueue_task(shell_task);
        pr_info('Shell started (PID %d)', task_get_pid(shell_task));
    }

    // Set up signal handler for Ctrl+C
    on('signal.tty', ({ sig }) => {
        if (sig === SIGINT) {
            interrupted = true;
        }
    });

    update_prompt();
    tty_focus();

    while (true) {
        interrupted = false;

        // Periodically reap zombie children (init's job)
        reap_orphaned_zombies();

        const line = await tty_readline();
        await process_command(line.trim());
        update_prompt();

        // Allow other tasks to run (cooperative scheduling)
        sched_yield();
    }
}

/**
 * Process shell command
 */
async function process_command(cmd) {
    if (!cmd) return;

    const parts = cmd.split(/\s+/);
    const command = parts[0];
    const args = parts.slice(1);

    switch (command) {
        case 'help':
            show_help();
            break;

        case 'cd':
            await cmd_cd(args[0] || '/');
            break;

        case 'pwd':
            tty_writeln(cwd);
            break;

        case 'ls':
            await cmd_ls(args[0]);
            break;

        case 'mkdir':
            if (args[0]) {
                const path = resolve_path(args[0]);
                const err = await do_mkdir(path, 0o755n);
                if (err < 0n) {
                    tty_writeln(`mkdir: cannot create directory '${args[0]}': Error ${err}`);
                }
            } else {
                tty_writeln('Usage: mkdir <directory>');
            }
            break;

        case 'touch':
            if (args[0]) {
                const path = resolve_path(args[0]);
                const err = await do_create(path, 0o644n);
                if (err < 0n) {
                    tty_writeln(`touch: cannot create '${args[0]}': Error ${err}`);
                }
            } else {
                tty_writeln('Usage: touch <file>');
            }
            break;

        case 'rm':
            if (args[0]) {
                const path = resolve_path(args[0]);
                const err = await do_unlink(path);
                if (err < 0n) {
                    tty_writeln(`rm: cannot remove '${args[0]}': Error ${err}`);
                }
            } else {
                tty_writeln('Usage: rm <file>');
            }
            break;

        case 'cat':
            if (args[0]) {
                await cmd_cat(resolve_path(args[0]));
            } else {
                tty_writeln('Usage: cat <file>');
            }
            break;

        case 'echo':
            if (args.length >= 3 && args[args.length - 2] === '>') {
                // echo text > file (overwrite)
                const text = args.slice(0, -2).join(' ');
                const file = resolve_path(args[args.length - 1]);
                await cmd_echo_to_file(text, file, false);
            } else if (args.length >= 3 && args[args.length - 2] === '>>') {
                // echo text >> file (append)
                const text = args.slice(0, -2).join(' ');
                const file = resolve_path(args[args.length - 1]);
                await cmd_echo_to_file(text, file, true);
            } else {
                tty_writeln(args.join(' '));
            }
            break;

        case 'stat':
            await cmd_stat(args[0] || '/');
            break;

        case 'df':
            cmd_df();
            break;

        case 'free':
            cmd_free();
            break;

        case 'uname':
            tty_writeln(`${KERNEL_NAME} ${get_version()} js`);
            break;

        case 'clear':
            tty_writeln('\x1b[2J\x1b[H');
            break;

        case 'sync':
            await sync_fs();
            tty_writeln('Filesystem synced');
            break;

        case 'dmesg':
            cmd_dmesg();
            break;

        case 'reboot':
            tty_writeln('Syncing filesystem...');
            await sync_fs();
            tty_writeln('Rebooting...');
            setTimeout(() => window.location.reload(), 500);
            break;

        case 'kill':
            if (args[0]) {
                const kill_pid = BigInt(args[0]);
                const result = await kill_process(kill_pid);
                if (result < 0n) {
                    tty_writeln(`kill: (${kill_pid}) - No such process`);
                } else {
                    tty_writeln(`Killed process ${kill_pid}`);
                }
            } else {
                tty_writeln('Usage: kill <pid>');
            }
            break;

        case 'programs':
            // List available programs
            const progs = list_programs();
            tty_writeln('Available programs:');
            for (const p of progs) {
                tty_writeln(`  ${p.name.padEnd(12)} - ${p.description}`);
            }
            break;

        default:
            // First, try to execute as a LiEX binary from PATH (/bin, /usr/bin)
            const exec_result = await exec_command(command, args);
            if (exec_result.executed) {
                // Binary executed successfully
                const bin_result = exec_result.result;
                if (bin_result.segfault) {
                    tty_writeln(`Segmentation fault (core dumped)`);
                    pr_err('shell: %s SEGFAULT at 0x%08x - %s',
                        command, bin_result.fault_addr, bin_result.fault_reason);
                } else {
                    pr_info('shell: %s (binary) exited with code %d, cycles=%d',
                        command, bin_result.exit_code, bin_result.cycles);
                }
            } else if (has_program(command)) {
                // Fall back to JS program
                const entry_fn = get_program_main(command);
                const env = create_program_env();

                // Spawn child process and wait for it
                const result = await exec_process(command, entry_fn, args, env);

                if (result.error) {
                    tty_writeln(`${command}: ${result.error}`);
                } else if (result.exit_code !== 0n) {
                    // Non-zero exit code (optional: show it)
                    // tty_writeln(`${command}: exited with code ${result.exit_code}`);
                }

                pr_info('shell: %s (PID %d) exited with code %d',
                    command, result.pid, result.exit_code);
            } else {
                tty_writeln(`${command}: command not found`);
                tty_writeln('Type "help" for commands, "programs" for utilities.');
            }
    }
}

function show_help() {
    const current = get_current();
    const pid = current ? task_get_pid(current) : 0n;

    const help = [
        'Built-in commands:',
        '  cd [dir]       - Change directory',
        '  pwd            - Print working directory',
        '  ls [path]      - List directory contents',
        '  mkdir <dir>    - Create directory',
        '  touch <file>   - Create empty file',
        '  rm <file>      - Remove file',
        '  cat <file>     - Display file contents',
        '  echo text > f  - Write text to file',
        '  stat [path]    - Show filesystem info',
        '  df             - Show disk usage',
        '  free           - Show memory usage',
        '  uname          - Show system info',
        '  clear          - Clear terminal',
        '  sync           - Sync filesystem',
        '  dmesg          - Show kernel messages',
        '  kill <pid>     - Kill a process',
        '  reboot         - Restart system',
        '  programs       - List available programs',
        '  help           - Show this help',
        '',
        'Binary execution: Commands in /bin and /usr/bin are auto-discovered',
        'Programs: calc, edit, grep, wc, hexdump, format, ps, lsof, liasm',
        'Shortcuts: Ctrl+C (cancel), Ctrl+L (clear), Up/Down (history)',
        '',
        `Current PID: ${pid}  Tasks: ${get_nr_tasks()}`,
    ];
    help.forEach(line => tty_writeln(line));
}

async function cmd_cd(target) {
    const path = resolve_path(target);

    // Check if path exists and is a directory
    const inode = await namei(path);
    if (inode === null) {
        tty_writeln(`cd: ${target}: No such file or directory`);
        return;
    }

    if (!S_ISDIR_inode(inode)) {
        tty_writeln(`cd: ${target}: Not a directory`);
        return;
    }

    cwd = path;
}

async function cmd_ls(path) {
    const resolved = resolve_path(path || '.');
    const entries = await do_readdir(resolved);
    if (entries.length === 0) {
        tty_writeln(`ls: cannot access '${path || '.'}': No such file or directory`);
        return;
    }

    for (const entry of entries) {
        const color = entry.type === 'dir' ? '\x1b[34m' : '\x1b[0m';
        const suffix = entry.type === 'dir' ? '/' : '';
        tty_writeln(`${color}${entry.name}${suffix}\x1b[0m`);
    }
}

async function cmd_cat(path) {
    const fd = await open(path, 0n);
    if (fd < 0n) {
        tty_writeln(`cat: ${path}: No such file or directory`);
        return;
    }

    const buf = kmalloc(4096n);
    if (buf !== 0n) {
        const bytes = await do_read(fd, buf, 4096n);
        if (bytes > 0n) {
            const text = str_to_js(buf);
            tty_writeln(text);
        }
        kfree(buf);
    }

    await do_close(fd);
}

async function cmd_echo_to_file(text, path, append = false) {
    // O_WRONLY=1, O_CREAT=0o100, O_TRUNC=0o1000, O_APPEND=0o2000
    const flags = append ? 0o2101n : 0o1101n;  // O_WRONLY | O_CREAT | (O_APPEND or O_TRUNC)
    const fd = await open(path, flags);
    if (fd < 0n) {
        tty_writeln(`echo: cannot open '${path}'`);
        return;
    }

    const buf = kmalloc(BigInt(text.length) + 2n);
    if (buf !== 0n) {
        str_from_js(buf, text + '\n');
        await do_write(fd, buf, BigInt(text.length) + 1n);
        kfree(buf);
    }

    await do_close(fd);
}

async function cmd_stat(path) {
    const info = get_super_info();
    tty_writeln(`Filesystem: ${info.name}`);
    tty_writeln(`Block size: ${info.block_size} bytes`);
    tty_writeln(`Blocks: ${info.blocks_count} total, ${info.free_blocks} free`);
    tty_writeln(`Inodes: ${info.inodes_count} total, ${info.free_inodes} free`);
    tty_writeln(`State: ${info.state === 1n ? 'clean' : 'dirty'}`);
}

function cmd_df() {
    const stat = statfs();
    const total = stat.blocks * stat.bsize / 1024n;
    const free = stat.bfree * stat.bsize / 1024n;
    const used = total - free;

    tty_writeln('Filesystem     1K-blocks    Used    Available  Use%');
    tty_writeln(`/dev/hda       ${total.toString().padStart(9)}  ${used.toString().padStart(6)}  ${free.toString().padStart(10)}  ${total > 0n ? ((used * 100n) / total) : 0}%`);
}

function cmd_free() {
    const stats = alloc_stats();
    const total_kb = stats.heap_size / 1024n;
    const used_kb = stats.total_allocated / 1024n;
    const free_kb = stats.total_free / 1024n;

    tty_writeln('              total        used        free');
    tty_writeln(`Mem:    ${total_kb.toString().padStart(10)}K ${used_kb.toString().padStart(10)}K ${free_kb.toString().padStart(10)}K`);
    tty_writeln(`Allocs: ${stats.alloc_count.toString().padStart(10)}   Frees: ${stats.free_count.toString().padStart(10)}`);
}

function cmd_dmesg() {
    const { dmesg } = require('@kernel/printk.js');
    const messages = dmesg();
    for (const msg of messages) {
        tty_writeln(`[${msg.timestamp}] ${msg.level_name}: ${msg.message}`);
    }
}

// ======================================
// Start the kernel
// ======================================
document.addEventListener('DOMContentLoaded', () => {
    kernel_main().catch(err => {
        console.error('Fatal error:', err);
        document.body.innerHTML = `<pre style="color: red; padding: 20px;">KERNEL PANIC: ${err.message}\n\n${err.stack}</pre>`;
    });
});
