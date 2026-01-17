# LinuxJS Development Roadmap

A four-phase plan to transform LinuxJS from a monolithic shell into a true operating system with process isolation, virtual memory, and executable binaries.

---

## Phase 1: The Process Lifecycle (task_struct) ← CURRENT

**Goal:** Move from a shell's switch statement to a proper task manager.

### Components

1. **Define `task_struct`** - Raw memory structure for a process:
   - `pid` - Process ID
   - `state` - Running, Sleeping, Zombie
   - `cwd_inode` - Pointer to process's current working directory
   - `file_descriptors` - Pointer to process's private FD table

2. **The Scheduler** - Simple Round-Robin scheduler that picks which task gets CPU time

3. **Process States:**
   - `TASK_RUNNING` - Currently executing or ready to run
   - `TASK_INTERRUPTIBLE` - Sleeping, can be woken by signals
   - `TASK_UNINTERRUPTIBLE` - Sleeping, cannot be interrupted
   - `TASK_ZOMBIE` - Terminated, waiting for parent to collect exit status
   - `TASK_STOPPED` - Stopped by signal

### Files to Create
- `kernel/task.js` - task_struct definition and management
- `kernel/sched.js` - Round-Robin scheduler
- `kernel/fork.js` - Process creation (fork/exec)
- `kernel/exit.js` - Process termination
- `lib/programs/ps.js` - Process listing program

---

## Phase 2: Virtual Memory & Address Spaces

**Goal:** Isolate programs so they can't corrupt each other or the kernel.

### Components

1. **Memory Paging** - Divide 64MB SharedArrayBuffer into 4KB pages

2. **Page Table** - Map virtual addresses (process sees 0x0000) to physical addresses (actual 0x01A0)

3. **Segmentation Faults** - If a process accesses memory outside its pages, kill that process (not the whole system)

### Files to Create
- `mm/paging.js` - Page allocation and management
- `mm/vm.js` - Virtual memory mapping
- `mm/fault.js` - Page fault handler

---

## Phase 3: The System Call Interface (The "Air Lock")

**Goal:** Stop calling kernel functions directly. Create a proper user/kernel boundary.

### Components

1. **Syscall Gateway** - Programs put syscall number in a register and trigger a "trap"

2. **Syscall Handler** - Kernel listens for traps, verifies permissions, performs operation, returns result

3. **Syscall Table** - Numbered system calls:
   - `SYS_read` (0)
   - `SYS_write` (1)
   - `SYS_open` (2)
   - `SYS_close` (3)
   - `SYS_fork` (4)
   - `SYS_exec` (5)
   - `SYS_exit` (6)
   - etc.

### Files to Create
- `kernel/syscall.js` - Syscall dispatcher
- `kernel/syscall_table.js` - Syscall number definitions
- `arch/js/trap.js` - Trap handling

---

## Phase 3.5: Filesystem Integration (The Bridge)

**Goal:** Connect LiASM bytecode to the real filesystem. Binaries are stored on disk and loaded by the kernel.

### Binary Format: LiEX (LinuxJS Executable)

```
┌────────────────────────────────────────────────────────────┐
│ HEADER (64 bytes)                                          │
├────────────────────────────────────────────────────────────┤
│ Magic:        4 bytes   "LiEX"                             │
│ Version:      2 bytes   Format version (major.minor)       │
│ Min Kernel:   2 bytes   Minimum LinuxJS version required   │
│ Flags:        4 bytes   Executable flags                   │
│ Entry Point:  8 bytes   Virtual address of _start          │
│ Code Offset:  4 bytes   Offset to code segment             │
│ Code Size:    4 bytes   Size of code segment               │
│ Data Offset:  4 bytes   Offset to data segment             │
│ Data Size:    4 bytes   Size of data segment               │
│ Stub Offset:  4 bytes   Offset to compatibility stub       │
│ Stub Size:    4 bytes   Size of stub message               │
│ Reserved:     20 bytes  Future use                         │
├────────────────────────────────────────────────────────────┤
│ STUB (variable)                                            │
│ "This program requires LinuxJS 0.2 or later.\n"            │
├────────────────────────────────────────────────────────────┤
│ CODE SEGMENT                                               │
│ [Raw LiASM bytecode]                                       │
├────────────────────────────────────────────────────────────┤
│ DATA SEGMENT                                               │
│ [Initialized data: strings, constants]                     │
└────────────────────────────────────────────────────────────┘
```

