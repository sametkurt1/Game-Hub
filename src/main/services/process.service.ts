import { spawn, execFile } from 'child_process';
import { shell } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import { DatabaseService } from './database.service';
import { logger } from '../logger';

interface RunningSession {
  gameId: string;
  pid: number | null;
  exeName: string;
  startTime: number;
  lastSeenAlive: number;
  missCount: number;
}

export class ProcessService {
  private activeSessions: Map<string, RunningSession> = new Map();
  private launchingGameIds: Set<string> = new Set();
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

  public getActivePids(): number[] {
    const pids: number[] = [];
    for (const session of this.activeSessions.values()) {
      if (session.pid && session.pid > 0) {
        pids.push(session.pid);
      }
    }
    return pids;
  }

  /**
   * Launch a game executable safely with elevation fallback.
   */
  public async launchGame(gameId: string): Promise<{ success: boolean; error?: string }> {
    if (this.launchingGameIds.has(gameId)) {
      return { success: false, error: 'Oyun zaten başlatılıyor, lütfen bekleyin.' };
    }

    if (this.activeSessions.has(gameId)) {
      return { success: false, error: 'Bu oyun zaten çalışıyor.' };
    }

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

    this.launchingGameIds.add(gameId);

    const exeDir = path.dirname(game.exePath);
    const exeName = path.basename(game.exePath);

    try {
      return await new Promise((resolve) => {
        let resolved = false;

        // Direct spawn attempt
        try {
          const child = spawn(game.exePath, [], {
            cwd: exeDir,
            detached: true,
            stdio: 'ignore',
            windowsHide: false,
          });

          child.on('error', async (err: unknown) => {
            const errorObj = err as NodeJS.ErrnoException;
            logger.warn(`Direct spawn failed for ${game.name} (${errorObj?.code || errorObj?.message}). Trying Windows Shell launch...`);

            if (!resolved) {
              resolved = true;
              const fallbackRes = await this.launchViaShell(game.exePath, exeDir, gameId, exeName);
              resolve(fallbackRes);
            }
          });

          child.unref();

          if (child.pid) {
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
        } catch (err) {
          logger.warn('Direct spawn exception, falling back to shell launch:', err);
          if (!resolved) {
            resolved = true;
            this.launchViaShell(game.exePath, exeDir, gameId, exeName).then(resolve);
          }
        }
      });
    } finally {
      this.launchingGameIds.delete(gameId);
    }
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
              logger.warn('PowerShell Start-Process failed, trying Electron shell.openPath fallback...', error);
              try {
                const openErr = await shell.openPath(exePath);
                if (openErr) {
                  resolve({
                    success: false,
                    error: `Oyun başlatılamadı:\n${openErr}`,
                  });
                } else {
                  this.recordSessionStart(gameId, null, exeName);
                  resolve({ success: true });
                }
              } catch (e: unknown) {
                const errObj = e as Error;
                resolve({
                  success: false,
                  error: `Oyun başlatılamadı: ${errObj?.message || 'Bilinmeyen hata'}`,
                });
              }
            } else {
              this.recordSessionStart(gameId, null, exeName);
              resolve({ success: true });
            }
          }
        );
      } catch (err) {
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
          .catch((e: unknown) => {
            const errObj = e as Error;
            resolve({
              success: false,
              error: `Oyun başlatılamadı: ${errObj?.message || 'Bilinmeyen hata'}`,
            });
          });
      }
    });
  }

  private recordSessionStart(gameId: string, pid: number | null, exeName: string) {
    const now = Date.now();
    const lastPlayedIso = new Date(now).toISOString();
    const game = this.dbService.getGame(gameId);

    this.dbService.updateGame(gameId, {
      lastPlayed: lastPlayedIso,
    });

    this.activeSessions.set(gameId, {
      gameId,
      pid,
      exeName,
      startTime: now,
      lastSeenAlive: now,
      missCount: 0,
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

      // 1. If PID is available, test via process.kill(pid, 0)
      if (session.pid) {
        try {
          process.kill(session.pid, 0);
          isAlive = true;
        } catch (e: unknown) {
          const errObj = e as NodeJS.ErrnoException;
          if (errObj.code === 'EPERM') {
            isAlive = true;
          } else {
            isAlive = false;
          }
        }
      }

      // 2. If PID test indicated not alive or PID was null, double check by exact process name
      if (!isAlive && session.exeName) {
        isAlive = await this.checkProcessNameRunning(session.exeName);
      }

      if (isAlive) {
        session.missCount = 0;
        session.lastSeenAlive = Date.now();
        continue;
      }

      // Allow 3 consecutive missed cycles (~9 seconds) to protect launcher transitions
      session.missCount = (session.missCount || 0) + 1;
      if (session.missCount < 3) {
        continue;
      }

      // Process has truly exited: compute playtime using lastSeenAlive
      const durationSec = Math.max(1, Math.floor((session.lastSeenAlive - session.startTime) / 1000));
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

  /**
   * Check whether a process image is running using exact image name matches.
   * Avoids false positives from partial substring matches across tasklist output.
   */
  private checkProcessNameRunning(exeName: string): Promise<boolean> {
    return new Promise((resolve) => {
      const targetLower = exeName.toLowerCase();
      const cleanBase = targetLower.replace(/\.exe$/i, '');
      const shippingExe = `${cleanBase}-win64-shipping.exe`;

      execFile('tasklist.exe', ['/fo', 'csv', '/nh'], { windowsHide: true }, (err, stdout) => {
        if (err || !stdout) {
          return resolve(false);
        }

        const lines = stdout.split(/\r?\n/);
        for (const line of lines) {
          if (!line.trim()) continue;
          // Parse CSV: "imagename.exe","pid","session","mem"
          const match = line.match(/^"([^"]+)"/);
          if (match && match[1]) {
            const imageName = match[1].toLowerCase();
            if (imageName === targetLower || imageName === shippingExe) {
              return resolve(true);
            }
          }
        }

        resolve(false);
      });
    });
  }

  /**
   * Called during application shutdown to ensure all active session playtimes are saved.
   */
  public saveAllRunningSessionsOnQuit() {
    for (const [gameId, session] of this.activeSessions.entries()) {
      const durationSec = Math.max(1, Math.floor((session.lastSeenAlive - session.startTime) / 1000));
      const game = this.dbService.getGame(gameId);
      if (game) {
        const newPlayTime = (game.playTime || 0) + durationSec;
        this.dbService.updateGame(gameId, {
          playTime: newPlayTime,
        });
      }
    }
    this.activeSessions.clear();
  }

  public destroy() {
    if (this.checkInterval) {
      clearInterval(this.checkInterval);
      this.checkInterval = null;
    }
    this.saveAllRunningSessionsOnQuit();
  }
}
