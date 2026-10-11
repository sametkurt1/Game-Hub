import { spawn, execFile } from 'child_process';
import { shell } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import { DatabaseService } from './database.service';

interface RunningSession {
  gameId: string;
  pid: number | null;
  exeName: string;
  startTime: number;
  missCount?: number;
}

export class ProcessService {
  private activeSessions: Map<string, RunningSession> = new Map();
  private checkInterval: NodeJS.Timeout | null = null;
  private onRunningChangedCallback?: (data: {
    gameId: string;
    isRunning: boolean;
    playTime: number;
    lastPlayed?: string;
  }) => void;

  constructor(private dbService: DatabaseService) {
    this.startMonitor();
  }

  public setOnRunningChanged(
    callback: (data: {
      gameId: string;
      isRunning: boolean;
      playTime: number;
      lastPlayed?: string;
    }) => void
  ) {
    this.onRunningChangedCallback = callback;
  }

  /**
   * Launch a game executable safely with elevation fallback.
   */
  public async launchGame(gameId: string): Promise<{ success: boolean; error?: string }> {
    const game = this.dbService.getGame(gameId);
    if (!game) {
      return { success: false, error: 'Oyun kütüphanede bulunamadı.' };
    }

    if (!fs.existsSync(game.exePath)) {
      return {
        success: false,
        error: `Oyun dosyası bulunamadı:\n${game.exePath}`,
      };
    }

    if (this.activeSessions.has(gameId)) {
      return { success: false, error: 'Bu oyun zaten çalışıyor.' };
    }

    const exeDir = path.dirname(game.exePath);
    const exeName = path.basename(game.exePath);

    return new Promise((resolve) => {
      let resolved = false;

      // Safe spawn attempt
      try {
        const child = spawn(game.exePath, [], {
          cwd: exeDir,
          detached: true,
          stdio: 'ignore',
          windowsHide: false,
        });

        // Always catch error event so uncaughtException is NEVER emitted!
        child.on('error', async (err: any) => {
          console.warn(
            `Direct spawn failed for ${game.name} (${err?.code || err?.message}). Attempting elevated Windows Shell launch...`
          );

          if (!resolved) {
            resolved = true;
            // Fallback: Launch via Windows Shell (Start-Process) to support games needing Administrator / UAC
            const fallbackRes = await this.launchViaShell(game.exePath, exeDir, gameId, exeName);
            resolve(fallbackRes);
          }
        });

        child.unref();

        if (child.pid) {
          // Wait briefly (300ms) to verify that an immediate EACCES error does not occur
          setTimeout(() => {
            if (!resolved) {
              resolved = true;
              this.recordSessionStart(gameId, child.pid ?? null, exeName);
              resolve({ success: true });
            }
          }, 300);
        } else {
          if (!resolved) {
            resolved = true;
            this.launchViaShell(game.exePath, exeDir, gameId, exeName).then(resolve);
          }
        }
      } catch (err: any) {
        console.warn('Spawn synchronous exception, falling back to shell launch:', err);
        if (!resolved) {
          resolved = true;
          this.launchViaShell(game.exePath, exeDir, gameId, exeName).then(resolve);
        }
      }
    });
  }

  /**
   * Launch using Windows Shell (PowerShell Start-Process) to trigger UAC elevation if required.
   */
  private async launchViaShell(
    exePath: string,
    exeDir: string,
    gameId: string,
    exeName: string
  ): Promise<{ success: boolean; error?: string }> {
    return new Promise((resolve) => {
      try {
        const safeExe = exePath.replace(/`/g, '``').replace(/"/g, '`"').replace(/\$/g, '`$');
        const safeDir = exeDir.replace(/`/g, '``').replace(/"/g, '`"').replace(/\$/g, '`$');
        const psCommand = `Start-Process -FilePath "${safeExe}" -WorkingDirectory "${safeDir}"`;

        execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psCommand],
          { windowsHide: true },
          async (error) => {
            if (error) {
              console.warn('PowerShell Start-Process failed, trying Electron shell.openPath fallback...', error);
              try {
                const openErr = await shell.openPath(exePath);
                if (openErr) {
                  resolve({
                    success: false,
                    error: `Oyun başlatılamadı (Yönetici izni veya dosya erişimi reddedildi):\n${openErr}`,
                  });
                } else {
                  this.recordSessionStart(gameId, null, exeName);
                  resolve({ success: true });
                }
              } catch (e: any) {
                resolve({
                  success: false,
                  error: `Oyun başlatılamadı: ${e?.message || 'Bilinmeyen hata'}`,
                });
              }
            } else {
              this.recordSessionStart(gameId, null, exeName);
              resolve({ success: true });
            }
          }
        );
      } catch (err: any) {
        // Ultimate fallback
        shell
          .openPath(exePath)
          .then((openErr) => {
            if (openErr) {
              resolve({
                success: false,
                error: `Oyun başlatılamadı: ${openErr}`,
              });
            } else {
              this.recordSessionStart(gameId, null, exeName);
              resolve({ success: true });
            }
          })
          .catch((e: any) => {
            resolve({
              success: false,
              error: `Oyun başlatılamadı: ${e?.message || 'Bilinmeyen hata'}`,
            });
          });
      }
    });
  }

