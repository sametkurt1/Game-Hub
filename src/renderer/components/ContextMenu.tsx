import React, { useEffect, useRef } from 'react';
import {
  Play,
  Edit2,
  Image as ImageIcon,
  FolderOpen,
  FileCode,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { Game } from '../../types/game';

interface ContextMenuProps {
  game: Game | null;
  x: number;
  y: number;
  isOpen: boolean;
  onClose: () => void;
  onLaunch: (gameId: string) => void;
  onEdit: (game: Game) => void;
  onChangeCover: (gameId: string) => void;
  onOpenFolder: (gameId: string) => void;
  onShowExe: (gameId: string) => void;
  onVerifyExe: (gameId: string) => void;
  onDelete: (gameId: string) => void;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({
  game,
  x,
  y,
  isOpen,
  onClose,
  onLaunch,
  onEdit,
  onChangeCover,
  onOpenFolder,
  onShowExe,
  onVerifyExe,
  onDelete,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleKeyDown);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen || !game) return null;

  const menuWidth = 212;
  const menuHeight = 256;
  const posX = Math.max(8, x + menuWidth > window.innerWidth ? window.innerWidth - menuWidth - 8 : x);
  const posY = Math.max(8, y + menuHeight > window.innerHeight ? window.innerHeight - menuHeight - 8 : y);

  const itemClass =
    'w-full h-7 px-2.5 rounded-[4px] flex items-center gap-2 text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer text-left';

  return (
    <div
      ref={menuRef}
      role="menu"
      style={{ left: posX, top: posY }}
      className="fixed z-50 w-[212px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-[6px] p-1 flex flex-col select-none"
    >
      <div className="px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-muted)] truncate border-b border-[var(--border-hairline)] mb-1">
        {game.name}
      </div>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onLaunch(game.id);
        }}
        className={itemClass}
      >
        <Play className="w-3.5 h-3.5 text-[var(--accent-hover)] fill-current" />
        <span className="font-medium">Oyna</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onEdit(game);
        }}
        className={itemClass}
      >
        <Edit2 className="w-3.5 h-3.5 text-[var(--text-muted)]" />
        <span>Düzenle</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onChangeCover(game.id);
        }}
        className={itemClass}
      >
        <ImageIcon className="w-3.5 h-3.5 text-[var(--text-muted)]" />
        <span>Kapağı Değiştir</span>
      </button>

      <div className="h-px bg-[var(--border-hairline)] my-1" />

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onOpenFolder(game.id);
        }}
        className={itemClass}
      >
        <FolderOpen className="w-3.5 h-3.5 text-[var(--text-muted)]" />
        <span>Klasörü Aç</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onShowExe(game.id);
        }}
        className={itemClass}
      >
        <FileCode className="w-3.5 h-3.5 text-[var(--text-muted)]" />
        <span>EXE Konumunu Göster</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onVerifyExe(game.id);
        }}
        className={itemClass}
      >
        <RefreshCw className="w-3.5 h-3.5 text-[var(--text-muted)]" />
        <span>Dosyayı Doğrula</span>
      </button>

      <div className="h-px bg-[var(--border-hairline)] my-1" />

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onDelete(game.id);
        }}
        className="w-full h-7 px-2.5 rounded-[4px] flex items-center gap-2 text-[12px] text-[var(--status-danger)] hover:bg-[var(--status-danger-bg)] transition-colors cursor-pointer text-left"
      >
        <Trash2 className="w-3.5 h-3.5" />
        <span>Kütüphaneden Kaldır</span>
      </button>
    </div>
  );
};
