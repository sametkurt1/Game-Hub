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
  // 1. Initial Empty State (No games in library at all)
  if (totalLibraryCount === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-12 text-center min-h-[60vh]">
        <div className="w-20 h-20 rounded-2xl bg-gradient-to-tr from-violet-600/20 to-indigo-600/20 border border-violet-500/30 flex items-center justify-center mb-6 shadow-xl shadow-violet-500/10">
          <Gamepad2 className="w-10 h-10 text-violet-400" />
        </div>

        <h2 className="text-xl font-bold text-slate-100 mb-2">
          Henüz oyun eklenmedi.
        </h2>
        <p className="text-sm text-slate-400 max-w-sm mb-8 leading-relaxed">
          Oyunlarını Game Hub'a ekleyerek tek bir yerden başlatabilirsin.
        </p>

        <button
          onClick={onOpenAddModal}
          className="flex items-center gap-2.5 px-6 py-3 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-semibold rounded-xl shadow-xl shadow-violet-600/30 hover:shadow-violet-600/45 transition-all transform hover:-translate-y-0.5 active:scale-95 cursor-pointer"
        >
          <Plus className="w-5 h-5" />
          <span>+ İlk Oyunu Ekle</span>
        </button>
      </div>
    );
  }

  // 2. Filter Empty State (Search or Favorite resulted in 0 items)
  if (games.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-12 text-center min-h-[50vh]">
        <div className="w-16 h-16 rounded-2xl bg-slate-800/50 border border-slate-700/50 flex items-center justify-center mb-4 text-slate-400">
          <SearchX className="w-8 h-8" />
        </div>
        <h3 className="text-base font-semibold text-slate-200 mb-1">
          Eşleşen oyun bulunamadı
        </h3>
        <p className="text-xs text-slate-400 mb-5 max-w-xs">
          Arama terimini değiştirebilir veya filtreleri sıfırlayabilirsiniz.
        </p>
        <button
          onClick={onResetFilters}
          className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-xl border border-slate-700 transition-colors cursor-pointer"
        >
          Filtreleri Sıfırla
        </button>
      </div>
    );
  }

  // 3. Grid of Game Cards
  return (
    <div className="flex-1 p-6 pb-24">
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5">
        {games.map((game) => (
          <GameCard
            key={game.id}
            game={game}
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
