import * as fs from 'fs';
import * as path from 'path';
import { Game, AppSettings } from '../../types/game';
import { getPaths, AppPaths } from '../paths';
import { logger } from '../logger';

export class DatabaseService {
  private paths: AppPaths;
  private games: Game[] = [];
  private settings: AppSettings = {
    runInTray: true,
    autoDownloadCovers: true,
    autoFetchMetadata: true,
    lowRamMode: true,
    minimizeOnGameLaunch: true,
    hideToTrayOnGameLaunch: false,
  };

  constructor(customPaths?: AppPaths) {
    this.paths = customPaths || getPaths();
    this.init();
  }

  private init() {
    try {
      if (!fs.existsSync(this.paths.dataRoot)) {
        fs.mkdirSync(this.paths.dataRoot, { recursive: true });
      }
      if (!fs.existsSync(this.paths.coversDir)) {
        fs.mkdirSync(this.paths.coversDir, { recursive: true });
      }

      this.loadGames();
      this.loadSettings();
    } catch (err) {
      logger.error('Failed to initialize database directories:', err);
    }
  }

  private loadGames() {
    if (!fs.existsSync(this.paths.gamesJsonPath)) {
      this.saveGamesSync();
      return;
    }

    try {
      const raw = fs.readFileSync(this.paths.gamesJsonPath, 'utf-8');
      if (!raw.trim()) {
        throw new Error('Empty games.json file');
      }
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        throw new Error('games.json root is not an array');
      }
      this.games = parsed;
    } catch (err) {
      logger.error('Corrupted or invalid games.json detected:', err);
      // Back up corrupted file
      try {
        const corruptBackup = `${this.paths.gamesJsonPath}.corrupt-${Date.now()}`;
        fs.renameSync(this.paths.gamesJsonPath, corruptBackup);
        logger.warn(`Moved corrupt games.json to ${corruptBackup}`);

        // Try restoring from .bak
        const bakFile = `${this.paths.gamesJsonPath}.bak`;
        if (fs.existsSync(bakFile)) {
          const bakRaw = fs.readFileSync(bakFile, 'utf-8');
          const bakParsed = JSON.parse(bakRaw);
          if (Array.isArray(bakParsed)) {
            this.games = bakParsed;
            this.saveGamesSync();
            logger.info('Successfully recovered library from games.json.bak');
            return;
          }
        }
      } catch (recoveryErr) {
        logger.error('Failed recovery from backup:', recoveryErr);
      }

      this.games = [];
    }
  }

  private loadSettings() {
    if (!fs.existsSync(this.paths.settingsJsonPath)) {
      this.saveSettingsSync();
      return;
    }

    try {
      const raw = fs.readFileSync(this.paths.settingsJsonPath, 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        // Only pick valid current keys
        if (typeof parsed.runInTray === 'boolean') this.settings.runInTray = parsed.runInTray;
        if (typeof parsed.autoDownloadCovers === 'boolean') this.settings.autoDownloadCovers = parsed.autoDownloadCovers;
        if (typeof parsed.autoFetchMetadata === 'boolean') this.settings.autoFetchMetadata = parsed.autoFetchMetadata;
        if (typeof parsed.lowRamMode === 'boolean') this.settings.lowRamMode = parsed.lowRamMode;
        if (typeof parsed.minimizeOnGameLaunch === 'boolean') this.settings.minimizeOnGameLaunch = parsed.minimizeOnGameLaunch;
        if (typeof parsed.hideToTrayOnGameLaunch === 'boolean') this.settings.hideToTrayOnGameLaunch = parsed.hideToTrayOnGameLaunch;
      }
    } catch (err) {
      logger.warn('Failed to parse settings.json, keeping defaults:', err);
    }
  }

  public getDataDir(): string {
    return this.paths.dataRoot;
  }

  public getCoversDir(): string {
    return this.paths.coversDir;
  }

  private retryAtomicWrite(targetFile: string, content: string, retries = 3, delays = [50, 150, 300]) {
    const tmp = `${targetFile}.tmp-${Date.now()}`;
    fs.writeFileSync(tmp, content, 'utf-8');

    for (let attempt = 0; attempt < retries; attempt++) {
      try {
        fs.renameSync(tmp, targetFile);
        return;
      } catch (err: unknown) {
        const error = err as NodeJS.ErrnoException;
        if ((error.code === 'EBUSY' || error.code === 'EPERM') && attempt < retries - 1) {
          const delay = delays[attempt] || 100;
          // Synchronous sleep for sync atomic save
          const end = Date.now() + delay;
          while (Date.now() < end) {
            // busy wait
          }
          continue;
        }
        // If rename failed completely, clean up tmp
        try {
          if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
        } catch {
          // ignore
        }
        throw err;
      }
    }
  }

  public saveGamesSync() {
    const serialized = JSON.stringify(this.games, null, 2);
    this.retryAtomicWrite(this.paths.gamesJsonPath, serialized);

    // Keep games.json.bak updated
    try {
      const bakFile = `${this.paths.gamesJsonPath}.bak`;
      fs.copyFileSync(this.paths.gamesJsonPath, bakFile);
    } catch {
      // ignore backup copy failure
    }
  }

  private saveSettingsSync() {
    const serialized = JSON.stringify(this.settings, null, 2);
    this.retryAtomicWrite(this.paths.settingsJsonPath, serialized);
  }

  public resolveCoverPath(coverPath: string | null | undefined): string | null {
    if (!coverPath) return null;
    if (coverPath.startsWith('http://') || coverPath.startsWith('https://')) {
      return coverPath;
    }
    if (path.isAbsolute(coverPath)) {
      return coverPath;
    }
    return path.join(this.paths.dataRoot, coverPath);
  }

  public getGames(): Game[] {
    return this.games.map((g) => ({
      ...g,
      isAvailable: Boolean(g.exePath && fs.existsSync(g.exePath)),
    }));
  }

  public getGame(id: string): Game | undefined {
    const game = this.games.find((g) => g.id === id);
    if (!game) return undefined;
    return {
      ...game,
      isAvailable: Boolean(game.exePath && fs.existsSync(game.exePath)),
    };
  }

  public addGame(game: Game): Game {
    this.games.push(game);
    this.saveGamesSync();
    return {
      ...game,
      isAvailable: Boolean(game.exePath && fs.existsSync(game.exePath)),
    };
  }

  public updateGame(id: string, updates: Partial<Game>): Game {
    const index = this.games.findIndex((g) => g.id === id);
    if (index === -1) {
      throw new Error(`Game with id ${id} not found`);
    }

    // Whitelist allowable update keys
    const allowedUpdates: Partial<Game> = {};
    if (typeof updates.name === 'string') allowedUpdates.name = updates.name;
    if (typeof updates.exePath === 'string') allowedUpdates.exePath = updates.exePath;
    if (updates.coverPath !== undefined) allowedUpdates.coverPath = updates.coverPath;
    if (typeof updates.favorite === 'boolean') allowedUpdates.favorite = updates.favorite;
    if (updates.lastPlayed !== undefined) allowedUpdates.lastPlayed = updates.lastPlayed;
    if (typeof updates.playTime === 'number') allowedUpdates.playTime = updates.playTime;
    if (updates.metadata && typeof updates.metadata === 'object') allowedUpdates.metadata = updates.metadata;

    this.games[index] = {
      ...this.games[index],
      ...allowedUpdates,
    };
    this.saveGamesSync();

    return {
      ...this.games[index],
      isAvailable: Boolean(this.games[index].exePath && fs.existsSync(this.games[index].exePath)),
    };
  }

  public deleteGame(id: string): boolean {
    const index = this.games.findIndex((g) => g.id === id);
    if (index === -1) return false;

    const game = this.games[index];
    // Remove local cover ONLY if it resides strictly inside coversDir
    if (game.coverPath && !game.coverPath.startsWith('http://') && !game.coverPath.startsWith('https://')) {
      const fullCoverPath = this.resolveCoverPath(game.coverPath);
      if (fullCoverPath && fs.existsSync(fullCoverPath)) {
        const resolvedTarget = path.resolve(fullCoverPath);
        const resolvedCoversDir = path.resolve(this.paths.coversDir);
        if (resolvedTarget.startsWith(resolvedCoversDir + path.sep)) {
          try {
            fs.unlinkSync(resolvedTarget);
          } catch (err) {
            logger.warn('Could not remove cached cover:', err);
          }
        } else {
          logger.info(`Skipping cover deletion for external file: ${resolvedTarget}`);
        }
      }
    }

    this.games.splice(index, 1);
    this.saveGamesSync();
    return true;
  }

  public getSettings(): AppSettings {
    return { ...this.settings };
  }

  public updateSettings(updates: Partial<AppSettings>): AppSettings {
    const validUpdates: Partial<AppSettings> = {};
    if (typeof updates.runInTray === 'boolean') validUpdates.runInTray = updates.runInTray;
    if (typeof updates.autoDownloadCovers === 'boolean') validUpdates.autoDownloadCovers = updates.autoDownloadCovers;
    if (typeof updates.autoFetchMetadata === 'boolean') validUpdates.autoFetchMetadata = updates.autoFetchMetadata;
    if (typeof updates.lowRamMode === 'boolean') validUpdates.lowRamMode = updates.lowRamMode;
    if (typeof updates.minimizeOnGameLaunch === 'boolean') validUpdates.minimizeOnGameLaunch = updates.minimizeOnGameLaunch;
    if (typeof updates.hideToTrayOnGameLaunch === 'boolean') validUpdates.hideToTrayOnGameLaunch = updates.hideToTrayOnGameLaunch;

    this.settings = { ...this.settings, ...validUpdates };
    this.saveSettingsSync();
    return { ...this.settings };
  }
}
