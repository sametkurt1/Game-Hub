import { ipcMain, dialog, shell, BrowserWindow, app } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import { DatabaseService } from '../services/database.service';
import { MetadataService } from '../services/metadata.service';
import { ProcessService } from '../services/process.service';
import { ShortcutService } from '../services/shortcut.service';
import { MemoryService } from '../services/memory.service';
import { ScannerService } from '../services/scanner.service';
import { TelemetryService } from '../services/telemetry.service';
import { FpsService } from '../services/fps.service';
import { isElevated, relaunchElevated } from '../services/elevation.service';
import { Game, AppSettings } from '../../types/game';

export function registerIpcHandlers(
  getMainWindow: () => BrowserWindow | null,
  dbService: DatabaseService,
  metadataService: MetadataService,
  processService: ProcessService,
  shortcutService: ShortcutService,
  memoryService: MemoryService,
  scannerService: ScannerService,
  telemetryService: TelemetryService,
  fpsService: FpsService,
  iconPath?: string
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
        metadata?: any;
      }
    ) => {
      const id = `game_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      let finalCoverPath: string | null = null;

      // If a cover URL was provided and it's a web URL, download it locally
      if (payload.coverPath && payload.coverPath.startsWith('http')) {
        const downloaded = await metadataService.downloadCover(id, payload.coverPath);
        finalCoverPath = downloaded || payload.coverPath;
      } else if (payload.coverPath && fs.existsSync(payload.coverPath)) {
        // If it's a local file path, copy it to covers folder
        const copied = await metadataService.copyCustomCover(id, payload.coverPath);
        finalCoverPath = copied || payload.coverPath;
      } else if (!payload.coverPath && payload.name) {
        // Auto-search and auto-download cover if not provided
        try {
          const autoMeta = await metadataService.searchGameMetadata(payload.name.trim());
          if (autoMeta?.coverUrl) {
            const downloaded = await metadataService.downloadCover(id, autoMeta.coverUrl);
            finalCoverPath = downloaded || autoMeta.coverUrl;
            if (!payload.metadata) {
              payload.metadata = {
                developer: autoMeta.developer,
                publisher: autoMeta.publisher,
                releaseDate: autoMeta.releaseDate,
                genres: autoMeta.genres,
                summary: autoMeta.summary,
                steamAppId: autoMeta.steamAppId,
              };
            }
          }
        } catch (e) {
          console.warn('Auto cover search in games:add failed:', e);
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
    const localPath = await metadataService.downloadCover(gameId, imageUrl);
    if (localPath) {
      dbService.updateGame(gameId, { coverPath: localPath });
    }
    return localPath;
  });

  ipcMain.handle('metadata:set-custom-cover', async (_event, gameId: string, imageSourcePath: string) => {
    const localPath = await metadataService.copyCustomCover(gameId, imageSourcePath);
    if (localPath) {
      dbService.updateGame(gameId, { coverPath: localPath });
    }
    return localPath;
  });

  // --- Settings & System ---
  ipcMain.handle('settings:get', async () => {
    return dbService.getSettings();
  });

  ipcMain.handle('settings:update', async (_event, updates: Partial<AppSettings>) => {
    const updated = dbService.updateSettings(updates);
    if (updates.launchOnStartup !== undefined) {
      try {
        app.setLoginItemSettings({
          openAtLogin: updates.launchOnStartup,
        });
      } catch (err) {
        console.warn('Could not set login item settings:', err);
      }
    }
    return updated;
  });

  ipcMain.handle('system:create-desktop-shortcut', async () => {
    return await shortcutService.createDesktopShortcut(iconPath);
  });

  ipcMain.handle('system:create-start-menu-shortcut', async () => {
    return await shortcutService.createStartMenuShortcut(iconPath);
  });

  ipcMain.handle('system:open-data-folder', async () => {
    await shell.openPath(dbService.getDataDir());
  });

  ipcMain.handle('system:trim-memory', async () => {
    return await memoryService.trimWorkingSet();
  });

  ipcMain.handle('system:clean-ram-complete', async () => {
    return await memoryService.cleanRamComplete();
  });

  ipcMain.handle('system:get-metrics', async () => {
    return await telemetryService.getMetrics();
  });

  ipcMain.handle('fps:apply-settings', async (_event, settings: any) => {
    fpsService.applySettings(settings);
    return true;
  });

  ipcMain.handle('fps:toggle-overlay', async (_event, show: boolean, position?: any, mode?: any) => {
    fpsService.toggleOverlayPreview(show, position, mode);
    return true;
  });

  ipcMain.handle('fps:set-position', async (_event, position: any) => {
    fpsService.setPosition(position);
    return true;
  });

  ipcMain.handle('fps:set-mode', async (_event, mode: any) => {
    fpsService.setMode(mode);
    return true;
  });

  ipcMain.handle('system:open-system-monitor-external', async () => {
    return await telemetryService.openSystemMonitorExternal();
  });

  ipcMain.handle('system:is-elevated', async () => {
    return isElevated();
  });

  ipcMain.handle('system:relaunch-as-admin', async () => {
    return relaunchElevated();
  });
}
