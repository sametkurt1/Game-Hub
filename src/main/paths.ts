import path from 'path';
import fs from 'fs';
import os from 'os';
import { app } from 'electron';

export interface AppPaths {
  dataRoot: string;
  gamesJsonPath: string;
  settingsJsonPath: string;
  coversDir: string;
  logsDir: string;
  electronDir: string;
  isFallback: boolean;
}

let pathsInstance: AppPaths | null = null;

function testDirectoryWritable(dir: string): boolean {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probeFile = path.join(dir, `.write-test-${Date.now()}-${process.pid}`);
    fs.writeFileSync(probeFile, 'ok', 'utf8');
    fs.unlinkSync(probeFile);
    return true;
  } catch {
    return false;
  }
}

export function initPaths(): AppPaths {
  if (pathsInstance) {
    return pathsInstance;
  }

  let preferredRoot: string;

  if (process.env.GAMEHUB_DATA_DIR) {
    preferredRoot = path.resolve(process.env.GAMEHUB_DATA_DIR);
  } else if (!app.isPackaged || process.env.NODE_ENV === 'development') {
    preferredRoot = path.resolve(process.cwd(), '.dev-data');
  } else {
    const exeDir = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath);
    preferredRoot = path.resolve(exeDir, 'GameHubData');
  }

  let dataRoot = preferredRoot;
  let isFallback = false;

  if (!testDirectoryWritable(preferredRoot)) {
    // Fallback to local appdata if preferred location is write-protected
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    dataRoot = path.join(localAppData, 'GameHubData');
    isFallback = true;
    try {
      fs.mkdirSync(dataRoot, { recursive: true });
    } catch (e) {
      console.error('Failed to create fallback data root:', e);
    }
  }

  const coversDir = path.join(dataRoot, 'covers');
  const logsDir = path.join(dataRoot, 'logs');
  const electronDir = path.join(dataRoot, 'electron');

  try {
    fs.mkdirSync(coversDir, { recursive: true });
    fs.mkdirSync(logsDir, { recursive: true });
    fs.mkdirSync(electronDir, { recursive: true });
  } catch (e) {
    console.error('Failed to create subdirectories:', e);
  }

  pathsInstance = {
    dataRoot,
    gamesJsonPath: path.join(dataRoot, 'games.json'),
    settingsJsonPath: path.join(dataRoot, 'settings.json'),
    coversDir,
    logsDir,
    electronDir,
    isFallback
  };

  return pathsInstance;
}

export function getPaths(): AppPaths {
  if (!pathsInstance) {
    return initPaths();
  }
  return pathsInstance;
}
