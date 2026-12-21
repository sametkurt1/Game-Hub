import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Game,
  AppSettings,
  SortOption,
  FilterOption,
  GameMetadata,
  GamePlatform,
  ViewMode,
} from '../types/game';
import { Sidebar, LibraryCounts } from './components/Sidebar';
import { Toolbar } from './components/Toolbar';
import { GameGrid } from './components/GameGrid';
import { GameList } from './components/GameList';
import { ContextMenu } from './components/ContextMenu';
import { ToastContainer, ToastMessage } from './components/Toast';
import { detectGamePlatform, PLATFORM_LABELS } from './utils/formatters';

// Lazy-loaded modals (deferred from critical startup path)
const AddGameModal = React.lazy(() =>
  import('./components/AddGameModal').then((m) => ({ default: m.AddGameModal }))
);
const GameDetailModal = React.lazy(() =>
  import('./components/GameDetailModal').then((m) => ({ default: m.GameDetailModal }))
);
const EditGameModal = React.lazy(() =>
  import('./components/EditGameModal').then((m) => ({ default: m.EditGameModal }))
);
const SettingsModal = React.lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);

const VIEW_MODE_STORAGE_KEY = 'gamehub:viewMode';

function getInitialViewMode(): ViewMode {
  try {
    const saved = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    if (saved === 'list' || saved === 'grid') return saved;
  } catch {
    // ignore storage errors
  }
  return 'grid';
}

function getFilterTitle(filter: FilterOption): string {
  switch (filter) {
    case 'all':
      return 'Tüm Oyunlar';
    case 'installed':
      return 'Yüklü';
    case 'favorites':
      return 'Favoriler';
    case 'recent':
      return 'Son Oynananlar';
    default: {
      if (filter.startsWith('platform:')) {
        const key = filter.slice('platform:'.length) as GamePlatform;
        return PLATFORM_LABELS[key] || 'Kaynak';
      }
      return 'Kütüphane';
    }
  }
}

