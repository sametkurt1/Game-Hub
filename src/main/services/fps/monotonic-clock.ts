/**
 * Monotonic, high-resolution frame clock.
 *
 * ---------------------------------------------------------------------------
 * MangoHud source reference
 * ---------------------------------------------------------------------------
 * MangoHud uses Mesa's `os_time_get_nano()` for *every* FPS/frametime decision.
 *
 *   MangoHud/src/timing.hpp
 *   ```cpp
 *   class MesaClock {
 *       ...
 *       return time_point(duration(os_time_get_nano()));
 *   }
 *   using Clock = MesaClock;
 *   ```
 *
 *   MangoHud/src/overlay.cpp
 *   ```cpp
 *   void update_hud_info_with_frametime(..., uint64_t frametime_ns){
 *       uint64_t now = os_time_get_nano();  // ns
 *       auto elapsed = now - sw_stats.last_fps_update;  // ns
 *       float frametime_ms = frametime_ns / 1000000.f;
 *       ...
 *       sw_stats.last_fps_update = now;
 *       ...
 *       sw_stats.last_present_time = now;
 *   }
 *   ```
 *
 * `os_time_get_nano()` is CLOCK_MONOTONIC (or std::chrono::steady_clock on
 * Windows) - i.e. a monotonic, nanosecond resolution, wall-clock-independent
 * time source. It is *never* wall time, so NTP steps / DST / user changing the
 * system clock cannot corrupt the measurement.
 *
 * ---------------------------------------------------------------------------
 * Adaptation note
 * ---------------------------------------------------------------------------
 * MangoHud is C/C++ and cannot be linked into an Electron/Node process, so the
 * clock *semantics* are re-implemented here. The Node equivalent of
 * `os_time_get_nano()` is `process.hrtime.bigint()`, which on Windows is backed
 * by libuv's `uv_hrtime()` -> `QueryPerformanceCounter()`. That is the same
 * underlying hardware counter MangoHud uses, at the same nanosecond
 * resolution, and it is monotonic.
 *
 * All FPS/frametime math in this package is done in `bigint` nanoseconds so no
 * precision is lost, then converted to milliseconds as MangoHud does.
 *
 * Part of the MangoHud-derived FPS/frametime measurement layer.
 * See LICENSES/THIRD_PARTY_NOTICES.md (MIT, Copyright (c) 2019-2024 FlightlessMango).
 */

/** Nanoseconds per second. MangoHud uses `1000000000.0` for the FPS formula. */
export const NS_PER_SEC = 1_000_000_000n;

/** Nanoseconds per millisecond. MangoHud uses `1000000.f` to convert ns -> ms. */
export const NS_PER_MS = 1_000_000n;

/** MangoHud's `1000.f` constant used to convert milliseconds <-> FPS. */
export const MS_PER_SEC = 1000;

/**
 * MangoHud `os_time_get_nano()` equivalent: monotonic nanosecond timestamp.
 *
 * Note: the returned value is a duration since an arbitrary (fixed) origin, not
 * since Unix epoch. Only *differences* between two readings are ever used,
 * which is exactly how MangoHud uses it.
 */
export function osTimeGetNano(): bigint {
  return process.hrtime.bigint();
}

/**
 * Convert a decimal number of seconds (as emitted by PresentMon's
 * `TimeInSeconds` column, itself derived from QPC ticks) into nanoseconds.
 *
 * Precision note: a double holds integers exactly up to 2^53 ns (~104 days of
 * uptime), and 1 second of uptime costs ~0.2ns of ULP at 1e6 seconds, so the
 * resulting frame durations stay sub-nanosecond accurate for any realistic
 * uptime.
 */
export function secondsToNs(seconds: number): bigint {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return 0n;
  }
  // Keep within safe-integer range before rounding to avoid BigInt() throwing.
  const ns = seconds * 1e9;
  if (!Number.isFinite(ns) || ns > Number.MAX_SAFE_INTEGER) {
    return 0n;
  }
  return BigInt(Math.round(ns));
}