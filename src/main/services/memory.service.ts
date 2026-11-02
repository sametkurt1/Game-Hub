import { execFile } from 'child_process';
import { BrowserWindow } from 'electron';
import { AppSettings } from '../../types/game';
import { logger } from '../logger';

export class MemoryService {
  private isCleaning = false;

  /**
   * Trims working set memory of Game Hub processes (Main, Renderer, GPU).
   * In Windows, this flushes cached memory to standby/system pool,
   * reducing idle RAM consumption.
   */
  public async trimWorkingSet(): Promise<{ success: boolean; message: string }> {
    if (process.platform !== 'win32') {
      return { success: false, message: 'RAM optimizasyonu yalnızca Windows sistemlerde desteklenir.' };
    }

    try {
      if (typeof global.gc === 'function') {
        global.gc();
      }
    } catch {
      // ignore
    }

    // Note: Do NOT use $pid as a loop variable because $PID is a read-only automatic variable in PowerShell!
    const script = `
$code = @'
using System;
using System.Runtime.InteropServices;
public class Win32MemOptimizer {
    [DllImport("psapi.dll")]
    public static extern bool EmptyWorkingSet(IntPtr hProcess);
}
'@
Add-Type -TypeDefinition $code -Language CSharp -ErrorAction SilentlyContinue

$hubPids = @()
$procNames = @('Game Hub', 'Game Hub.exe', 'electron', 'electron.exe')
foreach ($pName in $procNames) {
    $found = Get-Process -Name $pName -ErrorAction SilentlyContinue
    if ($found) {
        $hubPids += $found.Id
    }
}
$hubPids += $PID

$uniquePids = $hubPids | Select-Object -Unique
foreach ($targetPid in $uniquePids) {
    try {
        $proc = [System.Diagnostics.Process]::GetProcessById($targetPid)
        if ($proc -and -not $proc.HasExited) {
            [Win32MemOptimizer]::EmptyWorkingSet($proc.Handle) | Out-Null
        }
    } catch {}
}
`;

    return new Promise((resolve) => {
      const encoded = Buffer.from(script, 'utf16le').toString('base64');
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
        { windowsHide: true },
        (error) => {
          if (error) {
            logger.warn('Memory trim warning:', error.message);
            resolve({ success: false, message: 'Game Hub bellek optimizasyonu tamamlanamadı.' });
          } else {
            resolve({ success: true, message: 'Game Hub bellek kullanımı optimize edildi.' });
          }
        }
      );
    });
  }

  /**
   * Complete RAM Cleaner:
   * Purges Windows Standby list and flushes working sets of background apps.
   * Excludes running games so in-game performance is not degraded.
   */
  public async cleanRamComplete(excludePids: number[] = []): Promise<{ success: boolean; freedBytes: number; message: string }> {
    if (process.platform !== 'win32') {
      return { success: false, freedBytes: 0, message: 'RAM temizleme yalnızca Windows sistemlerde desteklenir.' };
    }

    if (this.isCleaning) {
      return { success: false, freedBytes: 0, message: 'Temizleme işlemi zaten devam ediyor.' };
    }

    this.isCleaning = true;

    try {
      if (typeof global.gc === 'function') {
        global.gc();
      }
    } catch {
      // ignore
    }

    const excludeList = excludePids.filter(p => p > 0).join(',');

    const script = `
$code = @'
using System;
using System.Runtime.InteropServices;

public class WinRamCleaner {
    [DllImport("psapi.dll")]
    public static extern bool EmptyWorkingSet(IntPtr hProcess);

    [DllImport("ntdll.dll")]
    public static extern int NtSetSystemInformation(int SystemInformationClass, ref int SystemInformation, int SystemInformationLength);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool SetSystemFileCacheSize(IntPtr MinimumFileCacheSize, IntPtr MaximumFileCacheSize, int Flags);

    [DllImport("advapi32.dll", SetLastError = true)]
    public static extern bool OpenProcessToken(IntPtr ProcessHandle, uint DesiredAccess, out IntPtr TokenHandle);

    [DllImport("advapi32.dll", SetLastError = true)]
    public static extern bool LookupPrivilegeValue(string lpSystemName, string lpName, out long lpLuid);

    [DllImport("advapi32.dll", SetLastError = true)]
    public static extern bool AdjustTokenPrivileges(IntPtr TokenHandle, bool DisableAllPrivileges, ref TOKEN_PRIVILEGES NewState, int BufferLength, IntPtr PreviousState, IntPtr ReturnLength);

    [DllImport("kernel32.dll")]
    public static extern IntPtr GetCurrentProcess();

    [DllImport("kernel32.dll")]
    public static extern bool CloseHandle(IntPtr handle);

    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    public struct TOKEN_PRIVILEGES {
        public int PrivilegeCount;
        public long Luid;
        public int Attributes;
    }

    public static bool TryEnablePrivilege(string priv) {
        try {
            IntPtr token;
            if (OpenProcessToken(GetCurrentProcess(), 0x0020 | 0x0008, out token)) {
                try {
                    long luid;
                    if (LookupPrivilegeValue(null, priv, out luid)) {
                        TOKEN_PRIVILEGES tp = new TOKEN_PRIVILEGES();
                        tp.PrivilegeCount = 1;
                        tp.Luid = luid;
                        tp.Attributes = 0x00000002;
                        return AdjustTokenPrivileges(token, false, ref tp, Marshal.SizeOf(tp), IntPtr.Zero, IntPtr.Zero);
                    }
                } finally {
                    CloseHandle(token);
                }
            }
        } catch {}
        return false;
    }

    public static void PurgeStandbyAndCache() {
        TryEnablePrivilege("SeProfileSingleProcessPrivilege");
        TryEnablePrivilege("SeIncreaseQuotaPrivilege");
        try {
            SetSystemFileCacheSize((IntPtr)(-1), (IntPtr)(-1), 0);
        } catch {}
        try {
            // Command 3: MemoryFlushModifiedList
            int flush = 3;
            NtSetSystemInformation(80, ref flush, 4);
            // Command 4: MemoryPurgeStandbyList
            int purge = 4;
            NtSetSystemInformation(80, ref purge, 4);
        } catch {}
    }
}
'@
Add-Type -TypeDefinition $code -Language CSharp -ErrorAction SilentlyContinue

$beforeMem = (Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory

# 1. Purge Standby List & System File Cache
[WinRamCleaner]::PurgeStandbyAndCache()

# 2. Exclude running game processes
$excludedPids = @(${excludeList})

# 3. Trim working sets for background apps > 25MB (excluding critical/game processes)
$procs = Get-Process -ErrorAction SilentlyContinue | Where-Object {
    $_.WorkingSet64 -gt 26214400 -and $excludedPids -notcontains $_.Id
}

foreach ($targetProc in $procs) {
    try {
        [WinRamCleaner]::EmptyWorkingSet($targetProc.Handle) | Out-Null
    } catch {}
}

$afterMem = (Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory
$freedKb = [Math]::Max(0, $afterMem - $beforeMem)
Write-Output "RESULT:$freedKb"
`;

    return new Promise((resolve) => {
      const encoded = Buffer.from(script, 'utf16le').toString('base64');
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
        { windowsHide: true },
        (error, stdout) => {
          this.isCleaning = false;
          if (error) {
            logger.warn('Complete RAM cleaner warning:', error.message);
            // Fallback: at least trim Game Hub
            this.trimWorkingSet();
            resolve({
              success: false,
              freedBytes: 0,
              message: 'Sistem belleği temizlenemedi (Yönetici yetkisi gerekebilir).',
            });
            return;
          }

          const match = stdout.match(/RESULT:(\d+)/);
          const freedKb = match ? parseInt(match[1], 10) : 0;
          const freedBytes = freedKb * 1024;
          const freedMb = Math.round(freedKb / 1024);

          let message = 'RAM temizlendi: Bellek optimize edildi.';
          if (freedMb > 0) {
            message = freedMb >= 1024
              ? `RAM temizlendi: ${(freedMb / 1024).toFixed(2)} GB bellek boşaltıldı.`
              : `RAM temizlendi: ${freedMb} MB bellek boşaltıldı.`;
          }

          resolve({
            success: true,
            freedBytes,
            message,
          });
        }
      );
    });
  }

  /**
   * Applies memory & window optimizations when a game is launched.
   */
  public optimizeForGameRunning(
    mainWindow: BrowserWindow | null,
    settings: AppSettings
  ) {
    // 1. Window handling
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (settings.hideToTrayOnGameLaunch) {
        mainWindow.hide();
      } else if (settings.minimizeOnGameLaunch !== false) {
        mainWindow.minimize();
      }
    }

    // 2. RAM trimming if lowRamMode is enabled
    if (settings.lowRamMode !== false) {
      // Immediate trim of Game Hub
      this.trimWorkingSet();

      // Follow-up trim after 3 seconds to catch Chromium post-launch idle allocations
      setTimeout(() => {
        this.trimWorkingSet();
      }, 3000);
    }
  }
}
