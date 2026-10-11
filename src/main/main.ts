import { app, BrowserWindow, protocol, net, Tray, Menu, nativeImage } from 'electron';
import * as path from 'path';
import { pathToFileURL } from 'url';
import * as fs from 'fs';
import { DatabaseService } from './services/database.service';
import { MetadataService } from './services/metadata.service';
import { ProcessService } from './services/process.service';
import { ShortcutService } from './services/shortcut.service';
import { MemoryService } from './services/memory.service';
import { ScannerService } from './services/scanner.service';
import { TelemetryService } from './services/telemetry.service';
import { FpsService } from './services/fps.service';
import { ensureElevationStartup } from './services/elevation.service';
import { registerIpcHandlers } from './ipc/handlers';

// Ensure application is running with Windows Administrator privileges (matching System-Monitor)
ensureElevationStartup();

// Enable manual garbage collection for low RAM mode
app.commandLine.appendSwitch('js-flags', '--expose-gc');

// Prevent unhandled exception dialog popups from displaying to user
process.on('uncaughtException', (error) => {
  console.error('Caught main process exception:', error);
});

process.on('unhandledRejection', (reason) => {
  console.error('Caught main process rejection:', reason);
});

// Register custom scheme for local cover images before app is ready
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
let shortcutService: ShortcutService;
let memoryService: MemoryService;
let scannerService: ScannerService;
let telemetryService: TelemetryService;
let fpsService: FpsService;

function getIconPath(): string {
  // Try dev path first, then production resources path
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
      console.error(`[Renderer L${line}] ${message} (${sourceId})`);
    }
  });

  // Handle minimize / close to tray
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
    // mainWindow.webContents.openDevTools();
  } else {
    // In production, load the built index.html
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
        const result = await memoryService.cleanRamComplete();
        tray?.displayBalloon({
          title: 'Game Hub — RAM Temizlendi ⚡',
          content: result.message,
        });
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

  // System-Monitor parity: Mouse scroll click / middle-click on tray icon cleans RAM!
  tray.on('middle-click', async () => {
    const result = await memoryService.cleanRamComplete();
    try {
      tray?.displayBalloon({
        title: 'Game Hub — RAM Temizlendi ⚡',
        content: result.message,
      });
    } catch {}

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('system:ram-cleaned', result);
    }
  });
}

app.whenReady().then(() => {
  // Register local cover protocol
  protocol.handle('gamehub-cover', async (request) => {
    try {
      const raw = request.url;
      // Strip scheme "gamehub-cover://"
      let pathPart = raw.replace(/^gamehub-cover:\/\//i, '');
      if (pathPart.toLowerCase().startsWith('local/')) {
        pathPart = pathPart.substring(6);
      }
      let localPath = decodeURIComponent(pathPart);
      // Strip leading slash on windows like /C:/
      if (process.platform === 'win32' && /^\/[a-zA-Z]:/.test(localPath)) {
        localPath = localPath.substring(1);
      }
      localPath = path.normalize(localPath);

      if (fs.existsSync(localPath)) {
        try {
          return await net.fetch(pathToFileURL(localPath).toString());
        } catch {
          const ext = path.extname(localPath).toLowerCase();
          let mime = 'image/jpeg';
          if (ext === '.png') mime = 'image/png';
          else if (ext === '.webp') mime = 'image/webp';
          else if (ext === '.gif') mime = 'image/gif';
          else if (ext === '.svg') mime = 'image/svg+xml';

          const data = fs.readFileSync(localPath);
          return new Response(data, {
            status: 200,
            headers: {
              'Content-Type': mime,
              'Content-Length': data.length.toString(),
              'Cache-Control': 'public, max-age=31536000',
            },
          });
        }
      } else {
        console.warn('Cover file not found on disk:', localPath);
      }
    } catch (err) {
      console.error('Error handling gamehub-cover protocol:', err);
    }
    return new Response('Cover not found', { status: 404 });
  });

  // Initialize services
  dbService = new DatabaseService();
  metadataService = new MetadataService(dbService.getCoversDir());
  processService = new ProcessService(dbService);
  shortcutService = new ShortcutService();
  memoryService = new MemoryService();
  scannerService = new ScannerService(metadataService);
  fpsService = new FpsService();
  telemetryService = new TelemetryService(fpsService, () => mainWindow);
  telemetryService.startPolling(1500);

  // Listen to running process status changes and push to renderer
  processService.setOnRunningChanged((data) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('game:running-changed', data);
    }

    const settings = dbService.getSettings();
    if (data.isRunning) {
      const game = dbService.getGame(data.gameId);
      if (game) {
        fpsService.startForGame(game.name, game.exePath, settings);
      }
    } else {
      fpsService.stop();
    }
  });

  // Register IPC
  registerIpcHandlers(
    () => mainWindow,
    dbService,
    metadataService,
    processService,
    shortcutService,
    memoryService,
    scannerService,
    telemetryService,
    fpsService,
    getIconPath()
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
  telemetryService?.stopPolling();
  fpsService?.stop();
});

app.on('window-all-closed', () => {
  const settings = dbService?.getSettings();
  if (!settings?.runInTray || process.platform !== 'win32') {
    app.quit();
  }
});
