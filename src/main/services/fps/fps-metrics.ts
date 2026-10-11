/**
 * MangoHud `fpsMetrics` - frametime history + FPS percentile metrics.
 *
 * ---------------------------------------------------------------------------
 * MangoHud source reference
 * ---------------------------------------------------------------------------
 *   MangoHud/src/fps_metrics.h  (class fpsMetrics - verbatim structure ported)
 *
 * Responsibilities in MangoHud:
 *   1. Keep a rolling history of per-frame frametimes (in MILLISECONDS).
 *   2. On request, sort that history descending and derive statistics:
 *        - "AVG"       -> 1000 / mean(frametimes)
 *        - "0.01"      -> 1%   low  = 1000 / sorted[idx]
 *        - "0.001"     -> 0.1% low  = 1000 / sorted[idx]
 *   3. Do the sort on a dedicated worker thread so the present thread is not
 *      blocked (see fps-metrics.worker.ts).
 *
 * ---------------------------------------------------------------------------
 * Documented adaptations (behaviour-preserving)
 * ---------------------------------------------------------------------------
 *  a) Storage: MangoHud uses `std::vector<float>` with
 *       `if (frametimes.size() >= max_size) frametimes.erase(frametimes.begin());`
 *     which is an O(n) memmove of 10000 floats on *every* frame past the
 *     capacity. This port uses a fixed-capacity circular buffer with an O(1)
 *     write. The stored set and its chronological order are identical, so
 *     `calculate()` produces bit-identical results.
 *
 *  b) Threading: MangoHud's std::thread + std::condition_variable maps onto a
 *     Node `worker_threads` Worker. The frametime buffer is handed over with a
 *     zero-copy transfer and immediately handed back ("ping-pong"), so the
 *     steady state performs zero heap allocations for statistics.
 *
 *  c) If the Worker cannot be spawned (sandboxed/packaged environments), we
 *     fall back to calculating synchronously so metrics still work.
 *
 * Part of the MangoHud-derived FPS/frametime measurement layer.
 * See LICENSES/THIRD_PARTY_NOTICES.md (MIT, Copyright (c) 2019-2024 FlightlessMango).
 */

import * as fs from 'fs';
import * as path from 'path';
import { Worker } from 'worker_threads';
import { FpsMetricResult, FpsMetricSpec, parseFpsMetricSpec } from './fps-metrics.types';

/** MangoHud: `size_t max_size = 10000;` in class fpsMetrics. */
const DEFAULT_MAX_SIZE = 10000;

/** MangoHud: `if (new_frametime > 100000) return; // Ignore extremely long frames` */
const MAX_ACCEPTED_FRAMETIME_MS = 100000;

interface WorkerReply {
  type: 'result';
  values: number[];
  buffer: ArrayBuffer;
}

/**
 * Port of MangoHud's `class fpsMetrics`.
 */
export class MangoHudFpsMetrics {
  /** O(1) circular buffer of the most recent `maxSize` frametimes (ms). */
  private readonly storage: Float32Array;
  private readonly maxSize: number;
  /** Number of valid entries in `storage`. */
  private count = 0;
  /** Index where the next frametime will be written. */
  private writeIndex = 0;

  private specs: FpsMetricSpec[] = [];
  private results: FpsMetricResult[] = [];
  /** Set while `reset_metrics()` is in progress, like MangoHud's `resetting`. */
  private resetting = false;

  private worker: Worker | null = null;
  private workerAvailable = false;
  /** Buffers ping-ponged between the main thread and the worker. */
  private freeBuffers: ArrayBuffer[] = [];
  private calculatePending = false;

  /**
   * @param metricNames MangoHud's `fps_metrics=` config value, e.g.
   *        `['AVG', '0.01', '0.001']` -> AVG + 1% low + 0.1% low.
   *        Entries MangoHud would reject (`<=0`, `>=1`, unparseable) are erased,
   *        exactly like `it = metrics.erase(it)` in MangoHud.
   */
  constructor(metricNames: string[] = [], maxSize: number = DEFAULT_MAX_SIZE) {
    this.maxSize = maxSize;
    this.storage = new Float32Array(maxSize);
    this.configureMetrics(metricNames);
    this.spawnWorker();
  }

  // -------------------------------------------------------------------------
  // Metric configuration (MangoHud: fpsMetrics(values) constructor)
  // -------------------------------------------------------------------------

  /**
   * MangoHud:
   *   ```cpp
   *   std::vector<metric_t> _metrics;
   *   for (auto& val : values){
   *       for(char& c : val) c = std::toupper(static_cast<unsigned char>(c));
   *       _metrics.push_back({val, 0.0f});
   *   }
   *   ```
   * plus the validity filtering that happens on the first `calculate()`.
   */
  private configureMetrics(metricNames: string[]): void {
    this.specs = [];
    for (const raw of metricNames) {
      const spec = parseFpsMetricSpec(raw);
      if (spec) {
        this.specs.push(spec);
      }
    }
    this.results = this.specs.map((s) => ({ ...s, value: 0 }));
  }

