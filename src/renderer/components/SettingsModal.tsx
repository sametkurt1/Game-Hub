import React, { useState } from 'react';
import {
  X,
  Settings as SettingsIcon,
  FolderOpen,
  Loader2,
  HardDrive,
  Info,
  Zap,
  Sparkles,
} from 'lucide-react';
import { AppSettings } from '../../types/game';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettings;
  onUpdateSettings: (newSettings: Partial<AppSettings>) => Promise<void>;
  onOpenDataFolder: () => Promise<void>;
  onTrimMemory?: () => Promise<{ success: boolean; message: string }>;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  onUpdateSettings,
  onOpenDataFolder,
  onTrimMemory,
}) => {
  const [trimmingMemory, setTrimmingMemory] = useState(false);
  const [trimStatus, setTrimStatus] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleToggle = async (key: keyof AppSettings) => {
    await onUpdateSettings({ [key]: !settings[key] });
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
            <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5" />
              <span>Performans &amp; RAM Optimizasyonu</span>
            </h3>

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
                    Oyun açıldığında Game Hub'ın belleğini serbest bırakarak RAM kullanımını minimum seviyeye çeker.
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
                    Oyun başladığında pencereyi otomatik küçülterek arka plandaki kaynak kullanımını sıfıra indirir.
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

          {/* 2. General Preferences */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">Genel Tercihler</h3>

            <div className="space-y-2 bg-slate-950/60 p-3.5 rounded-xl border border-slate-800/80">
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

          {/* 3. Storage & Data Folder */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Veritabanı &amp; Depolama
            </h3>

            <div className="p-3.5 bg-slate-950/60 rounded-xl border border-slate-800/80 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <HardDrive className="w-5 h-5 text-indigo-400 shrink-0" />
                <div>
                  <div className="text-xs font-semibold text-slate-200">Taşınabilir Veri Klasörü</div>
                  <div className="text-[11px] text-slate-500 font-mono">
                    GameHubData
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

          {/* 4. About */}
          <div className="p-3.5 bg-slate-950/40 rounded-xl border border-slate-800/60 flex items-center gap-3 text-xs text-slate-400">
            <Info className="w-4 h-4 text-slate-500 shrink-0" />
            <div>
              <span className="font-semibold text-slate-300">Game Hub v1.0.1</span> &bull; Portable Edition. Hızlı, sade ve modern oyun kütüphanesi.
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
