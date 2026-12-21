import React, { useState, useEffect, useRef } from 'react';
import { Play, Star, AlertTriangle, Gamepad2, MoreHorizontal } from 'lucide-react';
import { Game } from '../../types/game';
import {
  formatPlayTime,
  getCoverImageUrl,
  detectGamePlatform,
  getPlatformLabel,
} from '../utils/formatters';

interface GameCardProps {
  game: Game;
  index: number;
  onLaunch: (gameId: string) => void;
  onSelect: (game: Game) => void;
  onToggleFavorite: (gameId: string) => void;
  onContextMenu: (e: React.MouseEvent, game: Game) => void;
}

export const GameCard = React.memo<GameCardProps>(
  ({ game, index, onLaunch, onSelect, onToggleFavorite, onContextMenu }) => {
    const [imgError, setImgError] = useState(false);
    const clickTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
      setImgError(false);
    }, [game.coverPath]);

    useEffect(() => {
      return () => {
        if (clickTimeoutRef.current) {
          clearTimeout(clickTimeoutRef.current);
        }
      };
    }, []);

    const coverUrl = !imgError ? getCoverImageUrl(game.coverPath) : null;
    const platformLabel = getPlatformLabel(detectGamePlatform(game));

    const handleClick = () => {
      if (clickTimeoutRef.current) {
        clearTimeout(clickTimeoutRef.current);
        clickTimeoutRef.current = null;
        return;
      }
      clickTimeoutRef.current = setTimeout(() => {
        onSelect(game);
        clickTimeoutRef.current = null;
      }, 200);
    };

    const handleDoubleClick = (e: React.MouseEvent) => {
      e.stopPropagation();
      if (clickTimeoutRef.current) {
        clearTimeout(clickTimeoutRef.current);
        clickTimeoutRef.current = null;
      }
      onLaunch(game.id);
    };

    const handlePlayClick = (e: React.MouseEvent) => {
      e.stopPropagation();
      onLaunch(game.id);
    };

    const handleFavoriteClick = (e: React.MouseEvent) => {
      e.stopPropagation();
      onToggleFavorite(game.id);
    };

    const handleMenuClick = (e: React.MouseEvent) => {
      e.stopPropagation();
      onContextMenu(e, game);
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        onSelect(game);
      }
    };

    return (
      <article
        tabIndex={0}
        onClick={handleClick}
        onDoubleClick={handleDoubleClick}
        onContextMenu={(e) => onContextMenu(e, game)}
        onKeyDown={handleKeyDown}
        className={`group flex flex-col cursor-pointer select-none rounded-[6px] focus-visible:outline-[1.5px] focus-visible:outline-[var(--accent-hover)] focus-visible:outline-offset-2 ${
          index >= 12 ? 'grid-item-deferred' : ''
        }`}
      >
        {/* 2:3 Poster Cover — artwork-first, zero permanent text overlay */}
        <div className="relative aspect-[2/3] w-full rounded-[6px] overflow-hidden bg-[var(--bg-surface)] border border-[var(--border-hairline)] group-hover:border-[var(--border-strong)] transition-colors">
          {coverUrl ? (
            <img
              src={coverUrl}
              alt={game.name}
              onError={() => setImgError(true)}
              className={`w-full h-full object-cover ${
                game.isAvailable === false ? 'opacity-50 grayscale' : ''
              }`}
              loading={index < 12 ? 'eager' : 'lazy'}
              decoding="async"
            />
          ) : (
            <div className="w-full h-full bg-[var(--bg-surface)] flex flex-col items-center justify-center p-4 text-center gap-2.5">
              <Gamepad2 className="w-7 h-7 text-[var(--text-muted)]" />
              <span className="text-[12px] font-medium text-[var(--text-secondary)] line-clamp-3 leading-snug">
                {game.name}
              </span>
            </div>
          )}

          {/* Hover / Focus Action Controls (clean, non-intrusive) */}
          <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 group-focus-within:bg-black/30 transition-colors pointer-events-none" />

          {/* Top-right favorite & menu controls on hover (or when favorited) */}
          <div className="absolute top-2 right-2 flex items-center gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
            <button
              type="button"
              onClick={handleFavoriteClick}
              title={game.favorite ? 'Favorilerden Çıkar' : 'Favorilere Ekle'}
              aria-label={game.favorite ? 'Favorilerden Çıkar' : 'Favorilere Ekle'}
              className="w-7 h-7 rounded-[6px] bg-[#09090b]/85 hover:bg-[#09090b] border border-[var(--border-subtle)] flex items-center justify-center transition-colors cursor-pointer"
            >
              <Star
                className={`w-3.5 h-3.5 ${
                  game.favorite
                    ? 'text-[var(--status-warning)] fill-[var(--status-warning)]'
                    : 'text-[var(--text-secondary)]'
                }`}
              />
            </button>
            <button
              type="button"
              onClick={handleMenuClick}
              title="Diğer İşlemler"
              aria-label="Diğer İşlemler"
              className="w-7 h-7 rounded-[6px] bg-[#09090b]/85 hover:bg-[#09090b] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Bottom-right Play Button on hover / focus */}
          <button
            type="button"
            onClick={handlePlayClick}
            title={game.isRunning ? 'Çalışıyor' : `${game.name} — Oyna`}
            aria-label={`${game.name} başlat`}
            className={`absolute bottom-2 right-2 h-8 px-3 rounded-[6px] text-[12px] font-medium flex items-center gap-1.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity cursor-pointer ${
              game.isRunning
                ? 'bg-[var(--bg-surface)] text-[var(--status-running)] border border-[var(--border-subtle)]'
                : 'bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)]'
            }`}
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>{game.isRunning ? 'Çalışıyor' : 'Oyna'}</span>
          </button>
        </div>

        {/* Below-cover metadata: crisp 2-line hierarchy */}
        <div className="pt-2 px-0.5 flex flex-col gap-0.5 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            {game.isRunning && (
              <span
                title="Çalışıyor"
                className="w-1.5 h-1.5 rounded-full bg-[var(--status-running)] shrink-0"
              />
            )}
            {!game.isRunning && game.isAvailable === false && (
              <AlertTriangle
                className="w-3 h-3 text-[var(--status-danger)] shrink-0"
                aria-label="Dosya bulunamadı"
              />
            )}
            <h3
              title={game.name}
              className="text-[13px] font-medium text-[var(--text-primary)] truncate leading-snug"
            >
              {game.name}
            </h3>
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] tabular-nums">
            <span className="truncate">{platformLabel}</span>
            <span className="shrink-0">
              {game.isRunning ? (
                <span className="text-[var(--status-running)] font-medium">Çalışıyor</span>
              ) : (
                formatPlayTime(game.playTime)
              )}
            </span>
          </div>
        </div>
      </article>
    );
  },
  (prev, next) =>
    prev.index === next.index &&
    prev.onLaunch === next.onLaunch &&
    prev.onSelect === next.onSelect &&
    prev.onToggleFavorite === next.onToggleFavorite &&
    prev.onContextMenu === next.onContextMenu &&
    prev.game.id === next.game.id &&
    prev.game.name === next.game.name &&
    prev.game.exePath === next.game.exePath &&
    prev.game.coverPath === next.game.coverPath &&
    prev.game.favorite === next.game.favorite &&
    prev.game.isRunning === next.game.isRunning &&
    prev.game.playTime === next.game.playTime &&
    prev.game.isAvailable === next.game.isAvailable &&
    prev.game.lastPlayed === next.game.lastPlayed
);