  /** Replace the metric set at runtime (equivalent to re-parsing `fps_metrics=`). */
  public setMetrics(metricNames: string[]): void {
    this.configureMetrics(metricNames);
  }

  /**
   * Resolve the worker script to a path the Node worker loader can actually open.
   *
   * In a packaged app this module lives inside `app.asar`. Electron patches `fs`
   * for asar, but `new Worker(path)` uses Node's internal ESM/CJS loader inside
   * the new thread, which does NOT see those patches - so a worker living only
   * inside the archive fails to load.
   *
   * `asarUnpack` in package.json therefore keeps the worker as a real file under
   * `app.asar.unpacked`. In development there is no archive and the plain
   * `__dirname` path is already a real file.
   */
  private static resolveWorkerPath(): string {
    const local = path.join(__dirname, 'fps-metrics.worker.js');
    if (!local.includes(`app.asar${path.sep}`)) {
      return local; // development / unpacked build
    }
    // <resources>/app.asar/dist-electron/... -> <resources>/app.asar.unpacked/dist-electron/...
    const unpacked = local.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
    return fs.existsSync(unpacked) ? unpacked : local;
  }

  private spawnWorker(): void {
    try {
      const workerPath = MangoHudFpsMetrics.resolveWorkerPath();
      this.worker = new Worker(workerPath, {
        workerData: { specs: this.specs },
        // Keep the worker out of the process' uncaught-exception path.
        stdout: false,
        stderr: false,
      });
      // Listeners MUST be attached before unref(): Node re-refs the worker when a
      // 'message' listener is added, so unref-ing first leaves the thread holding
      // the event loop open and the process can never exit cleanly.
      this.worker.on('message', (msg: WorkerReply) => {
        if (!msg || msg.type !== 'result') return;
        // Return the buffer for reuse; worker transferred ownership to us.
        this.freeBuffers.push(msg.buffer);
        this.applyResults(msg.values);
        this.calculatePending = false;
      });
      this.worker.on('error', () => {
        // Fall back to synchronous calculation permanently.
        this.workerAvailable = false;
        this.calculatePending = false;
      });
      this.worker.on('exit', () => {
        this.workerAvailable = false;
        this.calculatePending = false;
      });
      // MangoHud keeps this thread purely for statistics; it must never hold the
      // process open.
      this.worker.unref();
      this.workerAvailable = true;
    } catch {
      this.worker = null;
      this.workerAvailable = false;
    }
  }

  // -------------------------------------------------------------------------
  // Frame ingestion (MangoHud: void update(float new_frametime))
  // -------------------------------------------------------------------------

  /**
   * Record one frame. This is MangoHud's hot path: it must stay allocation-free
   * and non-blocking.
   *
   * MangoHud:
   *   ```cpp
   *   void update(float new_frametime) {
   *       if (resetting) return;
   *       if (new_frametime > 100000) return; // Ignore extremely long frames
   *       std::lock_guard<std::mutex> lock(mtx);
   *       if (frametimes.size() >= max_size)
   *           frametimes.erase(frametimes.begin());
   *       frametimes.push_back(new_frametime);
   *   }
   *   ```
   *
   * @param newFrametimeMs Frame duration in MILLISECONDS (MangoHud's unit).
   */
  public update(newFrametimeMs: number): void {
    if (this.resetting) return;

    // MangoHud: `if (new_frametime > 100000) return;`
    // This also discards the bogus first sample that MangoHud produces before
    // `last_present_time` has been initialised (see swapchain-stats.ts).
    if (!(newFrametimeMs <= MAX_ACCEPTED_FRAMETIME_MS)) return;

    this.storage[this.writeIndex] = newFrametimeMs;
    this.writeIndex = (this.writeIndex + 1) % this.maxSize;
    if (this.count < this.maxSize) {
      this.count++;
    }
  }

  /**
   * Ask for the statistics to be (re)computed.
   *
   * MangoHud:
   *   ```cpp
   *   void update_thread(){
   *       if (resetting) return;
   *       { std::lock_guard<std::mutex> lock(mtx); run = true; }
   *       cv.notify_one();
   *   }
   *   ```
   *
   * Called by overlay.cpp once per `fps_sampling_period`, from the present
   * thread. Returns immediately: the sort happens on the worker.
   */
  public updateThread(): void {
    if (this.resetting) return;
    if (this.specs.length === 0 || this.count === 0) return;

    // MangoHud's `run` flag: coalesce requests, never queue them up.
    if (this.calculatePending) return;

    if (!this.workerAvailable || !this.worker) {
      // Synchronous fallback (see header, adaptation (c)).
      this.applyResults(this.calculateLocally());
      return;
    }

    const buffer = this.acquireBuffer();
    if (!buffer) return; // Every buffer is in flight; skip this tick.

    // Materialise the chronological frametime sequence into the scratch buffer.
    const dst = new Float32Array(buffer);
    const start = (this.writeIndex - this.count + this.maxSize) % this.maxSize;
    if (start + this.count <= this.maxSize) {
      dst.set(this.storage.subarray(start, start + this.count));
    } else {
      const firstPart = this.maxSize - start;
      dst.set(this.storage.subarray(start, this.maxSize), 0);
      dst.set(this.storage.subarray(0, this.count - firstPart), firstPart);
    }

    this.calculatePending = true;
    this.worker.postMessage({ type: 'calculate', buffer, count: this.count }, [buffer]);
  }

