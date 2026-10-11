/**
 * Frame source: real present events from the Windows graphics stack (ETW).
 *
 * ---------------------------------------------------------------------------
 * MangoHud source reference & why this module exists
 * ---------------------------------------------------------------------------
 * MangoHud does not *estimate* frames. It hooks the real present call of the
 * game's graphics API and measures the interval between two presents:
 *
 *   MangoHud/src/vulkan.cpp
 *   ```cpp
 *   static void before_present(struct swapchain_data *swapchain_data, ...) {
 *       snapshot_swapchain_frame(swapchain_data);
 *       ...
 *   }
 *   static void snapshot_swapchain_frame(struct swapchain_data *data) {
 *       ...
 *       update_hud_info(data->sw_stats, ...);   // <-- called once per present
 *       ...
 *   }
 *   ```
 *
 *   MangoHud/src/overlay.cpp
 *   ```cpp
 *   void update_hud_info(struct swapchain_stats& sw_stats, ...){
 *      uint64_t now = os_time_get_nano();                       // ns
 *      uint64_t frametime_ns = now - sw_stats.last_present_time; // real frame duration
 *      ...
 *   }
 *   ```
 *
 * That hook (`LD_PRELOAD` / Vulkan implicit layer / DXGI proxy) cannot be
 * injected into a game from an Electron app. On Windows the equivalent - and
 * the industry-standard replacement - is **PresentMon**, which records the
 * kernel's ETW `Microsoft-DxgKrnl` present events and reports one record per
 * actual `Present` call, already grouped per swapchain and per graphics runtime.
 *
 * So this module is the Windows stand-in for MangoHud's present hook. It is the
 * ONLY place that decides when a frame happened; every timing decision
 * downstream is MangoHud's own code (see swapchain-stats.ts / fps-metrics.ts).
 *
 * Fidelity notes:
 *   * The timestamp used is PresentMon's `TimeInSeconds` - the CPU-side
 *     `QueryPerformanceCounter` instant of the `Present` call, i.e. the exact
 *     same quantity MangoHud's `os_time_get_nano()` captured inside its hook.
 *   * Frame duration is therefore `now - last_present_time` on real present
 *     events. It is NOT derived from a UI timer, NOT from the monitor refresh
 *     rate, and NOT from a configured FPS cap.
 *   * Swapchains are tracked separately, mirroring MangoHud's per-swapchain
 *     `swapchain_stats` (a game with several swapchains must not be averaged).
 *   * Dropped frames are intentionally NOT excluded: MangoHud's hook fires on
 *     every `Present` call, including ones the compositor never displayed.
 *
 * Part of the MangoHud-derived FPS/frametime measurement layer.
 * See LICENSES/THIRD_PARTY_NOTICES.md (MIT, Copyright (c) 2019-2024 FlightlessMango).
 */

