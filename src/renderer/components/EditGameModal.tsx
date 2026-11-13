import React, { useState, useEffect } from 'react';
import { X, FolderOpen, Image as ImageIcon, Search, Check, Loader2, Edit3 } from 'lucide-react';
import { Game } from '../../types/game';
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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <Edit3 className="w-5 h-5 text-violet-400" />
            <h2 className="text-base font-bold text-slate-100">Oyunu Düzenle</h2>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-200 p-1 rounded-lg hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {/* Game Title */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-300">Oyun Adı</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-slate-950/70 border border-slate-800 focus:border-violet-500 rounded-xl text-sm text-slate-100 focus:outline-none"
            />
          </div>

          {/* EXE Path */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-300">Executable (.exe) Yolu</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={exePath}
                onChange={(e) => setExePath(e.target.value)}
                className="flex-1 px-3 py-2 bg-slate-950/70 border border-slate-800 rounded-xl text-xs text-slate-300 truncate focus:outline-none"
              />
              <button
                type="button"
                onClick={handleSelectExe}
                className="flex items-center gap-1.5 px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-xl border border-slate-700 cursor-pointer"
              >
                <FolderOpen className="w-4 h-4 text-violet-400" />
                <span>Değiştir</span>
              </button>
            </div>
          </div>

          {/* Cover Art */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-300">Kapak Görseli</label>
            <div className="flex items-center gap-4 p-3 bg-slate-950/60 rounded-xl border border-slate-800/80">
              <div className="w-16 h-24 rounded-lg overflow-hidden bg-slate-900 border border-slate-800 shrink-0 flex items-center justify-center">
                {displayCover ? (
                  <img
                    src={displayCover}
                    alt="Cover"
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <ImageIcon className="w-6 h-6 text-slate-600" />
                )}
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleSearchOnlineCover}
                    disabled={isSearching}
                    className="flex items-center gap-1 px-3 py-1.5 bg-violet-600 hover:bg-violet-500 text-white text-xs font-medium rounded-lg cursor-pointer"
                  >
                    {isSearching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                    <span>İnternette Ara</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleSelectLocalCover}
                    className="flex items-center gap-1 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-lg border border-slate-700 cursor-pointer"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Yerel Dosya</span>
                  </button>
                </div>
                {coverPath && (
                  <button
                    type="button"
                    onClick={() => setCoverPath(null)}
                    className="text-left text-xs text-rose-400 hover:text-rose-300 cursor-pointer"
                  >
                    Kapağı Kaldır
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Footer buttons */}
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium rounded-xl cursor-pointer"
            >
              İptal
            </button>

            <button
              type="submit"
              disabled={isSaving || !name || !exePath}
              className="flex items-center gap-2 px-5 py-2 bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold rounded-xl shadow-lg shadow-violet-600/25 cursor-pointer"
            >
              {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              <span>Değişiklikleri Kaydet</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
