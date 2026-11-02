import * as fs from 'fs';
import * as path from 'path';
import { ExeCandidate, ScanFolderResult } from '../../types/game';
import { MetadataService } from './metadata.service';

const IGNORED_DIR_NAMES = new Set([
  '_commonredist',
  '_redist',
  'redist',
  'redistributable',
  'directx',
  'prerequisites',
  'support',
  'dotnet',
  'vcredist',
  'installers',
  'installer',
  '$recycle.bin',
  '.git',
  'node_modules',
  'crashreport',
  'crashreports',
  'easyanticheat',
  'battleye',
  'eac',
  'mono',
  'thirdparty',
]);

const IGNORED_EXES = [
  /^unins.*\.exe$/i,
  /^uninstall.*\.exe$/i,
  /^setup.*\.exe$/i,
  /^installer.*\.exe$/i,
  /^install.*\.exe$/i,
  /^dxwebsetup\.exe$/i,
  /^vcredist.*\.exe$/i,
  /^vc_redist.*\.exe$/i,
  /^oalinst\.exe$/i,
  /^dotnet.*\.exe$/i,
  /^unitycrashhandler.*\.exe$/i,
  /^crashreport.*\.exe$/i,
  /^crashsender.*\.exe$/i,
  /^feedback.*\.exe$/i,
  /^easyanticheat.*\.exe$/i,
  /^battleye.*\.exe$/i,
  /^launcher_updater\.exe$/i,
  /^update.*\.exe$/i,
  /^patch.*\.exe$/i,
  /^patcher.*\.exe$/i,
  /^repair.*\.exe$/i,
  /^config.*\.exe$/i,
  /^resolution.*\.exe$/i,
  /^autorun.*\.exe$/i,
  /^quicksfv.*\.exe$/i,
  /^7z.*\.exe$/i,
  /^unrar.*\.exe$/i,
  /^dedicatedserver.*\.exe$/i,
  /^.*server\.exe$/i,
];

interface RawCandidate {
  fullPath: string;
  relPath: string;
  fileName: string;
  sizeBytes: number;
  depth: number;
  dir: string;
}

export class ScannerService {
  constructor(private metadataService: MetadataService) {}

  private isIgnoredExe(fileName: string): boolean {
    return IGNORED_EXES.some((rx) => rx.test(fileName));
  }

  private formatFileSize(bytes: number): string {
    if (bytes >= 1024 * 1024 * 1024) {
      return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    }
    if (bytes >= 1024 * 1024) {
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    }
    return `${Math.round(bytes / 1024)} KB`;
  }

  /**
   * Recursively scans a selected game directory and detects game executables.
   */
  public async scanFolderForGame(folderPath: string): Promise<ScanFolderResult> {
    if (!fs.existsSync(folderPath)) {
      return {
        folderPath,
        suggestedName: '',
        bestExe: null,
        candidates: [],
      };
    }

    const rawCandidates: RawCandidate[] = [];
    const dirCache = new Map<string, string[]>();
    const startTime = Date.now();
    let totalEntriesCount = 0;
    const maxEntries = 20000;
    const timeoutMs = 8000;

    const scanRecursive = (rootDir: string, currentDir: string, depth: number) => {
      if (depth > 4 || Date.now() - startTime > timeoutMs || totalEntriesCount > maxEntries) {
        return;
      }

      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(currentDir, { withFileTypes: true });
      } catch {
        return;
      }

      // Populate dirCache for sibling lookup
      dirCache.set(currentDir, entries.map((e) => e.name));

      for (const entry of entries) {
        totalEntriesCount++;
        if (totalEntriesCount > maxEntries) break;

        const fullPath = path.join(currentDir, entry.name);
        const lowerName = entry.name.toLowerCase();

        if (entry.isDirectory()) {
          if (!IGNORED_DIR_NAMES.has(lowerName) && !lowerName.startsWith('.')) {
            // Also check composite path ignores
            const relLower = path.relative(rootDir, fullPath).toLowerCase().replace(/\\/g, '/');
            if (!relLower.includes('engine/extras') && !relLower.includes('engine/binaries/thirdparty')) {
              scanRecursive(rootDir, fullPath, depth + 1);
            }
          }
        } else if (entry.isFile() && lowerName.endsWith('.exe')) {
          if (!this.isIgnoredExe(entry.name)) {
            try {
              const stat = fs.statSync(fullPath);
              const relPath = path.relative(rootDir, fullPath);
              rawCandidates.push({
                fullPath,
                relPath,
                fileName: entry.name,
                sizeBytes: stat.size,
                depth,
                dir: currentDir,
              });
            } catch {
              // ignore unreadable files
            }
          }
        }
      }
    };

