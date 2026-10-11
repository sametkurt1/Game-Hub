import { app } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import { Game, AppSettings } from '../../types/game';

export class DatabaseService {
  private dataDir: string;
  private coversDir: string;
  private gamesFile: string;
  private settingsFile: string;

  private games: Game[] = [];
  private settings: AppSettings = {
    launchOnStartup: false,
    runInTray: true,
    autoDownloadCovers: true,
    autoFetchMetadata: true,
    lowRamMode: true,
    minimizeOnGameLaunch: true,
    hideToTrayOnGameLaunch: false,
  };

  constructor() {
    // AppData/Local/GameHub or fallback to electron userData
    const localAppData = process.env.LOCALAPPDATA || path.join(app.getPath('appData'), 'Local');
    this.dataDir = path.join(localAppData, 'GameHub');
    this.coversDir = path.join(this.dataDir, 'covers');
    this.gamesFile = path.join(this.dataDir, 'games.json');
    this.settingsFile = path.join(this.dataDir, 'settings.json');

    this.init();
  }

  private init() {
    try {
      if (!fs.existsSync(this.dataDir)) {
        fs.mkdirSync(this.dataDir, { recursive: true });
      }
      if (!fs.existsSync(this.coversDir)) {
        fs.mkdirSync(this.coversDir, { recursive: true });
      }

      // Load games
      if (fs.existsSync(this.gamesFile)) {
        const raw = fs.readFileSync(this.gamesFile, 'utf-8');
        try {
          this.games = JSON.parse(raw);
        } catch {
          this.games = [];
        }
      } else {
        this.saveGamesSync();
      }

      // Load settings
      if (fs.existsSync(this.settingsFile)) {
        const raw = fs.readFileSync(this.settingsFile, 'utf-8');
        try {
          this.settings = { ...this.settings, ...JSON.parse(raw) };
        } catch {
          // ignore error and use defaults
        }
      } else {
        this.saveSettingsSync();
      }
    } catch (err) {
      console.error('Failed to initialize database directories:', err);
    }
  }

  public getDataDir(): string {
    return this.dataDir;
  }

  public getCoversDir(): string {
    return this.coversDir;
  }

  private saveGamesSync() {
    const tmp = this.gamesFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.games, null, 2), 'utf-8');
    fs.renameSync(tmp, this.gamesFile);
  }

  private saveSettingsSync() {
    const tmp = this.settingsFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.settings, null, 2), 'utf-8');
    fs.renameSync(tmp, this.settingsFile);
  }

  public getGames(): Game[] {
    return this.games.map((g) => ({
      ...g,
      isAvailable: fs.existsSync(g.exePath),
    }));
  }

  public getGame(id: string): Game | undefined {
    const game = this.games.find((g) => g.id === id);
    if (!game) return undefined;
    return {
      ...game,
      isAvailable: fs.existsSync(game.exePath),
    };
  }

  public addGame(game: Game): Game {
    this.games.push(game);
    this.saveGamesSync();
    return {
      ...game,
      isAvailable: fs.existsSync(game.exePath),
    };
  }

  public updateGame(id: string, updates: Partial<Game>): Game {
    const index = this.games.findIndex((g) => g.id === id);
    if (index === -1) {
      throw new Error(`Game with id ${id} not found`);
    }

    this.games[index] = {
      ...this.games[index],
      ...updates,
    };
    this.saveGamesSync();

    return {
      ...this.games[index],
      isAvailable: fs.existsSync(this.games[index].exePath),
    };
  }

  public deleteGame(id: string): boolean {
    const index = this.games.findIndex((g) => g.id === id);
    if (index === -1) return false;

    const game = this.games[index];
    // Remove local cover if exists
    if (game.coverPath && fs.existsSync(game.coverPath)) {
      try {
        fs.unlinkSync(game.coverPath);
      } catch (err) {
        console.warn('Could not remove cached cover:', err);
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
    this.settings = { ...this.settings, ...updates };
    this.saveSettingsSync();
    return { ...this.settings };
  }
}
