/**
 * LinuxJS - Format Program
 * Wipes and reinitializes the filesystem
 */

export const name = 'format';
export const description = 'Format the filesystem (DESTRUCTIVE!)';
export const usage = 'format [--yes]';

/**
 * Main entry point
 */
export async function main(args, env) {
    const { writeln, readln, kernel } = env;

    writeln('');
    writeln('\x1b[31m  WARNING: This will DESTROY all data on the filesystem!\x1b[0m');
    writeln('');

    // Check for --yes flag
    const skipConfirm = args.includes('--yes') || args.includes('-y');

    if (!skipConfirm) {
        const confirm1 = await readln('Type "yes" to confirm: ');
        if (confirm1.trim().toLowerCase() !== 'yes') {
            writeln('Format cancelled.');
            return 1;
        }

        const confirm2 = await readln('Are you REALLY sure? Type "FORMAT" to proceed: ');
        if (confirm2.trim() !== 'FORMAT') {
            writeln('Format cancelled.');
            return 1;
        }
    }

    writeln('');
    writeln('Formatting filesystem...');

    try {
        // Unmount current filesystem
        writeln('  Unmounting filesystem...');
        await kernel.umount();

        // Clear IndexedDB
        writeln('  Clearing disk...');
        await kernel.clearDisk();

        // Remount (will create new filesystem)
        writeln('  Creating new filesystem...');
        await kernel.mount();

        // Create default directories
        writeln('  Creating default directories...');
        await kernel.mkdir('/bin');
        await kernel.mkdir('/etc');
        await kernel.mkdir('/home');
        await kernel.mkdir('/tmp');
        await kernel.mkdir('/var');

        writeln('');
        writeln('\x1b[32mFilesystem formatted successfully!\x1b[0m');
        writeln('');
        writeln('You may want to run "reboot" to ensure a clean state.');

        return 0;
    } catch (err) {
        writeln(`\x1b[31mFormat failed: ${err.message}\x1b[0m`);
        writeln('The system may be in an inconsistent state.');
        writeln('Try running "reboot" to recover.');
        return 1;
    }
}
