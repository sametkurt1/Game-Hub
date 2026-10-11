/**
 * MangoHud `struct swapchain_stats` + `update_hud_info()` - the FPS / Frame Time
 * measurement core.
 *
 * ---------------------------------------------------------------------------
 * MangoHud source reference
 * ---------------------------------------------------------------------------
 *   MangoHud/src/overlay.h
 *     ```cpp
 *     struct frame_stat { uint64_t stats[OVERLAY_PLOTS_MAX]; };
 *
 *     struct swapchain_stats {
 *        uint64_t n_frames;
 *        enum overlay_plots stat_selector;
 *        double time_dividor;
 *        struct frame_stat stats_min, stats_max;
 *        struct frame_stat frames_stats[200];
 *        ...
 *        double fps;
 *        uint64_t last_present_time;
 *        unsigned n_frames_since_update;
 *        uint64_t last_fps_update;
 *        ...
 *     };
 *     ```
 *
 *   MangoHud/src/overlay.cpp
 *     ```cpp
 *     vector<float> frametime_data(200,0.f);
 *     double min_frametime, max_frametime;
 *     double frametime, fps;
 *
 *     void update_hud_info(struct swapchain_stats& sw_stats, ...){
 *        uint64_t now = os_time_get_nano();  // ns
 *        uint64_t frametime_ns = now - sw_stats.last_present_time;
 *        if (!get_params()->no_display || logger->is_active())
 *           update_hud_info_with_frametime(sw_stats, params, vendorID, frametime_ns);
 *     }
 *
 *     void update_hud_info_with_frametime(struct swapchain_stats& sw_stats,
 *                                         const struct overlay_params& params,
 *                                         uint32_t vendorID, uint64_t frametime_ns){
 *        auto real_params = get_params();
 *        uint32_t f_idx = sw_stats.n_frames % ARRAY_SIZE(sw_stats.frames_stats);
 *        uint64_t now = os_time_get_nano();  // ns
 *        auto elapsed = now - sw_stats.last_fps_update;  // ns
 *        float frametime_ms = frametime_ns / 1000000.f;
 *
 *        if (sw_stats.last_present_time) {
 *             sw_stats.frames_stats[f_idx].stats[OVERLAY_PLOTS_frame_timing] = frametime_ns;
 *           frametime_data.push_back(frametime_ms);
 *           frametime_data.erase(frametime_data.begin());
 *        }
 *        ...
 *        frametime = frametime_ms;
 *        fps = double(1000 / frametime_ms);
 *        if (fpsmetrics) fpsmetrics->update(frametime_ms);
 *
 *        if (elapsed >= real_params->fps_sampling_period) {
 *           ...
 *           if (fpsmetrics) fpsmetrics->update_thread();
 *           ...
 *           sw_stats.fps = 1000000000.0 * sw_stats.n_frames_since_update / elapsed;
 *           ...
 *           sw_stats.n_frames_since_update = 0;
 *           sw_stats.last_fps_update = now;
 *        }
 *        auto min = std::min_element(frametime_data.begin(), frametime_data.end());
 *        auto max = std::max_element(frametime_data.begin(), frametime_data.end());
 *        min_frametime = min[0];
 *        max_frametime = max[0];
 *        ...
 *        sw_stats.last_present_time = now;
 *        sw_stats.n_frames++;
 *        sw_stats.n_frames_since_update++;
 *     }
 *     ```
 *
 * KEY FACTS this port preserves:
 *   * FPS is *not* `frameCounter / elapsed`. It is MangoHud's windowed value
 *     `1e9 * n_frames_since_update / elapsed` where `elapsed` is measured on the
 *     MONOTONIC CLOCK (ns), and the window closes once
 *     `elapsed >= fps_sampling_period` (default 500 ms). This window is
 *     MangoHud's FPS smoothing - there is no extra EMA anywhere.
 *   * Frame Time is derived from the SAME timing data: `frametime_ns = now -
 *     last_present_time` taken at the real present/present-submit boundary.
 *   * MangoHud's HUD prints frame time as `1000 / sw_stats.fps`, i.e. it is
 *     derived from the same sampled FPS (see hud_elements.cpp below), so
 *     "144 FPS" always pairs with "6.9 ms".
 *
 *   MangoHud/src/hud_elements.cpp - HudElements::fps()
 *     ```cpp
 *     right_aligned_text(..., "%.0f", HUDElements.sw_stats->fps);
 *     ...
 *     if (HUDElements.params->enabled[OVERLAY_PARAM_ENABLED_frametime]){
 *        right_aligned_text(..., "%.1f", 1000 / HUDElements.sw_stats->fps);
 *        HUDElements.TextColored(..., "ms");
 *     }
 *     ```
 *
 *     MangoHud/src/hud_elements.cpp - HudElements::frame_timing()
 *     ```cpp
 *     right_aligned_text(..., "min: %.1fms, max: %.1fms", min_frametime, max_frametime);
 *     ```
 *
 * ---------------------------------------------------------------------------
 * Documented adaptations
 * ---------------------------------------------------------------------------
 *  a) `frametime_data` is `push_back` + `erase(begin())` over a 200-element
 *     vector in MangoHud (O(n) per frame). Here it is a 200-slot ring buffer:
 *     same retained window, O(1) per frame, identical min/max results.
 *
 *  b) `swapchain_stats` in MangoHud is created with `new swapchain_data()`, i.e.
 *     value-initialised: `last_present_time == 0` and `last_fps_update == 0`.
 *     That is reproduced exactly, including the consequences documented in
 *     `update()` below (the very first sample is intentionally a garbage frame
 *     that MangoHud discards via its `> 100000` guard).
 *
 * Part of the MangoHud-derived FPS/frametime measurement layer.
 * See LICENSES/THIRD_PARTY_NOTICES.md (MIT, Copyright (c) 2019-2024 FlightlessMango).
 */

