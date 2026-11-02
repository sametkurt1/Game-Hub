import fs from 'fs';
import path from 'path';
import os from 'os';
import { getPaths } from './paths';
import { logger } from './logger';

export function runMigrationIfNeeded(): void {
  const paths = getPaths();

  // If games.json already exists in portable data directory, do not migrate games
  const gamesTargetExists = fs.existsSync(paths.gamesJsonPath);
  const settingsTargetExists = fs.existsSync(paths.settingsJsonPath);

  if (gamesTargetExists && settingsTargetExists) {
    return;
  }

  const legacyRoot = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'GameHub');
  if (!fs.existsSync(legacyRoot)) {
    return;
  }

  // 1. Migrate games.json and covers
  if (!gamesTargetExists) {
    const legacyGamesFile = path.join(legacyRoot, 'games.json');
    if (fs.existsSync(legacyGamesFile)) {
      try {
        logger.info(`Migrating legacy library from ${legacyGamesFile}`);
        const content = fs.readFileSync(legacyGamesFile, 'utf8');
        const rawGames = JSON.parse(content);

        // Copy covers folder if it exists
        const legacyCoversDir = path.join(legacyRoot, 'covers');
        if (fs.existsSync(legacyCoversDir)) {
          const files = fs.readdirSync(legacyCoversDir);
          for (const file of files) {
            try {
              const src = path.join(legacyCoversDir, file);
              const dst = path.join(paths.coversDir, file);
              if (fs.statSync(src).isFile() && !fs.existsSync(dst)) {
                fs.copyFileSync(src, dst);
              }
            } catch (copyErr) {
              logger.warn(`Failed to copy legacy cover file ${file}:`, copyErr);
            }
          }
        }

        // Rewrite cover paths to relative paths
        if (Array.isArray(rawGames)) {
          for (const game of rawGames) {
            if (game.coverPath && typeof game.coverPath === 'string') {
              if (game.coverPath.startsWith('http://') || game.coverPath.startsWith('https://')) {
                continue;
              }
              const baseName = path.basename(game.coverPath);
              // If source cover existed elsewhere, try copying it to portable covers
              if (fs.existsSync(game.coverPath) && !fs.existsSync(path.join(paths.coversDir, baseName))) {
                try {
                  fs.copyFileSync(game.coverPath, path.join(paths.coversDir, baseName));
                } catch {
                  // ignore
                }
              }
              // Relative cover path inside portable GameHubData
              game.coverPath = `covers/${baseName}`;
            }
          }
        }

        // Atomic write
        const tempPath = `${paths.gamesJsonPath}.tmp-${Date.now()}`;
        fs.writeFileSync(tempPath, JSON.stringify(rawGames, null, 2), 'utf8');
        fs.renameSync(tempPath, paths.gamesJsonPath);
        logger.info(`Migration complete: ${rawGames.length} games imported to ${paths.gamesJsonPath}`);
      } catch (err) {
        logger.error('Failed to migrate legacy games.json:', err);
      }
    }
  }

  // 2. Migrate settings.json
  if (!settingsTargetExists) {
    const legacySettingsFile = path.join(legacyRoot, 'settings.json');
    if (fs.existsSync(legacySettingsFile)) {
      try {
        logger.info(`Migrating legacy settings from ${legacySettingsFile}`);
        const content = fs.readFileSync(legacySettingsFile, 'utf8');
        const rawSettings = JSON.parse(content);

        // Remove obsolete keys
        delete rawSettings.fpsOverlay;
        delete rawSettings.fpsPosition;
        delete rawSettings.fpsColor;
        delete rawSettings.fpsFontSize;
        delete rawSettings.fpsBackgroundOpacity;
        delete rawSettings.fpsShowAvg;
        delete rawSettings.fpsShow1PercentLow;
        delete rawSettings.fpsShowFrameTime;
        delete rawSettings.fpsUpdateInterval;
        delete rawSettings.launchOnStartup;
        delete rawSettings.createDesktopShortcut;
        delete rawSettings.createStartMenuShortcut;
        delete rawSettings.gpuVendor;

        // Atomic write
        const tempPath = `${paths.settingsJsonPath}.tmp-${Date.now()}`;
        fs.writeFileSync(tempPath, JSON.stringify(rawSettings, null, 2), 'utf8');
        fs.renameSync(tempPath, paths.settingsJsonPath);
        logger.info(`Legacy settings imported to ${paths.settingsJsonPath}`);
      } catch (err) {
        logger.error('Failed to migrate legacy settings.json:', err);
      }
    }
  }
}
