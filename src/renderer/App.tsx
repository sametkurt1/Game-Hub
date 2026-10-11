import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Game, AppSettings, SortOption, FilterOption, GameMetadata } from '../types/game';
import { Navbar } from './components/Navbar';
import { RecentGames } from './components/RecentGames';
import { GameGrid } from './components/GameGrid';
import { AddGameModal } from './components/AddGameModal';
import { GameDetailModal } from './components/GameDetailModal';
import { EditGameModal } from './components/EditGameModal';
import { SettingsModal } from './components/SettingsModal';
import { ContextMenu } from './components/ContextMenu';
import { ToastContainer, ToastMessage } from './components/Toast';
import { SystemDashboard } from './components/SystemDashboard';
import { ErrorBoundary } from './components/ErrorBoundary';

export const App: React.FC = () => {
  const [games, setGames] = useState<Game[]>([]);
  const [settings, setSettings] = useState<AppSettings>({
    launchOnStartup: false,
    runInTray: true,
    autoDownloadCovers: true,
    autoFetchMetadata: true,
    lowRamMode: true,
    minimizeOnGameLaunch: true,
    hideToTrayOnGameLaunch: false,
  });

  // Filters & sorting
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<FilterOption>('all');
  const [sortBy, setSortBy] = useState<SortOption>('dateAdded');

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

  const addToast = useCallback(
    (type: ToastMessage['type'], message: string, title?: string) => {
      const id = `toast_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      setToasts((prev) => [...prev, { id, type, message, title }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    []
  );

  const dismissToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  // Load Initial Data
  const loadGames = useCallback(async () => {
    try {
      if (window.gameHub) {
        const loaded = await window.gameHub.getGames();
        setGames(loaded);
      }
    } catch (err) {
      console.error('Failed to load games:', err);
    }
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      if (window.gameHub) {
        const loaded = await window.gameHub.getSettings();
        setSettings(loaded);
      }
    } catch (err) {
      console.error('Failed to load settings:', err);
    }
  }, []);

  useEffect(() => {
    loadGames();
    loadSettings();

    // Listen to real-time process monitoring events (Game running started/stopped, playtime updated)
    if (window.gameHub) {
      const unsubRunning = window.gameHub.onGameRunningChanged(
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

          // Also update detail modal if this game is currently opened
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

      const unsubRam = window.gameHub.onRamCleaned?.((data) => {
        addToast('success', data.message, '⚡ RAM Temizlendi');
      });

      return () => {
        unsubRunning();
        if (unsubRam) unsubRam();
      };
    }
  }, [loadGames, loadSettings, addToast]);

  // Actions
  const handleLaunchGame = async (gameId: string) => {
    const game = games.find((g) => g.id === gameId);
    if (!game) return;

    try {
      const res = await window.gameHub.launchGame(gameId);
      if (res.success) {
        addToast('success', `${game.name} başlatıldı.`, 'Oyun Başlatıldı');
      } else {
        addToast('error', res.error || 'Oyun başlatılamadı.', 'Başlatma Hatası');
        // Refresh availability
        const exists = await window.gameHub.verifyGameExe(gameId);
        setGames((prev) =>
          prev.map((g) => (g.id === gameId ? { ...g, isAvailable: exists } : g))
        );
      }
    } catch (err: any) {
      addToast('error', err?.message || 'Bilinmeyen bir hata oluştu.', 'Hata');
    }
  };

  const handleAddGame = async (data: {
    name: string;
    exePath: string;
    coverPath?: string | null;
    metadata?: GameMetadata;
  }) => {
    try {
      const newGame = await window.gameHub.addGame(data);
      setGames((prev) => [newGame, ...prev]);
      addToast('success', `${newGame.name} kütüphaneye eklendi!`, 'Başarılı');
    } catch (err: any) {
      addToast('error', err?.message || 'Oyun eklenemedi.', 'Hata');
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
    } catch (err: any) {
      addToast('error', err?.message || 'Güncellenemedi.', 'Hata');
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
    } catch (err: any) {
      addToast('error', err?.message || 'Kaldırılamadı.', 'Hata');
    }
  };

  const handleToggleFavorite = async (id: string) => {
    try {
      const updated = await window.gameHub.toggleFavorite(id);
      setGames((prev) => prev.map((g) => (g.id === id ? updated : g)));
      if (selectedGameForDetail?.id === id) {
        setSelectedGameForDetail(updated);
      }
    } catch (err: any) {
      console.warn('Toggle favorite error:', err);
    }
  };

  const handleOpenFolder = async (id: string) => {
    const res = await window.gameHub.openGameFolder(id);
    if (!res.success) {
      addToast('error', res.error || 'Klasör açılamadı.', 'Hata');
    }
  };

  const handleShowExe = async (id: string) => {
    const res = await window.gameHub.showExeInFolder(id);
    if (!res.success) {
      addToast('error', res.error || 'Dosya konumu gösterilemedi.', 'Hata');
    }
  };

  const handleVerifyExe = async (id: string) => {
    const exists = await window.gameHub.verifyGameExe(id);
    setGames((prev) => prev.map((g) => (g.id === id ? { ...g, isAvailable: exists } : g)));
    if (selectedGameForDetail?.id === id) {
      setSelectedGameForDetail((prev) => (prev ? { ...prev, isAvailable: exists } : null));
    }
    if (exists) {
      addToast('success', 'Oyun executable dosyası doğrulandı.', 'Dosya Mevcut');
    } else {
      addToast('warning', 'Oyun dosyası diskte bulunamadı.', 'Dosya Kayıp');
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
          addToast('success', 'Kapak görseli güncellendi.', 'Başarılı');
        }
      }
    } catch (err: any) {
      addToast('error', err?.message || 'Kapak değiştirilemedi.', 'Hata');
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
    } catch (err: any) {
      addToast('error', err?.message || 'Dosya seçilemedi.', 'Hata');
    }
  };

  const handleContextMenu = (e: React.MouseEvent, game: Game) => {
    e.preventDefault();
    setContextMenu({
      isOpen: true,
      x: e.clientX,
      y: e.clientY,
      game,
    });
  };

  const handleUpdateSettings = async (updates: Partial<AppSettings>) => {
    try {
      const updated = await window.gameHub.updateSettings(updates);
      setSettings(updated);
      addToast('success', 'Ayarlar kaydedildi.', 'Ayarlar');
    } catch (err: any) {
      addToast('error', err?.message || 'Ayarlar kaydedilemedi.', 'Hata');
    }
  };

  const handleCreateDesktopShortcut = async () => {
    try {
      const res = await window.gameHub.createDesktopShortcut();
      if (res.success) {
        addToast('success', res.message, 'Masaüstü Kısayolu');
      } else {
        addToast('error', res.message, 'Kısayol Hatası');
      }
    } catch (err: any) {
      addToast('error', err?.message || 'Kısayol oluşturulamadı.', 'Hata');
    }
  };

  const handleCreateStartMenuShortcut = async () => {
    try {
      const res = await window.gameHub.createStartMenuShortcut();
      if (res.success) {
        addToast('success', res.message, 'Başlat Menüsü');
      } else {
        addToast('error', res.message, 'Kısayol Hatası');
      }
    } catch (err: any) {
      addToast('error', err?.message || 'Kısayol oluşturulamadı.', 'Hata');
    }
  };

  const handleOpenDataFolder = async () => {
    try {
      await window.gameHub.openDataFolder();
    } catch (err: any) {
      addToast('error', 'Klasör açılamadı: ' + err?.message, 'Hata');
    }
  };

  const handleTrimMemory = async () => {
    try {
      const res = await window.gameHub.trimMemory();
      if (res.success) {
        addToast('success', res.message, 'RAM Temizlendi');
      } else {
        addToast('warning', res.message, 'Bilgi');
      }
      return res;
    } catch (err: any) {
      addToast('error', 'Bellek temizlenirken hata oluştu: ' + (err?.message || ''), 'Hata');
      return { success: false, message: 'Hata' };
    }
  };

  // Filtered and Sorted games list
  const filteredGames = useMemo(() => {
    return games
      .filter((g) => {
        // Filter by favorites
        if (activeFilter === 'favorites' && !g.favorite) return false;

        // Filter by search query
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
        if (sortBy === 'name') {
          return a.name.localeCompare(b.name, 'tr-TR');
        }
        if (sortBy === 'dateAdded') {
          return new Date(b.dateAdded).getTime() - new Date(a.dateAdded).getTime();
        }
        if (sortBy === 'lastPlayed') {
          const timeA = a.lastPlayed ? new Date(a.lastPlayed).getTime() : 0;
          const timeB = b.lastPlayed ? new Date(b.lastPlayed).getTime() : 0;
          return timeB - timeA;
        }
        if (sortBy === 'playTime') {
          return b.playTime - a.playTime;
        }
        return 0;
      });
  }, [games, activeFilter, searchQuery, sortBy]);

  const favoriteGamesCount = useMemo(() => games.filter((g) => g.favorite).length, [games]);

  return (
    <div className="flex flex-col h-screen w-full bg-[#0c0e14] text-slate-100 select-none overflow-hidden">
      {/* Top Navigation - Fixed at top */}
      <div className="shrink-0 z-30">
        <Navbar
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          activeFilter={activeFilter}
          onFilterChange={setActiveFilter}
          sortBy={sortBy}
          onSortChange={setSortBy}
          totalGames={games.length}
          favoriteGamesCount={favoriteGamesCount}
          onOpenAddModal={() => setIsAddModalOpen(true)}
          onOpenSettings={() => setIsSettingsOpen(true)}
        />
      </div>

      {/* Main Content Area - Scrollable */}
      <main className="flex-1 min-h-0 flex flex-col overflow-y-auto overflow-x-hidden">
        {activeFilter === 'system' ? (
          <ErrorBoundary fallbackTitle="Sistem Monitörü Yüklenemedi">
            <SystemDashboard onNotify={(msg) => addToast('success', msg, '⚡ Sistem & RAM')} />
          </ErrorBoundary>
        ) : (
          <>
            {/* Recent Games Shelf (only shown when not actively filtering by search) */}
            {!searchQuery && activeFilter === 'all' && (
              <RecentGames
                games={games}
                onLaunch={handleLaunchGame}
                onSelect={(game) => setSelectedGameForDetail(game)}
              />
            )}

            {/* Responsive Games Grid */}
            <GameGrid
              games={filteredGames}
              totalLibraryCount={games.length}
              onLaunch={handleLaunchGame}
              onSelect={(game) => setSelectedGameForDetail(game)}
              onToggleFavorite={handleToggleFavorite}
              onContextMenu={handleContextMenu}
              onOpenAddModal={() => setIsAddModalOpen(true)}
              onResetFilters={() => {
                setSearchQuery('');
                setActiveFilter('all');
              }}
            />
          </>
        )}
      </main>

      {/* Modals */}
      <AddGameModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        onSave={handleAddGame}
      />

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

      <EditGameModal
        game={selectedGameForEdit}
        isOpen={!!selectedGameForEdit}
        onClose={() => setSelectedGameForEdit(null)}
        onSave={handleUpdateGame}
      />

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        onCreateDesktopShortcut={handleCreateDesktopShortcut}
        onCreateStartMenuShortcut={handleCreateStartMenuShortcut}
        onOpenDataFolder={handleOpenDataFolder}
        onTrimMemory={handleTrimMemory}
      />

      {/* Custom Context Menu */}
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