import { MangoHudFpsMetrics } from './fps-metrics';

/** MangoHud: `struct frame_stat frames_stats[200];` / `vector<float> frametime_data(200,0.f)` */
export const FRAMETIME_HISTORY_SIZE = 200;

/** MangoHud: `params->fps_sampling_period = 500000000;` -- 500ms, in nanoseconds. */
export const DEFAULT_FPS_SAMPLING_PERIOD_NS = 500_000_000n;

/** MangoHud overlay.cpp: `min_time = 0.0f; double max_time = 50.0f;` graph defaults. */
export const DEFAULT_GRAPH_MIN_MS = 0;
export const DEFAULT_GRAPH_MAX_MS = 50;

/** A single point in the frametime graph ring, mirroring `frame_stat`. */
interface FrameStat {
  /** OVERLAY_PLOTS_frame_timing - frametime in nanoseconds. */
  frametimeNs: bigint;
}

export class SwapchainStats {
  /** MangoHud: `uint64_t n_frames;` */
  public nFrames = 0n;
  /** MangoHud: `unsigned n_frames_since_update;` */
  public nFramesSinceUpdate = 0;
  /** MangoHud: `uint64_t last_present_time;` (0 before the first present) */
  public lastPresentTime = 0n;
  /** MangoHud: `uint64_t last_fps_update;` */
  public lastFpsUpdate = 0n;
  /** MangoHud: `double fps;` - the sampled (windowed) FPS shown in the HUD. */
  public fps = 0;
  /** MangoHud global: `double frametime;` - instantaneous last frame (ms). */
  public frametime = 0;
  /** MangoHud global: `double fps;` - instantaneous 1000/frametime_ms. */
  public fpsInstant = 0;
  /** MangoHud global: `double min_frametime, max_frametime;` over the last 200 frames (ms). */
  public minFrametime = 0;
  public maxFrametime = 0;
  /** MangoHud global: `double frametime, fps;` truthy only after the first present. */
  public hasPresented = false;

