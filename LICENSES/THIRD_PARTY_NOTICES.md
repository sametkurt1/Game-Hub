# Third-Party Notices & Attributions

This project bundles, links against, or derives its behaviour from the
third-party components listed below. Each notice identifies the exact upstream
files or algorithms that were used, and how.

---

## 1. MangoHud (FPS & Frame Time measurement engine)

**Project:** MangoHud
**Upstream:** https://github.com/flightlessmango/MangoHud
**Upstream version consulted:** `master` (retrieved during development of the
FPS/frametime migration)
**License:** MIT — full text reproduced below and in
[`MANGOHUD_LICENSE.txt`](./MANGOHUD_LICENSE.txt)
**Copyright:** Copyright (c) 2019-2024 FlightlessMango

### What was used

The entire FPS / Frame Time measurement and display pipeline in this project is
a line-by-line TypeScript port of MangoHud's own implementation. The following
upstream files and algorithms are the source of truth for it:

| Upstream file | What was ported | Where it lives in this repo |
| --- | --- | --- |
| `src/overlay.h` — `struct swapchain_stats` | Per-swapchain frame accounting fields: `n_frames`, `n_frames_since_update`, `last_present_time`, `last_fps_update`, `fps`, and the `frames_stats[200]` frametime ring | `src/main/services/fps/swapchain-stats.ts` |
| `src/overlay.h` — `struct frame_stat` | `stats[OVERLAY_PLOTS_frame_timing]` frametime ring slot (nanoseconds) | `src/main/services/fps/swapchain-stats.ts` |
| `src/overlay.cpp` — `update_hud_info()` | Frame detection at the real present boundary: `frametime_ns = now - last_present_time` | `src/main/services/fps/swapchain-stats.ts` (`SwapchainStats.update`) |
| `src/overlay.cpp` — `update_hud_info_with_frametime()` | The FPS window algorithm, frametime conversion, ring-buffer updates, and `min`/`max` recomputation | `src/main/services/fps/swapchain-stats.ts` |
| `src/overlay.cpp` — FPS formula `sw_stats.fps = 1000000000.0 * sw_stats.n_frames_since_update / elapsed` | Windowed FPS from monotonic nanoseconds, gated on `elapsed >= fps_sampling_period` | `src/main/services/fps/swapchain-stats.ts` |
| `src/overlay.cpp` — `frametime_data(200, 0.f)`, `min_frametime`, `max_frametime` | 200-sample frametime ring and its min/max | `src/main/services/fps/swapchain-stats.ts` |
| `src/overlay.cpp` — `get_time_stat()` | Chronological accessor over the frametime ring, for graphs | `src/main/services/fps/swapchain-stats.ts` |
| `src/overlay.cpp` — `fpsmetrics->update(frametime_ms)` / `fpsmetrics->update_thread()` | Per-frame frametime ingestion and the once-per-sampling-period statistics trigger | `src/main/services/fps/fps-metrics.ts` |
| `src/fps_metrics.h` — `class fpsMetrics` | Frametime history with `max_size = 10000`, the `> 100000 ms` outlier rejection, and `reset_metrics()` | `src/main/services/fps/fps-metrics.ts` |
| `src/fps_metrics.h` — `calculate()` | Descending sort, `AVG = 1000.f / mean`, and `idx = trunc(val * n) - 1; value = 1000.f / sorted[idx]` including the `uint64` underflow `break` | `src/main/services/fps/fps-metrics.worker.ts` (thread) and `src/main/services/fps/fps-metrics.ts` (sync fallback) |
| `src/fps_metrics.h` — `struct metric_t`, `add_metrics_to_vector()` | Metric record shape and the upper-casing of metric names | `src/main/services/fps/fps-metrics.types.ts` |
| `src/fps_metrics.h` — `_thread()`, `pthread_setname_np(..., "mangohud-fpsmet")` | Dedicated worker thread + condition-variable wake-up so statistics never block the present path | `src/main/services/fps/fps-metrics.worker.ts` (Node `worker_threads` Worker) |
| `src/overlay_params.cpp` — `parse_fps_sampling_period()` and the default `fps_sampling_period = 500000000` (500 ms, nanoseconds) | The FPS sampling period and its millisecond config unit | `src/main/services/fps/swapchain-stats.ts` |
| `src/overlay_params.cpp` — `parse_fps_metrics()` | `fps_metrics` config parsing (e.g. `avg,0.001`), validation of the `(0,1)` range, and the `metrics.erase()` of invalid entries | `src/main/services/fps/fps-metrics.types.ts` |
| `src/hud_elements.cpp` — `HudElements::fps()` | Display convention: FPS printed as `%.0f` and frame time printed as `1000 / sw_stats->fps` with `%.1f` + `ms`, so FPS and frame time always agree | `src/main/services/fps/swapchain-stats.ts` (`getDisplayedFrametimeMs`) and `src/main/services/fps.service.ts` |
| `src/hud_elements.cpp` — `HudElements::frame_timing()` | `min: %.1fms, max: %.1fms` frametime range readout | `src/main/services/fps.service.ts` (HUD) |
| `src/timing.hpp` — `using Clock = MesaClock` / `os_time_get_nano()` | Monotonic high-resolution nanosecond clock requirement for all timing | `src/main/services/fps/monotonic-clock.ts` |

### Faithfully reproduced MangoHud quirks

These look like bugs but are MangoHud's actual behaviour, reproduced on purpose
so that this project reports the same numbers as MangoHud:

