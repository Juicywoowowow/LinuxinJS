# LinuxJS

```
  _     _                    _ ____
 | |   (_)_ __  _   ___  __ | / ___|
 | |   | | '_ \| | | \ \/ / | \___ \
 | |___| | | | | |_| |>  < _| |___) |
 |_____|_|_| |_|\__,_/_/\_(_)_|____/
```

**Linux Kernel Emulation in JavaScript**

A functional Linux kernel emulator running entirely in the browser. LinuxJS implements core kernel subsystems including virtual memory, process scheduling, a block device layer, and a Unix-like filesystem.

## Features

- **Virtual Memory Management** - Page allocation, virtual address translation, process memory isolation
- **Process Scheduler** - Preemptive multitasking with task queues
- **Block Device Layer** - Abstracted storage with IndexedDB backend for persistence
- **Buffer Cache** - LRU caching for disk blocks
- **Unix Filesystem** - Inodes, directories, file operations, path resolution
- **LiEX Binary Format** - Native executable format with code/data segments
- **LiASM Assembly** - Custom assembly language with syscall support
- **TTY Driver** - Terminal emulation with xterm.js integration

## Quick Start

```bash
# Install dependencies
npm install

# Build the project
npm run build

# Open index.html in a browser
```

## Architecture

```
LinuxJS/
├── kernel/          # Core kernel (scheduler, tasks, VM, syscalls)
│   └── asm/         # Virtual machine and assembler
├── mm/              # Memory management (pages, virtual memory, allocation)
├── fs/              # Filesystem (VFS, inodes, file operations)
├── block/           # Block device layer and buffer cache
├── drivers/         # Device drivers (TTY, storage)
├── include/         # Shared constants and types
├── lib/             # Utilities and built-in programs
├── init/            # Boot sequence and pre-compiled binaries
└── dist/            # Webpack build output
```

## Built-in Commands

| Command | Description |
|---------|-------------|
| `ls` | List directory contents |
| `cd` | Change directory |
| `cat` | Display file contents |
| `touch` | Create empty file |
| `mkdir` | Create directory |
| `rm` | Remove file |
| `echo` | Print text |
| `hello` | Hello World example program |

## Programs

| Program | Description |
|---------|-------------|
| `calc` | Mathematical expression evaluator |
| `hexdump` | Display file contents in hex |
| `edit` | Simple line editor |
| `grep` | Search for patterns in files |
| `wc` | Count lines, words, and characters |
| `ps` | List running processes |
| `liasm` | LiASM assembler |

## LiASM Example

```asm
; Hello World in LiASM
section .data
msg:    db "Hello from LiASM!", 10, 0

section .text
_start:
    movi r0, 1          ; SYS_write
    movi r1, 1          ; stdout
    movi r2, msg        ; buffer
    movi r3, 18         ; length
    syscall

    movi r0, 60         ; SYS_exit
    movi r1, 0          ; exit code
    syscall
```

## System Calls

| Number | Name | Arguments |
|--------|------|-----------|
| 0 | read | fd, buf, count |
| 1 | write | fd, buf, count |
| 2 | open | path, flags |
| 3 | close | fd |
| 60 | exit | code |

## License

MIT

---

*Made in [Claude Code](https://claude.ai/claude-code)*
