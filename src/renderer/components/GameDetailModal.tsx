import React, { useState, useEffect } from 'react';
import {
  X,
  Play,
  FolderOpen,
  FileCode,
  Clock,
  Calendar,
  AlertTriangle,
  Star,
  Edit2,
  Trash2,
  Image as ImageIcon,
  CheckCircle2,
  Layers,
  Gamepad2,
} from 'lucide-react';
import { Game } from '../../types/game';
import {
  formatPlayTime,
  formatLastPlayed,
  getCoverImageUrl,
  getGradientForName,
} from '../utils/formatters';

interface GameDetailModalProps {
  game: Game | null;
  isOpen: boolean;
  onClose: () => void;
  onLaunch: (gameId: string) => void;
  onOpenFolder: (gameId: string) => void;
  onShowExe: (gameId: string) => void;
  onToggleFavorite: (gameId: string) => void;
  onEdit: (game: Game) => void;
  onDelete: (gameId: string) => void;
  onChangeCover: (gameId: string) => void;
  onRelocateExe: (gameId: string) => void;
}

export const GameDetailModal: React.FC<GameDetailModalProps> = ({
  game,
  isOpen,
  onClose,
  onLaunch,
  onOpenFolder,
  onShowExe,
  onToggleFavorite,
  onEdit,
  onDelete,
  onChangeCover,
  onRelocateExe,
}) => {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [game?.id, game?.coverPath]);

  if (!isOpen || !game) return null;

  const coverUrl = !imgError ? getCoverImageUrl(game.coverPath) : null;
  const gradientClass = getGradientForName(game.name);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200">
      <div className="relative w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Top banner / cover blur background */}
        <div className="relative h-44 w-full bg-slate-950 overflow-hidden">
          {coverUrl ? (
            <img
              src={coverUrl}
              alt=""
              loading="lazy"
              decoding="async"
              className="w-full h-full object-cover filter blur-xl opacity-40 scale-110"
            />
          ) : (
            <div className={`w-full h-full bg-gradient-to-r ${gradientClass} opacity-40`} />
          )}

          <div className="absolute inset-0 bg-gradient-to-t from-slate-900 via-slate-900/60 to-transparent" />

          {/* Close button */}
          <button
            onClick={onClose}
            className="absolute top-4 right-4 z-10 p-2 rounded-full bg-black/50 hover:bg-black/80 text-slate-300 hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Body */}
        <div className="relative px-6 pb-6 -mt-24 flex-1 overflow-y-auto">
          <div className="flex flex-col sm:flex-row gap-6 items-start">
            {/* High-res Box Cover */}
            <div className="relative w-36 sm:w-44 aspect-[2/3] rounded-xl overflow-hidden bg-slate-950 border-2 border-slate-700/80 shadow-2xl shrink-0 group">
              {coverUrl ? (
                <img
                  src={coverUrl}
                  alt={game.name}
                  onError={() => setImgError(true)}
                  loading="lazy"
                  decoding="async"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div
                  className={`w-full h-full bg-gradient-to-br ${gradientClass} flex flex-col items-center justify-center p-3 text-center`}
                >
                  <Gamepad2 className="w-10 h-10 text-white/40 mb-2" />
                  <span className="text-xs font-bold text-white uppercase line-clamp-2">
                    {game.name}
                  </span>
                </div>
              )}

              {/* Hover button to change cover */}
              <button
                onClick={() => onChangeCover(game.id)}
                className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 flex flex-col items-center justify-center gap-1.5 text-slate-200 transition-opacity cursor-pointer"
              >
                <ImageIcon className="w-5 h-5 text-violet-400" />
                <span className="text-[11px] font-semibold">Kapağı Değiştir</span>
              </button>
            </div>

            {/* Game Info & Quick Actions */}
            <div className="flex-1 space-y-4 pt-4 sm:pt-10">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <h2 className="text-2xl font-bold text-white tracking-wide">{game.name}</h2>
                  <button
                    onClick={() => onToggleFavorite(game.id)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-amber-400 transition-colors cursor-pointer"
                    title={game.favorite ? 'Favorilerden Çıkar' : 'Favorilere Ekle'}
                  >
                    <Star
                      className={`w-5 h-5 ${
                        game.favorite ? 'text-amber-400 fill-current' : 'text-slate-400'
                      }`}
                    />
                  </button>
                </div>

                {game.metadata?.genres && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {game.metadata.genres.map((genre) => (
                      <span
                        key={genre}
                        className="px-2 py-0.5 rounded-md bg-slate-800 text-[10px] font-medium text-slate-300 border border-slate-700/60"
                      >
                        {genre}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Launch Button */}
              <div>
                <button
                  onClick={() => onLaunch(game.id)}
                  className={`w-full sm:w-auto px-8 py-3 rounded-xl font-bold text-sm flex items-center justify-center gap-2.5 shadow-xl transition-all active:scale-95 cursor-pointer ${
                    game.isRunning
                      ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 hover:bg-emerald-500/30'
                      : 'bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white shadow-violet-600/30 hover:shadow-violet-600/40'
                  }`}
                >
                  <Play className="w-5 h-5 fill-current" />
                  <span>{game.isRunning ? 'ŞU ANDA ÇALIŞIYOR' : 'OYNA'}</span>
                </button>
              </div>

              {/* Missing File Alert */}
              {game.isAvailable === false && (
                <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
                    <span>Oyun dosyası bulunamadı.</span>
                  </div>
                  <button
                    onClick={() => onRelocateExe(game.id)}
                    className="px-3 py-1 bg-rose-600 hover:bg-rose-500 text-white rounded-lg font-semibold text-xs transition-colors cursor-pointer"
                  >
                    Oyunu Bul
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Detailed Statistics Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 my-6">
            <div className="p-3 bg-slate-950/60 rounded-xl border border-slate-800/80 flex items-center gap-3">
              <Clock className="w-5 h-5 text-violet-400 shrink-0" />
              <div>
                <div className="text-[10px] uppercase font-bold text-slate-500">Oynama Süresi</div>
                <div className="text-xs font-semibold text-slate-200">
                  {formatPlayTime(game.playTime)}
                </div>
              </div>
            </div>

            <div className="p-3 bg-slate-950/60 rounded-xl border border-slate-800/80 flex items-center gap-3">
              <Calendar className="w-5 h-5 text-indigo-400 shrink-0" />
              <div>
                <div className="text-[10px] uppercase font-bold text-slate-500">Son Oynama</div>
                <div className="text-xs font-semibold text-slate-200">
                  {formatLastPlayed(game.lastPlayed)}
                </div>
              </div>
            </div>

            <div className="p-3 bg-slate-950/60 rounded-xl border border-slate-800/80 flex items-center gap-3 col-span-2 sm:col-span-1">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
              <div>
                <div className="text-[10px] uppercase font-bold text-slate-500">Eklenme Tarihi</div>
                <div className="text-xs font-semibold text-slate-200">
                  {new Date(game.dateAdded).toLocaleDateString('tr-TR')}
                </div>
              </div>
            </div>
          </div>

          {/* Executable Path & Folder Actions */}
          <div className="space-y-2 p-3.5 bg-slate-950/60 rounded-xl border border-slate-800/80">
            <div className="text-xs font-semibold text-slate-300">Executable Konumu:</div>
            <div className="text-xs text-slate-400 font-mono bg-slate-900/90 px-3 py-2 rounded-lg border border-slate-800 break-all select-all">
              {game.exePath}
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                onClick={() => onOpenFolder(game.id)}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-lg border border-slate-700 transition-colors cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 text-violet-400" />
                <span>Oyun Klasörünü Aç</span>
              </button>
              <button
                onClick={() => onShowExe(game.id)}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-lg border border-slate-700 transition-colors cursor-pointer"
              >
                <FileCode className="w-3.5 h-3.5 text-cyan-400" />
                <span>EXE Konumunu Göster</span>
              </button>
            </div>
          </div>

          {/* Description & Developer info if present */}
          {(game.metadata?.summary || game.metadata?.developer || game.metadata?.publisher) && (
            <div className="mt-4 p-4 bg-slate-950/40 rounded-xl border border-slate-800/60 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
                <Layers className="w-4 h-4 text-violet-400" />
                <span>Oyun Detayları</span>
              </div>
              {game.metadata.summary && (
                <p className="text-xs text-slate-400 leading-relaxed">
                  {game.metadata.summary}
                </p>
              )}
              <div className="grid grid-cols-2 gap-2 pt-2 text-[11px] text-slate-400 border-t border-slate-800/60">
                {game.metadata.developer && (
                  <div>
                    <span className="text-slate-500">Geliştirici:</span> {game.metadata.developer}
                  </div>
                )}
                {game.metadata.publisher && (
                  <div>
                    <span className="text-slate-500">Yayıncı:</span> {game.metadata.publisher}
                  </div>
                )}
                {game.metadata.releaseDate && (
                  <div>
                    <span className="text-slate-500">Çıkış Tarihi:</span>{' '}
                    {game.metadata.releaseDate}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Footer Management Actions */}
          <div className="flex items-center justify-between pt-6 border-t border-slate-800/80 mt-6">
            <button
              onClick={() => onDelete(game.id)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Kütüphaneden Kaldır</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                onClick={() => onEdit(game)}
                className="flex items-center gap-1.5 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-semibold border border-slate-700 transition-colors cursor-pointer"
              >
                <Edit2 className="w-3.5 h-3.5" />
                <span>Düzenle</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
