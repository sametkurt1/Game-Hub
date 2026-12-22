import React, { useEffect, useRef } from 'react';
import {
  Search,
  X,
  ArrowUpDown,
  LayoutGrid,
  List,
  Plus,
  Gamepad2,
  Star,
} from 'lucide-react';
import { FilterOption, SortOption, ViewMode } from '../../types/game';

interface ToolbarProps {
  totalCount: number;
  favoriteCount: number;
  activeFilter: FilterOption;
  onFilterChange: (filter: FilterOption) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  sortBy: SortOption;
  onSortChange: (sort: SortOption) => void;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  onOpenAddModal: () => void;
}

export const Toolbar = React.memo<ToolbarProps>(({
  totalCount,
  favoriteCount,
  activeFilter,
  onFilterChange,
  searchQuery,
  onSearchChange,
  sortBy,
  onSortChange,
  viewMode,
  onViewModeChange,
  onOpenAddModal,
}) => {
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'k' || e.key.toLowerCase() === 'f')) {
        if (document.querySelector('dialog[open]')) return;
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

  return (
    <header className="h-[var(--toolbar-height)] shrink-0 px-4 bg-[var(--bg-canvas)] border-b border-[var(--border-hairline)] flex items-center justify-between gap-3 select-none">
      {/* Left: App Brand + Minimal Filter Switch */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          <Gamepad2 className="w-4 h-4 text-[var(--text-primary)]" />
          <span className="text-[13px] font-semibold tracking-tight text-[var(--text-primary)]">
            Game Hub
          </span>
        </div>

        <span aria-hidden="true" className="h-3.5 w-px bg-[var(--border-hairline)] shrink-0" />

        <div
          role="group"
          aria-label="Kütüphane filtresi"
          className="h-7 p-0.5 bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-[6px] flex items-center"
        >
          <button
            type="button"
            onClick={() => onFilterChange('all')}
            aria-pressed={activeFilter === 'all'}
            className={`h-full px-2.5 rounded-[4px] text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeFilter === 'all'
                ? 'bg-[var(--accent-subtle)] text-[var(--text-primary)] font-medium'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <span>Tümü</span>
            <span className="text-[11px] text-[var(--text-muted)] tabular-nums">{totalCount}</span>
          </button>

          <button
            type="button"
            onClick={() => onFilterChange('favorites')}
            aria-pressed={activeFilter === 'favorites'}
            className={`h-full px-2.5 rounded-[4px] text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeFilter === 'favorites'
                ? 'bg-[var(--accent-subtle)] text-[var(--text-primary)] font-medium'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Star
              className={`w-3 h-3 ${
                activeFilter === 'favorites'
                  ? 'text-[var(--accent-hover)] fill-[var(--accent-hover)]'
                  : 'text-[var(--text-muted)]'
              }`}
            />
            <span>Favoriler</span>
            <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
              {favoriteCount}
            </span>
          </button>
        </div>
      </div>

      {/* Right: Search, Sort, View Switcher, Add */}
      <div className="flex items-center gap-2">
        {/* Search Box (Ctrl+K / Ctrl+F) */}
        <div className="relative flex items-center w-56 sm:w-64">
          <Search className="w-3.5 h-3.5 absolute left-2.5 text-[var(--text-muted)] pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                if (searchQuery) {
                  onSearchChange('');
                } else {
                  searchInputRef.current?.blur();
                }
              }
            }}
            placeholder="Oyun ara..."
            aria-label="Kütüphanede oyun ara"
            className="w-full h-7 pl-8 pr-12 bg-[var(--bg-input)] border border-[var(--border-hairline)] hover:border-[var(--border-subtle)] focus:border-[var(--accent-hover)] rounded-[6px] text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none transition-colors"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => {
                onSearchChange('');
                searchInputRef.current?.focus();
              }}
              aria-label="Aramayı temizle"
              className="absolute right-1.5 p-0.5 rounded-[4px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : (
            <kbd
              aria-hidden="true"
              className="absolute right-1.5 px-1.5 py-0.5 text-[10px] font-mono text-[var(--text-muted)] bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-[4px] pointer-events-none leading-none"
            >
              Ctrl K
            </kbd>
          )}
        </div>

        {/* Sort Select */}
        <div className="relative flex items-center">
          <ArrowUpDown className="w-3.5 h-3.5 absolute left-2 text-[var(--text-muted)] pointer-events-none" />
          <select
            value={sortBy}
            onChange={(e) => onSortChange(e.target.value as SortOption)}
            aria-label="Sıralama ölçütü"
            className="h-7 pl-7 pr-6 bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-[var(--border-subtle)] rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-hover)] cursor-pointer transition-colors"
          >
            <option value="dateAdded" className="bg-[var(--bg-surface)] text-[var(--text-primary)]">
              Eklenme Tarihi
            </option>
            <option value="name" className="bg-[var(--bg-surface)] text-[var(--text-primary)]">
              Ad (A–Z)
            </option>
            <option value="lastPlayed" className="bg-[var(--bg-surface)] text-[var(--text-primary)]">
              Son Oynanan
            </option>
            <option value="playTime" className="bg-[var(--bg-surface)] text-[var(--text-primary)]">
              Oynama Süresi
            </option>
          </select>
        </div>

        {/* View Mode Switcher (Grid / List) */}
        <div
          role="group"
          aria-label="Görünüm modu"
          className="h-7 p-0.5 bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-[6px] flex items-center"
        >
          <button
            type="button"
            onClick={() => onViewModeChange('grid')}
            aria-pressed={viewMode === 'grid'}
            title="Izgara Görünümü"
            className={`h-full px-2 rounded-[4px] flex items-center justify-center transition-colors cursor-pointer ${
              viewMode === 'grid'
                ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onViewModeChange('list')}
            aria-pressed={viewMode === 'list'}
            title="Liste Görünümü"
            className={`h-full px-2 rounded-[4px] flex items-center justify-center transition-colors cursor-pointer ${
              viewMode === 'list'
                ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
            }`}
          >
            <List className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Add Game Action */}
        <button
          type="button"
          onClick={onOpenAddModal}
          className="h-7 px-2.5 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] rounded-[6px] text-[12px] font-medium text-[var(--text-primary)] flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
        >
          <Plus className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
          <span>Oyun Ekle</span>
        </button>
      </div>
    </header>
  );
});
