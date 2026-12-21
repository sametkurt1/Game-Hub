import React, { useState, useEffect, useId } from 'react';
import { X, FolderOpen, Image as ImageIcon, Search, Check, Loader2 } from 'lucide-react';
import { Game } from '../../types/game';
import { Modal } from './Modal';
import { getCoverImageUrl } from '../utils/formatters';

interface EditGameModalProps {
  game: Game | null;
  isOpen: boolean;
  onClose: () => void;
  onSave: (id: string, updates: Partial<Game>) => Promise<void>;
}

export const EditGameModal: React.FC<EditGameModalProps> = ({
  game,
  isOpen,
  onClose,
  onSave,
}) => {
  const [name, setName] = useState('');
  const [exePath, setExePath] = useState('');
  const [coverPath, setCoverPath] = useState<string | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const titleId = useId();

  useEffect(() => {
    if (game && isOpen) {
      setName(game.name);
      setExePath(game.exePath);
      setCoverPath(game.coverPath);
      setIsSearching(false);
      setIsSaving(false);
    }
  }, [game, isOpen]);

  if (!isOpen || !game) return null;

  const handleSelectExe = async () => {
    try {
      const res = await window.gameHub.selectExeFile();
      if (!res.canceled && res.filePath) {
        setExePath(res.filePath);
      }
    } catch (err) {
      console.warn('EXE selection error:', err);
    }
  };

  const handleSelectLocalCover = async () => {
    try {
      const res = await window.gameHub.selectCoverImage();
      if (!res.canceled && res.filePath) {
        const localCached = await window.gameHub.setCustomCoverForGame(game.id, res.filePath);
        if (localCached) {
          setCoverPath(localCached);
        }
      }
    } catch (err) {
      console.warn('Cover selection error:', err);
    }
  };

  const handleSearchOnlineCover = async () => {
    if (!name.trim()) return;
    setIsSearching(true);
    try {
      const data = await window.gameHub.searchMetadataAndCover(name.trim());
      if (data && data.coverUrl) {
        const downloaded = await window.gameHub.downloadCoverForGame(game.id, data.coverUrl);
        setCoverPath(downloaded || data.coverUrl);
      }
    } catch (err) {
      console.warn('Cover search error:', err);
    } finally {
      setIsSearching(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !exePath.trim()) return;

    setIsSaving(true);
    try {
      await onSave(game.id, {
        name: name.trim(),
        exePath: exePath.trim(),
        coverPath,
      });
      onClose();
    } catch (err) {
      console.error('Update game error:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const displayCover = getCoverImageUrl(coverPath);

  return (
    <Modal isOpen={isOpen} onClose={onClose} labelledBy={titleId} widthClass="w-[480px]">
      {/* Header */}
      <div className="h-11 px-4 border-b border-[var(--border-hairline)] flex items-center justify-between shrink-0 select-none">
        <h1 id={titleId} className="text-[13px] font-semibold text-[var(--text-primary)]">
          Oyunu Düzenle
        </h1>
        <button
          type="button"
          onClick={onClose}
          aria-label="Kapat"
          className="w-7 h-7 rounded-[6px] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Form */}
      <form onSubmit={handleSubmit} className="divide-y divide-[var(--border-hairline)]">
        <div className="p-4 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="edit-game-name" className="text-[12px] font-medium text-[var(--text-secondary)]">
              Oyun Adı
            </label>
            <input
              id="edit-game-name"
              type="text"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full h-8 px-3 bg-[var(--bg-input)] border border-[var(--border-hairline)] focus:border-[var(--accent-hover)] rounded-[6px] text-[13px] text-[var(--text-primary)] focus:outline-none transition-colors"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="edit-game-exe" className="text-[12px] font-medium text-[var(--text-secondary)]">
              Başlatıcı (.exe) Yolu
            </label>
            <div className="flex gap-2">
              <input
                id="edit-game-exe"
                type="text"
                value={exePath}
                onChange={(e) => setExePath(e.target.value)}
                className="flex-1 h-8 px-3 bg-[var(--bg-input)] border border-[var(--border-hairline)] focus:border-[var(--accent-hover)] rounded-[6px] text-[12px] font-mono text-[var(--text-secondary)] truncate focus:outline-none transition-colors"
              />
              <button
                type="button"
                onClick={handleSelectExe}
                className="h-8 px-3 bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] rounded-[6px] text-[12px] font-medium text-[var(--text-primary)] flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Değiştir</span>
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[12px] font-medium text-[var(--text-secondary)]">
              Kapak Görseli
            </label>
            <div className="flex items-center gap-3.5 pt-0.5">
              <div className="w-16 aspect-[2/3] rounded-[6px] overflow-hidden bg-[var(--bg-canvas)] border border-[var(--border-hairline)] shrink-0 flex items-center justify-center">
                {displayCover ? (
                  <img
                    src={displayCover}
                    alt="Kapak"
                    decoding="async"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <ImageIcon className="w-5 h-5 text-[var(--text-muted)]" />
                )}
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSearchOnlineCover}
                    disabled={isSearching}
                    className="h-7 px-2.5 bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] rounded-[6px] text-[12px] font-medium text-[var(--text-primary)] flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    {isSearching ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Search className="w-3.5 h-3.5" />
                    )}
                    <span>Çevrimiçi Ara</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleSelectLocalCover}
                    className="h-7 px-2.5 bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] rounded-[6px] text-[12px] font-medium text-[var(--text-primary)] flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>Yerel Dosya</span>
                  </button>
                </div>

                {coverPath && (
                  <button
                    type="button"
                    onClick={() => setCoverPath(null)}
                    className="self-start text-[12px] text-[var(--status-danger)] hover:underline cursor-pointer"
                  >
                    Kapağı Kaldır
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 flex items-center justify-end gap-2 select-none">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="h-8 px-3 rounded-[6px] text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
          >
            İptal
          </button>

          <button
            type="submit"
            disabled={isSaving || !name.trim() || !exePath.trim()}
            className="h-8 px-3.5 rounded-[6px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-40 text-[var(--accent-fg)] text-[12px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            {isSaving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Check className="w-3.5 h-3.5" />
            )}
            <span>Kaydet</span>
          </button>
        </div>
      </form>
    </Modal>
  );
};