### Directory Structure

```
/bin/           - System utilities (kernel uses internally)
  init          - First process, spawns shell
  sh            - The shell (once self-hosted)

/usr/bin/       - User programs
  hello         - User's compiled programs
  calc          - Calculator
  edit          - Text editor
```

### Components

1. **LiEX Writer** (`fs/liex.js`)
   - Takes compiled bytecode + data
   - Writes LiEX format to filesystem
   - `liex_write(path, code, data, options)`

2. **LiEX Loader** (`fs/exec.js`)
   - Reads LiEX file from disk
   - Validates magic, checks version compatibility
   - Shows stub message if incompatible
   - Maps code/data into process virtual memory
   - Returns entry point

3. **execve() Syscall** (update `kernel/asm/syscall.js`)
   - `execve("/usr/bin/hello", argv, envp)`
   - Loads binary via LiEX loader
   - Replaces current process memory
   - Jumps to entry point

4. **Compiler Command** (`/usr/bin/liasm` - eventually self-hosted)
   - `liasm hello.asm -o /usr/bin/hello`
   - Compiles source → LiEX binary on disk
   - Bootstrap: First version is JS, later rewritten in LiASM

5. **Shell PATH Resolution**
   - Command "hello" → tries `/bin/hello`, then `/usr/bin/hello`
   - If found: fork() + execve()
   - If not found: "command not found"

### Files to Create
- `fs/liex.js` - LiEX format read/write
- `fs/exec.js` - Binary loader + execve implementation
- `include/liex.js` - LiEX constants and structures

### The Bootstrap Problem

```
┌─────────────────────────────────────────────────────────────┐
│ Stage 1: "The Incubator"                                    │
│   - liasm compiler exists as JavaScript (lib/programs/)     │
│   - Can compile LiASM source → LiEX binaries                │
│   - Write binaries to /usr/bin/                             │
│                                                              │
│ Stage 2: "The Leap"                                         │
│   - Write liasm compiler IN LiASM                           │
│   - Compile it using Stage 1 compiler                       │
│   - Now /usr/bin/liasm is a native binary                   │
│                                                              │
│ Stage 3: "Self-Sustaining"                                  │
│   - Delete lib/programs/liasm.js                            │
│   - All compilation done by native /usr/bin/liasm           │
│   - The system compiles itself                              │
└─────────────────────────────────────────────────────────────┘
```

---

## Phase 4: Executable Binaries (Full Implementation)

**Goal:** All programs are LiEX binaries. Shell loads from disk.

### Components

1. **Binary Storage** - All programs in `/bin/` and `/usr/bin/`

2. **Native Shell** - `/bin/sh` is a LiEX binary
   - Reads input via read() syscall
   - Parses commands
   - fork() + execve() to run programs
   - Written entirely in LiASM

3. **Core Utilities** - Native implementations
   - `ls`, `cat`, `echo`, `mkdir`, `rm` as LiEX binaries
   - Each uses only syscalls, no JavaScript

4. **True Independence** - Delete `/bin/sh` = no shell

## Phase 5: Executable Binaries & The Great Purge
Goal: Sever the umbilical cord to the JavaScript environment. Delete the lib/programs folder and force the system to run on raw, disk-based binaries.

1. **The Deletion of lib/programs**
The current lib/programs folder is a "cheat." These are just high-level JS functions masquerading as commands. In Phase 4, this folder is permanently deleted.

The Implication: If a program wants to exist, it must be stored as a raw data blob on the virtual disk (e.g., /bin/ls).

The Rule: No program is allowed to use console.log, Math, or native JS string methods. They must use Syscalls for everything.

2. **Binary Loading (exec)**
We implement a real fs/exec.js loader. When you type a command, the kernel:

Reads the raw bytes from the disk.

Parses a custom ELF-lite header (Magic numbers, entry point).

Maps those bytes into a fresh Virtual Address Space created in Phase 2.

