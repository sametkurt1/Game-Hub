import React from 'react';
import {
  LayoutGrid,
  HardDrive,
  Star,
  Clock,
  Gamepad2,
  Folder,
  Globe,
  Disc,
  Monitor,
  Plus,
  Settings,
} from 'lucide-react';
import { FilterOption, GamePlatform } from '../../types/game';
import { PLATFORM_LABELS } from '../utils/formatters';

export interface LibraryCounts {
  all: number;
  installed: number;
  favorites: number;
  recent: number;
  platforms: Record<GamePlatform, number>;
}

interface SidebarProps {
  activeFilter: FilterOption;
  onFilterChange: (filter: FilterOption) => void;
  counts: LibraryCounts;
  onOpenAddModal: () => void;
  onOpenSettings: () => void;
}

const PLATFORM_ICONS: Record<GamePlatform, React.FC<{ className?: string }>> = {
  steam: Globe,
  epic: Disc,
  gog: Monitor,
  xbox: Gamepad2,
  local: Folder,
};

export const Sidebar = React.memo<SidebarProps>(({
  activeFilter,
  onFilterChange,
  counts,
  onOpenAddModal,
  onOpenSettings,
}) => {
  const libraryItems: Array<{
    id: FilterOption;
    label: string;
    count: number;
    icon: React.FC<{ className?: string }>;
  }> = [
    { id: 'all', label: 'Tüm Oyunlar', count: counts.all, icon: LayoutGrid },
    { id: 'installed', label: 'Yüklü', count: counts.installed, icon: HardDrive },
    { id: 'favorites', label: 'Favoriler', count: counts.favorites, icon: Star },
    { id: 'recent', label: 'Son Oynananlar', count: counts.recent, icon: Clock },
  ];

  // Show core platforms; include Xbox only when at least one Xbox game is present
  const visiblePlatforms: GamePlatform[] = (
    ['steam', 'epic', 'gog', 'xbox', 'local'] as GamePlatform[]
  ).filter((p) => p !== 'xbox' || counts.platforms.xbox > 0);

  return (
    <aside
      aria-label="Kütüphane Gezinme"
      className="w-[var(--sidebar-width)] shrink-0 h-full bg-[var(--bg-sidebar)] border-r border-[var(--border-hairline)] flex flex-col select-none"
    >
      {/* Header / App Brand */}
      <div className="h-[var(--toolbar-height)] shrink-0 px-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between">
        <div className="flex items-center gap-2 min-w-0">
          <Gamepad2 className="w-4 h-4 text-[var(--text-primary)] shrink-0" />
          <span className="text-[13px] font-semibold tracking-tight text-[var(--text-primary)] truncate">
            Game Hub
          </span>
        </div>

        <button
          type="button"
          onClick={onOpenAddModal}
          title="Oyun Ekle"
          aria-label="Oyun Ekle"
          className="w-6 h-6 rounded-[4px] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Scrollable Nav Groups */}
      <nav className="flex-1 overflow-y-auto px-2 py-3 space-y-5">
        {/* Library Section */}
        <div className="space-y-0.5">
          <div className="px-2 pb-1 text-[11px] font-medium uppercase tracking-[0.04em] text-[var(--text-muted)]">
            Kütüphane
          </div>
          {libraryItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeFilter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onFilterChange(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative w-full h-8 px-2 rounded-[6px] flex items-center justify-between gap-2 text-[13px] transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-[var(--accent-subtle)] text-[var(--text-primary)] font-medium'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] font-normal'
                }`}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-r bg-[var(--accent-hover)]"
                  />
                )}
                <span className="flex items-center gap-2 min-w-0">
                  <Icon
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isActive ? 'text-[var(--accent-hover)]' : 'text-[var(--text-muted)]'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                <span
                  className={`text-[11px] tabular-nums shrink-0 ${
                    isActive ? 'text-[var(--text-secondary)]' : 'text-[var(--text-muted)]'
                  }`}
                >
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Sources / Platforms Section */}
        <div className="space-y-0.5">
          <div className="px-2 pb-1 text-[11px] font-medium uppercase tracking-[0.04em] text-[var(--text-muted)]">
            Kaynaklar
          </div>
          {visiblePlatforms.map((platform) => {
            const filterId: FilterOption = `platform:${platform}`;
            const Icon = PLATFORM_ICONS[platform];
            const isActive = activeFilter === filterId;
            const count = counts.platforms[platform] || 0;
            return (
              <button
                key={platform}
                type="button"
                onClick={() => onFilterChange(filterId)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative w-full h-8 px-2 rounded-[6px] flex items-center justify-between gap-2 text-[13px] transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-[var(--accent-subtle)] text-[var(--text-primary)] font-medium'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] font-normal'
                }`}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-r bg-[var(--accent-hover)]"
                  />
                )}
                <span className="flex items-center gap-2 min-w-0">
                  <Icon
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isActive ? 'text-[var(--accent-hover)]' : 'text-[var(--text-muted)]'
                    }`}
                  />
                  <span className="truncate">{PLATFORM_LABELS[platform]}</span>
                </span>
                <span
                  className={`text-[11px] tabular-nums shrink-0 ${
                    isActive ? 'text-[var(--text-secondary)]' : 'text-[var(--text-muted)]'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Footer Actions */}
      <div className="shrink-0 p-2 border-t border-[var(--border-hairline)] space-y-0.5">
        <button
          type="button"
          onClick={onOpenAddModal}
          className="w-full h-8 px-2 rounded-[6px] flex items-center gap-2 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
          <span>Oyun Ekle</span>
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          className="w-full h-8 px-2 rounded-[6px] flex items-center gap-2 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
        >
          <Settings className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
          <span>Ayarlar</span>
        </button>
      </div>
    </aside>
  );
});
