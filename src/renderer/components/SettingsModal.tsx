import React, { useState, useEffect } from 'react';
import {
  X,
  Settings as SettingsIcon,
  Monitor,
  FolderOpen,
  Check,
  Loader2,
  HardDrive,
  Info,
  ExternalLink,
  Zap,
  Minimize2,
  Sparkles,
  Shield,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { AppSettings } from '../../types/game';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettings;
  onUpdateSettings: (newSettings: Partial<AppSettings>) => Promise<void>;
  onCreateDesktopShortcut: () => Promise<void>;
  onCreateStartMenuShortcut: () => Promise<void>;
  onOpenDataFolder: () => Promise<void>;
  onTrimMemory?: () => Promise<{ success: boolean; message: string }>;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  onUpdateSettings,
  onCreateDesktopShortcut,
  onCreateStartMenuShortcut,
  onOpenDataFolder,
  onTrimMemory,
}) => {
  const [creatingDesktop, setCreatingDesktop] = useState(false);
  const [creatingStart, setCreatingStart] = useState(false);
  const [trimmingMemory, setTrimmingMemory] = useState(false);
  const [trimStatus, setTrimStatus] = useState<string | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [elevated, setElevated] = useState<boolean | null>(null);

  useEffect(() => {
    if (isOpen && window.gameHub?.isElevated) {
      window.gameHub.isElevated().then(setElevated).catch(() => setElevated(true));
    }
    return () => {
      if (isPreviewing) {
        window.gameHub?.toggleFpsOverlay(false);
      }
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleToggle = async (key: keyof AppSettings) => {
    await onUpdateSettings({ [key]: !settings[key] });
  };

  const handleDesktopShortcut = async () => {
    setCreatingDesktop(true);
    try {
      await onCreateDesktopShortcut();
    } finally {
      setCreatingDesktop(false);
    }
  };

  const handleStartMenuShortcut = async () => {
    setCreatingStart(true);
    try {
      await onCreateStartMenuShortcut();
    } finally {
      setCreatingStart(false);
    }
  };

  const handleTrimMemory = async () => {
    setTrimmingMemory(true);
    setTrimStatus(null);
    try {
      let res: { success: boolean; message: string } | undefined;
      if (onTrimMemory) {
        res = await onTrimMemory();
      } else if (window.gameHub?.trimMemory) {
        res = await window.gameHub.trimMemory();
      }
      setTrimStatus(res?.message || 'RAM kullanımı minimuma indirildi.');
      setTimeout(() => setTrimStatus(null), 4000);
    } catch {
      setTrimStatus('Bellek temizlenirken hata oluştu.');
    } finally {
      setTrimmingMemory(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-2">
            <SettingsIcon className="w-5 h-5 text-violet-400" />
            <h2 className="text-base font-bold text-slate-100">Uygulama Ayarları</h2>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-200 p-1 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-6 overflow-y-auto flex-1">
          {/* 1. Performance & Memory Optimization */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5" />
                <span>Performans &amp; RAM Optimizasyonu</span>
              </h3>
            </div>

            <div className="space-y-2 bg-slate-950/60 p-3.5 rounded-xl border border-emerald-500/20">
              <label className="flex items-start justify-between cursor-pointer py-1 gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                    <span>Oyun Başlayınca RAM'i Düşür (Düşük Bellek Modu)</span>
                    <span className="text-[10px] px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 font-semibold">
                      Önerilen
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-tight">
                    Oyun açıldığında Game Hub'ın belleğini serbest bırakarak RAM kullanımını ~15-20 MB seviyesine çeker.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.lowRamMode !== false}
                  onChange={() => handleToggle('lowRamMode')}
                  className="w-4 h-4 rounded text-violet-600 bg-slate-800 border-slate-700 focus:ring-violet-500 cursor-pointer mt-0.5"
                />
              </label>

              <div className="h-px bg-slate-800/60" />

              <label className="flex items-start justify-between cursor-pointer py-1 gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-medium text-slate-200">
                    Oyun Başlayınca Simge Durumuna Küçült
                  </div>
                  <p className="text-[11px] text-slate-400 leading-tight">
                    Oyun başladığında pencereyi otomatik küçülterek GPU ve CPU kullanımını sıfıra indirir.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.minimizeOnGameLaunch !== false}
                  onChange={() => handleToggle('minimizeOnGameLaunch')}
                  className="w-4 h-4 rounded text-violet-600 bg-slate-800 border-slate-700 focus:ring-violet-500 cursor-pointer mt-0.5"
                />
              </label>

              <div className="h-px bg-slate-800/60" />

              <label className="flex items-start justify-between cursor-pointer py-1 gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-medium text-slate-200">
                    Oyun Başlayınca Sistem Tepsisine Gizle
                  </div>
                  <p className="text-[11px] text-slate-400 leading-tight">
                    Görev çubuğunda kalmak yerine arka planda doğrudan saat yanına gizlenir.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(settings.hideToTrayOnGameLaunch)}
                  onChange={() => handleToggle('hideToTrayOnGameLaunch')}
                  className="w-4 h-4 rounded text-violet-600 bg-slate-800 border-slate-700 focus:ring-violet-500 cursor-pointer mt-0.5"
                />
              </label>

              <div className="h-px bg-slate-800/60 pt-1" />

              {/* Manual RAM Trim Action */}
              <div className="flex items-center justify-between pt-1">
                <div className="text-[11px] text-slate-400">
                  {trimStatus ? (
                    <span className="text-emerald-400 font-medium">{trimStatus}</span>
                  ) : (
                    <span>Game Hub çalışma belleğini ve Standby önbelleğini anında boşaltın</span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleTrimMemory}
                  disabled={trimmingMemory}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 rounded-lg text-xs font-medium transition-colors cursor-pointer shrink-0"
                >
                  {trimmingMemory ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                  )}
                  <span>Şimdi RAM'i Boşalt</span>
                </button>
              </div>

              {/* Tray Middle Click Note */}
              <div className="text-[10px] text-slate-400 bg-slate-900/60 p-2 rounded-lg border border-slate-800">
                💡 <strong className="text-slate-300">İpucu:</strong> Windows görev çubuğu simgesine farenin tekerleğiyle (<span className="text-emerald-400">orta tık / scroll click</span>) tıklayarak oyundan çıkmadan doğrudan RAM ve Standby önbelleğini temizleyebilirsiniz.
              </div>
            </div>
          </div>

          {/* 2. In-Game FPS & Hardware Overlay (PresentMon) */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-cyan-400 flex items-center gap-1.5">
              <Monitor className="w-3.5 h-3.5" />
              <span>Oyun İçi FPS & Donanım Göstergesi (PresentMon)</span>
            </h3>

            <div className="space-y-2.5 bg-slate-950/60 p-3.5 rounded-xl border border-cyan-500/20">
              <label className="flex items-start justify-between cursor-pointer py-1 gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-medium text-slate-200">
                    Oyun Başlatıldığında FPS Sayacını Göster
                  </div>
                  <p className="text-[11px] text-slate-400 leading-tight">
                    Game Hub üzerinden bir oyun açıldığında PresentMon ile gerçek zamanlı FPS, frametime, 1% low ve donanım kullanımını oyun üzerinde gösterir.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(settings.showFpsOverlay)}
                  onChange={() => handleToggle('showFpsOverlay')}
                  className="w-4 h-4 rounded text-cyan-500 bg-slate-800 border-slate-700 focus:ring-cyan-500 cursor-pointer mt-0.5"
                />
              </label>

              {settings.showFpsOverlay && (
                <>
                  <div className="h-px bg-slate-800/60" />

                  {/* Position selector */}
                  <div className="flex items-center justify-between text-xs py-1">
                    <span className="text-slate-300">Ekrandaki Konum:</span>
                    <select
                      value={settings.fpsOverlayPosition || 'top-left'}
                      onChange={(e) => onUpdateSettings({ fpsOverlayPosition: e.target.value as any })}
                      className="bg-slate-900 border border-slate-700 text-slate-200 text-xs rounded-lg px-2.5 py-1 focus:outline-none focus:border-cyan-500 cursor-pointer"
                    >
                      <option value="top-left">Sol Üst (Varsayılan)</option>
                      <option value="top-right">Sağ Üst</option>
                      <option value="bottom-left">Sol Alt</option>
                      <option value="bottom-right">Sağ Alt</option>
                    </select>
                  </div>

                  {/* Mode selector */}
                  <div className="flex items-center justify-between text-xs py-1">
                    <span className="text-slate-300">Görünüm Modu:</span>
                    <select
                      value={settings.fpsOverlayMode || 'full'}
                      onChange={(e) => onUpdateSettings({ fpsOverlayMode: e.target.value as any })}
                      className="bg-slate-900 border border-slate-700 text-slate-200 text-xs rounded-lg px-2.5 py-1 focus:outline-none focus:border-cyan-500 cursor-pointer"
                    >
                      <option value="full">Tam Detaylı (FPS + GPU + CPU + RAM)</option>
                      <option value="compact">Kompakt (Sadece FPS)</option>
                    </select>
                  </div>

                  {/* Elevation status notice */}
                  {elevated === false && (
                    <div className="flex items-center justify-between p-2.5 rounded-lg bg-amber-950/40 border border-amber-600/30 text-[11px] text-amber-200">
                      <div className="flex items-center gap-2">
                        <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
                        <span>Oyun içi PresentMon FPS takibi için Yönetici Yetkisi gereklidir.</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => window.gameHub?.relaunchAsAdmin()}
                        className="px-2.5 py-1 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 rounded-md font-medium shrink-0 cursor-pointer text-[10px]"
                      >
                        Yönetici Olarak Başlat
                      </button>
                    </div>
                  )}

                  {elevated === true && (
                    <div className="flex items-center gap-1.5 text-[11px] text-emerald-400 px-1">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Yönetici yetkisi aktif — PresentMon ETW motoru hazır.</span>
                    </div>
                  )}

                  <div className="pt-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        const next = !isPreviewing;
                        setIsPreviewing(next);
                        window.gameHub?.toggleFpsOverlay(next, settings.fpsOverlayPosition, settings.fpsOverlayMode);
                      }}
                      className={`px-3 py-1 border rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                        isPreviewing
                          ? 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border-amber-500/40'
                          : 'bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-300 border-cyan-500/30'
                      }`}
                    >
                      {isPreviewing ? 'Önizlemeyi Gizle' : "Overlay'i Ekranda Önizle"}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* 2. General Preferences */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">Genel Tercihler</h3>

            <div className="space-y-2 bg-slate-950/60 p-3.5 rounded-xl border border-slate-800/80">
              <label className="flex items-center justify-between cursor-pointer py-1">
                <span className="text-xs text-slate-200">Windows açılışında Game Hub'ı başlat</span>
                <input
                  type="checkbox"
                  checked={settings.launchOnStartup}
                  onChange={() => handleToggle('launchOnStartup')}
                  className="w-4 h-4 rounded text-violet-600 bg-slate-800 border-slate-700 focus:ring-violet-500 cursor-pointer"
                />
              </label>

              <div className="h-px bg-slate-800/60" />

              <label className="flex items-center justify-between cursor-pointer py-1">
                <span className="text-xs text-slate-200">Kapatılınca sistem tepsisine küçült (Tray)</span>
                <input
                  type="checkbox"
                  checked={settings.runInTray}
                  onChange={() => handleToggle('runInTray')}
                  className="w-4 h-4 rounded text-violet-600 bg-slate-800 border-slate-700 focus:ring-violet-500 cursor-pointer"
                />
              </label>

              <div className="h-px bg-slate-800/60" />

              <label className="flex items-center justify-between cursor-pointer py-1">
                <span className="text-xs text-slate-200">Oyun kapaklarını otomatik indir</span>
                <input
                  type="checkbox"
                  checked={settings.autoDownloadCovers}
                  onChange={() => handleToggle('autoDownloadCovers')}
                  className="w-4 h-4 rounded text-violet-600 bg-slate-800 border-slate-700 focus:ring-violet-500 cursor-pointer"
                />
              </label>

              <div className="h-px bg-slate-800/60" />

              <label className="flex items-center justify-between cursor-pointer py-1">
                <span className="text-xs text-slate-200">Yeni oyunları otomatik metadata ile eşleştir</span>
                <input
                  type="checkbox"
                  checked={settings.autoFetchMetadata}
                  onChange={() => handleToggle('autoFetchMetadata')}
                  className="w-4 h-4 rounded text-violet-600 bg-slate-800 border-slate-700 focus:ring-violet-500 cursor-pointer"
                />
              </label>
            </div>
          </div>

          {/* 3. Shortcuts Management */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Windows Kısayolları
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleDesktopShortcut}
                disabled={creatingDesktop}
                className="flex items-center justify-center gap-2 p-3 bg-slate-950/70 hover:bg-slate-800/80 border border-slate-800 rounded-xl text-xs font-semibold text-slate-200 transition-colors cursor-pointer"
              >
                {creatingDesktop ? (
                  <Loader2 className="w-4 h-4 animate-spin text-violet-400" />
                ) : (
                  <Monitor className="w-4 h-4 text-violet-400" />
                )}
                <span>Masaüstü Kısayolu Oluştur</span>
              </button>

              <button
                type="button"
                onClick={handleStartMenuShortcut}
                disabled={creatingStart}
                className="flex items-center justify-center gap-2 p-3 bg-slate-950/70 hover:bg-slate-800/80 border border-slate-800 rounded-xl text-xs font-semibold text-slate-200 transition-colors cursor-pointer"
              >
                {creatingStart ? (
                  <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
                ) : (
                  <ExternalLink className="w-4 h-4 text-cyan-400" />
                )}
                <span>Başlat Menüsü Kısayolu</span>
              </button>
            </div>
          </div>

          {/* 4. Storage & Data Folder */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Veritabanı &amp; Önbellek
            </h3>

            <div className="p-3.5 bg-slate-950/60 rounded-xl border border-slate-800/80 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <HardDrive className="w-5 h-5 text-indigo-400 shrink-0" />
                <div>
                  <div className="text-xs font-semibold text-slate-200">Game Hub Veri Klasörü</div>
                  <div className="text-[11px] text-slate-500 font-mono">
                    %LOCALAPPDATA%\GameHub
                  </div>
                </div>
              </div>

              <button
                onClick={onOpenDataFolder}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-lg border border-slate-700 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 text-violet-400" />
                <span>Klasörü Aç</span>
              </button>
            </div>
          </div>

          {/* 5. About */}
          <div className="p-3.5 bg-slate-950/40 rounded-xl border border-slate-800/60 flex items-center gap-3 text-xs text-slate-400">
            <Info className="w-4 h-4 text-slate-500 shrink-0" />
            <div>
              <span className="font-semibold text-slate-300">Game Hub v1.0.0</span> &bull; Windows 10 &amp; 11 Edition. Hızlı, sade ve modern oyun kütüphanesi.
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end px-6 py-4 border-t border-slate-800 bg-slate-900/50 shrink-0">
          <button
            onClick={onClose}
            className="px-5 py-2 bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold rounded-xl shadow-md transition-colors cursor-pointer"
          >
            Tamam
          </button>
        </div>
      </div>
    </div>
  );
};

export default SettingsModal;
