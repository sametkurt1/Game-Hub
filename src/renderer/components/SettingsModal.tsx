import React, { useState, useId } from 'react';
import { X, FolderOpen, Loader2, RefreshCw, Info } from 'lucide-react';
import { AppSettings } from '../../types/game';
import { Modal } from './Modal';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettings;
  onUpdateSettings: (newSettings: Partial<AppSettings>) => Promise<void>;
  onOpenDataFolder: () => Promise<void>;
  onTrimMemory?: () => Promise<{ success: boolean; message: string }>;
}

const SettingRow: React.FC<{
  label: string;
  description?: string;
  checked: boolean;
  onChange: () => void;
}> = ({ label, description, checked, onChange }) => (
  <label className="flex items-start justify-between gap-4 py-2.5 cursor-pointer group">
    <div className="space-y-0.5 min-w-0">
      <div className="text-[13px] font-medium text-[var(--text-primary)]">{label}</div>
      {description && (
        <div className="text-[11px] text-[var(--text-muted)] leading-snug">{description}</div>
      )}
    </div>
    <input
      type="checkbox"
      checked={checked}
      onChange={onChange}
      className="mt-0.5 w-4 h-4 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-input)] cursor-pointer shrink-0"
    />
  </label>
);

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
  const titleId = useId();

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
      setTrimStatus(res?.message || 'Bellek kullanımı düşürüldü.');
      setTimeout(() => setTrimStatus(null), 4000);
    } catch {
      setTrimStatus('Bellek temizlenirken hata oluştu.');
    } finally {
      setTrimmingMemory(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} labelledBy={titleId} widthClass="w-[500px]">
      {/* Header */}
      <div className="h-11 px-4 border-b border-[var(--border-hairline)] flex items-center justify-between shrink-0 select-none">
        <h1 id={titleId} className="text-[13px] font-semibold text-[var(--text-primary)]">
          Ayarlar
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

      {/* Body — hairline-separated flat sections, zero nested cards */}
      <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)]">
        {/* Section 1: Performance & Memory */}
        <section className="px-5 py-4 space-y-1">
          <h2 className="text-[11px] font-medium uppercase tracking-[0.04em] text-[var(--text-muted)] pb-1">
            Performans ve Bellek
          </h2>

          <div className="divide-y divide-[var(--border-hairline)]">
            <SettingRow
              label="Düşük Bellek Modu"
              description="Oyun başlatıldığında uygulama belleğini serbest bırakır."
              checked={settings.lowRamMode !== false}
              onChange={() => handleToggle('lowRamMode')}
            />
            <SettingRow
              label="Oyun Başlayınca Küçült"
              description="Oyun açıldığında pencereyi simge durumuna alır."
              checked={settings.minimizeOnGameLaunch !== false}
              onChange={() => handleToggle('minimizeOnGameLaunch')}
            />
            <SettingRow
              label="Oyun Başlayınca Tepsiye Gizle"
              description="Görev çubuğu yerine bildirim alanına gizler."
              checked={Boolean(settings.hideToTrayOnGameLaunch)}
              onChange={() => handleToggle('hideToTrayOnGameLaunch')}
            />

            <div className="py-3 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  Bellek Temizleme
                </div>
                <div className="text-[11px] text-[var(--text-muted)] truncate">
                  {trimStatus || 'Çalışma kümesi ve Standby önbelleğini temizler.'}
                </div>
              </div>
              <button
                type="button"
                onClick={handleTrimMemory}
                disabled={trimmingMemory}
                className="h-7 px-3 rounded-[6px] bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[12px] font-medium text-[var(--text-primary)] flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer disabled:opacity-50"
              >
                {trimmingMemory ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Şimdi Temizle</span>
              </button>
            </div>
          </div>

          <div className="pt-1 flex items-start gap-2 text-[11px] text-[var(--text-muted)]">
            <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>
              Sistem tepsisi simgesine orta tuş ile tıklayarak da bellek temizleyebilirsiniz.
            </span>
          </div>
        </section>

        {/* Section 2: General */}
        <section className="px-5 py-4 space-y-1">
          <h2 className="text-[11px] font-medium uppercase tracking-[0.04em] text-[var(--text-muted)] pb-1">
            Genel
          </h2>
          <div className="divide-y divide-[var(--border-hairline)]">
            <SettingRow
              label="Kapatıldığında Sistem Tepsisinde Çalış"
              checked={settings.runInTray}
              onChange={() => handleToggle('runInTray')}
            />
            <SettingRow
              label="Oyun Kapaklarını Otomatik İndir"
              checked={settings.autoDownloadCovers}
              onChange={() => handleToggle('autoDownloadCovers')}
            />
            <SettingRow
              label="Metadata Bilgilerini Otomatik Eşleştir"
              checked={settings.autoFetchMetadata}
              onChange={() => handleToggle('autoFetchMetadata')}
            />
          </div>
        </section>

        {/* Section 3: Storage */}
        <section className="px-5 py-4 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[13px] font-medium text-[var(--text-primary)]">
              Veri Klasörü
            </div>
            <div className="text-[11px] font-mono text-[var(--text-muted)]">
              GameHubData
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenDataFolder}
            className="h-7 px-3 rounded-[6px] bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[12px] font-medium text-[var(--text-primary)] flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Klasörü Aç</span>
          </button>
        </section>
      </div>

      {/* Footer */}
      <div className="px-4 py-3 border-t border-[var(--border-hairline)] flex items-center justify-between shrink-0 select-none">
        <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
          Game Hub v1.0.1
        </span>
        <button
          type="button"
          onClick={onClose}
          className="h-7 px-3.5 rounded-[6px] bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[12px] font-medium text-[var(--text-primary)] transition-colors cursor-pointer"
        >
          Kapat
        </button>
      </div>
    </Modal>
  );
};
