import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  Game,
  AppSettings,
  GameMetadata,
  SystemMetrics,
  ScanFolderResult,
  GameHubAPI,
} from '../types/game';

export const tauriGameHub: GameHubAPI = {
  // Game operations
  getGames: async (): Promise<Game[]> => {
    return await invoke<Game[]>('get_games');
  },

  addGame: async (gameData: {
    name: string;
    exePath: string;
    coverPath?: string | null;
    metadata?: GameMetadata;
  }): Promise<Game> => {
    return await invoke<Game>('add_game', { payload: gameData });
  },

  updateGame: async (id: string, updates: Partial<Game>): Promise<Game> => {
    return await invoke<Game>('update_game', { id, updates });
  },

  deleteGame: async (id: string): Promise<boolean> => {
    return await invoke<boolean>('delete_game', { id });
  },

  toggleFavorite: async (id: string): Promise<Game> => {
    return await invoke<Game>('toggle_favorite', { id });
  },

  // Game Execution & Files
  launchGame: async (id: string): Promise<{ success: boolean; error?: string }> => {
    return await invoke<{ success: boolean; error?: string }>('launch_game', { id });
  },

  openGameFolder: async (id: string): Promise<{ success: boolean; error?: string }> => {
    try {
      await invoke('open_game_folder', { id });
      return { success: true };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  },

  showExeInFolder: async (id: string): Promise<{ success: boolean; error?: string }> => {
    try {
      await invoke('show_exe_in_folder', { id });
      return { success: true };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  },

  verifyGameExe: async (id: string): Promise<boolean> => {
    return await invoke<boolean>('verify_game_exe', { id });
  },

  // Dialogs & Native interactions
  selectExeFile: async (): Promise<{ canceled: boolean; filePath?: string; suggestedName?: string }> => {
    return await invoke<{ canceled: boolean; filePath?: string; suggestedName?: string }>('select_exe_file');
  },

  selectCoverImage: async (): Promise<{ canceled: boolean; filePath?: string }> => {
    return await invoke<{ canceled: boolean; filePath?: string }>('select_cover_image');
  },

  selectGameFolder: async (): Promise<{ canceled: boolean; folderPath?: string; scanResult?: ScanFolderResult }> => {
    return await invoke<{ canceled: boolean; folderPath?: string; scanResult?: ScanFolderResult }>('select_game_folder');
  },

  scanFolder: async (folderPath: string): Promise<ScanFolderResult> => {
    return await invoke<ScanFolderResult>('scan_folder', { folderPath });
  },

  // Metadata & Covers
  searchMetadataAndCover: async (query: string) => {
    return await invoke<any>('search_metadata', { query });
  },

  downloadCoverForGame: async (gameId: string, imageUrl: string): Promise<string | null> => {
    return await invoke<string | null>('download_cover_for_game', { gameId, imageUrl });
  },

  setCustomCoverForGame: async (gameId: string, imageSourcePath: string): Promise<string | null> => {
    return await invoke<string | null>('set_custom_cover_for_game', { gameId, imageSourcePath });
  },

  // Settings & System
  getSettings: async (): Promise<AppSettings> => {
    return await invoke<AppSettings>('get_settings');
  },

  updateSettings: async (settings: Partial<AppSettings>): Promise<AppSettings> => {
    return await invoke<AppSettings>('update_settings', { settings });
  },

  openDataFolder: async (): Promise<void> => {
    await invoke('open_data_folder');
  },

  trimMemory: async (): Promise<{ success: boolean; message: string }> => {
    return await invoke<{ success: boolean; message: string }>('trim_memory');
  },

  cleanRamComplete: async (): Promise<{ success: boolean; freedBytes: number; message: string }> => {
    return await invoke<{ success: boolean; freedBytes: number; message: string }>('clean_ram_complete');
  },

  getSystemMetrics: async (): Promise<SystemMetrics> => {
    return await invoke<SystemMetrics>('get_system_metrics');
  },

  subscribeTelemetry: async (): Promise<void> => {
    await invoke('subscribe_telemetry');
  },

  unsubscribeTelemetry: async (): Promise<void> => {
    await invoke('unsubscribe_telemetry');
  },

  // Events
  onGameRunningChanged: (
    callback: (data: { gameId: string; isRunning: boolean; playTime: number; lastPlayed?: string }) => void
  ) => {
    let active = true;
    let unlistenFn: (() => void) | null = null;

    listen<{ gameId: string; isRunning: boolean; playTime: number; lastPlayed?: string }>(
      'game:running-changed',
      (event) => {
        if (active) callback(event.payload);
      }
    ).then((fn) => {
      if (!active) {
        fn();
      } else {
        unlistenFn = fn;
      }
    });

    return () => {
      active = false;
      if (unlistenFn) unlistenFn();
    };
  },

  onSystemMetricsUpdate: (callback: (metrics: SystemMetrics) => void) => {
    let active = true;
    let unlistenFn: (() => void) | null = null;

    listen<SystemMetrics>('system:metrics-updated', (event) => {
      if (active) callback(event.payload);
    }).then((fn) => {
      if (!active) {
        fn();
      } else {
        unlistenFn = fn;
      }
    });

    return () => {
      active = false;
      if (unlistenFn) unlistenFn();
    };
  },

  onRamCleaned: (callback: (data: { message: string }) => void) => {
    let active = true;
    let unlistenFn: (() => void) | null = null;

    listen<{ message: string }>('system:ram-cleaned', (event) => {
      if (active) callback(event.payload);
    }).then((fn) => {
      if (!active) {
        fn();
      } else {
        unlistenFn = fn;
      }
    });

    return () => {
      active = false;
      if (unlistenFn) unlistenFn();
    };
  },
};

// Initialize window.gameHub
if (typeof window !== 'undefined') {
  window.gameHub = tauriGameHub;
}
