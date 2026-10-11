/**
 * FPS / Frame Time metrics layer.
 *
 * Clean architecture boundary (see section 18 of the migration brief):
 *
 *     Present events (ETW)  ->  MangoHud swapchain_stats  ->  MangoHud fpsMetrics
 *                             == measurement ==           == metrics layer ==   -> UI
 *
 * This module is the ONLY public surface of the measurement stack. The overlay,
 * the dashboard and the IPC handlers all read from `getSnapshot()` and never
 * touch timers or frame math themselves.
 *
 * Everything below this line is MangoHud's own algorithm:
 *   - per-swapchain frame accounting + windowed FPS : swapchain-stats.ts
 *   - AVG / percentile FPS statistics                : fps-metrics.ts
 *   - display conventions (1000/fps for frame time)  : swapchain-stats.ts
 *
 * Part of the MangoHud-derived FPS/frametime measurement layer.
 * See LICENSES/THIRD_PARTY_NOTICES.md (MIT, Copyright (c) 2019-2024 FlightlessMango).
 */

import { FpsMetricResult } from './fps-metrics.types';
import { MangoHudFpsMetrics } from './fps-metrics';
import { PresentMonSource, PresentEvent } from './presentmon-source';
import { osTimeGetNano } from './monotonic-clock';
import { DEFAULT_FPS_SAMPLING_PERIOD_NS, FRAMETIME_HISTORY_SIZE, SwapchainStats } from './swapchain-stats';

/** MangoHud's canonical percentile set: AVG, 1% low, 0.1% low. */
const DEFAULT_METRICS = ['AVG', '0.01', '0.001'];

/** MangoHud: `size_t max_size = 10000;` retained frametimes. */
const DEFAULT_HISTORY_SIZE = 10000;

/** Immutable snapshot handed to every consumer. */
export interface FpsMeasurementSnapshot {
  /** MangoHud `sw_stats.fps` - windowed (500 ms) FPS from real present timing. */
  fps: number;
  /** MangoHud's displayed frame time: `1000 / fps`. */
  frametimeMs: number;
  /** MangoHud global `frametime` - duration of the most recent frame (ms). */
  frametimeLastMs: number;
  /** MangoHud `min_frametime` over the last 200 frames (ms). */
  frametimeMinMs: number;
  /** MangoHud `max_frametime` over the last 200 frames (ms). */
  frametimeMaxMs: number;
  /** MangoHud `sw_stats.n_frames` - presents observed since start/reset. */
  frameCount: number;
  /** True once at least one present has been recorded. */
  isActive: boolean;
  /** Values of the configured MangoHud `fps_metrics` set. */
  metrics: FpsMetricResult[];
  /** Swapchain that most recently presented (MangoHud renders the live one). */
  swapchain: string | null;
  /** Graphics runtime of the active swapchain. */
  graphicsApi: string | null;
  /** Executable presenting to the active swapchain. */
  appName: string | null;
  /** PresentMon `SyncInterval` of the active swapchain (0 = vsync off). */
  syncInterval: number;
}

export interface FpsMeasurementEngineOptions {
  presentMonPath: string;
  targetAppName: string;
  targetExeName: string;
  ignoredProcesses: ReadonlySet<string>;
  /**
   * MangoHud `fps_sampling_period` in nanoseconds. Default 500 ms.
   * This is MangoHud's FPS smoothing window - it is not an FPS counter interval.
   */
  fpsSamplingPeriodNs?: bigint;
  /** MangoHud `fps_metrics=` list. */
  metrics?: string[];
  /** MangoHud `max_size` - retained frametimes. */
  historySize?: number;
  /** No present for this long => the target is considered stopped. */
  stallThresholdMs?: number;
  onError?: (message: string) => void;
}

interface SwapchainEntry {
  stats: SwapchainStats;
  runtime: string;
  appName: string;
  syncInterval: number;
  lastEventNs: bigint;
  /** Monotonic arrival time of the newest present, for stall detection only. */
  lastArrivalNs: bigint;
}

function emptySnapshot(): FpsMeasurementSnapshot {
  return {
    fps: 0,
    frametimeMs: 0,
    frametimeLastMs: 0,
    frametimeMinMs: 0,
    frametimeMaxMs: 0,
    frameCount: 0,
    isActive: false,
    metrics: [],
    swapchain: null,
    graphicsApi: null,
    appName: null,
    syncInterval: 0,
  };
}

