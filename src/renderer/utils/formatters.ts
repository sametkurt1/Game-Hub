import { convertFileSrc } from '@tauri-apps/api/core';

/**
 * Formats play duration from seconds to human readable Turkish text.
 */
export function formatPlayTime(seconds: number): string {
  if (!seconds || seconds <= 0) return 'Henüz oynanmadı';

  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);

  if (hours > 0 && minutes > 0) {
    return `${hours} sa ${minutes} dk`;
  }
  if (hours > 0) {
    return `${hours} saat`;
  }
  if (minutes > 0) {
    return `${minutes} dakika`;
  }
  return `${seconds} saniye`;
}

/**
 * Formats ISO date to readable relative or localized date using calendar-day boundaries.
 */
export function formatLastPlayed(isoDate: string | null): string {
  if (!isoDate) return 'Hiç oynanmadı';

  const date = new Date(isoDate);
  const now = new Date();

  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dateStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((todayStart - dateStart) / (1000 * 60 * 60 * 24));

  if (diffDays === 0) {
    return `Bugün ${date.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}`;
  }
  if (diffDays === 1) {
    return `Dün ${date.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}`;
  }
  if (diffDays < 7) {
    return `${diffDays} gün önce`;
  }

  return date.toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

/**
 * Resolves cover path into web url or local gamehub-cover protocol
 */
export function getCoverImageUrl(coverPath: string | null | undefined): string | null {
  if (!coverPath || !coverPath.trim()) return null;
  if (coverPath.startsWith('http://') || coverPath.startsWith('https://')) {
    return coverPath;
  }
  const normalized = coverPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    return convertFileSrc(normalized, 'gamehub-cover');
  }
  return `http://gamehub-cover.localhost/${encodeURIComponent(normalized)}`;
}

/**
 * Generate a consistent deterministic color gradient based on string name
 */
export function getGradientForName(name: string): string {
  const gradients = [
    'from-purple-900 via-indigo-900 to-slate-950',
    'from-blue-900 via-cyan-950 to-slate-950',
    'from-rose-900 via-purple-950 to-slate-950',
    'from-emerald-900 via-teal-950 to-slate-950',
    'from-amber-900 via-orange-950 to-slate-950',
    'from-violet-900 via-fuchsia-950 to-slate-950',
  ];

  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  const index = Math.abs(hash) % gradients.length;
  return gradients[index];
}
