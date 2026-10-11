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

  // Viewport bounds calculation
  const menuWidth = 220;
  const menuHeight = 270;
  const posX = x + menuWidth > window.innerWidth ? window.innerWidth - menuWidth - 10 : x;
  const posY = y + menuHeight > window.innerHeight ? window.innerHeight - menuHeight - 10 : y;

  return (
    <div
      ref={menuRef}
      style={{ left: posX, top: posY }}
      className="fixed z-50 w-56 bg-slate-900/95 border border-slate-700/80 rounded-xl shadow-2xl backdrop-blur-md p-1.5 flex flex-col text-xs text-slate-200 animate-in fade-in zoom-in-95 duration-100 select-none"
    >
      {/* Header with game title */}
      <div className="px-2.5 py-1.5 text-[11px] font-bold text-slate-400 truncate border-b border-slate-800/80 mb-1">
        {game.name}
      </div>

      <button
        onClick={() => {
          onClose();
          onLaunch(game.id);
        }}
        className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-violet-600 hover:text-white transition-colors cursor-pointer text-left"
      >
        <Play className="w-3.5 h-3.5 fill-current text-violet-400 group-hover:text-white" />
        <span className="font-semibold">Oyunu Başlat</span>
      </button>

      <button
        onClick={() => {
          onClose();
          onEdit(game);
        }}
        className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer text-left"
      >
        <Edit2 className="w-3.5 h-3.5 text-slate-400" />
        <span>Düzenle</span>
      </button>

      <button
        onClick={() => {
          onClose();
          onChangeCover(game.id);
        }}
        className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer text-left"
      >
        <ImageIcon className="w-3.5 h-3.5 text-slate-400" />
        <span>Kapak Görselini Değiştir</span>
      </button>

      <div className="h-px bg-slate-800 my-1" />

      <button
        onClick={() => {
          onClose();
          onOpenFolder(game.id);
        }}
        className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer text-left"
      >
        <FolderOpen className="w-3.5 h-3.5 text-slate-400" />
        <span>Oyun Klasörünü Aç</span>
      </button>

      <button
        onClick={() => {
          onClose();
          onShowExe(game.id);
        }}
        className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer text-left"
      >
        <FileCode className="w-3.5 h-3.5 text-slate-400" />
        <span>EXE Konumunu Göster</span>
      </button>

      <button
        onClick={() => {
          onClose();
          onVerifyExe(game.id);
        }}
        className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer text-left"
      >
        <RefreshCw className="w-3.5 h-3.5 text-slate-400" />
        <span>Oyunu Tara</span>
      </button>

      <div className="h-px bg-slate-800 my-1" />

      <button
        onClick={() => {
          onClose();
          onDelete(game.id);
        }}
        className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-rose-400 hover:bg-rose-500/10 hover:text-rose-300 transition-colors cursor-pointer text-left"
      >
        <Trash2 className="w-3.5 h-3.5" />
        <span>Kütüphaneden Kaldır</span>
      </button>
    </div>
  );
};
