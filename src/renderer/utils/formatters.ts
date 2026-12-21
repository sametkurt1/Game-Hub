import { convertFileSrc } from '@tauri-apps/api/core';
import { Game, GamePlatform } from '../../types/game';

/**
 * Formats play duration from seconds to concise Turkish text suitable for tabular columns.
 */
export function formatPlayTime(seconds: number): string {
  if (!seconds || seconds <= 0) return '—';

  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);

  if (hours > 0 && minutes > 0) {
    return `${hours} sa ${minutes} dk`;
  }
  if (hours > 0) {
    return `${hours} sa`;
  }
  if (minutes > 0) {
    return `${minutes} dk`;
  }
  return `${seconds} sn`;
}

/**
 * Formats ISO date to concise relative or numeric date (tabular-nums friendly).
 */
export function formatLastPlayed(isoDate: string | null): string {
  if (!isoDate) return '—';

  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '—';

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
  if (diffDays > 1 && diffDays < 7) {
    return `${diffDays} gün önce`;
  }

  return date.toLocaleDateString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

/**
 * Formats ISO date to short numeric calendar date (DD.MM.YYYY).
 */
export function formatShortDate(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

/**
 * Resolves cover path into web url or local gamehub-cover protocol.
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
 * Detects the game's source/platform from its executable path without requiring backend changes.
 */
export function detectGamePlatform(game: Pick<Game, 'exePath'>): GamePlatform {
  const p = (game.exePath || '').toLowerCase().replace(/\//g, '\\');
  if (p.includes('\\steamapps\\') || p.includes('\\steam\\')) {
    return 'steam';
  }
  if (p.includes('\\epic games\\') || p.includes('\\epicgames\\')) {
    return 'epic';
  }
  if (p.includes('\\gog galaxy\\') || p.includes('\\gog games\\') || p.includes('\\gog.com\\')) {
    return 'gog';
  }
  if (p.includes('\\xboxgames\\') || p.includes('\\windowsapps\\')) {
    return 'xbox';
  }
  return 'local';
}

export const PLATFORM_LABELS: Record<GamePlatform, string> = {
  steam: 'Steam',
  epic: 'Epic Games',
  gog: 'GOG',
  xbox: 'Xbox',
  local: 'Yerel',
};

export function getPlatformLabel(platform: GamePlatform): string {
  return PLATFORM_LABELS[platform];
}
