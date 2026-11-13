import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  FolderOpen,
  Image as ImageIcon,
  Search,
  Check,
  Loader2,
  Sparkles,
  AlertCircle,
  FolderSearch,
  FileCode,
  ChevronDown,
  HardDrive,
  Info,
} from 'lucide-react';
import { GameMetadata, ScanFolderResult, ExeCandidate, AppSettings } from '../../types/game';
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

export const AddGameModal: React.FC<AddGameModalProps> = ({ isOpen, onClose, settings, onSave }) => {
  const [tabMode, setTabMode] = useState<'folder' | 'manual'>('folder');
  const [exePath, setExePath] = useState('');
  const [gameName, setGameName] = useState('');
  const [coverUrl, setCoverUrl] = useState<string | null | undefined>(undefined);
  const [metadata, setMetadata] = useState<GameMetadata | null>(null);

  // Folder scanning state
  const [scannedFolder, setScannedFolder] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<ScanFolderResult | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [showOtherCandidates, setShowOtherCandidates] = useState(false);

  const [isSearchingMetadata, setIsSearchingMetadata] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const searchSeqRef = useRef(0);

  // Reset when opening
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

  // Handle Automatic Folder Scan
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
          setErrorMessage('Seçilen klasörde çalıştırılabilir oyun dosyası bulunamadı. Lütfen manuel dosya seçimini deneyin.');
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
      setErrorMessage('Klasör taranırken bir hata oluştu: ' + (errObj?.message || ''));
    } finally {
      setIsScanning(false);
    }
  };

  // Handle manual .exe file selection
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
      setErrorMessage('Dosya seçilirken bir hata oluştu: ' + (errObj?.message || ''));
    }
  };

  // Select alternative executable candidate from scanned results
  const handleSelectCandidate = (candidate: ExeCandidate) => {
    setExePath(candidate.filePath);
    setShowOtherCandidates(false);
  };

  // Search online metadata & cover art (with race condition prevention)
  const triggerMetadataSearch = async (title: string) => {
    if (!title || !title.trim()) return;
    const seq = ++searchSeqRef.current;
    setIsSearchingMetadata(true);
    setErrorMessage(null);

    try {
      const data = await window.gameHub.searchMetadataAndCover(title.trim());
      if (seq !== searchSeqRef.current) {
        return; // Stale request, ignore response
      }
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

  // Handle custom local cover selection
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

  // Save game
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!exePath.trim()) {
      setErrorMessage('Lütfen oyunun başlatıcı dosyasını (.exe) seçin veya tespit edin.');
      return;
    }
    if (!gameName.trim()) {
      setErrorMessage('Lütfen oyun için bir isim girin.');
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
      setErrorMessage('Oyun kaydedilirken hata oluştu: ' + (errObj?.message || ''));
    } finally {
      setIsSaving(false);
    }
  };

  const selectedCandidate = scanResult?.candidates.find((c) => c.filePath === exePath);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-violet-600/20 border border-violet-500/30 flex items-center justify-center text-violet-400">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-100">Kütüphaneye Oyun Ekle</h2>
              <p className="text-[11px] text-slate-400">Bilgisayarındaki oyunları merkezi kütüphanene dahil et</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-200 p-1.5 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Selection */}
        <div className="flex border-b border-slate-800 bg-slate-950/40 p-1.5 gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setTabMode('folder')}
            className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
              tabMode === 'folder'
                ? 'bg-violet-600 text-white shadow-lg shadow-violet-600/30'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
            }`}
          >
            <FolderSearch className="w-4 h-4" />
            <span>Oyun Klasöründen Otomatik Bul</span>
            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-violet-400/20 text-violet-200 font-medium">
              Önerilen
            </span>
          </button>

          <button
            type="button"
            onClick={() => setTabMode('manual')}
            className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
              tabMode === 'manual'
                ? 'bg-violet-600 text-white shadow-lg shadow-violet-600/30'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
            }`}
          >
            <FileCode className="w-4 h-4" />
            <span>Manuel .EXE Seçimi</span>
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-5">
          {errorMessage && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* TAB 1: AUTOMATIC FOLDER SCANNING */}
          {tabMode === 'folder' && (
            <div className="space-y-3">
              <label className="text-xs font-semibold text-slate-300">
                Oyun Klasörü Seçimi <span className="text-rose-400">*</span>
              </label>

              {!scannedFolder ? (
                <div
                  onClick={handleSelectGameFolder}
                  className="group relative border-2 border-dashed border-slate-700/80 hover:border-violet-500/60 rounded-2xl p-6 text-center bg-slate-950/40 hover:bg-violet-950/10 transition-all cursor-pointer"
                >
                  <div className="w-12 h-12 rounded-xl bg-violet-600/15 border border-violet-500/25 flex items-center justify-center text-violet-400 mx-auto mb-3 group-hover:scale-110 transition-transform">
                    {isScanning ? <Loader2 className="w-6 h-6 animate-spin" /> : <FolderSearch className="w-6 h-6" />}
                  </div>

                  <h3 className="text-sm font-semibold text-slate-200 mb-1">
                    {isScanning ? 'Klasör taranıyor...' : 'Oyun Klasörünü Seç'}
                  </h3>
                  <p className="text-xs text-slate-400 max-w-sm mx-auto">
                    {isScanning
                      ? 'Tüm alt klasörler taranıp ana başlatıcı dosyası tespit ediliyor...'
                      : 'Oyunun ana klasörünü seçtiğinizde Game Hub oyunun .exe dosyasını, boyutunu ve adını otomatik tespit eder.'}
                  </p>
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 text-slate-400 min-w-0">
                      <HardDrive className="w-4 h-4 text-violet-400 shrink-0" />
                      <span className="truncate font-mono text-[11px] text-slate-300">{scannedFolder}</span>
                    </div>
                    <button
                      type="button"
                      onClick={handleSelectGameFolder}
                      className="text-violet-400 hover:text-violet-300 text-[11px] font-medium shrink-0 ml-2 cursor-pointer"
                    >
                      Farklı Klasör Seç
                    </button>
                  </div>

                  {/* Detected Main Executable */}
                  {selectedCandidate ? (
                    <div className="p-3 rounded-lg bg-violet-950/30 border border-violet-500/30 flex items-center justify-between">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 mb-0.5">
                          <span className="text-[10px] uppercase font-bold tracking-wider px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                            Otomatik Tespit Edildi
                          </span>
                          <span className="text-[11px] text-slate-400">{selectedCandidate.sizeFormatted}</span>
                        </div>
                        <p className="text-xs font-semibold text-slate-100 truncate">{selectedCandidate.relativePath}</p>
                      </div>

                      {scanResult && scanResult.candidates.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setShowOtherCandidates(!showOtherCandidates)}
                          className="flex items-center gap-1 text-[11px] px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors shrink-0 ml-2 cursor-pointer border border-slate-700"
                        >
                          <span>Değiştir ({scanResult.candidates.length})</span>
                          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showOtherCandidates ? 'rotate-180' : ''}`} />
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="text-xs text-amber-400 flex items-center gap-2">
                      <Info className="w-4 h-4" />
                      <span>Bu klasörde başlatıcı bulunamadı.</span>
                    </div>
                  )}

                  {/* Dropdown for alternative candidates */}
                  {showOtherCandidates && scanResult && scanResult.candidates.length > 1 && (
                    <div className="space-y-1.5 pt-2 border-t border-slate-800/80">
                      <p className="text-[11px] text-slate-400 font-medium">Bulunan diğer çalıştırılabilir dosyalar:</p>
                      <div className="max-h-40 overflow-y-auto space-y-1 pr-1">
                        {scanResult.candidates.map((candidate, idx) => (
                          <div
                            key={idx}
                            onClick={() => handleSelectCandidate(candidate)}
                            className={`p-2 rounded-lg text-xs flex items-center justify-between cursor-pointer transition-colors ${
                              candidate.filePath === exePath
                                ? 'bg-violet-600/30 border border-violet-500/50 text-white'
                                : 'bg-slate-900/60 hover:bg-slate-800 text-slate-300'
                            }`}
                          >
                            <span className="truncate pr-2 font-mono text-[11px]">{candidate.relativePath}</span>
                            <span className="text-[10px] text-slate-400 shrink-0 font-sans">{candidate.sizeFormatted}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: MANUAL EXE SELECTION */}
          {tabMode === 'manual' && (
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300">
                Oyun Başlatıcı Dosyası (.exe) <span className="text-rose-400">*</span>
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  readOnly
                  placeholder="Örn: D:\Games\GameName\Game.exe"
                  value={exePath}
                  className="flex-1 px-3.5 py-2 bg-slate-950/70 border border-slate-800 rounded-xl text-xs text-slate-300 placeholder-slate-600 truncate focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleSelectManualExe}
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold rounded-xl shadow-md transition-colors cursor-pointer shrink-0"
                >
                  <FolderOpen className="w-4 h-4" />
                  <span>Gözat</span>
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                Oyun dosyası kopyalanmaz, yalnızca konumu referans olarak kaydedilir.
              </p>
            </div>
          )}

          {/* GAME TITLE */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-300">
                Oyun Adı <span className="text-rose-400">*</span>
              </label>
              {gameName && (
                <button
                  type="button"
                  onClick={() => triggerMetadataSearch(gameName)}
                  disabled={isSearchingMetadata}
                  className="text-[11px] text-violet-400 hover:text-violet-300 flex items-center gap-1 cursor-pointer"
                >
                  {isSearchingMetadata ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Search className="w-3 h-3" />
                  )}
                  <span>Kapağı Yeniden Ara</span>
                </button>
              )}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="Oyun adını girin (örn: Palworld, Cyberpunk 2077)"
                value={gameName}
                onChange={(e) => setGameName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    triggerMetadataSearch(gameName);
                  }
                }}
                className="flex-1 px-3.5 py-2.5 bg-slate-950/70 border border-slate-800 focus:border-violet-500 focus:ring-1 focus:ring-violet-500 rounded-xl text-sm text-slate-100 placeholder-slate-600 focus:outline-none transition-all"
              />
              <button
                type="button"
                onClick={() => triggerMetadataSearch(gameName)}
                disabled={isSearchingMetadata || !gameName.trim()}
                title="İnternette kapak ve detayları ara"
                className="px-3 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-violet-400 hover:text-violet-300 text-xs font-semibold rounded-xl border border-slate-700 flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
              >
                {isSearchingMetadata ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                <span>Ara</span>
              </button>
            </div>
          </div>

          {/* COVER ART & METADATA PREVIEW */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-300">Kapak Görseli</label>
            <div className="flex items-start gap-4 p-3.5 bg-slate-950/60 border border-slate-800/80 rounded-xl">
              {/* Cover Preview Box */}
              <div className="w-20 h-28 rounded-lg overflow-hidden bg-slate-900 border border-slate-800 shrink-0 relative flex items-center justify-center">
                {isSearchingMetadata ? (
                  <div className="flex flex-col items-center gap-1.5 text-violet-400">
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span className="text-[9px]">Aranıyor...</span>
                  </div>
                ) : coverUrl ? (
                  <img
                    src={getCoverImageUrl(coverUrl) || ''}
                    alt="Kapak önizleme"
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-1 text-slate-600">
                    <ImageIcon className="w-6 h-6" />
                    <span className="text-[9px]">{coverUrl === null ? 'Kapak Yok' : 'Otomatik'}</span>
                  </div>
                )}
              </div>

              {/* Cover actions and metadata description */}
              <div className="flex-1 space-y-2">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleSelectCustomCover}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-lg border border-slate-700 transition-colors cursor-pointer"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>Özel Görsel Seç</span>
                  </button>
                  {coverUrl !== null && (
                    <button
                      type="button"
                      onClick={() => setCoverUrl(null)}
                      className="px-2.5 py-1.5 text-xs text-rose-400 hover:text-rose-300 transition-colors cursor-pointer"
                    >
                      Kapağı Kaldır
                    </button>
                  )}
                </div>

                {metadata && (
                  <div className="text-[11px] text-slate-400 space-y-0.5 pt-1 border-t border-slate-800/60">
                    {metadata.developer && (
                      <p>
                        <span className="text-slate-500">Geliştirici:</span> {metadata.developer}
                      </p>
                    )}
                    {metadata.releaseDate && (
                      <p>
                        <span className="text-slate-500">Çıkış:</span> {metadata.releaseDate}
                      </p>
                    )}
                    {metadata.genres && metadata.genres.length > 0 && (
                      <p>
                        <span className="text-slate-500">Tür:</span> {metadata.genres.slice(0, 3).join(', ')}
                      </p>
                    )}
                  </div>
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
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium rounded-xl transition-colors cursor-pointer"
            >
              İptal
            </button>

            <button
              type="submit"
              disabled={isSaving || !exePath || !gameName}
              className="flex items-center gap-2 px-5 py-2 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-xl shadow-lg shadow-violet-600/25 transition-all cursor-pointer"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Kaydediliyor...</span>
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>Kütüphaneye Kaydet</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
