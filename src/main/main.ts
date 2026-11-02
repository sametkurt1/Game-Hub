import { app, BrowserWindow, protocol, net, Tray, Menu, nativeImage } from 'electron';
import * as path from 'path';
import { pathToFileURL } from 'url';
import * as fs from 'fs';
import { initPaths } from './paths';
import { logger } from './logger';
import { runMigrationIfNeeded } from './migration';
import { DatabaseService } from './services/database.service';
import { MetadataService } from './services/metadata.service';
import { ProcessService } from './services/process.service';
import { MemoryService } from './services/memory.service';
import { ScannerService } from './services/scanner.service';
import { TelemetryService } from './services/telemetry.service';
import { registerIpcHandlers } from './ipc/handlers';

// 1. Initialize portable paths
const paths = initPaths();
if (paths.isFallback) {
  logger.warn(`Preferred portable directory not writable. Falling back to ${paths.dataRoot}`);
} else {
  logger.info(`Operating in portable mode. Data directory: ${paths.dataRoot}`);
}

// 2. Redirect Electron runtime data into portable data directory before app is ready
app.setPath('userData', path.join(paths.electronDir, 'userData'));
app.setPath('sessionData', path.join(paths.electronDir, 'sessionData'));
app.setPath('crashDumps', path.join(paths.electronDir, 'crashDumps'));
app.setPath('logs', paths.logsDir);

// 3. Single instance lock
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  logger.info('Another instance of Game Hub is already running. Exiting.');
  app.quit();
  process.exit(0);
}

// 4. Run migration once if needed (from legacy %LOCALAPPDATA%\GameHub)
runMigrationIfNeeded();

// 5. App switches & uncaught handlers
app.commandLine.appendSwitch('js-flags', '--expose-gc');

process.on('uncaughtException', (error) => {
  logger.error('Uncaught main process exception:', error);
});

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled main process rejection:', reason);
});

// 6. Register custom scheme for local cover images before app is ready
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'gamehub-cover',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      bypassCSP: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;

let dbService: DatabaseService;
let metadataService: MetadataService;
let processService: ProcessService;
let memoryService: MemoryService;
let scannerService: ScannerService;
let telemetryService: TelemetryService;

function getIconPath(): string {
  const devIcon = path.join(__dirname, '../../assets/icon.ico');
  const prodIcon = path.join(process.resourcesPath || __dirname, 'assets/icon.ico');
  if (fs.existsSync(devIcon)) return devIcon;
  if (fs.existsSync(prodIcon)) return prodIcon;
  return path.join(__dirname, '../assets/icon.ico');
}

function createWindow() {
  const iconPath = getIconPath();

  mainWindow = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 920,
    minHeight: 600,
    title: 'Game Hub',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: '#0c0e14',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    if (level >= 2) {
      logger.error(`[Renderer L${line}] ${message} (${sourceId})`);
    }
  });

  mainWindow.on('close', (event) => {
    const settings = dbService?.getSettings();
    if (settings?.runInTray && !isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  const isDev = process.env.NODE_ENV === 'development' || !app.isPackaged;

  if (isDev && process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    const indexPath = path.join(app.getAppPath(), 'dist', 'index.html');
    mainWindow.loadFile(indexPath);
  }
}

function createTray() {
  const iconPath = getIconPath();
  const trayIcon = fs.existsSync(iconPath)
    ? nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 })
    : nativeImage.createEmpty();

  tray = new Tray(trayIcon);
  tray.setToolTip('Game Hub');

  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Game Hub’ı Aç',
      click: () => {
        mainWindow?.show();
        mainWindow?.focus();
      },
    },
    {
      label: 'RAM\'i Temizle ⚡ (Orta Tık / Scroll)',
      click: async () => {
        const runningPids = processService.getActivePids();
        const result = await memoryService.cleanRamComplete(runningPids);
        try {
          tray?.displayBalloon({
            title: 'Game Hub — RAM Temizlendi ⚡',
            content: result.message,
          });
        } catch {
          // ignore
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('system:ram-cleaned', result);
        }
      },
    },
    { type: 'separator' },
    {
      label: 'Çıkış',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(contextMenu);

  tray.on('double-click', () => {
    mainWindow?.show();
    mainWindow?.focus();
  });

  // Middle click (wheel click) on tray icon triggers safe RAM cleaning
  tray.on('middle-click', async () => {
    const runningPids = processService.getActivePids();
    const result = await memoryService.cleanRamComplete(runningPids);
    try {
      tray?.displayBalloon({
        title: 'Game Hub — RAM Temizlendi ⚡',
        content: result.message,
      });
    } catch {
      // ignore
    }

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('system:ram-cleaned', result);
    }
  });
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

app.whenReady().then(() => {
  // Protocol handler for local covers
  protocol.handle('gamehub-cover', async (request) => {
    try {
      const raw = request.url;
      let pathPart = raw.replace(/^gamehub-cover:\/\//i, '');
      if (pathPart.toLowerCase().startsWith('local/')) {
        pathPart = pathPart.substring(6);
      }
      let targetPath = decodeURIComponent(pathPart);
      if (process.platform === 'win32' && /^\/[a-zA-Z]:/.test(targetPath)) {
        targetPath = targetPath.substring(1);
      }
      targetPath = path.normalize(targetPath);

      let fullPath = targetPath;
      if (!path.isAbsolute(fullPath)) {
        fullPath = path.join(paths.dataRoot, targetPath);
      }

      if (fs.existsSync(fullPath)) {
        return await net.fetch(pathToFileURL(fullPath).toString());
      } else {
        logger.warn('Cover file not found on disk:', fullPath);
      }
    } catch (err) {
      logger.error('Error handling gamehub-cover protocol:', err);
    }
    return new Response('Cover not found', { status: 404 });
  });

  // Initialize backend services
  dbService = new DatabaseService(paths);
  metadataService = new MetadataService(paths.coversDir);
  processService = new ProcessService(dbService);
  memoryService = new MemoryService();
  scannerService = new ScannerService(metadataService);
  telemetryService = new TelemetryService(() => mainWindow);

  // Monitor game processes
  processService.setOnRunningChanged((data) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('game:running-changed', data);
    }

    if (data.isRunning) {
      const settings = dbService.getSettings();
      memoryService.optimizeForGameRunning(mainWindow, settings);
    }
  });

  // Register IPC
  registerIpcHandlers(
    () => mainWindow,
    dbService,
    metadataService,
    processService,
    memoryService,
    scannerService,
    telemetryService
  );

  createWindow();
  createTray();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  processService?.destroy();
  telemetryService?.destroy();
});

app.on('window-all-closed', () => {
  const settings = dbService?.getSettings();
  if (!settings?.runInTray || process.platform !== 'win32') {
    app.quit();
  }
});
