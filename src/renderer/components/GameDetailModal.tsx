import React, { useState, useEffect, useId } from 'react';
import {
  X,
  Play,
  FolderOpen,
  FileCode,
  AlertTriangle,
  Star,
  Edit2,
  Trash2,
  Image as ImageIcon,
  Gamepad2,
} from 'lucide-react';
import { Game } from '../../types/game';
import { Modal } from './Modal';
import {
  formatPlayTime,
  formatLastPlayed,
  formatShortDate,
  getCoverImageUrl,
  detectGamePlatform,
  getPlatformLabel,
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
  const titleId = useId();

  useEffect(() => {
    setImgError(false);
  }, [game?.id, game?.coverPath]);

  if (!isOpen || !game) return null;

  const coverUrl = !imgError ? getCoverImageUrl(game.coverPath) : null;
  const platformLabel = getPlatformLabel(detectGamePlatform(game));

  return (
    <Modal isOpen={isOpen} onClose={onClose} labelledBy={titleId} widthClass="w-[620px]">
      {/* Header */}
      <div className="h-11 px-4 border-b border-[var(--border-hairline)] flex items-center justify-between shrink-0 select-none">
        <span className="text-[12px] font-medium text-[var(--text-secondary)]">
          Oyun Ayrıntıları
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Kapat"
          className="w-7 h-7 rounded-[6px] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)]">
        {/* Top Summary: Poster + Primary Actions */}
        <div className="p-5 flex gap-5 items-start">
          <div className="relative w-32 aspect-[2/3] rounded-[6px] overflow-hidden bg-[var(--bg-canvas)] border border-[var(--border-hairline)] shrink-0 group">
            {coverUrl ? (
              <img
                src={coverUrl}
                alt={game.name}
                onError={() => setImgError(true)}
                decoding="async"
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-3 text-center gap-2">
                <Gamepad2 className="w-6 h-6 text-[var(--text-muted)]" />
                <span className="text-[11px] font-medium text-[var(--text-secondary)] line-clamp-3">
                  {game.name}
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={() => onChangeCover(game.id)}
              className="absolute inset-0 bg-black/70 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 flex flex-col items-center justify-center gap-1 text-[var(--text-primary)] transition-opacity cursor-pointer"
            >
              <ImageIcon className="w-4 h-4" />
              <span className="text-[11px] font-medium">Kapağı Değiştir</span>
            </button>
          </div>

          <div className="flex-1 min-w-0 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h1
                  id={titleId}
                  className="text-[18px] font-semibold text-[var(--text-primary)] leading-snug break-words"
                >
                  {game.name}
                </h1>
                {game.metadata?.genres && game.metadata.genres.length > 0 && (
                  <p className="text-[12px] text-[var(--text-muted)] mt-1">
                    {game.metadata.genres.slice(0, 4).join(' · ')}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => onToggleFavorite(game.id)}
                title={game.favorite ? 'Favorilerden Çıkar' : 'Favorilere Ekle'}
                aria-label={game.favorite ? 'Favorilerden Çıkar' : 'Favorilere Ekle'}
                className="w-8 h-8 rounded-[6px] border border-[var(--border-hairline)] hover:bg-[var(--bg-hover)] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
              >
                <Star
                  className={`w-4 h-4 ${
                    game.favorite
                      ? 'text-[var(--status-warning)] fill-[var(--status-warning)]'
                      : 'text-[var(--text-muted)]'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                autoFocus
                onClick={() => onLaunch(game.id)}
                className={`h-8 px-4 rounded-[6px] text-[13px] font-medium flex items-center gap-2 transition-colors cursor-pointer ${
                  game.isRunning
                    ? 'bg-[var(--status-running-bg)] text-[var(--status-running)] border border-[var(--border-subtle)]'
                    : 'bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)]'
                }`}
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>{game.isRunning ? 'Çalışıyor' : 'Oyna'}</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenFolder(game.id)}
                className="h-8 px-3 rounded-[6px] bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Klasör</span>
              </button>

              <button
                type="button"
                onClick={() => onShowExe(game.id)}
                className="h-8 px-3 rounded-[6px] bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <FileCode className="w-3.5 h-3.5" />
                <span>EXE Göster</span>
              </button>
            </div>

            {game.isAvailable === false && (
              <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-[6px] bg-[var(--status-danger-bg)] border border-[var(--border-hairline)] text-[12px]">
                <div className="flex items-center gap-2 text-[var(--status-danger)]">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>Başlatıcı dosyası diskte bulunamadı.</span>
                </div>
                <button
                  type="button"
                  onClick={() => onRelocateExe(game.id)}
                  className="text-[12px] font-medium text-[var(--text-primary)] hover:underline shrink-0 cursor-pointer"
                >
                  Konum Seç
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Metrics Strip (hairline grid, zero nested cards) */}
        <div className="grid grid-cols-4 divide-x divide-[var(--border-hairline)]">
          <div className="px-4 py-3">
            <div className="text-[11px] text-[var(--text-muted)]">Oynama Süresi</div>
            <div className="text-[13px] font-medium text-[var(--text-primary)] tabular-nums mt-0.5">
              {formatPlayTime(game.playTime)}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[11px] text-[var(--text-muted)]">Son Oynanma</div>
            <div className="text-[13px] font-medium text-[var(--text-primary)] tabular-nums mt-0.5">
              {formatLastPlayed(game.lastPlayed)}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[11px] text-[var(--text-muted)]">Eklenme</div>
            <div className="text-[13px] font-medium text-[var(--text-primary)] tabular-nums mt-0.5">
              {formatShortDate(game.dateAdded)}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[11px] text-[var(--text-muted)]">Kaynak</div>
            <div className="text-[13px] font-medium text-[var(--text-primary)] mt-0.5">
              {platformLabel}
            </div>
          </div>
        </div>

        {/* Executable Path */}
        <div className="px-5 py-3.5 space-y-1.5">
          <div className="text-[11px] font-medium uppercase tracking-[0.04em] text-[var(--text-muted)]">
            Başlatıcı Yolu
          </div>
          <div className="px-3 py-2 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] font-mono text-[11px] text-[var(--text-secondary)] break-all select-all">
            {game.exePath}
          </div>
        </div>

        {/* Metadata Details (if present) */}
        {(game.metadata?.summary ||
          game.metadata?.developer ||
          game.metadata?.publisher ||
          game.metadata?.releaseDate) && (
          <div className="px-5 py-4 space-y-3">
            {game.metadata.summary && (
              <p className="text-[12px] text-[var(--text-secondary)] leading-relaxed">
                {game.metadata.summary}
              </p>
            )}
            <dl className="grid grid-cols-3 gap-3 text-[12px]">
              {game.metadata.developer && (
                <div>
                  <dt className="text-[11px] text-[var(--text-muted)]">Geliştirici</dt>
                  <dd className="text-[var(--text-primary)] mt-0.5 truncate" title={game.metadata.developer}>
                    {game.metadata.developer}
                  </dd>
                </div>
              )}
              {game.metadata.publisher && (
                <div>
                  <dt className="text-[11px] text-[var(--text-muted)]">Yayıncı</dt>
                  <dd className="text-[var(--text-primary)] mt-0.5 truncate" title={game.metadata.publisher}>
                    {game.metadata.publisher}
                  </dd>
                </div>
              )}
              {game.metadata.releaseDate && (
                <div>
                  <dt className="text-[11px] text-[var(--text-muted)]">Çıkış</dt>
                  <dd className="text-[var(--text-primary)] tabular-nums mt-0.5">
                    {game.metadata.releaseDate}
                  </dd>
                </div>
              )}
            </dl>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="px-4 py-3 border-t border-[var(--border-hairline)] flex items-center justify-between shrink-0 select-none">
        <button
          type="button"
          onClick={() => onDelete(game.id)}
          className="h-7 px-2.5 rounded-[6px] text-[12px] font-medium text-[var(--status-danger)] hover:bg-[var(--status-danger-bg)] flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Kütüphaneden Kaldır</span>
        </button>

        <button
          type="button"
          onClick={() => onEdit(game)}
          className="h-7 px-3 rounded-[6px] bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[12px] font-medium text-[var(--text-primary)] flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <Edit2 className="w-3.5 h-3.5" />
          <span>Düzenle</span>
        </button>
      </div>
    </Modal>
  );
};
