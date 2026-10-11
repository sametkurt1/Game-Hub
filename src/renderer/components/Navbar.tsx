import React from 'react';
import { Search, Plus, Settings, Star, Layers, ArrowUpDown, X, Gamepad2, Activity } from 'lucide-react';
import { SortOption, FilterOption } from '../../types/game';

interface NavbarProps {
  searchQuery: string;
  onSearchChange: (query: string) => void;
  activeFilter: FilterOption;
  onFilterChange: (filter: FilterOption) => void;
  sortBy: SortOption;
  onSortChange: (sort: SortOption) => void;
  totalGames: number;
  favoriteGamesCount: number;
  onOpenAddModal: () => void;
  onOpenSettings: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  searchQuery,
  onSearchChange,
  activeFilter,
  onFilterChange,
  sortBy,
  onSortChange,
  totalGames,
  favoriteGamesCount,
  onOpenAddModal,
  onOpenSettings,
}) => {
  return (
    <header className="sticky top-0 z-30 flex flex-col gap-3 px-6 py-4 bg-[#0c0e14]/90 backdrop-blur-md border-b border-slate-800/80">
      <div className="flex items-center justify-between gap-4">
        {/* App Brand */}
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-violet-600 via-indigo-600 to-cyan-500 p-0.5 shadow-lg shadow-violet-500/20 flex items-center justify-center">
            <div className="w-full h-full bg-slate-950/80 rounded-[10px] flex items-center justify-center">
              <Gamepad2 className="w-5 h-5 text-violet-300" />
            </div>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold tracking-wider bg-gradient-to-r from-violet-200 via-white to-slate-200 bg-clip-text text-transparent">
                GAME HUB
              </h1>
              <span className="text-[10px] font-semibold uppercase tracking-widest px-2 py-0.5 rounded-full bg-violet-500/10 text-violet-400 border border-violet-500/20">
                Launcher
              </span>
            </div>
            <p className="text-xs text-slate-400">Merkezi Oyun Kütüphanesi</p>
          </div>
        </div>

        {/* Center Search Bar */}
        <div className="flex-1 max-w-md relative">
          <div className="relative flex items-center">
            <Search className="w-4 h-4 absolute left-3.5 text-slate-400 pointer-events-none" />
            <input
              type="text"
              placeholder="Kütüphanede oyun ara... (örn: Cyberpunk, Palworld)"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              className="w-full pl-10 pr-9 py-2 bg-slate-900/90 border border-slate-700/60 rounded-xl text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-violet-500 focus:ring-1 focus:ring-violet-500 transition-all shadow-inner"
            />
            {searchQuery && (
              <button
                onClick={() => onSearchChange('')}
                className="absolute right-3 text-slate-400 hover:text-slate-200 p-0.5 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2.5">
          <button
            onClick={onOpenAddModal}
            className="flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white text-sm font-semibold rounded-xl shadow-lg shadow-violet-600/25 hover:shadow-violet-600/40 transition-all duration-200 active:scale-95 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Oyun Ekle</span>
          </button>

          <button
            onClick={onOpenSettings}
            title="Ayarlar"
            className="p-2.5 bg-slate-800/80 hover:bg-slate-700/80 text-slate-300 hover:text-white rounded-xl border border-slate-700/60 transition-colors active:scale-95 cursor-pointer"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Filter & Sort Bar */}
      <div className="flex items-center justify-between pt-1">
        {/* Filters */}
        <div className="flex items-center gap-1.5 p-1 bg-slate-900/60 rounded-xl border border-slate-800">
          <button
            onClick={() => onFilterChange('all')}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-all cursor-pointer ${
              activeFilter === 'all'
                ? 'bg-violet-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Tümü</span>
            <span className="ml-1 px-1.5 py-0.2 bg-black/30 rounded-full text-[10px]">
              {totalGames}
            </span>
          </button>

          <button
            onClick={() => onFilterChange('favorites')}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-all cursor-pointer ${
              activeFilter === 'favorites'
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
            }`}
          >
            <Star className="w-3.5 h-3.5 fill-current" />
            <span>Favoriler</span>
            <span className="ml-1 px-1.5 py-0.2 bg-black/30 rounded-full text-[10px]">
              {favoriteGamesCount}
            </span>
          </button>

          <button
            onClick={() => onFilterChange('system')}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-all cursor-pointer ${
              activeFilter === 'system'
                ? 'bg-cyan-500 text-slate-950 font-semibold shadow-sm shadow-cyan-500/25'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Sistem</span>
            <span className={`ml-1 px-1.5 py-0.2 rounded-full text-[10px] ${
              activeFilter === 'system' ? 'bg-slate-950/40 text-slate-900 font-bold' : 'bg-cyan-500/20 text-cyan-300'
            }`}>
              ⚡
            </span>
          </button>
        </div>

        {/* Sort selector (only visible in games view) */}
        {activeFilter !== 'system' && (
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-500" />
              <span>Sırala:</span>
            </div>
            <select
              value={sortBy}
              onChange={(e) => onSortChange(e.target.value as SortOption)}
              className="bg-slate-900 border border-slate-800 text-slate-200 text-xs rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-violet-500 cursor-pointer"
            >
              <option value="dateAdded">Eklenme Tarihine Göre</option>
              <option value="name">Ada Göre (A-Z)</option>
              <option value="lastPlayed">Son Oynanan</option>
              <option value="playTime">En Çok Oynanan</option>
            </select>
          </div>
        )}
      </div>
    </header>
  );
};
