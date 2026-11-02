import { ipcMain, dialog, shell, BrowserWindow } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import { DatabaseService } from '../services/database.service';
import { MetadataService } from '../services/metadata.service';
import { ProcessService } from '../services/process.service';
import { MemoryService } from '../services/memory.service';
import { ScannerService } from '../services/scanner.service';
import { TelemetryService } from '../services/telemetry.service';
import { Game, AppSettings, GameMetadata } from '../../types/game';
import { logger } from '../logger';

export function registerIpcHandlers(
  getMainWindow: () => BrowserWindow | null,
  dbService: DatabaseService,
  metadataService: MetadataService,
  processService: ProcessService,
  memoryService: MemoryService,
  scannerService: ScannerService,
  telemetryService: TelemetryService
) {
  // --- Games ---
  ipcMain.handle('games:get', async () => {
    const games = dbService.getGames();
    return games.map((g) => ({
      ...g,
      isRunning: processService.isGameRunning(g.id),
    }));
  });

  ipcMain.handle(
    'games:add',
    async (
      _event,
      payload: {
        name: string;
        exePath: string;
        coverPath?: string | null;
        metadata?: GameMetadata;
      }
    ) => {
      const id = `game_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      let finalCoverPath: string | null = null;
      const settings = dbService.getSettings();

      // If user provided a specific cover (local or remote URL)
      if (payload.coverPath) {
        if (payload.coverPath.startsWith('http')) {
          const downloaded = await metadataService.downloadCover(id, payload.coverPath);
          finalCoverPath = downloaded || payload.coverPath;
        } else if (fs.existsSync(payload.coverPath)) {
          const copied = await metadataService.copyCustomCover(id, payload.coverPath);
          finalCoverPath = copied || payload.coverPath;
        }
      } else if (payload.coverPath === undefined && settings.autoDownloadCovers && payload.name) {
        // Only auto-download cover if coverPath was undefined (not explicitly null)
        try {
          const autoMeta = await metadataService.searchGameMetadata(payload.name.trim());
          if (autoMeta?.coverUrl) {
            const downloaded = await metadataService.downloadCover(id, autoMeta.coverUrl);
            finalCoverPath = downloaded || autoMeta.coverUrl;
          }
          if (!payload.metadata && settings.autoFetchMetadata && autoMeta) {
            payload.metadata = {
              developer: autoMeta.developer,
              publisher: autoMeta.publisher,
              releaseDate: autoMeta.releaseDate,
              genres: autoMeta.genres,
              summary: autoMeta.summary,
              steamAppId: autoMeta.steamAppId,
            };
          }
        } catch (e) {
          logger.warn('Auto cover search in games:add failed:', e);
        }
      }

      const newGame: Game = {
        id,
        name: payload.name.trim(),
        exePath: payload.exePath,
        coverPath: finalCoverPath,
        favorite: false,
        dateAdded: new Date().toISOString(),
        lastPlayed: null,
        playTime: 0,
        metadata: payload.metadata,
      };

      return dbService.addGame(newGame);
    }
  );

  ipcMain.handle('games:update', async (_event, id: string, updates: Partial<Game>) => {
    return dbService.updateGame(id, updates);
  });

  ipcMain.handle('games:delete', async (_event, id: string) => {
    return dbService.deleteGame(id);
  });

  ipcMain.handle('games:toggle-favorite', async (_event, id: string) => {
    const game = dbService.getGame(id);
    if (!game) throw new Error('Game not found');
    return dbService.updateGame(id, { favorite: !game.favorite });
  });

  // --- Execution & Files ---
  ipcMain.handle('games:launch', async (_event, id: string) => {
    const res = await processService.launchGame(id);
    if (res.success) {
      const settings = dbService.getSettings();
      memoryService.optimizeForGameRunning(getMainWindow(), settings);
    }
    return res;
  });

  ipcMain.handle('games:open-folder', async (_event, id: string) => {
    const game = dbService.getGame(id);
    if (!game) return { success: false, error: 'Oyun bulunamadı.' };

    const folder = path.dirname(game.exePath);
    if (!fs.existsSync(folder)) {
      return { success: false, error: `Klasör bulunamadı:\n${folder}` };
    }

    await shell.openPath(folder);
    return { success: true };
  });

  ipcMain.handle('games:show-exe', async (_event, id: string) => {
    const game = dbService.getGame(id);
    if (!game) return { success: false, error: 'Oyun bulunamadı.' };

    if (!fs.existsSync(game.exePath)) {
      return { success: false, error: `Dosya bulunamadı:\n${game.exePath}` };
    }

    shell.showItemInFolder(game.exePath);
    return { success: true };
  });

  ipcMain.handle('games:verify-exe', async (_event, id: string) => {
    const game = dbService.getGame(id);
    if (!game) return false;
    const exists = fs.existsSync(game.exePath);
    dbService.updateGame(id, { isAvailable: exists });
    return exists;
  });

  // --- Native Dialogs ---
  ipcMain.handle('dialog:select-exe', async () => {
    const win = getMainWindow();
    const result = await dialog.showOpenDialog(win!, {
      title: 'Oyun Başlatıcı (.exe) Dosyasını Seçin',
      properties: ['openFile'],
      filters: [
        { name: 'Çalıştırılabilir Dosyalar (*.exe)', extensions: ['exe'] },
        { name: 'Tüm Dosyalar (*.*)', extensions: ['*'] },
      ],
    });

    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }

    const filePath = result.filePaths[0];
    const suggestedName = metadataService.guessGameName(filePath);

    return {
      canceled: false,
      filePath,
      suggestedName,
    };
  });

  ipcMain.handle('dialog:select-cover', async () => {
    const win = getMainWindow();
    const result = await dialog.showOpenDialog(win!, {
      title: 'Kapak Görseli Seçin',
      properties: ['openFile'],
      filters: [
        { name: 'Görsel Dosyaları (*.jpg, *.jpeg, *.png, *.webp)', extensions: ['jpg', 'jpeg', 'png', 'webp'] },
      ],
    });

    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }

    return {
      canceled: false,
      filePath: result.filePaths[0],
    };
  });

  ipcMain.handle('dialog:select-game-folder', async () => {
    const win = getMainWindow();
    const result = await dialog.showOpenDialog(win!, {
      title: 'Oyun Klasörünü Seçin (Otomatik .exe Bulucu)',
      properties: ['openDirectory'],
    });

    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }

    const folderPath = result.filePaths[0];
    const scanResult = await scannerService.scanFolderForGame(folderPath);

    return {
      canceled: false,
      folderPath,
      scanResult,
    };
  });

  ipcMain.handle('scanner:scan-folder', async (_event, folderPath: string) => {
    return await scannerService.scanFolderForGame(folderPath);
  });

  // --- Metadata & Covers ---
  ipcMain.handle('metadata:search', async (_event, query: string) => {
    return await metadataService.searchGameMetadata(query);
  });

  ipcMain.handle('metadata:download-cover', async (_event, gameId: string, imageUrl: string) => {
    const relativePath = await metadataService.downloadCover(gameId, imageUrl);
    if (relativePath) {
      dbService.updateGame(gameId, { coverPath: relativePath });
    }
    return relativePath;
  });

  ipcMain.handle('metadata:set-custom-cover', async (_event, gameId: string, imageSourcePath: string) => {
    const relativePath = await metadataService.copyCustomCover(gameId, imageSourcePath);
    if (relativePath) {
      dbService.updateGame(gameId, { coverPath: relativePath });
    }
    return relativePath;
  });

  // --- Settings & System ---
  ipcMain.handle('settings:get', async () => {
    return dbService.getSettings();
  });

  ipcMain.handle('settings:update', async (_event, updates: Partial<AppSettings>) => {
    return dbService.updateSettings(updates);
  });

  ipcMain.handle('system:open-data-folder', async () => {
    await shell.openPath(dbService.getDataDir());
  });

  ipcMain.handle('system:trim-memory', async () => {
    return await memoryService.trimWorkingSet();
  });

  ipcMain.handle('system:clean-ram-complete', async () => {
    const runningPids = processService.getActivePids();
    return await memoryService.cleanRamComplete(runningPids);
  });

  ipcMain.handle('system:get-metrics', async () => {
    return await telemetryService.getMetrics();
  });

  ipcMain.handle('telemetry:subscribe', async () => {
    telemetryService.subscribe('renderer');
    return true;
  });

  ipcMain.handle('telemetry:unsubscribe', async () => {
    telemetryService.unsubscribe('renderer');
    return true;
  });
}