Jumps the "instruction pointer" to the start of the code.

3. Total Architectural Autonomy
This is the "Point of No Return."

Self-Dependency: The Shell (/bin/sh) is moved from a JS function to a binary file.

## The Ultimate Test: If you rm /bin/sh from within LinuxJS, you lose your interface. 
The kernel continues to breathe, schedule tasks, and manage memory in the background, but it has no way to talk to you—proving the kernel is a self-contained machine that no longer relies on the "prototype" shortcuts of the browser.
---

## Current Status

| Phase | Status | Progress |
|-------|--------|----------|
| Phase 1: Process Lifecycle | ✅ Complete | 100% |
| Phase 2: Virtual Memory | ✅ Complete | 100% |
| Phase 3: System Calls | ✅ Complete | 100% |
| Phase 3.5: Filesystem Integration | ✅ Complete | 100% |
| Phase 4: Native Binaries | ⏳ In Progress | 10% |
| Phase 5: The Great Purge | ⏳ Planned | 0% |

### Phase 1 Completed Components

**Core Process Infrastructure:**
- ✅ `kernel/task.js` - task_struct with 128-byte structure (pid, ppid, state, flags, fd_table, cwd, etc.)
- ✅ `kernel/sched.js` - Round-Robin scheduler with priority support
- ✅ `kernel/fork.js` - Process creation (fork, clone, kernel_thread)
- ✅ `kernel/exit.js` - Process termination, zombie handling, wait()
- ✅ `kernel/process.js` - Unified process execution (spawn, run, wait)

**Per-Process Resources:**
- ✅ `fs/file.js` - Process-aware file descriptors (two-level FD system)
  - Per-process FD tables map fd numbers -> file object IDs
  - Global file table holds actual file objects (shared via fork)
  - copy_fd_table() for fork inheritance
  - close_all_fds() for process cleanup

**Process Behavior:**
- ✅ Programs run as child processes (fork+exec+wait)
- ✅ Each process has isolated FD table
- ✅ Each process has its own cwd_ino
- ✅ Zombies properly created and reaped
- ✅ Init (PID 1) reaps orphaned zombies

**Programs & Commands:**
- ✅ `ps` - List processes with names, PIDs, state, CPU time
- ✅ `lsof` - List open files per process
- ✅ `kill <pid>` - Kill a process

### Phase 2 Components (In Progress)

**Physical Memory:**
- ✅ `mm/pfalloc.js` - Physical frame allocator
  - 8192 physical page frames (32MB user space / 4KB)
  - Bitmap-based allocation
  - alloc_frame(), free_frame() API

**Virtual Memory:**
- ✅ `mm/vmem.js` - Virtual memory manager
  - Per-process address spaces (4GB virtual per process)
  - Page tables (virtual page → physical frame mapping)
  - Virtual Memory Areas (VMAs) for heap, stack, code regions
  - vm_translate() - virtual to physical address translation
  - vm_read/vm_write - memory access through translation
  - vm_brk() - heap expansion (sbrk/brk)
  - vm_page_fault() - page fault handling

**Integration:**
- ✅ Process creation allocates mm_struct
- ✅ Process exit destroys mm and frees physical pages
- ✅ `vmem` program to inspect virtual memory

**Completed for Phase 2:**
- ✅ Program memory access routed through virtual memory
- ✅ Enforce VMA permissions (segfaults on bad access)
- ⏳ Copy-on-write for fork() (deferred - not critical)

### Phase 3 Components (Complete)

**LiASM Assembly System (`kernel/asm/`):**
- ✅ `kernel/asm/syscall.js` - Syscall table with 20 real kernel bindings
  - File I/O: read, write, open, close, lseek
  - Process: getpid, getppid, fork, execve, exit, wait4, kill
  - Memory: brk
  - Directory: getcwd, chdir, mkdir, rmdir, unlink, getdents
  - System: uname, gettimeofday

- ✅ `kernel/asm/vm.js` - Virtual Machine
  - 32 registers (r0-r31)
  - Special registers: PC (r30), SP (r29), BP (r28), FLAGS (r31)
  - Instruction fetch/decode/execute loop
  - Memory access through virtual memory translation
  - Syscall instruction traps to kernel

