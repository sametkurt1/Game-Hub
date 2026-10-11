import * as fs from 'fs';
import * as path from 'path';
import { GameMetadata } from '../../types/game';

export class MetadataService {
  constructor(private coversDir: string) {}

  /**
   * Guess a clean game title from the executable path.
   */
  public guessGameName(exePath: string): string {
    const rawFileName = path.basename(exePath, path.extname(exePath));

    const genericNames = new Set([
      'game', 'main', 'launcher', 'start', 'play', 'shipping', 'client',
      'engine', 'app', 'run', 'boot', 'loader', 'unitycrashhandler64', 'unitycrashhandler32',
      'bin', 'binaries', 'win64', 'win32', 'x64', 'x86', 'release', 'retail', 'system'
    ]);

    let nameToProcess = rawFileName;
    const lowerRaw = rawFileName.toLowerCase();

    if (genericNames.has(lowerRaw) || lowerRaw.length <= 2) {
      // Walk up the parent folders until a non-generic folder is found
      let currentDir = path.dirname(exePath);
      for (let i = 0; i < 4; i++) {
        const folderName = path.basename(currentDir);
        if (!folderName || folderName.includes(':') || folderName === '\\' || folderName === '/') {
          break;
        }
        if (!genericNames.has(folderName.toLowerCase())) {
          nameToProcess = folderName;
          break;
        }
        currentDir = path.dirname(currentDir);
      }
    }

    return this.cleanName(nameToProcess);
  }

  public cleanName(name: string): string {
    let cleaned = name
      .replace(/[-_]?(win64|win32|x64|x86|shipping|release|directx|dx11|dx12|launcher|setup|installer)$/i, '')
      .replace(/^(the|a)\s+/i, (match) => match)
      .trim();

    cleaned = cleaned.replace(/[_.-]+/g, ' ');
    cleaned = cleaned.replace(/([a-z])([A-Z0-9])/g, '$1 $2');
    cleaned = cleaned.replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
    cleaned = cleaned.replace(/([a-zA-Z])([0-9]+)/g, '$1 $2');
    cleaned = cleaned.replace(/([0-9]+)([a-zA-Z])/g, '$1 $2');
    cleaned = cleaned.replace(/\s+/g, ' ').trim();

    if (cleaned === cleaned.toLowerCase()) {
      cleaned = cleaned.replace(/\b\w/g, (c) => c.toUpperCase());
    }

    return cleaned || 'Bilinmeyen Oyun';
  }

  /**
   * Search for game metadata & cover art across Steam APIs.
   */
  public async searchGameMetadata(query: string): Promise<{
    name?: string;
    coverUrl?: string;
    developer?: string;
    publisher?: string;
    releaseDate?: string;
    genres?: string[];
    summary?: string;
    steamAppId?: number;
  } | null> {
    if (!query || !query.trim()) return null;

    try {
      let appId: number | null = null;
      let matchedName: string = query;
      let tinyImage: string | null = null;
      let logoImage: string | null = null;

      // 1. Try Steam Storefront search API
      try {
        const searchUrl = `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(query)}&l=turkish&cc=tr`;
        const res = await fetch(searchUrl, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) GameHub/1.0' },
          signal: AbortSignal.timeout(6000),
        });

        if (res.ok) {
          const data = (await res.json()) as any;
          if (data?.items && data.items.length > 0) {
            const item = data.items[0];
            appId = item.id;
            matchedName = item.name || query;
            tinyImage = item.tiny_image || null;
          }
        }
      } catch (e) {
        console.warn('Steam storefront search error:', e);
      }

