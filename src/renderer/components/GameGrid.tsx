import React from 'react';
import { Gamepad2, Plus, SearchX } from 'lucide-react';
import { Game } from '../../types/game';
import { GameCard } from './GameCard';

interface GameGridProps {
  games: Game[];
  totalLibraryCount: number;
  onLaunch: (gameId: string) => void;
  onSelect: (game: Game) => void;
  onToggleFavorite: (gameId: string) => void;
  onContextMenu: (e: React.MouseEvent, game: Game) => void;
  onOpenAddModal: () => void;
  onResetFilters: () => void;
}

export const GameGrid = React.memo<GameGridProps>(({
  games,
  totalLibraryCount,
  onLaunch,
  onSelect,
  onToggleFavorite,
  onContextMenu,
  onOpenAddModal,
  onResetFilters,
}) => {
  if (totalLibraryCount === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center min-h-[50vh]">
        <Gamepad2 className="w-8 h-8 text-[var(--text-muted)] mb-3" />
        <p className="text-[13px] font-medium text-[var(--text-primary)] mb-1">
          Kütüphane boş
        </p>
        <p className="text-[12px] text-[var(--text-muted)] mb-5 max-w-xs">
          Başlatıcı dosyasını (.exe) veya oyun klasörünü ekleyerek kütüphanenizi oluşturun.
        </p>
        <button
          type="button"
          onClick={onOpenAddModal}
          className="h-8 px-3.5 bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[12px] font-medium rounded-[6px] flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Oyun Ekle</span>
        </button>
      </div>
    );
  }

  if (games.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center min-h-[50vh]">
        <SearchX className="w-7 h-7 text-[var(--text-muted)] mb-3" />
        <p className="text-[13px] font-medium text-[var(--text-primary)] mb-1">
          Eşleşen oyun bulunamadı
        </p>
        <p className="text-[12px] text-[var(--text-muted)] mb-4">
          Arama sorgusunu veya aktif filtreyi değiştirin.
        </p>
        <button
          type="button"
          onClick={onResetFilters}
          className="h-7 px-3 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] text-[12px] font-medium rounded-[6px] border border-[var(--border-subtle)] transition-colors cursor-pointer"
        >
          Filtreleri Sıfırla
        </button>
      </div>
    );
  }

  return (
    <div className="p-4 pb-10">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(152px,1fr))] gap-x-4 gap-y-5">
        {games.map((game, index) => (
          <GameCard
            key={game.id}
            game={game}
            index={index}
            onLaunch={onLaunch}
            onSelect={onSelect}
            onToggleFavorite={onToggleFavorite}
            onContextMenu={onContextMenu}
          />
        ))}
      </div>
    </div>
  );
});
