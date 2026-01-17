/**
 * LinuxJS - Global Constants
 */

// Memory sizes
export const KB = 1024n;
export const MB = 1024n * KB;
export const GB = 1024n * MB;

// RAM Configuration (64MB flat memory)
export const RAM_SIZE = 64n * MB;

// Memory layout (flat model)
export const KERNEL_START   = 0x00000000n;
export const KERNEL_SIZE    = 1n * MB;
export const HEAP_START     = 0x00100000n;  // 1MB
export const HEAP_SIZE      = 15n * MB;     // 15MB for heap
export const BUFFER_START   = 0x01000000n;  // 16MB
export const BUFFER_SIZE    = 16n * MB;     // 16MB for buffer cache
export const USER_START     = 0x02000000n;  // 32MB
export const USER_SIZE      = 32n * MB;     // 32MB for user space
export const RAM_END        = 0x04000000n;  // 64MB

// Block device constants
export const BLOCK_SIZE     = 4096n;        // 4KB blocks
export const BLOCK_SHIFT    = 12n;          // log2(4096)
export const SECTOR_SIZE    = 512n;
export const SECTOR_SHIFT   = 9n;

// Filesystem constants
export const NAME_MAX       = 255n;         // Max filename length
export const PATH_MAX       = 4096n;        // Max path length
export const ROOT_INO       = 1n;           // Root inode number

// Disk layout - where things are stored on disk
// Block 0:       Superblock
// Block 1:       Block bitmap (tracks 32768 blocks = 128MB)
// Block 2:       Inode bitmap (tracks 4096 inodes)
// Blocks 3-66:   Inode table (64 blocks = 4096 inodes, 64 bytes each)
// Blocks 67+:    Data blocks
export const SUPERBLOCK_BLOCK   = 0n;
export const BLOCK_BITMAP_BLOCK = 1n;
export const INODE_BITMAP_BLOCK = 2n;
export const INODE_TABLE_START  = 3n;
export const INODE_TABLE_BLOCKS = 64n;      // 64 blocks for inode table
export const DATA_BLOCK_START   = 67n;      // First data block

// Inode configuration
export const INODES_PER_BLOCK   = 64n;      // 4096 / 64 = 64 inodes per block
export const MAX_INODES         = 4096n;    // Total inodes (64 blocks * 64)
export const INODE_SIZE_DISK    = 64n;      // On-disk inode size (smaller than in-memory)

// Bitmap configuration
export const BITS_PER_BLOCK     = BLOCK_SIZE * 8n;  // 32768 bits per block

// File types (mode_t upper bits)
export const S_IFMT   = 0o170000n;   // Mask for file type
export const S_IFSOCK = 0o140000n;   // Socket
export const S_IFLNK  = 0o120000n;   // Symbolic link
export const S_IFREG  = 0o100000n;   // Regular file
export const S_IFBLK  = 0o060000n;   // Block device
export const S_IFDIR  = 0o040000n;   // Directory
export const S_IFCHR  = 0o020000n;   // Character device
export const S_IFIFO  = 0o010000n;   // FIFO

// File permissions
export const S_ISUID  = 0o4000n;    // Set UID
export const S_ISGID  = 0o2000n;    // Set GID
export const S_ISVTX  = 0o1000n;    // Sticky bit
export const S_IRWXU  = 0o0700n;    // Owner RWX
export const S_IRUSR  = 0o0400n;    // Owner read
export const S_IWUSR  = 0o0200n;    // Owner write
export const S_IXUSR  = 0o0100n;    // Owner execute
export const S_IRWXG  = 0o0070n;    // Group RWX
export const S_IRGRP  = 0o0040n;    // Group read
export const S_IWGRP  = 0o0020n;    // Group write
export const S_IXGRP  = 0o0010n;    // Group execute
export const S_IRWXO  = 0o0007n;    // Others RWX
export const S_IROTH  = 0o0004n;    // Others read
export const S_IWOTH  = 0o0002n;    // Others write
export const S_IXOTH  = 0o0001n;    // Others execute

// File type check macros (as functions)
export function S_ISREG(m)  { return (m & S_IFMT) === S_IFREG; }
export function S_ISDIR(m)  { return (m & S_IFMT) === S_IFDIR; }
export function S_ISCHR(m)  { return (m & S_IFMT) === S_IFCHR; }
export function S_ISBLK(m)  { return (m & S_IFMT) === S_IFBLK; }
export function S_ISFIFO(m) { return (m & S_IFMT) === S_IFIFO; }
export function S_ISLNK(m)  { return (m & S_IFMT) === S_IFLNK; }
export function S_ISSOCK(m) { return (m & S_IFMT) === S_IFSOCK; }

// Open flags
export const O_RDONLY   = 0n;
export const O_WRONLY   = 1n;
export const O_RDWR     = 2n;
export const O_CREAT    = 0o100n;
export const O_EXCL     = 0o200n;
export const O_TRUNC    = 0o1000n;
export const O_APPEND   = 0o2000n;

// Seek flags
export const SEEK_SET   = 0n;
export const SEEK_CUR   = 1n;
export const SEEK_END   = 2n;

// Signals
export const SIGHUP     = 1n;
export const SIGINT     = 2n;
export const SIGQUIT    = 3n;
export const SIGILL     = 4n;
export const SIGTRAP    = 5n;
export const SIGABRT    = 6n;
export const SIGBUS     = 7n;
export const SIGFPE     = 8n;
export const SIGKILL    = 9n;
export const SIGUSR1    = 10n;
export const SIGSEGV    = 11n;
export const SIGUSR2    = 12n;
export const SIGPIPE    = 13n;
export const SIGALRM    = 14n;
export const SIGTERM    = 15n;
export const SIGCHLD    = 17n;
export const SIGCONT    = 18n;
export const SIGSTOP    = 19n;
export const SIGTSTP    = 20n;

// Kernel version
export const KERNEL_VERSION_MAJOR = 0n;
export const KERNEL_VERSION_MINOR = 0n;
export const KERNEL_VERSION_PATCH = 1n;
export const KERNEL_NAME = 'LinuxJS';

// Process constants
export const MAX_TASKS      = 256n;           // Maximum number of processes
export const MAX_FD         = 64n;            // Max file descriptors per process
export const INIT_PID       = 1n;             // Init process PID
export const KERNEL_PID     = 0n;             // Kernel "process" PID

// Task states
export const TASK_RUNNING         = 0n;       // Currently running or ready to run
export const TASK_INTERRUPTIBLE   = 1n;       // Sleeping, can be woken by signals
export const TASK_UNINTERRUPTIBLE = 2n;       // Sleeping, cannot be interrupted
export const TASK_ZOMBIE          = 3n;       // Terminated, waiting for parent
export const TASK_STOPPED         = 4n;       // Stopped by signal
export const TASK_DEAD            = 5n;       // Being removed

// Task flags
export const TF_KTHREAD     = 1n << 0n;       // Kernel thread (not user process)
export const TF_IDLE        = 1n << 1n;       // Idle task
export const TF_EXITING     = 1n << 2n;       // Task is exiting

// Scheduler constants
export const SCHED_NORMAL   = 0n;             // Normal scheduling policy
export const SCHED_RR       = 1n;             // Round-robin
export const SCHED_FIFO     = 2n;             // First-in-first-out

// Default time slice in milliseconds
export const DEFAULT_TIMESLICE = 100n;        // 100ms per task