export class FpsMeasurementEngine {
  /**
   * MangoHud keeps `fpsMetrics` as a single global (`extern std::unique_ptr<fpsMetrics>
   * fpsmetrics;` in fps_metrics.h), shared across swapchains. Same here.
   */
  public readonly fpsMetrics: MangoHudFpsMetrics;

  private readonly source: PresentMonSource;
  private readonly samplingPeriodNs: bigint;
  private readonly stallThresholdMs: number;
  private readonly swapchains = new Map<string, SwapchainEntry>();
  private activeSwapchain: string | null = null;
  private lastPresentNs = 0n;

  constructor(options: FpsMeasurementEngineOptions) {
    this.samplingPeriodNs = options.fpsSamplingPeriodNs ?? DEFAULT_FPS_SAMPLING_PERIOD_NS;
    this.stallThresholdMs = options.stallThresholdMs ?? 2500;

    this.fpsMetrics = new MangoHudFpsMetrics(
      options.metrics ?? DEFAULT_METRICS,
      options.historySize ?? DEFAULT_HISTORY_SIZE
    );

    this.source = new PresentMonSource({
      presentMonPath: options.presentMonPath,
      targetAppName: options.targetAppName,
      targetExeName: options.targetExeName,
      ignoredProcesses: options.ignoredProcesses,
      onPresent: (event) => this.handlePresent(event),
      onError: options.onError,
    });
  }

  public start(): void {
    this.source.start();
  }

  public stop(): void {
    this.source.stop();
    this.reset();
  }

  public dispose(): void {
    this.stop();
    this.fpsMetrics.dispose();
  }

  /**
   * MangoHud's `reset_metrics()` plus `sw_stats` re-initialisation.
   * Used when a game is launched / stopped so stale frames never bleed over.
   */
  public reset(): void {
    this.swapchains.clear();
    this.activeSwapchain = null;
    this.lastPresentNs = 0n;
    this.fpsMetrics.resetMetrics();
  }

  public isSourceRunning(): boolean {
    return this.source.isRunning();
  }

  /**
   * Public entry point for frame sources. PresentMonSource calls this for every
   * real `Present` event; the name is deliberately non-obvious so that frame
   * timing cannot be injected by anything other than a registered frame source.
   */
  public onPresentInternal(event: PresentEvent): void {
    this.handlePresent(event);
  }

  /**
   * One present event -> MangoHud `update_hud_info()`.
   *
   * MangoHud computes the frame duration itself as `now - last_present_time`
   * using its monotonic clock. Here `now` is the ETW/QPC timestamp of the
   * present event, so the arithmetic is identical.
   */
  private handlePresent(event: PresentEvent): void {
    let entry = this.swapchains.get(event.swapchain);
    if (!entry) {
      entry = {
        stats: new SwapchainStats(),
        runtime: event.runtime,
        appName: event.appName,
        syncInterval: event.syncInterval,
        lastEventNs: 0n,
        lastArrivalNs: 0n,
      };
      this.swapchains.set(event.swapchain, entry);
    }

    entry.runtime = event.runtime;
    entry.appName = event.appName;
    entry.syncInterval = event.syncInterval;

    // MangoHud: uint64_t frametime_ns = now - sw_stats.last_present_time;
    const stats = entry.stats;
    const frametimeNs =
      stats.lastPresentTime !== 0n ? event.presentTimeNs - stats.lastPresentTime : event.presentTimeNs;

    // MangoHud: update_hud_info_with_frametime(..., frametime_ns)
    stats.update(event.presentTimeNs, frametimeNs, this.samplingPeriodNs, this.fpsMetrics);

    entry.lastEventNs = event.presentTimeNs;
    this.lastPresentNs = event.presentTimeNs;

    // Liveness is tracked on our own monotonic clock rather than the present
    // timestamp. PresentMon's TimeInSeconds and libuv's high-resolution clock
    // are both derived from QPC on Windows but are not guaranteed to share an
    // origin, so comparing across the two domains could misreport a stall.
    entry.lastArrivalNs = osTimeGetNano();

    // MangoHud renders whichever swapchain is currently being presented.
    this.activeSwapchain = event.swapchain;

    // Bound memory if a game churns swapchains (device loss / resolution change).
    if (this.swapchains.size > 16) {
      this.pruneSwapchains();
    }
  }