  /** MangoHud: `struct frame_stat frames_stats[200];` - ring, indexed by `n_frames % 200`. */
  private readonly framesStats: FrameStat[] = [];
  /** MangoHud: `vector<float> frametime_data(200,0.f);` - ring of the last 200 frametimes. */
  private readonly frametimeData: Float32Array = new Float32Array(FRAMETIME_HISTORY_SIZE).fill(0);
  /** Write cursor into `frametimeData`. */
  private frametimeDataHead = 0;

  constructor() {
    for (let i = 0; i < FRAMETIME_HISTORY_SIZE; i++) {
      this.framesStats.push({ frametimeNs: 0n });
    }
  }

  /**
   * MangoHud: `update_hud_info()` + `update_hud_info_with_frametime()`.
   *
   * Call this ONCE per presented frame, with the frame's real present timestamp.
   *
   * @param nowNs            Monotonic present timestamp for THIS frame (ns).
   * @param frametimeNs      `nowNs - previousNowNs` (ns). MangoHud computes this
   *                         internally from `last_present_time`; the caller may
   *                         override it (see PresentMon adapter) but the default
   *                         behaviour is identical to MangoHud.
   * @param fpsSamplingPeriodNs MangoHud `fps_sampling_period` in ns (default 500ms).
   * @param fpsMetrics        Shared MangoHud `fpsMetrics` instance (global in MangoHud).
   */
  public update(
    nowNs: bigint,
    frametimeNs: bigint,
    fpsSamplingPeriodNs: bigint,
    fpsMetrics: MangoHudFpsMetrics | null
  ): void {
    // MangoHud: uint32_t f_idx = sw_stats.n_frames % ARRAY_SIZE(sw_stats.frames_stats);
    const fIdx = Number(this.nFrames % BigInt(FRAMETIME_HISTORY_SIZE));

    // MangoHud: uint64_t now = os_time_get_nano(); auto elapsed = now - sw_stats.last_fps_update;
    const elapsed = nowNs - this.lastFpsUpdate;

    // MangoHud: float frametime_ms = frametime_ns / 1000000.f;
    const frametimeMs = Number(frametimeNs) / 1e6;

    // MangoHud: if (sw_stats.last_present_time) { ... }
    // NOTE: this guard also protects the very first frame. Before the first
    // present, `last_present_time == 0`, so MangoHud would otherwise push a
    // garbage frametime equal to "monotonic-clock uptime". We reproduce this
    // exactly: the garbage sample is NOT stored in the graph ring, but it IS
    // passed to fpsmetrics->update() where MangoHud's own `> 100000 ms` guard
    // discards it (see fps-metrics.ts).
    if (this.lastPresentTime !== 0n) {
      this.framesStats[fIdx].frametimeNs = frametimeNs;

      // MangoHud: frametime_data.push_back(frametime_ms); frametime_data.erase(frametime_data.begin());
      this.frametimeData[this.frametimeDataHead] = frametimeMs;
      this.frametimeDataHead = (this.frametimeDataHead + 1) % FRAMETIME_HISTORY_SIZE;
    }

    // MangoHud: frametime = frametime_ms; fps = double(1000 / frametime_ms);
    this.frametime = frametimeMs;
    this.fpsInstant = frametimeMs > 0 ? 1000 / frametimeMs : 0;

    // MangoHud: if (fpsmetrics) fpsmetrics->update(frametime_ms);
    if (fpsMetrics) {
      fpsMetrics.update(frametimeMs);
    }

    // MangoHud: if (elapsed >= real_params->fps_sampling_period) { ... }
    if (elapsed >= fpsSamplingPeriodNs) {
      // MangoHud: if (fpsmetrics) fpsmetrics->update_thread();
      //   -> kicks the (asynchronous) statistics computation. Non-blocking.
      if (fpsMetrics) {
        fpsMetrics.updateThread();
      }

      // MangoHud: sw_stats.fps = 1000000000.0 * sw_stats.n_frames_since_update / elapsed;
      //   `elapsed` and `last_fps_update` are monotonic-clock nanoseconds, so
      //   this is `1e9 * frames / ns` == frames per second. No wall clock, no
      //   accumulated frametime sums.
      if (elapsed > 0n) {
        this.fps = (1e9 * this.nFramesSinceUpdate) / Number(elapsed);
      }

      // MangoHud: sw_stats.n_frames_since_update = 0; sw_stats.last_fps_update = now;
      this.nFramesSinceUpdate = 0;
      this.lastFpsUpdate = nowNs;
    }

    // MangoHud: auto min = std::min_element(...); auto max = std::max_element(...);
    //           min_frametime = min[0]; max_frametime = max[0];
    // Recomputed every frame over the 200-sample window, exactly like MangoHud.
    let mn = Infinity;
    let mx = -Infinity;
    for (let i = 0; i < FRAMETIME_HISTORY_SIZE; i++) {
      const v = this.frametimeData[i];
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    this.minFrametime = Number.isFinite(mn) ? mn : 0;
    this.maxFrametime = Number.isFinite(mx) ? mx : 0;

    // MangoHud: sw_stats.last_present_time = now;
    //            sw_stats.n_frames++;
    //            sw_stats.n_frames_since_update++;
    this.lastPresentTime = nowNs;
    this.hasPresented = true;
    this.nFrames++;
    this.nFramesSinceUpdate++;
  }

  /**
   * MangoHud's `get_time_stat()` accessor over the graph ring.
   *
   *   ```cpp
   *   float get_time_stat(void *_data, int _idx) {
   *      struct swapchain_stats *data = (struct swapchain_stats *) _data;
   *      if ((ARRAY_SIZE(data->frames_stats) - _idx) > data->n_frames)
   *         return 0.0f;
   *      int idx = ARRAY_SIZE(data->frames_stats) + data->n_frames < ARRAY_SIZE(data->frames_stats) ?
   *         _idx - data->n_frames : _idx + data->n_frames;
   *      idx %= ARRAY_SIZE(data->frames_stats);
   *      // Time stats are in us.
   *      return data->frames_stats[idx].stats[data->stat_selector] / data->time_dividor;
   *   }
   *   ```
   *
   * @param idx 0 = oldest retained frame, FRAMETIME_HISTORY_SIZE-1 = newest.
   * @returns frametime in MILLISECONDS (MangoHud divides by `time_dividor`
   *          which `HudElements::frame_timing()` sets to `1000000.0f` for ns->ms).
   */
  public getTimeStat(idx: number, timeDivisorNs = 1e6): number {
    const size = FRAMETIME_HISTORY_SIZE;
    if (BigInt(size - idx) > this.nFrames) {
      return 0;
    }
    const nFrames = Number(this.nFrames);
    const ringIdx = size + nFrames < size ? idx - nFrames : idx + nFrames;
    const normalized = ((ringIdx % size) + size) % size;
    return Number(this.framesStats[normalized].frametimeNs) / timeDivisorNs;
  }

  /** Chronological copy of the 200-sample frametime window (ms), oldest first. */
  public getFrametimeWindow(): Float32Array {
    const out = new Float32Array(FRAMETIME_HISTORY_SIZE);
    for (let i = 0; i < FRAMETIME_HISTORY_SIZE; i++) {
      out[i] = this.frametimeData[(this.frametimeDataHead + i) % FRAMETIME_HISTORY_SIZE];
    }
    return out;
  }

  /** MangHud: HUD prints frame time as `1000 / sw_stats->fps`. */
  public getDisplayedFrametimeMs(): number {
    return this.fps > 0 ? 1000 / this.fps : 0;
  }

  /** MangoHud: `struct swapchain_stats data = new swapchain_data()` -> reset to that state. */
  public reset(): void {
    this.nFrames = 0n;
    this.nFramesSinceUpdate = 0;
    this.lastPresentTime = 0n;
    this.lastFpsUpdate = 0n;
    this.fps = 0;
    this.frametime = 0;
    this.fpsInstant = 0;
    this.minFrametime = 0;
    this.maxFrametime = 0;
    this.hasPresented = false;
    this.frametimeDataHead = 0;
    this.frametimeData.fill(0);
    for (const s of this.framesStats) {
      s.frametimeNs = 0n;
    }
  }
}