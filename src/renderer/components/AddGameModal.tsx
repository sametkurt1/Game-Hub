import React, { useState, useEffect, useRef, useId } from 'react';
import {
  X,
  FolderOpen,
  Image as ImageIcon,
  Search,
  Check,
  Loader2,
  AlertCircle,
  FolderSearch,
  FileCode,
  ChevronDown,
  HardDrive,
} from 'lucide-react';
import { GameMetadata, ScanFolderResult, ExeCandidate, AppSettings } from '../../types/game';
import { Modal } from './Modal';
import { getCoverImageUrl } from '../utils/formatters';

interface AddGameModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings?: AppSettings;
  onSave: (data: {
    name: string;
    exePath: string;
    coverPath?: string | null;
    metadata?: GameMetadata;
  }) => Promise<void>;
}

export const AddGameModal: React.FC<AddGameModalProps> = ({
  isOpen,
  onClose,
  settings,
  onSave,
}) => {
  const [tabMode, setTabMode] = useState<'folder' | 'manual'>('folder');
  const [exePath, setExePath] = useState('');
  const [gameName, setGameName] = useState('');
  const [coverUrl, setCoverUrl] = useState<string | null | undefined>(undefined);
  const [metadata, setMetadata] = useState<GameMetadata | null>(null);

  const [scannedFolder, setScannedFolder] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<ScanFolderResult | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [showOtherCandidates, setShowOtherCandidates] = useState(false);

  const [isSearchingMetadata, setIsSearchingMetadata] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const searchSeqRef = useRef(0);
  const titleId = useId();

  useEffect(() => {
    if (isOpen) {
      setTabMode('folder');
      setExePath('');
      setGameName('');
      setCoverUrl(undefined);
      setMetadata(null);
      setScannedFolder(null);
      setScanResult(null);
      setShowOtherCandidates(false);
      setErrorMessage(null);
      setIsSaving(false);
      setIsScanning(false);
      setIsSearchingMetadata(false);
      searchSeqRef.current++;
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const triggerMetadataSearch = async (title: string) => {
    if (!title || !title.trim()) return;
    const seq = ++searchSeqRef.current;
    setIsSearchingMetadata(true);
    setErrorMessage(null);

    try {
      const data = await window.gameHub.searchMetadataAndCover(title.trim());
      if (seq !== searchSeqRef.current) return;
      if (data) {
        if (data.coverUrl && coverUrl !== null) {
          setCoverUrl(data.coverUrl);
        }
        setMetadata({
          developer: data.developer,
          publisher: data.publisher,
          releaseDate: data.releaseDate,
          genres: data.genres,
          summary: data.summary,
          steamAppId: data.steamAppId,
        });
      }
    } catch (err) {
      console.warn('Metadata search error:', err);
    } finally {
      if (seq === searchSeqRef.current) {
        setIsSearchingMetadata(false);
      }
    }
  };

  const handleSelectGameFolder = async () => {
    try {
      setErrorMessage(null);
      setIsScanning(true);
      const res = await window.gameHub.selectGameFolder();

      if (!res.canceled && res.folderPath && res.scanResult) {
        setScannedFolder(res.folderPath);
        setScanResult(res.scanResult);

        if (res.scanResult.bestExe) {
          setExePath(res.scanResult.bestExe.filePath);
        } else {
          setErrorMessage('Seçilen klasörde çalıştırılabilir dosya bulunamadı. Manuel seçimi deneyin.');
        }

        const name = res.scanResult.suggestedName;
        if (name) {
          setGameName(name);
          if (settings?.autoFetchMetadata || settings?.autoDownloadCovers) {
            triggerMetadataSearch(name);
          }
        }
      }
    } catch (err: unknown) {
      const errObj = err as Error;
      setErrorMessage('Klasör taranırken hata oluştu: ' + (errObj?.message || ''));
    } finally {
      setIsScanning(false);
    }
  };

  const handleSelectManualExe = async () => {
    try {
      setErrorMessage(null);
      const res = await window.gameHub.selectExeFile();
      if (!res.canceled && res.filePath) {
        setExePath(res.filePath);
        const guessed = res.suggestedName || '';
        setGameName(guessed);

        if (guessed && (settings?.autoFetchMetadata || settings?.autoDownloadCovers)) {
          triggerMetadataSearch(guessed);
        }
      }
    } catch (err: unknown) {
      const errObj = err as Error;
      setErrorMessage('Dosya seçilirken hata oluştu: ' + (errObj?.message || ''));
    }
  };

  const handleSelectCandidate = (candidate: ExeCandidate) => {
    setExePath(candidate.filePath);
    setShowOtherCandidates(false);
  };

  const handleSelectCustomCover = async () => {
    try {
      const res = await window.gameHub.selectCoverImage();
      if (!res.canceled && res.filePath) {
        const coverId = `custom_${Date.now()}`;
        const relativeCover = await window.gameHub.setCustomCoverForGame(coverId, res.filePath);
        if (relativeCover) {
          setCoverUrl(relativeCover);
        }
      }
    } catch (err) {
      console.warn('Cover selection error:', err);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!exePath.trim()) {
      setErrorMessage('Oyunun başlatıcı dosyasını (.exe) seçin.');
      return;
    }
    if (!gameName.trim()) {
      setErrorMessage('Oyun adı gerekli.');
      return;
    }

    setIsSaving(true);
    setErrorMessage(null);

    try {
      await onSave({
        name: gameName.trim(),
        exePath: exePath.trim(),
        coverPath: coverUrl,
        metadata: metadata || undefined,
      });
      onClose();
    } catch (err: unknown) {
      const errObj = err as Error;
      setErrorMessage('Kaydetme hatası: ' + (errObj?.message || ''));
    } finally {
      setIsSaving(false);
    }
  };

  const selectedCandidate = scanResult?.candidates.find((c) => c.filePath === exePath);

  return (
    <Modal isOpen={isOpen} onClose={onClose} labelledBy={titleId} widthClass="w-[540px]">
      {/* Header */}
      <div className="h-11 px-4 border-b border-[var(--border-hairline)] flex items-center justify-between shrink-0 select-none">
        <h1 id={titleId} className="text-[13px] font-semibold text-[var(--text-primary)]">
          Oyun Ekle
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

      {/* Mode Switcher */}
      <div className="px-4 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-sidebar)] flex gap-1.5 shrink-0 select-none">
        <button
          type="button"
          onClick={() => setTabMode('folder')}
          className={`flex-1 h-7 px-3 rounded-[6px] text-[12px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            tabMode === 'folder'
              ? 'bg-[var(--accent-subtle)] text-[var(--text-primary)] border border-[var(--border-subtle)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
          }`}
        >
          <FolderSearch className="w-3.5 h-3.5" />
          <span>Klasörden Tara</span>
        </button>

        <button
          type="button"
          onClick={() => setTabMode('manual')}
          className={`flex-1 h-7 px-3 rounded-[6px] text-[12px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            tabMode === 'manual'
              ? 'bg-[var(--accent-subtle)] text-[var(--text-primary)] border border-[var(--border-subtle)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
          }`}
        >
          <FileCode className="w-3.5 h-3.5" />
          <span>Manuel .EXE</span>
        </button>
      </div>

      {/* Form */}
      <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)]">
        <div className="p-4 space-y-4">
          {errorMessage && (
            <div className="flex items-start gap-2 px-3 py-2 rounded-[6px] bg-[var(--status-danger-bg)] border border-[var(--border-hairline)] text-[var(--status-danger)] text-[12px]">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {tabMode === 'folder' ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[12px] font-medium text-[var(--text-secondary)]">
                  Oyun Klasörü
                </label>
                {scannedFolder && (
                  <button
                    type="button"
                    onClick={handleSelectGameFolder}
                    className="text-[11px] font-medium text-[var(--accent-hover)] hover:underline cursor-pointer"
                  >
                    Değiştir
                  </button>
                )}
              </div>

              {!scannedFolder ? (
                <button
                  type="button"
                  onClick={handleSelectGameFolder}
                  disabled={isScanning}
                  className="w-full py-6 px-4 rounded-[6px] border border-dashed border-[var(--border-subtle)] hover:border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] flex flex-col items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  {isScanning ? (
                    <Loader2 className="w-5 h-5 text-[var(--text-secondary)] animate-spin" />
                  ) : (
                    <FolderSearch className="w-5 h-5 text-[var(--text-secondary)]" />
                  )}
                  <span className="text-[13px] font-medium text-[var(--text-primary)]">
                    {isScanning ? 'Klasör taranıyor...' : 'Oyun Klasörü Seç'}
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    Ana başlatıcı (.exe) ve oyun adı otomatik tespit edilir.
                  </span>
                </button>
              ) : (
                <div className="space-y-2">
                  <div className="px-3 py-2 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] flex items-center gap-2 text-[11px] font-mono text-[var(--text-secondary)]">
                    <HardDrive className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                    <span className="truncate">{scannedFolder}</span>
                  </div>

                  {selectedCandidate && (
                    <div className="px-3 py-2 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[12px] font-mono text-[var(--text-primary)] truncate">
                          {selectedCandidate.relativePath}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                          Tespit edilen başlatıcı · {selectedCandidate.sizeFormatted}
                        </div>
                      </div>

                      {scanResult && scanResult.candidates.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setShowOtherCandidates((v) => !v)}
                          className="h-7 px-2.5 rounded-[6px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-hairline)] text-[11px] font-medium text-[var(--text-secondary)] flex items-center gap-1 shrink-0 cursor-pointer tabular-nums"
                        >
                          <span>Diğer ({scanResult.candidates.length})</span>
                          <ChevronDown
                            className={`w-3 h-3 transition-transform ${
                              showOtherCandidates ? 'rotate-180' : ''
                            }`}
                          />
                        </button>
                      )}
                    </div>
                  )}

                  {showOtherCandidates && scanResult && scanResult.candidates.length > 1 && (
                    <div className="max-h-36 overflow-y-auto border border-[var(--border-hairline)] rounded-[6px] divide-y divide-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                      {scanResult.candidates.map((candidate, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => handleSelectCandidate(candidate)}
                          className={`w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 text-[11px] transition-colors cursor-pointer ${
                            candidate.filePath === exePath
                              ? 'bg-[var(--accent-subtle)] text-[var(--text-primary)]'
                              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                          }`}
                        >
                          <span className="font-mono truncate">{candidate.relativePath}</span>
                          <span className="text-[var(--text-muted)] tabular-nums shrink-0">
                            {candidate.sizeFormatted}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--text-secondary)]">
                Başlatıcı Dosyası (.exe)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  readOnly
                  placeholder="D:\Games\GameName\Game.exe"
                  value={exePath}
                  className="flex-1 h-8 px-3 bg-[var(--bg-input)] border border-[var(--border-hairline)] rounded-[6px] text-[12px] font-mono text-[var(--text-secondary)] placeholder:text-[var(--text-muted)] truncate focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleSelectManualExe}
                  className="h-8 px-3 bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] rounded-[6px] text-[12px] font-medium text-[var(--text-primary)] flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Gözat</span>
                </button>
              </div>
            </div>
          )}

          {/* Game Title */}
          <div className="space-y-1.5">
            <label htmlFor="add-game-name" className="text-[12px] font-medium text-[var(--text-secondary)]">
              Oyun Adı
            </label>
            <div className="flex gap-2">
              <input
                id="add-game-name"
                type="text"
                autoFocus={tabMode === 'manual'}
                placeholder="Örn: Hollow Knight"
                value={gameName}
                onChange={(e) => setGameName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    triggerMetadataSearch(gameName);
                  }
                }}
                className="flex-1 h-8 px-3 bg-[var(--bg-input)] border border-[var(--border-hairline)] focus:border-[var(--accent-hover)] rounded-[6px] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none transition-colors"
              />
              <button
                type="button"
                onClick={() => triggerMetadataSearch(gameName)}
                disabled={isSearchingMetadata || !gameName.trim()}
                className="h-8 px-3 bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] disabled:opacity-40 border border-[var(--border-subtle)] rounded-[6px] text-[12px] font-medium text-[var(--text-primary)] flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
              >
                {isSearchingMetadata ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Search className="w-3.5 h-3.5" />
                )}
                <span>Ara</span>
              </button>
            </div>
          </div>

          {/* Cover & Metadata Preview */}
          <div className="space-y-1.5">
            <label className="text-[12px] font-medium text-[var(--text-secondary)]">
              Kapak Görseli
            </label>
            <div className="flex items-start gap-3.5 pt-0.5">
              <div className="w-16 aspect-[2/3] rounded-[6px] overflow-hidden bg-[var(--bg-canvas)] border border-[var(--border-hairline)] shrink-0 flex items-center justify-center">
                {isSearchingMetadata ? (
                  <Loader2 className="w-4 h-4 text-[var(--text-muted)] animate-spin" />
                ) : coverUrl ? (
                  <img
                    src={getCoverImageUrl(coverUrl) || ''}
                    alt="Kapak önizleme"
                    decoding="async"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <ImageIcon className="w-5 h-5 text-[var(--text-muted)]" />
                )}
              </div>

              <div className="flex-1 min-w-0 space-y-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSelectCustomCover}
                    className="h-7 px-2.5 bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] rounded-[6px] text-[12px] font-medium text-[var(--text-primary)] flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>Dosya Seç</span>
                  </button>
                  {coverUrl && (
                    <button
                      type="button"
                      onClick={() => setCoverUrl(null)}
                      className="h-7 px-2 text-[12px] text-[var(--status-danger)] hover:bg-[var(--status-danger-bg)] rounded-[6px] transition-colors cursor-pointer"
                    >
                      Kaldır
                    </button>
                  )}
                </div>

                {metadata && (
                  <div className="text-[11px] text-[var(--text-muted)] space-y-0.5">
                    {metadata.developer && (
                      <p className="truncate">Geliştirici: {metadata.developer}</p>
                    )}
                    {metadata.releaseDate && (
                      <p className="tabular-nums">Çıkış: {metadata.releaseDate}</p>
                    )}
                    {metadata.genres && metadata.genres.length > 0 && (
                      <p className="truncate">Tür: {metadata.genres.slice(0, 3).join(', ')}</p>
                    )}
                  </div>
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
            disabled={isSaving || !exePath || !gameName}
            className="h-8 px-3.5 rounded-[6px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-40 disabled:cursor-not-allowed text-[var(--accent-fg)] text-[12px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            {isSaving ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Kaydediliyor</span>
              </>
            ) : (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>Kaydet</span>
              </>
            )}
          </button>
        </div>
      </form>
    </Modal>
  );
};