  private recordSessionStart(gameId: string, pid: number | null, exeName: string) {
    const startTime = Date.now();
    const lastPlayedIso = new Date().toISOString();
    const game = this.dbService.getGame(gameId);

    this.dbService.updateGame(gameId, {
      lastPlayed: lastPlayedIso,
    });

    this.activeSessions.set(gameId, {
      gameId,
      pid,
      exeName,
      startTime,
    });

    if (this.onRunningChangedCallback) {
      this.onRunningChangedCallback({
        gameId,
        isRunning: true,
        playTime: game?.playTime || 0,
        lastPlayed: lastPlayedIso,
      });
    }
  }

  public isGameRunning(gameId: string): boolean {
    return this.activeSessions.has(gameId);
  }

  public getRunningGameIds(): string[] {
    return Array.from(this.activeSessions.keys());
  }

  private startMonitor() {
    if (this.checkInterval) return;

    this.checkInterval = setInterval(() => {
      this.checkActiveSessions();
    }, 3000);
  }

  private async checkActiveSessions() {
    if (this.activeSessions.size === 0) return;

    for (const [gameId, session] of Array.from(this.activeSessions.entries())) {
      let isAlive = false;

      // 1. If PID is available, test via process.kill
      if (session.pid) {
        try {
          process.kill(session.pid, 0);
          isAlive = true;
        } catch (e: any) {
          if (e.code === 'EPERM') {
            // Process exists but is elevated / different user permission -> definitely alive!
            isAlive = true;
          } else {
            isAlive = false;
          }
        }
      }

      // 2. If PID test indicated not alive or PID was null (shell launch), double check by exeName
      if (!isAlive && session.exeName) {
        isAlive = await this.checkProcessNameRunning(session.exeName);
      }

      if (isAlive) {
        session.missCount = 0;
        continue;
      }

      // Grace period: allow 3 consecutive missed cycles (~9 seconds) before closing session.
      // This protects games during launcher-to-game transitions (e.g. Palworld, GTA V, Steam launchers).
      session.missCount = (session.missCount || 0) + 1;
      if (session.missCount < 3) {
        continue;
      }

      // 3. Process has truly exited
      const durationSec = Math.max(1, Math.floor((Date.now() - session.startTime) / 1000));
      const game = this.dbService.getGame(gameId);
      const newPlayTime = (game?.playTime || 0) + durationSec;

      this.dbService.updateGame(gameId, {
        playTime: newPlayTime,
      });

      this.activeSessions.delete(gameId);

      if (this.onRunningChangedCallback) {
        this.onRunningChangedCallback({
          gameId,
          isRunning: false,
          playTime: newPlayTime,
          lastPlayed: game?.lastPlayed || new Date().toISOString(),
        });
      }
    }
  }

  private checkProcessNameRunning(exeName: string): Promise<boolean> {
    return new Promise((resolve) => {
      const cleanBase = exeName.replace(/\.exe$/i, '').toLowerCase();

      // First try exact image name
      execFile('tasklist.exe', ['/fi', `imagename eq ${exeName}`], (err, stdout) => {
        if (!err && stdout && stdout.toLowerCase().includes(exeName.toLowerCase())) {
          return resolve(true);
        }

        // Second try prefix wildcard (e.g. "palworld*" matches "Palworld-Win64-Shipping.exe")
        execFile('tasklist.exe', ['/fi', `imagename eq ${cleanBase}*`], (err2, stdout2) => {
          if (!err2 && stdout2 && stdout2.toLowerCase().includes(cleanBase)) {
            return resolve(true);
          }

          // Third check: general tasklist search for shipping / sub-executables
          execFile('tasklist.exe', ['/fo', 'csv', '/nh'], (err3, stdout3) => {
            if (!err3 && stdout3) {
              const lower = stdout3.toLowerCase();
              if (lower.includes(cleanBase)) {
                return resolve(true);
              }
            }
            resolve(false);
          });
        });
      });
    });
  }

  public destroy() {
    if (this.checkInterval) {
      clearInterval(this.checkInterval);
      this.checkInterval = null;
    }
    this.activeSessions.clear();
  }
}