    scanRecursive(folderPath, folderPath, 0);

    const rootFolderName = path.basename(folderPath);

    // Score and rank all found executables
    const scoredCandidates: ExeCandidate[] = rawCandidates.map((item) => {
      const score = this.calculateScore(item, rootFolderName, dirCache);
      return {
        filePath: item.fullPath,
        relativePath: item.relPath,
        fileName: item.fileName,
        sizeBytes: item.sizeBytes,
        sizeFormatted: this.formatFileSize(item.sizeBytes),
        score,
      };
    });

    // Sort descending by score, then by file size
    scoredCandidates.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.sizeBytes - a.sizeBytes;
    });

    const bestExe = scoredCandidates.length > 0 ? scoredCandidates[0] : null;

    // Suggest game title from folder name or top executable
    let rawTitle = rootFolderName;
    if (bestExe && (!rawTitle || rawTitle.includes('-SteamRIP') || rawTitle.length < 3)) {
      rawTitle = bestExe.fileName.replace(/\.exe$/i, '');
    }
    rawTitle = rawTitle.replace(/[-_]?(steamrip(\.com)?|fitgirl|repack|codex|flt|skidrow|plaza|goldberg)/gi, '').trim();

    const suggestedName = this.metadataService.cleanName(rawTitle);

    return {
      folderPath,
      suggestedName,
      bestExe,
      candidates: scoredCandidates,
    };
  }

  private calculateScore(
    item: RawCandidate,
    rootFolderName: string,
    dirCache: Map<string, string[]>
  ): number {
    let score = 10;
    const sizeMb = item.sizeBytes / (1024 * 1024);
    const lowerName = item.fileName.toLowerCase();
    const lowerRel = item.relPath.toLowerCase().replace(/\\/g, '/');

    // 1. File size heuristics
    if (sizeMb > 50) score += 60;
    else if (sizeMb > 20) score += 45;
    else if (sizeMb > 5) score += 30;
    else if (sizeMb > 1) score += 15;
    else if (sizeMb < 0.5) score -= 30;

    // 2. Directory structure heuristics
    if (
      lowerRel.includes('binaries/win64') ||
      lowerRel.includes('bin/x64')
    ) {
      score += 40;
    } else if (item.depth === 0) {
      score += 25;
    } else if (item.depth === 1) {
      score += 15;
    } else if (item.depth > 3) {
      score -= 15;
    }

    // 3. Name heuristics
    if (lowerName.includes('-win64-shipping.exe') || lowerName.includes('-wingdk-shipping.exe')) {
      score += 60;
    }

    const cleanRoot = rootFolderName.toLowerCase().replace(/[^a-z0-9]/g, '');
    const cleanExe = lowerName.replace(/\.exe$/, '').replace(/[^a-z0-9]/g, '');
    if (cleanExe && cleanRoot.includes(cleanExe)) {
      score += 50;
    }
    if (cleanExe && cleanRoot.startsWith(cleanExe)) {
      score += 25;
    }

    if (
      lowerName.includes('launcher') ||
      lowerName.includes('start') ||
      lowerName.includes('play')
    ) {
      score += 15;
    }

    if (
      lowerName.includes('benchmark') ||
      lowerName.includes('editor') ||
      lowerName.includes('tool') ||
      lowerName.includes('debug') ||
      lowerName.includes('test') ||
      lowerName.includes('helper')
    ) {
      score -= 50;
    }

    // 4. Sibling indicators in same folder (Steam, Unity, Unreal)
    const siblings = dirCache.get(item.dir) || [];
    for (const sib of siblings) {
      const sLower = sib.toLowerCase();
      if (sLower === 'steam_api64.dll' || sLower === 'steam_api.dll') score += 35;
      if (sLower === 'unityplayer.dll') score += 30;
      if (sLower.endsWith('_data')) {
        score += 50;
      }
    }

    return score;
  }
}