      // 2. If not found, try Steam Community search API
      if (!appId) {
        try {
          const commUrl = `https://steamcommunity.com/actions/SearchApps/${encodeURIComponent(query)}`;
          const commRes = await fetch(commUrl, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) GameHub/1.0' },
            signal: AbortSignal.timeout(5000),
          });
          if (commRes.ok) {
            const commData = (await commRes.json()) as any[];
            if (Array.isArray(commData) && commData.length > 0) {
              const item = commData[0];
              appId = parseInt(item.appid, 10);
              matchedName = item.name || query;
              logoImage = item.logo || null;
            }
          }
        } catch (e) {
          console.warn('Steam community search error:', e);
        }
      }

      if (!appId) {
        return null;
      }

      // 3. Fetch detailed game metadata
      let developer: string | undefined;
      let publisher: string | undefined;
      let releaseDate: string | undefined;
      let genres: string[] = [];
      let summary: string | undefined;
      let headerImageFromDetails: string | null = null;
      let capsuleImageFromDetails: string | null = null;

      try {
        const detailsUrl = `https://store.steampowered.com/api/appdetails?appids=${appId}&l=turkish`;
        const detailRes = await fetch(detailsUrl, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) GameHub/1.0' },
          signal: AbortSignal.timeout(5000),
        });
        if (detailRes.ok) {
          const detailData = (await detailRes.json()) as any;
          if (detailData[appId]?.success && detailData[appId]?.data) {
            const data = detailData[appId].data;
            developer = data.developers?.[0];
            publisher = data.publishers?.[0];
            releaseDate = data.release_date?.date;
            genres = data.genres ? data.genres.map((g: any) => g.description) : [];
            summary = data.short_description;
            headerImageFromDetails = data.header_image || null;
            capsuleImageFromDetails = data.capsule_image || data.capsule_imagev5 || null;
          }
        }
      } catch (e) {
        console.warn('Steam details fetch error:', e);
      }

      // 4. Resolve the best available cover URL in order of preference
      const candidates = [
        `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/library_600x900_2x.jpg`,
        `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/library_600x900.jpg`,
        `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/library_600x900_2x.jpg`,
        headerImageFromDetails,
        `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`,
        capsuleImageFromDetails,
        `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/capsule_616x353.jpg`,
        logoImage,
        tinyImage,
      ].filter((u): u is string => Boolean(u));

      let resolvedCoverUrl: string | undefined;

      for (const url of candidates) {
        try {
          const check = await fetch(url, {
            method: 'HEAD',
            headers: { 'User-Agent': 'Mozilla/5.0 GameHub/1.0' },
            signal: AbortSignal.timeout(2000),
          });
          if (check.ok) {
            resolvedCoverUrl = url;
            break;
          }
        } catch {
          // continue checking next candidate
        }
      }

      // Fallback to primary candidate if all HEAD checks timed out
      if (!resolvedCoverUrl && candidates.length > 0) {
        resolvedCoverUrl = candidates[0];
      }

      return {
        name: matchedName,
        coverUrl: resolvedCoverUrl,
        developer,
        publisher,
        releaseDate,
        genres,
        summary,
        steamAppId: appId,
      };
    } catch (err) {
      console.warn('Metadata search failed or timed out:', err);
      return null;
    }
  }

  /**
   * Download a remote cover image and store it in the local covers directory.
   */
  public async downloadCover(gameId: string, imageUrl: string): Promise<string | null> {
    try {
      if (!fs.existsSync(this.coversDir)) {
        fs.mkdirSync(this.coversDir, { recursive: true });
      }

      const res = await fetch(imageUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) GameHub/1.0' },
        signal: AbortSignal.timeout(12000),
      });

      if (!res.ok) {
        console.warn(`Cover download HTTP error ${res.status} for ${imageUrl}`);
        return null;
      }

      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length < 200) {
        console.warn(`Cover downloaded buffer too small (${buffer.length} bytes)`);
        return null;
      }

      const destPath = path.join(this.coversDir, `${gameId}.jpg`);
      fs.writeFileSync(destPath, buffer);
      return destPath;
    } catch (err) {
      console.error(`Failed to download cover for ${gameId}:`, err);
      return null;
    }
  }

  /**
   * Copy a user-selected local cover image to the covers cache.
   */
  public async copyCustomCover(gameId: string, sourcePath: string): Promise<string | null> {
    try {
      if (!fs.existsSync(sourcePath)) return null;

      if (!fs.existsSync(this.coversDir)) {
        fs.mkdirSync(this.coversDir, { recursive: true });
      }

      const ext = path.extname(sourcePath).toLowerCase() || '.jpg';
      const destPath = path.join(this.coversDir, `${gameId}${ext}`);

      fs.copyFileSync(sourcePath, destPath);
      return destPath;
    } catch (err) {
      console.error(`Failed to copy custom cover for ${gameId}:`, err);
      return null;
    }
  }
}
