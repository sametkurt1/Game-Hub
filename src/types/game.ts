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
  runInTray: boolean;
  autoDownloadCovers: boolean;
  autoFetchMetadata: boolean;
  lowRamMode?: boolean; // Reduce working set when a game starts
  minimizeOnGameLaunch?: boolean; // Minimize window when game starts
  hideToTrayOnGameLaunch?: boolean; // Hide to tray when game starts
}

export type SortOption = 'dateAdded' | 'name' | 'lastPlayed' | 'playTime';
export type GamePlatform = 'steam' | 'epic' | 'gog' | 'xbox' | 'local';
export type ViewMode = 'grid' | 'list';
export type FilterOption =
  | 'all'
  | 'installed'
  | 'favorites'
  | 'recent'
  | `platform:${GamePlatform}`;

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
  
  // Settings & Memory
  getSettings: () => Promise<AppSettings>;
  updateSettings: (settings: Partial<AppSettings>) => Promise<AppSettings>;
  openDataFolder: () => Promise<void>;
  trimMemory: () => Promise<{ success: boolean; message: string }>;
  cleanRamComplete: () => Promise<{ success: boolean; freedBytes: number; message: string }>;
  
  // Events
  onGameRunningChanged: (callback: (data: { gameId: string; isRunning: boolean; playTime: number; lastPlayed?: string }) => void) => () => void;
  onRamCleaned: (callback: (data: { message: string }) => void) => () => void;
}

declare global {
  interface Window {
    gameHub: GameHubAPI;
  }
}
