export interface GameMetadata {
  developer?: string;
  publisher?: string;
  releaseDate?: string;
  genres?: string[];
  summary?: string;
  steamAppId?: number;
}

export interface Game {
  id: string;
  name: string;
  exePath: string;
  coverPath: string | null;
  favorite: boolean;
  dateAdded: string; // ISO date string
  lastPlayed: string | null; // ISO date string
  playTime: number; // in seconds
  metadata?: GameMetadata;
  isAvailable?: boolean; // verified file existence
  isRunning?: boolean;
}

export interface AppSettings {
  launchOnStartup: boolean;
  runInTray: boolean;
  autoDownloadCovers: boolean;
  autoFetchMetadata: boolean;
  lowRamMode?: boolean; // Reduce RAM usage when a game starts
  minimizeOnGameLaunch?: boolean; // Minimize window when game starts
  hideToTrayOnGameLaunch?: boolean; // Hide to tray when game starts
  showFpsOverlay?: boolean; // Show in-game FPS and hardware HUD
  fpsOverlayPosition?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  fpsOverlayMode?: 'full' | 'compact';
  // MangoHud metric visibility. The HUD layout is unchanged; these only decide
  // which MangoHud metrics are rendered.
  fpsOverlayShowFrametime?: boolean;
  fpsOverlayShow1PercentLow?: boolean;
  fpsOverlayShow01PercentLow?: boolean;
  fpsOverlayShowMinMax?: boolean;
}

export type SortOption = 'dateAdded' | 'name' | 'lastPlayed' | 'playTime';
export type FilterOption = 'all' | 'favorites' | 'system';

export interface ExeCandidate {
  filePath: string;
  relativePath: string;
  fileName: string;
  sizeBytes: number;
  sizeFormatted: string;
  score: number;
}

export interface ScanFolderResult {
  folderPath: string;
  suggestedName: string;
  bestExe: ExeCandidate | null;
  candidates: ExeCandidate[];
}

export interface CpuTelemetry {
  model: string;
  physicalCores: number;
  logicalCores: number;
  usagePercent: number;
  perCorePercent: number[];
  baseSpeedMhz: number;
  boostSpeedMhz?: number;
  tempC?: number | null;
  powerW?: number | null;
}

export interface GpuTelemetry {
  name: string;
  usagePercent: number;
  memoryUsedMb: number;
  memoryTotalMb: number;
  tempC: number;
  powerW?: number;
  coreClockMhz?: number;
  memClockMhz?: number;
  driverVersion?: string;
}

export interface MemoryTelemetry {
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  usagePercent: number;
  standbyBytes?: number;
  committedPercent?: number;
  committedBytes?: number;
  commitLimitBytes?: number;
}

export interface DiskTelemetry {
  drive: string;
  totalGb: number;
  usedGb: number;
  freeGb: number;
  usagePercent: number;
}

/**
 * FPS / Frame Time telemetry surfaced by the MangoHud-derived metrics layer.
 *
 * Measurement: src/main/services/fps/*
 * All values are derived from the same real present timing data; there is no
 * separate FPS counter and no separate frame-time source.
 */
export interface FpsTelemetry {
  /** MangoHud `sw_stats.fps`: windowed FPS over `fps_sampling_period` (500 ms). */
  fps: number | null;
  /** MangoHud HUD value: `1000 / fps` (ms). Guaranteed consistent with `fps`. */
  frametimeMs: number | null;
  /** MangoHud `fpsMetrics` "1%" metric (default). */
  fps1PercentLow: number | null;
  /** MangoHud `fpsMetrics` "0.1%" metric (default). */
  fps01PercentLow?: number | null;
  /** MangoHud `fpsMetrics` "AVG" metric: `1000 / mean(frametimes)`. */
  fpsAvg?: number | null;
  /** Duration of the most recent frame (ms). Instantaneous, not smoothed. */
  frametimeLastMs?: number | null;
  /** MangoHud `min_frametime` over the last 200 frames (ms). */
  frametimeMinMs?: number | null;
  /** MangoHud `max_frametime` over the last 200 frames (ms). */
  frametimeMaxMs?: number | null;
  /** MangoHud `sw_stats.n_frames`: presents observed since start/reset. */
  frameCount?: number | null;
  graphicsApi?: string | null;
  appName: string | null;
  isActive: boolean;
}

export interface SystemMetrics {
  timestamp: number;
  cpu: CpuTelemetry;
  gpu: GpuTelemetry | null;
  memory: MemoryTelemetry;
  disks: DiskTelemetry[];
  fps: FpsTelemetry;
}

export interface GameHubAPI {
  // Game operations
  getGames: () => Promise<Game[]>;
  addGame: (gameData: { name: string; exePath: string; coverPath?: string | null; metadata?: GameMetadata }) => Promise<Game>;
  updateGame: (id: string, updates: Partial<Game>) => Promise<Game>;
  deleteGame: (id: string) => Promise<boolean>;
  toggleFavorite: (id: string) => Promise<Game>;
  
  // Game Execution & Files
  launchGame: (id: string) => Promise<{ success: boolean; error?: string }>;
  openGameFolder: (id: string) => Promise<{ success: boolean; error?: string }>;
  showExeInFolder: (id: string) => Promise<{ success: boolean; error?: string }>;
  verifyGameExe: (id: string) => Promise<boolean>;
  
  // Dialogs & Native interactions
  selectExeFile: () => Promise<{ canceled: boolean; filePath?: string; suggestedName?: string }>;
  selectCoverImage: () => Promise<{ canceled: boolean; filePath?: string }>;
  selectGameFolder: () => Promise<{ canceled: boolean; folderPath?: string; scanResult?: ScanFolderResult }>;
  scanFolder: (folderPath: string) => Promise<ScanFolderResult>;
  
  // Metadata & Covers
  searchMetadataAndCover: (query: string) => Promise<{
    name?: string;
    coverUrl?: string;
    developer?: string;
    publisher?: string;
    releaseDate?: string;
    genres?: string[];
    summary?: string;
    steamAppId?: number;
  } | null>;
  downloadCoverForGame: (gameId: string, imageUrl: string) => Promise<string | null>;
  setCustomCoverForGame: (gameId: string, imageSourcePath: string) => Promise<string | null>;
  
  // Settings & System
  getSettings: () => Promise<AppSettings>;
  updateSettings: (settings: Partial<AppSettings>) => Promise<AppSettings>;
  createDesktopShortcut: () => Promise<{ success: boolean; message: string }>;
  createStartMenuShortcut: () => Promise<{ success: boolean; message: string }>;
  openDataFolder: () => Promise<void>;
  trimMemory: () => Promise<{ success: boolean; message: string }>;
  cleanRamComplete: () => Promise<{ success: boolean; freedBytes: number; message: string }>;
  getSystemMetrics: () => Promise<SystemMetrics>;
  toggleFpsOverlay: (show: boolean, position?: string, mode?: string) => Promise<boolean>;
  applyFpsOverlaySettings: (settings: Partial<AppSettings>) => Promise<boolean>;
  openSystemMonitorExternal: () => Promise<{ success: boolean; error?: string }>;
  isElevated: () => Promise<boolean>;
  relaunchAsAdmin: () => Promise<boolean>;
  
  // Events
  onGameRunningChanged: (callback: (data: { gameId: string; isRunning: boolean; playTime: number; lastPlayed?: string }) => void) => () => void;
  onSystemMetricsUpdate: (callback: (metrics: SystemMetrics) => void) => () => void;
  onRamCleaned: (callback: (data: { message: string }) => void) => () => void;
}

declare global {
  interface Window {
    gameHub: GameHubAPI;
  }
}