1. **First-sample sentinel.** `swapchain_stats` is value-initialised, so
   `last_present_time == 0` and the first frame's duration would be the raw
   monotonic uptime. MangoHud lets that through to `fpsmetrics->update()` and
   relies on its `> 100000 ms` guard to discard it, while skipping the graph
   ring via the `if (sw_stats.last_present_time)` check.
2. **`uint64` underflow on tiny percentiles.** For
   `idx = uint64_t(val * n) - 1`, a sample count too small for the requested
   percentile makes `trunc(val * n) == 0`, so `0 - 1` wraps to
   `2^64 - 1`, which trips `idx >= n` and `break`s — leaving the metric at `0`.
   This means 0.1% low needs a large sample window to be non-zero.
3. **Window boundary excludes the current frame.** `n_frames_since_update` is
   incremented *after* the FPS computation, so the frame that closes a sampling
   window is not counted in it.
4. **A long hitch dips the window it lands in.** Because FPS is
   `frames / elapsed` over the window, a hitch that consumes a large share of
   the 500 ms window legitimately lowers that window's FPS. MangoHud shows the
   same dip and recovers on the next window.

### Verification

The port is validated by four suites, run with `npm run test:fps`:

| Script | What it proves |
| --- | --- |
| `scripts/test-mangohud-parity.js` | MangoHud's `update_hud_info_with_frametime()` transcribed verbatim and driven with 60 randomised streams (10..2000 FPS, 4000 presents each). `sw_stats.fps`, `min_frametime`, `max_frametime` and `n_frames` must match the engine **exactly**. Worst observed FPS delta: `0.00e+0`. |
| `scripts/test-mangohud-fps.js` | Steady-state accuracy at 30/60/75/90/120/144/165/240/360/500/1000 FPS, FPS <-> frame-time consistency, per-frame frametime, smoothing behaviour, the 200-sample min/max window, AVG / 1% / 0.1% percentile arithmetic (including the `uint64` underflow case), high-FPS and low-FPS robustness, VSync/limiter rates, and irregular frame pacing. |
| `scripts/test-presentmon-source.js` | CSV column resolution for both the v1 and v2 PresentMon headers, nanosecond timestamp conversion, process filtering, dropped-frame handling, swapchain separation, chunk-boundary safety, malformed-input tolerance, and parser throughput. |
| `scripts/test-fps-engine-integration.js` | The whole runtime path (synthetic PresentMon CSV -> `PresentMonSource` -> `FpsMeasurementEngine` -> metrics -> HUD snapshot) with frames paced on a real timer, so MangoHud's 500 ms sampling windows behave as they do in a running game. |

### Documented adaptations, and why they were necessary

MangoHud is C/C++ targeting Linux (Vulkan/OpenGL/DXGI via `LD_PRELOAD`, Vulkan
layers and a DXGI proxy). It cannot be compiled or linked into an Electron /
Node process, so the algorithms are re-implemented in TypeScript with the
upstream code quoted inline next to each port. Deviations are limited to
representation and to fitting MangoHud's threading model onto Node primitives:

- **`std::vector` + `erase(begin())` → circular buffer.** MangoHud shifts
  10 000 floats on every frame once the history is full. The same retained
  window and chronological order are kept, with O(1) writes. `calculate()`
  results are unchanged.
- **`std::sort(..., std::greater<float>())` → `TypedArray.sort()` + reverse
  indexing.** Identical ordering, faster sort. Same index arithmetic.
- **`std::thread` + `std::condition_variable` → Node `worker_threads`
  `postMessage`.** The statistics still run off the ingest path, with the
  frametime buffer transferred rather than copied. A synchronous fallback keeps
  metrics working if a Worker cannot be spawned.
- **`os_time_get_nano()` → `process.hrtime.bigint()`** (`uv_hrtime` /
  `QueryPerformanceCounter` on Windows): the same monotonic nanosecond source.
- **Present hook → PresentMon ETW.** See section 2 below. This is the Windows
  equivalent of MangoHud's `Present` hook and the only part that is not a
  direct port.
- **Dropped-frame handling.** MangoHud's hook fires on every `Present` call,
  including presents the compositor never displayed, so PresentMon's
  `--exclude_dropped` is deliberately *not* used; dropping those frames would
  bias both FPS and frame time.

### MangoHud MIT License

```
MIT License

Copyright (c) 2019-2024 FlightlessMango

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Every file listed in the table above carries this copyright notice in its
header.

---

## 2. PresentMon (frame / present event source)

**Project:** PresentMon (Intel)
**Upstream:** https://github.com/GameTechDev/PresentMon
**Binary used:** `assets/bin/PresentMon_x64.exe` (redistributed binary,
unmodified)
**License:** BSD-2-Clause (Intel)

PresentMon supplies the raw per-`Present` events that MangoHud would obtain
from its own swapchain hook. It is used only as an event source: no PresentMon
algorithm or metric is reimplemented, and all FPS/frametime math in this project
comes from MangoHud as described in section 1. PresentMon's own license governs
the bundled binary.

---

## 3. Electron, React, Vite, TypeScript and other npm dependencies

These are used under their respective licenses as recorded in their own packages
(`node_modules/<package>/LICENSE`) and are not modified by this project. Refer
to the dependency manifests for the complete list:

- `package.json` (runtime dependencies)
- `package.json` (`devDependencies`)

---

## 4. This project

The Game Hub application code is licensed under the MIT License, as declared in
`package.json`.