  private acquireBuffer(): ArrayBuffer | null {
    const needed = this.count * Float32Array.BYTES_PER_ELEMENT;
    if (this.count <= 0) return null;

    // A recycled buffer may have been sized for a smaller sample count (the
    // history is still filling early on), so only reuse it when it is big enough.
    // Otherwise allocate a correctly sized one.
    const existing = this.freeBuffers.pop();
    if (existing && existing.byteLength >= needed) {
      return existing;
    }
    return new ArrayBuffer(needed);
  }

  private applyResults(values: number[]): void {
    for (let i = 0; i < this.results.length; i++) {
      this.results[i].value = values[i] ?? 0;
    }
  }

  /** Same algorithm as the worker, used when a Worker is unavailable. */
  private calculateLocally(): number[] {
    const sorted = new Float32Array(this.count);
    const start = (this.writeIndex - this.count + this.maxSize) % this.maxSize;
    if (start + this.count <= this.maxSize) {
      sorted.set(this.storage.subarray(start, start + this.count));
    } else {
      const firstPart = this.maxSize - start;
      sorted.set(this.storage.subarray(start, this.maxSize), 0);
      sorted.set(this.storage.subarray(0, this.count - firstPart), firstPart);
    }
    sorted.sort();

    const out = new Array<number>(this.specs.length).fill(0);
    for (let i = 0; i < this.specs.length; i++) {
      const spec = this.specs[i];
      if (spec.kind === 'avg') {
        let sum = 0;
        for (let k = 0; k < this.count; k++) sum += sorted[k];
        const avg = sum / this.count;
        out[i] = avg > 0 ? 1000 / avg : 0;
        continue;
      }
      const truncated = Math.trunc(spec.value * this.count);
      if (truncated === 0) break;
      const idx = truncated - 1;
      if (idx >= this.count) break;
      const ft = sorted[this.count - 1 - idx];
      out[i] = ft > 0 ? 1000 / ft : 0;
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // Readout (MangoHud: std::vector<metric_t> copy_metrics())
  // -------------------------------------------------------------------------

  /**
   * MangoHud:
   *   ```cpp
   *   std::vector<metric_t> copy_metrics() {
   *       std::lock_guard<std::mutex> lock(mtx);
   *       return metrics;
   *   }
   *   ```
   * Returns a snapshot so the caller can never observe a partially-updated
   * metric row.
   */
  public copyMetrics(): FpsMetricResult[] {
    return this.results.map((r) => ({ ...r }));
  }

  /** Look up one metric by its display name ("AVG", "1%", "0.1%"). */
  public getMetricByDisplayName(displayName: string): FpsMetricResult | undefined {
    return this.results.find((r) => r.displayName === displayName);
  }

  /** Number of frametimes currently retained. */
  public get sampleCount(): number {
    return this.count;
  }

  /** Maximum retained frametimes (MangoHud `max_size`, default 10000). */
  public get capacity(): number {
    return this.maxSize;
  }

  // -------------------------------------------------------------------------
  // Reset / teardown (MangoHud: reset_metrics() / ~fpsMetrics())
  // -------------------------------------------------------------------------

  /**
   * MangoHud:
   *   ```cpp
   *   void reset_metrics(){
   *       resetting = true;
   *       while (run){}
   *       frametimes.clear();
   *       resetting = false;
   *   }
   *   ```
   */
  public resetMetrics(): void {
    this.resetting = true;
    // MangoHud spins on `while (run){}` to let an in-flight calculate() finish.
    while (this.calculatePending) {
      // Busy-wait mirrors MangoHud; this only runs on an explicit user action.
    }
    this.count = 0;
    this.writeIndex = 0;
    this.storage.fill(0);
    for (const r of this.results) r.value = 0;
    this.resetting = false;
  }

  /** MangoHud: `~fpsMetrics(){ terminate = true; ... if (thread.joinable()) thread.join(); }` */
  public dispose(): void {
    if (this.worker) {
      const w = this.worker;
      this.worker = null;
      this.workerAvailable = false;
      try {
        void w.terminate();
      } catch {
        /* ignore */
      }
    }
    this.freeBuffers.length = 0;
  }
}