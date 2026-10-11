import { app } from 'electron';
import { execSync } from 'child_process';

/**
 * Returns true if the current process is running with Windows Administrator privileges.
 */
export function isElevated(): boolean {
  if (process.platform !== 'win32') return true;
  try {
    execSync('net session', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Relaunches Game Hub with elevated (Administrator) rights through Windows UAC.
 * Returns true if the elevated process was successfully requested, false if declined.
 */
export function relaunchElevated(): boolean {
  if (process.platform !== 'win32') return false;
  if (isElevated()) return true;

  try {
    const isPackaged = app.isPackaged;
    const exe = isPackaged ? process.execPath : process.argv[0];
    const rawArgs = isPackaged
      ? process.argv.slice(1)
      : [process.argv[1] || '.', ...process.argv.slice(2)];

    // Filter control flags to prevent loops
    const cleanArgs = rawArgs.filter((a) => a !== '--elevated' && a !== '--no-admin');
    cleanArgs.push('--elevated');
    const argList = cleanArgs.map((a) => `"${a}"`).join(' ');

    const psCommand = `Start-Process -FilePath "${exe}" ${argList ? `-ArgumentList '${argList}'` : ''} -Verb RunAs`;
    execSync(`powershell -NoProfile -Command "${psCommand}"`, { stdio: 'ignore' });
    app.exit(0);
    return true;
  } catch (err) {
    console.warn('[Elevation] UAC prompt was cancelled or failed:', err);
    return false;
  }
}

/**
 * Checks elevation at application startup and requests UAC elevation once,
 * identical to System-Monitor's elevation.py.
 */
export function ensureElevationStartup(): void {
  if (process.platform !== 'win32') return;

  const raw = process.argv;
  const noAdmin = raw.includes('--no-admin');
  const wasElevated = raw.includes('--elevated');

  if (!noAdmin && !wasElevated && !isElevated()) {
    console.log('[Elevation] Requesting Administrator rights via UAC for ring-0 sensors and ETW FPS...');
    const success = relaunchElevated();
    if (success) {
      process.exit(0);
    }
  }
}