import { ChildProcess, spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { secondsToNs } from './monotonic-clock';

/** One real `Present` call observed by ETW. */
export interface PresentEvent {
  /** Monotonic QPC timestamp of the Present, in nanoseconds. */
  presentTimeNs: bigint;
  /** Swapchain address - MangoHud keeps one `swapchain_stats` per swapchain. */
  swapchain: string;
  /** Graphics runtime reported by the swapchain (DXGI / D3D9 / D3D11 / D3D12 / Vulkan / OpenGL). */
  runtime: string;
  /** Executable name that presented. */
  appName: string;
  /** PresentMon `SyncInterval`; 0 = no vsync, 1 = synced to one refresh. */
  syncInterval: number;
}

export interface PresentSourceOptions {
  /** Absolute path to the PresentMon executable. */
  presentMonPath: string;
  /** Application/EXE name of the game being watched. */
  targetAppName: string;
  /** Lower-cased basename of the game executable. */
  targetExeName: string;
  /** Processes that must never be measured (desktop shell, browsers, launchers...). */
  ignoredProcesses: ReadonlySet<string>;
  /** Invoked for every real present. Called on the PresentMon stdout stream. */
  onPresent: (event: PresentEvent) => void;
  /** Invoked on fatal source errors. */
  onError?: (message: string) => void;
}

/**
 * Column indices resolved from PresentMon's CSV header. PresentMon is
 * header-driven so we look the columns up by name and degrade gracefully if a
 * newer/older build uses a different column set.
 */
interface CsvColumns {
  application: number;
  swapChainAddress: number;
  runtime: number;
  syncInterval: number;
  dropped: number;
  timeInSeconds: number;
  msBetweenPresents: number;
}

const COLUMN_ALIASES: Record<string, string[]> = {
  application: ['application', 'processname'],
  swapChainAddress: ['swapchainaddress'],
  runtime: ['runtime'],
  syncInterval: ['syncinterval'],
  dropped: ['dropped'],
  timeInSeconds: ['timeinseconds', 'cpustarttimeinseconds', 'cpustarttime'],
  msBetweenPresents: ['msbetweenpresents', 'frametime'],
};

function buildColumnIndex(headerCells: string[]): CsvColumns {
  const lookup = new Map<string, number>();
  for (let i = 0; i < headerCells.length; i++) {
    lookup.set(headerCells[i].toLowerCase(), i);
  }
  const resolve = (key: keyof typeof COLUMN_ALIASES): number => {
    for (const alias of COLUMN_ALIASES[key]) {
      const idx = lookup.get(alias);
      if (idx !== undefined) return idx;
    }
    return -1;
  };
  return {
    application: resolve('application'),
    swapChainAddress: resolve('swapChainAddress'),
    runtime: resolve('runtime'),
    syncInterval: resolve('syncInterval'),
    dropped: resolve('dropped'),
    timeInSeconds: resolve('timeInSeconds'),
    msBetweenPresents: resolve('msBetweenPresents'),
  };
}

/** Strip a single pair of surrounding double quotes without allocating a regex. */
function stripQuotes(value: string): string {
  const len = value.length;
  if (len >= 2 && value.charCodeAt(0) === 34 && value.charCodeAt(len - 1) === 34) {
    return value.slice(1, len - 1);
  }
  return value;
}

/**
 * Smart matching for game executables.
 * Games often have different exe names from their launchers:
 * e.g. "palworld" vs "palworld-win64-shipping.exe"
 * e.g. "witcher3" vs "witcher3.exe"
 * e.g. "cyberpunk2077" vs "cyberpunk2077_dx12.exe"
 * e.g. "game" vs "game.exe"
 */
export function matchesTarget(appBase: string, target: string): boolean {
  if (!target) return true;
  const appClean = appBase.toLowerCase().trim().replace(/\.exe$/i, '');
  const targetClean = target.toLowerCase().trim().replace(/\.exe$/i, '');

  if (appClean === targetClean) return true;

  const stripNoise = (str: string) =>
    str
      .replace(/[-_]?(win64|win32|shipping|dx11|dx12|d3d11|d3d12|vulkan|vk|x64|x86)/gi, '')
      .replace(/[-_]?(launcher|loader|play|start|boot|client|game)/gi, '')
      .replace(/[^a-z0-9]/gi, '');

  const sApp = stripNoise(appClean);
  const sTarget = stripNoise(targetClean);

  if (sApp && sTarget) {
    if (sApp === sTarget) return true;
    if (sApp.includes(sTarget) || sTarget.includes(sApp)) return true;
  }

  if (appClean.includes(targetClean) || targetClean.includes(appClean)) return true;

  return false;
}

export class PresentMonSource {
  private proc: ChildProcess | null = null;
  private stopped = false;
  private columns: CsvColumns | null = null;
  private lineBuffer = '';
  /**
   * Strictly-increasing timestamp guard. ETW can hand us two presents whose
   * reported QPC timestamps are equal or (very rarely) out of order; clamping
   * forward by 1ns keeps frame durations positive and stable without altering
   * any meaningful value. MangoHud cannot hit this because its hook is
   * inherently serial per swapchain.
   */
  private lastPresentNs = 0n;
  private restartCount = 0;
  private restartTimer: NodeJS.Timeout | null = null;
  private activeTargetMatched = false;

  constructor(private readonly options: PresentSourceOptions) {}

  /** Resolve PresentMon from dev / packaged / explicit locations. */
  public static resolvePresentMonPath(
    devPath?: string,
    prodPath?: string,
    appPath?: string,
    fallbackPath?: string
  ): string | null {
    const candidates: string[] = [];

    // Prioritize packaged production resource paths on disk
    if (typeof process !== 'undefined') {
      if (process.resourcesPath) {
        candidates.push(path.join(process.resourcesPath, 'assets/bin/PresentMon_x64.exe'));
        candidates.push(path.join(process.resourcesPath, 'bin/PresentMon_x64.exe'));
      }
      candidates.push(path.resolve(process.cwd(), 'assets/bin/PresentMon_x64.exe'));
    }

    if (prodPath) candidates.push(prodPath);
    if (devPath) candidates.push(devPath);
    if (fallbackPath) candidates.push(fallbackPath);
    if (appPath) candidates.push(appPath);

    if (typeof __dirname !== 'undefined') {
      candidates.push(path.resolve(__dirname, '../../../assets/bin/PresentMon_x64.exe'));
      candidates.push(path.resolve(__dirname, '../../assets/bin/PresentMon_x64.exe'));
      candidates.push(path.resolve(__dirname, '../assets/bin/PresentMon_x64.exe'));
    }

    for (const candidate of candidates) {
      if (!candidate) continue;
      const normalized = path.normalize(candidate);
      // Windows cannot spawn binaries directly inside an ASAR archive file:
      if (normalized.includes('app.asar') && !normalized.includes('app.asar.unpacked')) {
        const unpacked = normalized.replace('app.asar', 'app.asar.unpacked');
        if (fs.existsSync(unpacked)) return unpacked;
        continue;
      }
      try {
        if (fs.existsSync(normalized) && fs.statSync(normalized).isFile()) return normalized;
      } catch {}
    }
    return null;
  }

  public start(): void {
    this.stop();
    this.stopped = false;

    const exe = this.options.presentMonPath;
    if (!exe || !fs.existsSync(exe)) {
      this.options.onError?.('PresentMon executable not found');
      return;
    }

    const args = [
      '--session_name',
      'GameHubFps',
      '--stop_existing_session',
      '--output_stdout',
      '--no_console_stats',
      // Keep input/GPU instrumentation off: this app already sources CPU/GPU
      // telemetry elsewhere, and every extra ETW provider costs overhead.
      '--no_track_input',
      '--no_track_gpu',
    ];

    try {
      const child = spawn(exe, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.proc = child;

      child.stdout?.on('data', (chunk: Buffer) => {
        this.restartCount = 0;
        this.ingest(chunk);
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        const msg = chunk.toString('utf8').trim();
        if (msg) this.options.onError?.(`PresentMon: ${msg}`);
      });
      child.on('error', (err) => {
        this.proc = null;
        if (!this.stopped) {
          this.options.onError?.(`PresentMon spawn error: ${err.message}`);
          this.scheduleRestart();
        }
      });
      child.on('exit', (code, signal) => {
        this.proc = null;
        if (!this.stopped && (code !== 0 || signal)) {
          this.options.onError?.(`PresentMon exited (code=${code}, signal=${signal})`);
          this.scheduleRestart();
        }
      });
    } catch (err) {
      this.proc = null;
      this.options.onError?.(`Could not launch PresentMon: ${String(err)}`);
      this.scheduleRestart();
    }
  }

  private scheduleRestart(): void {
    if (this.stopped || this.restartCount >= 5) return;
    this.restartCount++;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = setTimeout(() => {
      if (!this.stopped) {
        console.log(`[PresentMon] Auto-restarting capture session (attempt ${this.restartCount}/5)...`);
        this.start();
      }
    }, 1500);
  }

  public stop(): void {
    this.stopped = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.proc) {
      try {
        this.proc.kill();
      } catch {
        /* ignore */
      }
      this.proc = null;
    }
    this.columns = null;
    this.lineBuffer = '';
    this.lastPresentNs = 0n;
    this.activeTargetMatched = false;
  }

  public isRunning(): boolean {
    return this.proc !== null;
  }

  private ingest(chunk: Buffer): void {
    this.lineBuffer += chunk.toString('utf8');

    let newlineIdx = this.lineBuffer.indexOf('\n');
    while (newlineIdx !== -1) {
      const line = this.lineBuffer.slice(0, newlineIdx);
      this.lineBuffer = this.lineBuffer.slice(newlineIdx + 1);
      this.handleLine(line);
      newlineIdx = this.lineBuffer.indexOf('\n');
    }
  }

  private handleLine(rawLine: string): void {
    const line = rawLine.trim();
    if (line.length === 0) return;

    const cells = line.split(',');

    // First non-empty line from PresentMon is the CSV header.
    if (!this.columns) {
      this.columns = buildColumnIndex(cells.map(stripQuotes));
      return;
    }

    const cols = this.columns;
    if (cols.timeInSeconds < 0 && cols.msBetweenPresents < 0) return;

    const appRaw = cols.application >= 0 ? stripQuotes((cells[cols.application] ?? '').trim()) : '';
    if (!appRaw) return;

    const appBase = path.basename(appRaw).toLowerCase();
    const target = this.options.targetExeName;

    // MangoHud measures exactly one process: the game it is hooked into. ETW is
    // system-wide, so we must restrict events to the target executable,
    // otherwise a second running game would take over as the "active"
    // swapchain and corrupt the reading.
    if (target) {
      if (matchesTarget(appBase, target)) {
        this.activeTargetMatched = true;
      } else if (!this.activeTargetMatched) {
        // Fallback for games wrapped in generic launchers:
        const isGenericLauncher = /^(launcher|play|start|boot|gamelauncher)(\.exe)?$/i.test(target);
        if (isGenericLauncher && !this.options.ignoredProcesses.has(appBase)) {
          this.activeTargetMatched = true;
        } else {
          return;
        }
      } else {
        return;
      }
    } else if (this.options.ignoredProcesses.has(appBase)) {
      // No explicit target: fall back to excluding known desktop/browser noise.
      return;
    }

    // Timestamp of the real Present call (QPC-derived), in nanoseconds.
    let presentNs = 0n;
    if (cols.timeInSeconds >= 0) {
      // The absolute timestamp column exists. A value we cannot use means a
      // malformed row, so skip it rather than silently substituting a guess.
      presentNs = secondsToNs(Number.parseFloat(cells[cols.timeInSeconds]));
      if (presentNs === 0n) return;
    } else if (cols.msBetweenPresents >= 0) {
      // Fallback for builds with no absolute timestamp column: reconstruct a
      // monotonic instant from the driver-reported delta.
      const deltaMs = Number.parseFloat(cells[cols.msBetweenPresents]);
      if (Number.isFinite(deltaMs) && deltaMs > 0) {
        presentNs = this.lastPresentNs + BigInt(Math.round(deltaMs * 1e6));
      }
    }
    if (presentNs === 0n) return;

    if (presentNs <= this.lastPresentNs) {
      presentNs = this.lastPresentNs + 1n;
    }
    this.lastPresentNs = presentNs;

    const runtime = cols.runtime >= 0 ? stripQuotes((cells[cols.runtime] ?? '').trim()) : '';
    const swapchain =
      cols.swapChainAddress >= 0 ? stripQuotes((cells[cols.swapChainAddress] ?? '').trim()) : '0x0';
    const syncInterval =
      cols.syncInterval >= 0 ? Number.parseInt(cells[cols.syncInterval], 10) || 0 : 0;

    this.options.onPresent({
      presentTimeNs: presentNs,
      swapchain: swapchain || '0x0',
      runtime,
      appName: appRaw,
      syncInterval,
    });
  }

  /** Exposed for tests: resolve column indices from a header line. */
  public static parseHeader(headerLine: string): CsvColumns {
    return buildColumnIndex(headerLine.split(',').map((c) => stripQuotes(c.trim())));
  }
}