- ✅ `kernel/asm/lexer.js` - LiASM Tokenizer
  - Registers, numbers, strings, labels
  - Comments, directives, memory operands

- ✅ `kernel/asm/parser.js` - LiASM Parser
  - Builds AST from tokens
  - Sections (.text, .data)
  - Instructions and data directives

- ✅ `kernel/asm/compiler.js` - Two-pass Assembler
  - Pass 1: Collect labels, calculate addresses
  - Pass 2: Emit bytecode, resolve relocations
  - Supports 40+ instructions (mov, add, jmp, syscall, etc.)

**Test Program:**
- ✅ `liasm` command - Test LiASM system
  - `liasm demo` - Hello World demo
  - `liasm math` - Arithmetic test
  - `liasm syscalls` - List syscalls

**Completed for Phase 3:**
- ✅ Write syscall outputs to terminal (TTY integration)
- ✅ All LOAD/STORE instruction implementations (8/16/32/64-bit)
- ✅ Memory protection with SEGFAULT on violations
- ✅ Security tests (`liasm break-null`, `break-wild`, etc.)
- ⏳ fork() in VM context (deferred to Phase 4)

### Phase 3.5 Completed Components

**LiEX Binary Format (`include/liex.js`):**
- ✅ Magic number "LiEX" (0x5845694C little-endian)
- ✅ 64-byte header with version, flags, entry point, segment offsets
- ✅ Compatibility stub for kernel version checking
- ✅ Code and data segment layout

**LiEX File Operations (`fs/liex.js`):**
- ✅ `liex_write()` - Write bytecode + data to LiEX format on disk
- ✅ `liex_read()` - Read and parse LiEX file, extract header/code/data
- ✅ `liex_check()` - Quick validity check (magic number only)
- ✅ `liex_info()` - Get file info without loading full binary

**Binary Execution (`fs/exec.js`):**
- ✅ `do_execve()` - Load LiEX binary, set up VM memory, execute
- ✅ `exec_command()` - Search PATH (/bin, /usr/bin) and execute
- ✅ Kernel version compatibility checking with stub message
- ✅ Code/data segment loading into virtual memory

**Compiler Integration (`lib/programs/liasm.js`):**
- ✅ `-o <path>` flag to compile to LiEX file on disk
- ✅ `liasm run <path>` to execute LiEX binary
- ✅ Source file reading from filesystem

**Shell PATH Resolution (`init/main.js`):**
- ✅ Commands auto-discovered from /bin and /usr/bin
- ✅ LiEX binaries executed before JS program fallback
- ✅ /usr and /usr/bin directories created on boot

---

## Architecture After All Phases

```
┌─────────────────────────────────────────────────────────────┐
│                      User Space                              │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐    │
│  │  /bin/sh │  │  /bin/ls │  │ /bin/cat │  │   ...    │    │
│  └────┬─────┘  └────┬─────┘  └────┬─────┘  └────┬─────┘    │
│       │             │             │             │           │
│       └─────────────┴─────────────┴─────────────┘           │
│                          │                                   │
│                    ┌─────▼─────┐                            │
│                    │  syscall  │  ← Trap/Software Interrupt │
│                    └─────┬─────┘                            │
├──────────────────────────┼──────────────────────────────────┤
│                      Kernel Space                            │
│                    ┌─────▼─────┐                            │
│                    │  Syscall  │                            │
│                    │  Handler  │                            │
│                    └─────┬─────┘                            │
│       ┌─────────────────┼─────────────────┐                │
│       ▼                 ▼                 ▼                │
│  ┌─────────┐      ┌─────────┐      ┌─────────┐            │
│  │Scheduler│      │   VFS   │      │   MM    │            │
│  └────┬────┘      └────┬────┘      └────┬────┘            │
│       │                │                │                  │
│       ▼                ▼                ▼                  │
│  ┌─────────┐      ┌─────────┐      ┌─────────┐            │
│  │  Tasks  │      │  Disk   │      │  Pages  │            │
│  └─────────┘      └─────────┘      └─────────┘            │
└─────────────────────────────────────────────────────────────┘
```
