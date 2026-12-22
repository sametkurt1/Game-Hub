import React, { useState, useEffect } from 'react';
import {
  Play,
  Star,
  AlertTriangle,
  Gamepad2,
  MoreHorizontal,
  Plus,
  SearchX,
  ArrowDown,
} from 'lucide-react';
import { Game, SortOption } from '../../types/game';
import {
  formatPlayTime,
  formatLastPlayed,
  getCoverImageUrl,
  detectGamePlatform,
  getPlatformLabel,
} from '../utils/formatters';

interface GameListProps {
  games: Game[];
  totalLibraryCount: number;
  sortBy: SortOption;
  onSortChange: (sort: SortOption) => void;
  onLaunch: (gameId: string) => void;
  onSelect: (game: Game) => void;
  onToggleFavorite: (gameId: string) => void;
  onContextMenu: (e: React.MouseEvent, game: Game) => void;
  onOpenAddModal: () => void;
  onResetFilters: () => void;
}

const GameListRow = React.memo<{
  game: Game;
  index: number;
  onLaunch: (gameId: string) => void;
  onSelect: (game: Game) => void;
  onToggleFavorite: (gameId: string) => void;
  onContextMenu: (e: React.MouseEvent, game: Game) => void;
}>(({ game, index, onLaunch, onSelect, onToggleFavorite, onContextMenu }) => {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [game.coverPath]);

  const coverUrl = !imgError ? getCoverImageUrl(game.coverPath) : null;
  const platformLabel = getPlatformLabel(detectGamePlatform(game));

  return (
    <tr
      onClick={() => onSelect(game)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onLaunch(game.id);
      }}
      onContextMenu={(e) => onContextMenu(e, game)}
      className={`group h-11 border-b border-[var(--border-hairline)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer select-none ${
        index >= 16 ? 'list-row-deferred' : ''
      }`}
    >
      {/* Cover + Title */}
      <td className="pl-4 pr-3 py-1.5 max-w-0 w-full">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-6 h-8 rounded-[4px] overflow-hidden bg-[var(--bg-surface)] border border-[var(--border-hairline)] shrink-0 flex items-center justify-center">
            {coverUrl ? (
              <img
                src={coverUrl}
                alt=""
                onError={() => setImgError(true)}
                loading={index < 16 ? 'eager' : 'lazy'}
                decoding="async"
                className="w-full h-full object-cover"
              />
            ) : (
              <Gamepad2 className="w-3.5 h-3.5 text-[var(--text-muted)]" />
            )}
          </div>

          <div className="flex items-center gap-2 min-w-0">
            {game.isRunning && (
              <span
                title="Çalışıyor"
                className="w-1.5 h-1.5 rounded-full bg-[var(--status-running)] shrink-0"
              />
            )}
            {!game.isRunning && game.isAvailable === false && (
              <AlertTriangle
                className="w-3.5 h-3.5 text-[var(--status-danger)] shrink-0"
                aria-label="Dosya bulunamadı"
              />
            )}
            <span
              title={game.name}
              className="text-[13px] font-medium text-[var(--text-primary)] truncate"
            >
              {game.name}
            </span>
          </div>
        </div>
      </td>

      {/* Platform */}
      <td className="px-3 py-1.5 text-[12px] text-[var(--text-secondary)] whitespace-nowrap">
        {platformLabel}
      </td>

      {/* Play Time */}
      <td className="px-3 py-1.5 text-[12px] text-[var(--text-secondary)] tabular-nums text-right whitespace-nowrap">
        {game.isRunning ? (
          <span className="text-[var(--status-running)] font-medium">Çalışıyor</span>
        ) : (
          formatPlayTime(game.playTime)
        )}
      </td>

      {/* Last Played */}
      <td className="px-3 py-1.5 text-[12px] text-[var(--text-muted)] tabular-nums text-right whitespace-nowrap">
        {formatLastPlayed(game.lastPlayed)}
      </td>

      {/* Actions */}
      <td className="pl-3 pr-4 py-1.5 whitespace-nowrap">
        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleFavorite(game.id);
            }}
            title={game.favorite ? 'Favorilerden Çıkar' : 'Favorilere Ekle'}
            aria-label={game.favorite ? 'Favorilerden Çıkar' : 'Favorilere Ekle'}
            className={`w-7 h-7 rounded-[6px] flex items-center justify-center transition-colors cursor-pointer ${
              game.favorite
                ? 'text-[var(--status-warning)] hover:bg-[var(--bg-active)]'
                : 'text-[var(--text-muted)] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-[var(--text-primary)] hover:bg-[var(--bg-active)]'
            }`}
          >
            <Star className={`w-3.5 h-3.5 ${game.favorite ? 'fill-current' : ''}`} />
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onLaunch(game.id);
            }}
            className={`h-7 px-2.5 rounded-[6px] text-[12px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
              game.isRunning
                ? 'bg-[var(--status-running-bg)] text-[var(--status-running)]'
                : 'bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)]'
            }`}
          >
            <Play className="w-3 h-3 fill-current" />
            <span>{game.isRunning ? 'Açık' : 'Oyna'}</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onContextMenu(e, game);
            }}
            title="Diğer İşlemler"
            aria-label="Diğer İşlemler"
            className="w-7 h-7 rounded-[6px] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-active)] transition-colors cursor-pointer"
          >
            <MoreHorizontal className="w-3.5 h-3.5" />
          </button>
        </div>
      </td>
    </tr>
  );
});

export const GameList = React.memo<GameListProps>(({
  games,
  totalLibraryCount,
  sortBy,
  onSortChange,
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
    <div className="w-full pb-16">
      <table className="w-full border-collapse text-left">
        <thead className="sticky top-0 z-10 bg-[var(--bg-canvas)] border-b border-[var(--border-hairline)]">
          <tr className="h-8 text-[11px] font-medium uppercase tracking-[0.04em] text-[var(--text-muted)] select-none">
            <th scope="col" className="pl-4 pr-3 font-medium">
              <button
                type="button"
                onClick={() => onSortChange('name')}
                className="inline-flex items-center gap-1 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                <span>Oyun</span>
                {sortBy === 'name' && <ArrowDown className="w-3 h-3 text-[var(--accent-hover)]" />}
              </button>
            </th>
            <th scope="col" className="px-3 font-medium w-28">
              Kaynak
            </th>
            <th scope="col" className="px-3 font-medium text-right w-32">
              <button
                type="button"
                onClick={() => onSortChange('playTime')}
                className="inline-flex items-center justify-end gap-1 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                <span>Süre</span>
                {sortBy === 'playTime' && <ArrowDown className="w-3 h-3 text-[var(--accent-hover)]" />}
              </button>
            </th>
            <th scope="col" className="px-3 font-medium text-right w-36">
              <button
                type="button"
                onClick={() => onSortChange('lastPlayed')}
                className="inline-flex items-center justify-end gap-1 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                <span>Son Oynanma</span>
                {sortBy === 'lastPlayed' && <ArrowDown className="w-3 h-3 text-[var(--accent-hover)]" />}
              </button>
            </th>
            <th scope="col" className="pl-3 pr-4 font-medium text-right w-36">
              <span className="sr-only">İşlemler</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {games.map((game, index) => (
            <GameListRow
              key={game.id}
              game={game}
              index={index}
              onLaunch={onLaunch}
              onSelect={onSelect}
              onToggleFavorite={onToggleFavorite}
              onContextMenu={onContextMenu}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
});
