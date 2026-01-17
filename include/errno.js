/**
 * LinuxJS - Error Numbers
 * Based on Linux kernel errno.h
 */

export const EPERM   = 1n;   // Operation not permitted
export const ENOENT  = 2n;   // No such file or directory
export const ESRCH   = 3n;   // No such process
export const EINTR   = 4n;   // Interrupted system call
export const EIO     = 5n;   // I/O error
export const ENXIO   = 6n;   // No such device or address
export const E2BIG   = 7n;   // Argument list too long
export const ENOEXEC = 8n;   // Exec format error
export const EBADF   = 9n;   // Bad file number
export const ECHILD  = 10n;  // No child processes
export const EAGAIN  = 11n;  // Try again
export const ENOMEM  = 12n;  // Out of memory
export const EACCES  = 13n;  // Permission denied
export const EFAULT  = 14n;  // Bad address
export const ENOTBLK = 15n;  // Block device required
export const EBUSY   = 16n;  // Device or resource busy
export const EEXIST  = 17n;  // File exists
export const EXDEV   = 18n;  // Cross-device link
export const ENODEV  = 19n;  // No such device
export const ENOTDIR = 20n;  // Not a directory
export const EISDIR  = 21n;  // Is a directory
export const EINVAL  = 22n;  // Invalid argument
export const ENFILE  = 23n;  // File table overflow
export const EMFILE  = 24n;  // Too many open files
export const ENOTTY  = 25n;  // Not a typewriter
export const ETXTBSY = 26n;  // Text file busy
export const EFBIG   = 27n;  // File too large
export const ENOSPC  = 28n;  // No space left on device
export const ESPIPE  = 29n;  // Illegal seek
export const EROFS   = 30n;  // Read-only file system
export const EMLINK  = 31n;  // Too many links
export const EPIPE   = 32n;  // Broken pipe
export const EDOM    = 33n;  // Math argument out of domain
export const ERANGE  = 34n;  // Math result not representable
export const EDEADLK = 35n;  // Resource deadlock would occur
export const ENAMETOOLONG = 36n;  // File name too long
export const ENOLCK  = 37n;  // No record locks available
export const ENOSYS  = 38n;  // Function not implemented
export const ENOTEMPTY = 39n;  // Directory not empty
export const ELOOP   = 40n;  // Too many symbolic links
export const ENOMSG  = 42n;  // No message of desired type
export const EIDRM   = 43n;  // Identifier removed
export const ENODATA = 61n;  // No data available
export const ETIME   = 62n;  // Timer expired
export const ENOSR   = 63n;  // Out of streams resources
export const ENOLINK = 67n;  // Link has been severed
export const EPROTO  = 71n;  // Protocol error
export const EBADMSG = 74n;  // Not a data message
export const EOVERFLOW = 75n;  // Value too large for data type
export const EILSEQ  = 84n;  // Illegal byte sequence
export const ENOTSOCK = 88n;  // Socket operation on non-socket
export const EMSGSIZE = 90n;  // Message too long
export const ENOTSUP = 95n;  // Operation not supported

// Error name lookup (for debugging)
export const errno_names = {
    [EPERM]: 'EPERM',
    [ENOENT]: 'ENOENT',
    [ESRCH]: 'ESRCH',
    [EINTR]: 'EINTR',
    [EIO]: 'EIO',
    [ENXIO]: 'ENXIO',
    [E2BIG]: 'E2BIG',
    [ENOEXEC]: 'ENOEXEC',
    [EBADF]: 'EBADF',
    [ECHILD]: 'ECHILD',
    [EAGAIN]: 'EAGAIN',
    [ENOMEM]: 'ENOMEM',
    [EACCES]: 'EACCES',
    [EFAULT]: 'EFAULT',
    [ENOTBLK]: 'ENOTBLK',
    [EBUSY]: 'EBUSY',
    [EEXIST]: 'EEXIST',
    [EXDEV]: 'EXDEV',
    [ENODEV]: 'ENODEV',
    [ENOTDIR]: 'ENOTDIR',
    [EISDIR]: 'EISDIR',
    [EINVAL]: 'EINVAL',
    [ENFILE]: 'ENFILE',
    [EMFILE]: 'EMFILE',
    [ENOTTY]: 'ENOTTY',
    [ETXTBSY]: 'ETXTBSY',
    [EFBIG]: 'EFBIG',
    [ENOSPC]: 'ENOSPC',
    [ESPIPE]: 'ESPIPE',
    [EROFS]: 'EROFS',
    [EMLINK]: 'EMLINK',
    [EPIPE]: 'EPIPE',
    [EDOM]: 'EDOM',
    [ERANGE]: 'ERANGE',
    [EDEADLK]: 'EDEADLK',
    [ENAMETOOLONG]: 'ENAMETOOLONG',
    [ENOLCK]: 'ENOLCK',
    [ENOSYS]: 'ENOSYS',
    [ENOTEMPTY]: 'ENOTEMPTY',
    [ELOOP]: 'ELOOP',
    [ENOMEM]: 'ENOMEM',
    [ENODATA]: 'ENODATA',
    [ETIME]: 'ETIME',
    [EOVERFLOW]: 'EOVERFLOW'
};

// Get error name
export function strerror(errno) {
    return errno_names[errno] || 'EUNKNOWN';
}
