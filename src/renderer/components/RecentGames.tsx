import React, { useState, useEffect, useMemo } from 'react';
import { History, Play, Gamepad2 } from 'lucide-react';
import { Game } from '../../types/game';
import { formatLastPlayed, getCoverImageUrl, getGradientForName } from '../utils/formatters';

interface RecentGamesProps {
  games: Game[];
  onLaunch: (gameId: string) => void;
  onSelect: (game: Game) => void;
}

const RecentGameItem: React.FC<{
  game: Game;
  onLaunch: (gameId: string) => void;
  onSelect: (game: Game) => void;
}> = ({ game, onLaunch, onSelect }) => {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [game.coverPath]);

  const coverUrl = !imgError ? getCoverImageUrl(game.coverPath) : null;
  const gradientClass = getGradientForName(game.name);

  return (
    <div
      onClick={() => onSelect(game)}
      className="group relative flex items-center gap-3.5 p-2 pr-4 bg-slate-900/60 hover:bg-slate-800/80 border border-slate-800/80 hover:border-violet-500/40 rounded-xl transition-all cursor-pointer min-w-[240px] max-w-[280px] shrink-0"
    >
      {/* Thumbnail */}
      <div className="w-12 h-16 rounded-lg overflow-hidden bg-slate-950 shrink-0 relative">
        {coverUrl ? (
          <img
            src={coverUrl}
            alt={game.name}
            onError={() => setImgError(true)}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform"
            loading="lazy"
            decoding="async"
          />
        ) : (
          <div className={`w-full h-full bg-gradient-to-br ${gradientClass} flex items-center justify-center`}>
            <Gamepad2 className="w-5 h-5 text-white/40" />
          </div>
        )}
        {game.isRunning && (
          <span className="absolute top-1 left-1 w-2 h-2 rounded-full bg-emerald-400 ring-2 ring-slate-950 animate-pulse" />
        )}
      </div>

      {/* Info */}
      <div className="flex-1 min-w-0">
        <h4 className="text-xs font-semibold text-slate-200 group-hover:text-white truncate">
          {game.name}
        </h4>
        <p className="text-[10px] text-slate-400 mt-0.5 truncate">
          {formatLastPlayed(game.lastPlayed)}
        </p>
      </div>

      {/* Play button */}
      <button
        onClick={(e) => {
          e.stopPropagation();
          onLaunch(game.id);
        }}
        className="w-8 h-8 rounded-lg bg-violet-600/80 hover:bg-violet-600 text-white flex items-center justify-center shrink-0 opacity-80 group-hover:opacity-100 transition-all active:scale-95 cursor-pointer shadow-md"
        title="Başlat"
      >
        <Play className="w-3.5 h-3.5 ml-0.5 fill-current" />
      </button>
    </div>
  );
};

export const RecentGames = React.memo<RecentGamesProps>(({ games, onLaunch, onSelect }) => {
  // Filter games that have been played, sort by lastPlayed desc, take top 6
  const recentList = useMemo(
    () =>
      games
        .filter((g) => g.lastPlayed !== null)
        .sort((a, b) => new Date(b.lastPlayed!).getTime() - new Date(a.lastPlayed!).getTime())
        .slice(0, 6),
    [games]
  );

  if (recentList.length === 0) return null;

  return (
    <div className="px-6 pt-4 pb-1">
      <div className="flex items-center gap-2 mb-3">
        <History className="w-4 h-4 text-violet-400" />
        <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300">
          Son Oynananlar
        </h2>
      </div>

      <div className="flex items-center gap-3 overflow-x-auto pb-2 scrollbar-thin">
        {recentList.map((game) => (
          <RecentGameItem
            key={game.id}
            game={game}
            onLaunch={onLaunch}
            onSelect={onSelect}
          />
        ))}
      </div>
    </div>
  );
});
