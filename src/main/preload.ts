import { contextBridge, ipcRenderer } from 'electron';
import { Game, AppSettings, GameMetadata, SystemMetrics } from '../types/game';

contextBridge.exposeInMainWorld('gameHub', {
  getGames: (): Promise<Game[]> => ipcRenderer.invoke('games:get'),
  addGame: (gameData: { name: string; exePath: string; coverPath?: string | null; metadata?: GameMetadata }) =>
    ipcRenderer.invoke('games:add', gameData),
  updateGame: (id: string, updates: Partial<Game>) => ipcRenderer.invoke('games:update', id, updates),
  deleteGame: (id: string) => ipcRenderer.invoke('games:delete', id),
  toggleFavorite: (id: string) => ipcRenderer.invoke('games:toggle-favorite', id),

  launchGame: (id: string) => ipcRenderer.invoke('games:launch', id),
  openGameFolder: (id: string) => ipcRenderer.invoke('games:open-folder', id),
  showExeInFolder: (id: string) => ipcRenderer.invoke('games:show-exe', id),
  verifyGameExe: (id: string) => ipcRenderer.invoke('games:verify-exe', id),

  selectExeFile: () => ipcRenderer.invoke('dialog:select-exe'),
  selectCoverImage: () => ipcRenderer.invoke('dialog:select-cover'),
  selectGameFolder: () => ipcRenderer.invoke('dialog:select-game-folder'),
  scanFolder: (folderPath: string) => ipcRenderer.invoke('scanner:scan-folder', folderPath),

  searchMetadataAndCover: (query: string) => ipcRenderer.invoke('metadata:search', query),
  downloadCoverForGame: (gameId: string, imageUrl: string) =>
    ipcRenderer.invoke('metadata:download-cover', gameId, imageUrl),
  setCustomCoverForGame: (gameId: string, imageSourcePath: string) =>
    ipcRenderer.invoke('metadata:set-custom-cover', gameId, imageSourcePath),

  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke('settings:get'),
  updateSettings: (settings: Partial<AppSettings>): Promise<AppSettings> =>
    ipcRenderer.invoke('settings:update', settings),
  openDataFolder: () => ipcRenderer.invoke('system:open-data-folder'),
  trimMemory: () => ipcRenderer.invoke('system:trim-memory'),
  cleanRamComplete: () => ipcRenderer.invoke('system:clean-ram-complete'),
  getSystemMetrics: (): Promise<SystemMetrics> => ipcRenderer.invoke('system:get-metrics'),
  subscribeTelemetry: () => ipcRenderer.invoke('telemetry:subscribe'),
  unsubscribeTelemetry: () => ipcRenderer.invoke('telemetry:unsubscribe'),

  onGameRunningChanged: (
    callback: (data: { gameId: string; isRunning: boolean; playTime: number; lastPlayed?: string }) => void
  ) => {
    const listener = (_event: Electron.IpcRendererEvent, data: { gameId: string; isRunning: boolean; playTime: number; lastPlayed?: string }) => callback(data);
    ipcRenderer.on('game:running-changed', listener);
    return () => {
      ipcRenderer.removeListener('game:running-changed', listener);
    };
  },

  onSystemMetricsUpdate: (callback: (metrics: SystemMetrics) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: SystemMetrics) => callback(data);
    ipcRenderer.on('system:metrics-updated', listener);
    return () => {
      ipcRenderer.removeListener('system:metrics-updated', listener);
    };
  },

  onRamCleaned: (callback: (data: { message: string }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: { message: string }) => callback(data);
    ipcRenderer.on('system:ram-cleaned', listener);
    return () => {
      ipcRenderer.removeListener('system:ram-cleaned', listener);
    };
  },
});
