import React, { useState, useEffect, useRef } from 'react';
import { Play, Star, AlertTriangle, Gamepad2, Clock, MoreVertical } from 'lucide-react';
import { Game } from '../../types/game';
import { formatPlayTime, getCoverImageUrl, getGradientForName } from '../utils/formatters';

interface GameCardProps {
  game: Game;
  onLaunch: (gameId: string) => void;
  onSelect: (game: Game) => void;
  onToggleFavorite: (gameId: string) => void;
  onContextMenu: (e: React.MouseEvent, game: Game) => void;
}

export const GameCard = React.memo<GameCardProps>(
  ({ game, onLaunch, onSelect, onToggleFavorite, onContextMenu }) => {
  const [imgError, setImgError] = useState(false);
  const clickTimeoutRef = useRef<NodeJS.Timeout | null>(null);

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
  const gradientClass = getGradientForName(game.name);

  const handleClick = () => {
    if (clickTimeoutRef.current) {
      clearTimeout(clickTimeoutRef.current);
      clickTimeoutRef.current = null;
      return;
    }
    clickTimeoutRef.current = setTimeout(() => {
      onSelect(game);
      clickTimeoutRef.current = null;
    }, 220);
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

  return (
    <div
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      onContextMenu={(e) => onContextMenu(e, game)}
      className="game-card-opt group relative flex flex-col bg-slate-900/80 hover:bg-slate-800/80 border border-slate-800/80 hover:border-violet-500/50 rounded-2xl overflow-hidden transition-[transform,background-color,border-color,box-shadow] duration-200 hover:-translate-y-1.5 glow-card cursor-pointer select-none"
    >
      {/* 2:3 Aspect Ratio Cover Box */}
      <div className="relative aspect-[2/3] w-full bg-slate-950 overflow-hidden">
        {coverUrl ? (
          <img
            src={coverUrl}
            alt={game.name}
            onError={() => setImgError(true)}
            className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
            loading="lazy"
            decoding="async"
          />
        ) : (
          /* High-aesthetic fallback cover */
          <div
            className={`w-full h-full bg-gradient-to-br ${gradientClass} flex flex-col items-center justify-center p-4 text-center relative overflow-hidden`}
          >
            <div className="absolute inset-0 opacity-10 bg-[radial-gradient(#fff_1px,transparent_1px)] [background-size:16px_16px]" />
            <Gamepad2 className="w-12 h-12 text-white/30 mb-2 transform group-hover:scale-110 transition-transform" />
            <span className="text-sm font-bold text-white/90 drop-shadow line-clamp-3 uppercase tracking-wider px-2">
              {game.name}
            </span>
          </div>
        )}

        {/* Gradient dark overlay on hover */}
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/20 to-transparent opacity-60 group-hover:opacity-40 transition-opacity" />

        {/* Top Badges (Running or File Missing) */}
        <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between pointer-events-none">
          <div>
            {game.isRunning && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-500/90 text-slate-950 shadow-lg shadow-emerald-500/30 animate-pulse">
                <span className="w-1.5 h-1.5 rounded-full bg-slate-950" />
                Oynanıyor
              </span>
            )}
            {!game.isRunning && game.isAvailable === false && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-rose-500/90 text-white shadow-md">
                <AlertTriangle className="w-3 h-3" />
                Dosya Yok
              </span>
            )}
          </div>

          {/* Favorite Star Button */}
          <button
            onClick={handleFavoriteClick}
            title={game.favorite ? 'Favorilerden Çıkar' : 'Favorilere Ekle'}
            className={`pointer-events-auto p-1.5 rounded-full transition-[opacity,transform,background-color] active:scale-90 ${
              game.favorite
                ? 'bg-amber-400 text-slate-950 shadow-md shadow-amber-400/30'
                : 'bg-black/75 text-slate-300 hover:text-white opacity-0 group-hover:opacity-100 hover:bg-black/90'
            }`}
          >
            <Star className={`w-3.5 h-3.5 ${game.favorite ? 'fill-current' : ''}`} />
          </button>
        </div>

        {/* Center Hover Play Button */}
        <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-200">
          <button
            onClick={handlePlayClick}
            className="w-12 h-12 rounded-full bg-violet-600 hover:bg-violet-500 text-white flex items-center justify-center shadow-xl shadow-violet-600/50 scale-75 group-hover:scale-100 active:scale-95 transition-transform duration-200 cursor-pointer"
            title="Oyunu Başlat"
          >
            <Play className="w-5 h-5 ml-0.5 fill-current" />
          </button>
        </div>

        {/* Playtime pill badge at bottom right */}
        {game.playTime > 0 && (
          <div className="absolute bottom-2 right-2 flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/80 text-[10px] text-slate-200 border border-white/10">
            <Clock className="w-2.5 h-2.5 text-violet-400" />
            <span>{formatPlayTime(game.playTime)}</span>
          </div>
        )}
      </div>

      {/* Card Footer */}
      <div className="p-3 flex flex-col gap-1.5">
        <div className="flex items-start justify-between gap-1">
          <h3
            className="text-xs font-semibold text-slate-200 group-hover:text-white line-clamp-1 transition-colors"
            title={game.name}
          >
            {game.name}
          </h3>
          <button
            onClick={handleMenuClick}
            className="text-slate-400 hover:text-slate-200 p-0.5 -mr-1 rounded hover:bg-slate-800 transition-colors"
            title="Daha Fazla Seçenek"
          >
            <MoreVertical className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Bottom Play button bar */}
        <button
          onClick={handlePlayClick}
          className={`w-full py-1.5 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
            game.isRunning
              ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/30'
              : 'bg-violet-600/80 hover:bg-violet-600 text-white shadow-sm hover:shadow-violet-600/30'
          }`}
        >
          <Play className="w-3 h-3 fill-current" />
          <span>{game.isRunning ? 'Çalışıyor' : 'Oyna'}</span>
        </button>
      </div>
    </div>
  );
}, (prev, next) => {
  return (
    prev.onLaunch === next.onLaunch &&
    prev.onSelect === next.onSelect &&
    prev.onToggleFavorite === next.onToggleFavorite &&
    prev.onContextMenu === next.onContextMenu &&
    prev.game.id === next.game.id &&
    prev.game.name === next.game.name &&
    prev.game.coverPath === next.game.coverPath &&
    prev.game.favorite === next.game.favorite &&
    prev.game.isRunning === next.game.isRunning &&
    prev.game.playTime === next.game.playTime &&
    prev.game.isAvailable === next.game.isAvailable &&
    prev.game.lastPlayed === next.game.lastPlayed
  );
});