const App: React.FC = () => {
  const [games, setGames] = useState<Game[]>([]);
  const [settings, setSettings] = useState<AppSettings>({
    runInTray: true,
    autoDownloadCovers: true,
    autoFetchMetadata: true,
    lowRamMode: true,
    minimizeOnGameLaunch: true,
    hideToTrayOnGameLaunch: false,
  });

  // Filters, sorting, view mode
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<FilterOption>('all');
  const [sortBy, setSortBy] = useState<SortOption>('dateAdded');
  const [viewMode, setViewMode] = useState<ViewMode>(getInitialViewMode);

  // Modals
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [selectedGameForDetail, setSelectedGameForDetail] = useState<Game | null>(null);
  const [selectedGameForEdit, setSelectedGameForEdit] = useState<Game | null>(null);

  // Context Menu
  const [contextMenu, setContextMenu] = useState<{
    isOpen: boolean;
    x: number;
    y: number;
    game: Game | null;
  }>({
    isOpen: false,
    x: 0,
    y: 0,
    game: null,
  });

  // Toasts
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const gamesRef = useRef<Game[]>(games);
  gamesRef.current = games;

  const handleViewModeChange = useCallback((mode: ViewMode) => {
    setViewMode(mode);
    try {
      window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
    } catch {
      // ignore storage errors
    }
  }, []);

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const addToast = useCallback(
    (type: ToastMessage['type'], message: string, title?: string) => {
      const id = `toast_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      setToasts((prev) => [...prev.slice(-4), { id, type, message, title }]);
      const timer = setTimeout(() => {
        toastTimersRef.current.delete(id);
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
      toastTimersRef.current.set(id, timer);
    },
    []
  );

  // Load Initial Data (parallelized with Promise.all to avoid IPC waterfalls)
  const loadInitialData = useCallback(async () => {
    try {
      if (!window.gameHub) return;
      const [loadedGames, loadedSettings] = await Promise.all([
        window.gameHub.getGames(),
        window.gameHub.getSettings(),
      ]);
      setGames(loadedGames);
      setSettings(loadedSettings);
    } catch (err) {
      console.error('Failed to load initial data:', err);
    }
  }, []);

  useEffect(() => {
    loadInitialData();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && window.gameHub) {
        if (gamesRef.current.some((g) => g.isRunning)) {
          window.gameHub.getGames().then(setGames).catch(() => {});
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    let unsubRunning: (() => void) | undefined;
    let unsubRam: (() => void) | undefined;

    if (window.gameHub) {
      unsubRunning = window.gameHub.onGameRunningChanged(
        ({ gameId, isRunning, playTime, lastPlayed }) => {
          setGames((prev) =>
            prev.map((g) => {
              if (g.id === gameId) {
                return {
                  ...g,
                  isRunning,
                  playTime,
                  lastPlayed: lastPlayed || g.lastPlayed,
                };
              }
              return g;
            })
          );

          setSelectedGameForDetail((prev) => {
            if (prev && prev.id === gameId) {
              return {
                ...prev,
                isRunning,
                playTime,
                lastPlayed: lastPlayed || prev.lastPlayed,
              };
            }
            return prev;
          });
        }
      );

      unsubRam = window.gameHub.onRamCleaned?.((data) => {
        addToast('success', data.message, 'RAM Temizlendi');
      });
    }

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      if (unsubRunning) unsubRunning();
      if (unsubRam) unsubRam();
      for (const timer of toastTimersRef.current.values()) {
        clearTimeout(timer);
      }
      toastTimersRef.current.clear();
    };
  }, [loadInitialData, addToast]);

  // Stabilized Actions
  const handleLaunchGame = useCallback(
    async (gameId: string) => {
      const game = gamesRef.current.find((g) => g.id === gameId);
      if (!game) return;

      try {
        const res = await window.gameHub.launchGame(gameId);
        if (res.success) {
          addToast('success', `${game.name} başlatıldı.`, 'Oyun Başlatıldı');
        } else {
          addToast('error', res.error || 'Oyun başlatılamadı.', 'Başlatma Hatası');
          const exists = await window.gameHub.verifyGameExe(gameId);
          setGames((prev) =>
            prev.map((g) => (g.id === gameId ? { ...g, isAvailable: exists } : g))
          );
        }
      } catch (err: unknown) {
        const errObj = err as Error;
        addToast('error', errObj?.message || 'Bilinmeyen bir hata oluştu.', 'Hata');
      }
    },
    [addToast]
  );

  const handleSelectGame = useCallback((game: Game) => {
    setSelectedGameForDetail(game);
  }, []);

  const handleOpenAddModal = useCallback(() => {
    setIsAddModalOpen(true);
  }, []);

  const handleOpenSettings = useCallback(() => {
    setIsSettingsOpen(true);
  }, []);

  const handleResetFilters = useCallback(() => {
    setSearchQuery('');
    setActiveFilter('all');
  }, []);

  const handleAddGame = async (data: {
    name: string;
    exePath: string;
    coverPath?: string | null;
    metadata?: GameMetadata;
  }) => {
    try {
      const newGame = await window.gameHub.addGame(data);
      setGames((prev) => [newGame, ...prev]);
      addToast('success', `${newGame.name} kütüphaneye eklendi.`, 'Eklendi');
    } catch (err: unknown) {
      const errObj = err as Error;
      addToast('error', errObj?.message || 'Oyun eklenemedi.', 'Hata');
      throw err;
    }
  };

  const handleUpdateGame = async (id: string, updates: Partial<Game>) => {
    try {
      const updated = await window.gameHub.updateGame(id, updates);
      setGames((prev) => prev.map((g) => (g.id === id ? updated : g)));
      if (selectedGameForDetail && selectedGameForDetail.id === id) {
        setSelectedGameForDetail(updated);
      }
      addToast('success', 'Oyun bilgileri güncellendi.', 'Güncellendi');
    } catch (err: unknown) {
      const errObj = err as Error;
      addToast('error', errObj?.message || 'Güncellenemedi.', 'Hata');
    }
  };

  const handleDeleteGame = async (id: string) => {
    const game = games.find((g) => g.id === id);
    if (!game) return;

    try {
      const success = await window.gameHub.deleteGame(id);
      if (success) {
        setGames((prev) => prev.filter((g) => g.id !== id));
        if (selectedGameForDetail?.id === id) setSelectedGameForDetail(null);
        if (selectedGameForEdit?.id === id) setSelectedGameForEdit(null);
        addToast('info', `${game.name} kütüphaneden kaldırıldı.`, 'Kaldırıldı');
      }
    } catch (err: unknown) {
      const errObj = err as Error;
      addToast('error', errObj?.message || 'Kaldırılamadı.', 'Hata');
    }
  };

  const handleToggleFavorite = useCallback(async (id: string) => {
    try {
      const updated = await window.gameHub.toggleFavorite(id);
      setGames((prev) => prev.map((g) => (g.id === id ? updated : g)));
      setSelectedGameForDetail((prev) => (prev?.id === id ? updated : prev));
    } catch (err) {
      console.warn('Toggle favorite error:', err);
    }
  }, []);

  const handleOpenFolder = async (id: string) => {
    try {
      const res = await window.gameHub.openGameFolder(id);
      if (!res.success) {
        addToast('error', res.error || 'Klasör açılamadı.', 'Hata');
      }
    } catch (err: unknown) {
      const errObj = err as Error;
      addToast('error', 'Klasör açılamadı: ' + errObj?.message, 'Hata');
    }
  };

  const handleShowExe = async (id: string) => {
    try {
      const res = await window.gameHub.showExeInFolder(id);
      if (!res.success) {
        addToast('error', res.error || 'Dosya konumu gösterilemedi.', 'Hata');
      }
    } catch (err: unknown) {
      const errObj = err as Error;
      addToast('error', 'Dosya konumu açılamadı: ' + errObj?.message, 'Hata');
    }
  };

  const handleVerifyExe = async (id: string) => {
    try {
      const exists = await window.gameHub.verifyGameExe(id);
      setGames((prev) => prev.map((g) => (g.id === id ? { ...g, isAvailable: exists } : g)));
      if (selectedGameForDetail?.id === id) {
        setSelectedGameForDetail((prev) => (prev ? { ...prev, isAvailable: exists } : null));
      }
      if (exists) {
        addToast('success', 'Oyun dosyası doğrulandı.', 'Dosya Mevcut');
      } else {
        addToast('warning', 'Oyun dosyası diskte bulunamadı.', 'Dosya Eksik');
      }
    } catch (err: unknown) {
      const errObj = err as Error;
      addToast('error', 'Doğrulama hatası: ' + errObj?.message, 'Hata');
    }
  };

  const handleChangeCover = async (gameId: string) => {
    try {
      const res = await window.gameHub.selectCoverImage();
      if (!res.canceled && res.filePath) {
        const newCoverPath = await window.gameHub.setCustomCoverForGame(gameId, res.filePath);
        if (newCoverPath) {
          setGames((prev) =>
            prev.map((g) => (g.id === gameId ? { ...g, coverPath: newCoverPath } : g))
          );
          if (selectedGameForDetail?.id === gameId) {
            setSelectedGameForDetail((prev) =>
              prev ? { ...prev, coverPath: newCoverPath } : null
            );
          }
          addToast('success', 'Kapak görseli güncellendi.', 'Güncellendi');
        }
      }
    } catch (err: unknown) {
      const errObj = err as Error;
      addToast('error', errObj?.message || 'Kapak değiştirilemedi.', 'Hata');
    }
  };

  const handleRelocateExe = async (gameId: string) => {
    try {
      const res = await window.gameHub.selectExeFile();
      if (!res.canceled && res.filePath) {
        const updated = await window.gameHub.updateGame(gameId, {
          exePath: res.filePath,
          isAvailable: true,
        });
        setGames((prev) => prev.map((g) => (g.id === gameId ? updated : g)));
        if (selectedGameForDetail?.id === gameId) {
          setSelectedGameForDetail(updated);
        }
        addToast('success', 'Oyun dosya konumu güncellendi.', 'Yol Güncellendi');
      }
    } catch (err: unknown) {
      const errObj = err as Error;
      addToast('error', errObj?.message || 'Dosya seçilemedi.', 'Hata');
    }
  };

  const handleContextMenu = useCallback((e: React.MouseEvent, game: Game) => {
    e.preventDefault();
    setContextMenu({
      isOpen: true,
      x: e.clientX,
      y: e.clientY,
      game,
    });
  }, []);

  const handleUpdateSettings = async (updates: Partial<AppSettings>) => {
    try {
      const updated = await window.gameHub.updateSettings(updates);
      setSettings(updated);
      addToast('success', 'Ayarlar kaydedildi.', 'Ayarlar');
    } catch (err: unknown) {
      const errObj = err as Error;
      addToast('error', errObj?.message || 'Ayarlar kaydedilemedi.', 'Hata');
    }
  };

  const handleOpenDataFolder = async () => {
    try {
      await window.gameHub.openDataFolder();
    } catch (err: unknown) {
      const errObj = err as Error;
      addToast('error', 'Klasör açılamadı: ' + errObj?.message, 'Hata');
    }
  };

  const handleTrimMemory = async () => {
    try {
      const res = await window.gameHub.cleanRamComplete();
      if (res.success) {
        addToast('success', res.message, 'RAM Temizlendi');
      } else {
        addToast('warning', res.message, 'Bilgi');
      }
      return res;
    } catch (err: unknown) {
      const errObj = err as Error;
      addToast('error', 'Bellek temizlenirken hata oluştu: ' + (errObj?.message || ''), 'Hata');
      return { success: false, message: 'Hata' };
    }
  };

  // Sidebar Counts
  const counts = useMemo<LibraryCounts>(() => {
    const platforms: Record<GamePlatform, number> = {
      steam: 0,
      epic: 0,
      gog: 0,
      xbox: 0,
      local: 0,
    };
    let installed = 0;
    let favorites = 0;
    let recent = 0;

    for (const g of games) {
      if (g.isAvailable !== false) installed++;
      if (g.favorite) favorites++;
      if (g.lastPlayed !== null) recent++;
      platforms[detectGamePlatform(g)]++;
    }

    return {
      all: games.length,
      installed,
      favorites,
      recent,
      platforms,
    };
  }, [games]);

  // Filtered and Sorted games list
  const filteredGames = useMemo(() => {
    const effectiveSort: SortOption =
      activeFilter === 'recent' && sortBy === 'dateAdded' ? 'lastPlayed' : sortBy;

    return games
      .filter((g) => {
        if (activeFilter === 'installed' && g.isAvailable === false) return false;
        if (activeFilter === 'favorites' && !g.favorite) return false;
        if (activeFilter === 'recent' && g.lastPlayed === null) return false;
        if (activeFilter.startsWith('platform:')) {
          const targetPlatform = activeFilter.slice('platform:'.length) as GamePlatform;
          if (detectGamePlatform(g) !== targetPlatform) return false;
        }

        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase().trim();
          const matchName = g.name.toLowerCase().includes(q);
          const matchDev = g.metadata?.developer?.toLowerCase().includes(q);
          const matchPub = g.metadata?.publisher?.toLowerCase().includes(q);
          const matchGenres = g.metadata?.genres?.some((genre) =>
            genre.toLowerCase().includes(q)
          );
          if (!matchName && !matchDev && !matchPub && !matchGenres) return false;
        }

        return true;
      })
      .sort((a, b) => {
        if (effectiveSort === 'name') {
          return a.name.localeCompare(b.name, 'tr-TR');
        }
        if (effectiveSort === 'dateAdded') {
          return new Date(b.dateAdded).getTime() - new Date(a.dateAdded).getTime();
        }
        if (effectiveSort === 'lastPlayed') {
          const timeA = a.lastPlayed ? new Date(a.lastPlayed).getTime() : 0;
          const timeB = b.lastPlayed ? new Date(b.lastPlayed).getTime() : 0;
          return timeB - timeA;
        }
        if (effectiveSort === 'playTime') {
          return b.playTime - a.playTime;
        }
        return 0;
      });
  }, [games, activeFilter, searchQuery, sortBy]);

  return (
    <div className="flex h-screen w-full bg-[var(--bg-canvas)] text-[var(--text-primary)] overflow-hidden">
      {/* Fixed Left Sidebar */}
      <Sidebar
        activeFilter={activeFilter}
        onFilterChange={setActiveFilter}
        counts={counts}
        onOpenAddModal={handleOpenAddModal}
        onOpenSettings={handleOpenSettings}
      />

      {/* Right Main Workspace */}
      <div className="flex-1 min-w-0 flex flex-col bg-[var(--bg-canvas)]">
        <Toolbar
          title={getFilterTitle(activeFilter)}
          visibleCount={filteredGames.length}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          sortBy={sortBy}
          onSortChange={setSortBy}
          viewMode={viewMode}
          onViewModeChange={handleViewModeChange}
          onOpenAddModal={handleOpenAddModal}
        />

        <main className="flex-1 min-h-0 flex flex-col overflow-y-auto overflow-x-hidden">
          {viewMode === 'grid' ? (
            <GameGrid
              games={filteredGames}
              totalLibraryCount={games.length}
              onLaunch={handleLaunchGame}
              onSelect={handleSelectGame}
              onToggleFavorite={handleToggleFavorite}
              onContextMenu={handleContextMenu}
              onOpenAddModal={handleOpenAddModal}
              onResetFilters={handleResetFilters}
            />
          ) : (
            <GameList
              games={filteredGames}
              totalLibraryCount={games.length}
              sortBy={sortBy}
              onSortChange={setSortBy}
              onLaunch={handleLaunchGame}
              onSelect={handleSelectGame}
              onToggleFavorite={handleToggleFavorite}
              onContextMenu={handleContextMenu}
              onOpenAddModal={handleOpenAddModal}
              onResetFilters={handleResetFilters}
            />
          )}
        </main>
      </div>

      {/* Lazy-loaded Native <dialog> Modals */}
      <React.Suspense fallback={null}>
        {isAddModalOpen && (
          <AddGameModal
            isOpen={isAddModalOpen}
            onClose={() => setIsAddModalOpen(false)}
            settings={settings}
            onSave={handleAddGame}
          />
        )}

        {selectedGameForDetail && (
          <GameDetailModal
            game={selectedGameForDetail}
            isOpen={!!selectedGameForDetail}
            onClose={() => setSelectedGameForDetail(null)}
            onLaunch={handleLaunchGame}
            onOpenFolder={handleOpenFolder}
            onShowExe={handleShowExe}
            onToggleFavorite={handleToggleFavorite}
            onEdit={(game) => {
              setSelectedGameForDetail(null);
              setSelectedGameForEdit(game);
            }}
            onDelete={handleDeleteGame}
            onChangeCover={handleChangeCover}
            onRelocateExe={handleRelocateExe}
          />
        )}

        {selectedGameForEdit && (
          <EditGameModal
            game={selectedGameForEdit}
            isOpen={!!selectedGameForEdit}
            onClose={() => setSelectedGameForEdit(null)}
            onSave={handleUpdateGame}
          />
        )}

        {isSettingsOpen && (
          <SettingsModal
            isOpen={isSettingsOpen}
            onClose={() => setIsSettingsOpen(false)}
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            onOpenDataFolder={handleOpenDataFolder}
            onTrimMemory={handleTrimMemory}
          />
        )}
      </React.Suspense>

      {/* Context Menu */}
      <ContextMenu
        game={contextMenu.game}
        x={contextMenu.x}
        y={contextMenu.y}
        isOpen={contextMenu.isOpen}
        onClose={() => setContextMenu((prev) => ({ ...prev, isOpen: false }))}
        onLaunch={handleLaunchGame}
        onEdit={(game) => setSelectedGameForEdit(game)}
        onChangeCover={handleChangeCover}
        onOpenFolder={handleOpenFolder}
        onShowExe={handleShowExe}
        onVerifyExe={handleVerifyExe}
        onDelete={handleDeleteGame}
      />

      {/* Toast Notifications */}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
};

export default App;