  private pruneSwapchains(): void {
    const cutoff = this.lastPresentNs - 5_000_000_000n;
    for (const [key, entry] of this.swapchains) {
      if (key !== this.activeSwapchain && entry.lastEventNs < cutoff) {
        this.swapchains.delete(key);
      }
    }
  }

  /** Immutable view of the current measurement state. */
  public getSnapshot(nowNs: bigint = osTimeGetNano()): FpsMeasurementSnapshot {
    // Activity is decided by real presents, never by the source's start flag:
    // MangoHud shows values as soon as the swapchain presents.
    const entry = this.activeSwapchain ? this.swapchains.get(this.activeSwapchain) : undefined;
    if (!entry || !entry.stats.hasPresented) {
      return { ...emptySnapshot(), metrics: this.fpsMetrics.copyMetrics() };
    }

    // Stall detection (app-level concern, not part of MangoHud): decide whether
    // the target window is still presenting. Uses our own arrival clock so it
    // never mixes clock domains with the present timestamps.
    const sinceLastMs = Number(nowNs - entry.lastArrivalNs) / 1e6;
    const isActive = sinceLastMs <= this.stallThresholdMs;
    if (!isActive) {
      return { ...emptySnapshot(), metrics: this.fpsMetrics.copyMetrics() };
    }

    const stats = entry.stats;
    const currentFps = stats.fps > 0 ? stats.fps : stats.fpsInstant;
    return {
      fps: currentFps,
      // MangoHud's HUD prints `1000 / sw_stats->fps` for frame time, so FPS and
      // frame time are guaranteed to come from the very same timing data.
      frametimeMs:
        stats.getDisplayedFrametimeMs() > 0
          ? stats.getDisplayedFrametimeMs()
          : currentFps > 0
          ? Math.round((1000 / currentFps) * 10) / 10
          : stats.frametime,
      frametimeLastMs: stats.frametime,
      frametimeMinMs: stats.minFrametime,
      frametimeMaxMs: stats.maxFrametime,
      frameCount: Number(stats.nFrames),
      isActive: true,
      metrics: this.fpsMetrics.copyMetrics(),
      swapchain: this.activeSwapchain,
      graphicsApi: normalizeRuntime(entry.runtime),
      appName: entry.appName,
      syncInterval: entry.syncInterval,
    };
  }

  /** Chronological frametime window (ms) for the active swapchain, for graphs. */
  public getFrametimeHistory(): Float32Array {
    const entry = this.activeSwapchain ? this.swapchains.get(this.activeSwapchain) : undefined;
    return entry ? entry.stats.getFrametimeWindow() : new Float32Array(FRAMETIME_HISTORY_SIZE);
  }

  /** Look up a configured MangoHud metric by display name ("AVG", "1%", "0.1%"). */
  public getMetric(displayName: string): FpsMetricResult | undefined {
    return this.fpsMetrics.getMetricByDisplayName(displayName);
  }

  /** Monotonic timestamp of the most recent present event (ns). */
  public get lastPresentTimestampNs(): bigint {
    return this.lastPresentNs;
  }
}

/**
 * Normalise PresentMon's runtime string.
 *
 * MangoHud maps its engine enum to short labels in `engine_name()`
 * (overlay.h): "OGL", "VK", "DXVK", "VKD3D", ... but PresentMon reports the
 * native DXGI runtime, so we keep the native API name the user actually wants
 * to see on Windows.
 */
function normalizeRuntime(raw: string): string | null {
  const clean = (raw || '').trim().toUpperCase();
  if (!clean) return null;
  if (clean.includes('DXGI') || clean.includes('DIRECT3D 12') || clean.includes('D3D12') || clean === 'DX12')
    return 'DX12';
  if (clean.includes('DIRECT3D 11') || clean.includes('D3D11') || clean === 'DX11') return 'DX11';
  if (clean.includes('DIRECT3D 9') || clean.includes('D3D9') || clean === 'DX9') return 'DX9';
  if (clean.includes('VULKAN')) return 'Vulkan';
  if (clean.includes('OPENGL')) return 'OpenGL';
  return raw.trim();
}

export { DEFAULT_FPS_SAMPLING_PERIOD_NS, FRAMETIME_HISTORY_SIZE };
export type { PresentEvent };