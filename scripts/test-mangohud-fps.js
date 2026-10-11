/**
 * Verification suite for the MangoHud-derived FPS / Frame Time engine.
 *
 * Run with:  node scripts/test-mangohud-fps.js
 *
 * The tests drive the real compiled engine (dist-electron/main/services/fps/*)
 * with synthetic present-event streams, so they exercise the same code path the
 * ETW source feeds. Each expected value is derived by hand from MangoHud's own
 * formulas, cited from src/overlay.cpp and src/fps_metrics.h.
 */

'use strict';

const path = require('path');

const DIST = path.resolve(__dirname, '..', 'dist-electron', 'main', 'services', 'fps');
const {
  SwapchainStats,
  DEFAULT_FPS_SAMPLING_PERIOD_NS,
} = require(path.join(DIST, 'swapchain-stats.js'));
const { MangoHudFpsMetrics } = require(path.join(DIST, 'fps-metrics.js'));
const { parseFpsMetricSpec } = require(path.join(DIST, 'fps-metrics.types.js'));

const NS_PER_MS = 1_000_000;

let passed = 0;
let failed = 0;
const failures = [];

function check(name, condition, detail) {
  if (condition) {
    passed++;
  } else {
    failed++;
    failures.push(`${name}${detail ? ` -- ${detail}` : ''}`);
  }
}

function approx(a, b, tol) {
  return Math.abs(a - b) <= tol;
}

function fmt(n) {
  return Number.isInteger(n) ? String(n) : n.toFixed(4);
}

/**
 * Feed a synthetic stream of presents into SwapchainStats.
 *
 * @param {number} targetFps  steady frame rate to synthesise
 * @param {number} count      how many frames to present
 * @param {object} opts       { startNs, jitterMs[], spikeAt, spikeMs, metrics }
 */
function runStream(targetFps, count, opts = {}) {
  const stats = new SwapchainStats();
  const metrics = opts.metrics || new MangoHudFpsMetrics(['AVG', '0.01', '0.001']);
  const startNs = BigInt(opts.startNs || 1_000_000_000_000);
  const frameMs = 1000 / targetFps;
  const spikes = new Set(opts.spikeAt || []);

  let nowNs = startNs;
  const frametimes = [];
  for (let i = 0; i < count; i++) {
    const jitter = opts.jitterMs ? opts.jitterMs[i % opts.jitterMs.length] : 0;
    const spike = spikes.has(i) ? opts.spikeMs || 0 : 0;
    const delta = frameMs + jitter + spike;
    frametimes.push(delta);
    nowNs = nowNs + BigInt(Math.round(delta * NS_PER_MS));
    stats.update(nowNs, BigInt(Math.round(delta * NS_PER_MS)), DEFAULT_FPS_SAMPLING_PERIOD_NS, metrics);
  }
  return { stats, metrics, frametimes };
}

console.log('============================================================');
console.log(' MangoHud FPS / Frame Time engine - verification suite');
console.log('============================================================\n');

// ---------------------------------------------------------------------------
// 1. FPS accuracy at fixed frame rates
//    MangoHud: sw_stats.fps = 1000000000.0 * n_frames_since_update / elapsed;
// ---------------------------------------------------------------------------
console.log('[1] Steady-state FPS accuracy (MangoHud 1e9 * frames / elapsed_ns)');
const LEVELS = [30, 60, 75, 90, 120, 144, 165, 240, 360, 500, 1000];
for (const fps of LEVELS) {
  // 3 seconds of frames so several 500ms sampling windows complete.
  const count = Math.round(fps * 3);
  const { stats } = runStream(fps, count);
  const expected = fps;
  const err = Math.abs(stats.fps - expected);
  check(
    `${fps} FPS`,
    approx(stats.fps, expected, expected * 0.01),
    `expected ~${expected}, got ${fmt(stats.fps)}`
  );
  // MangoHud HUD prints frame time as 1000 / fps.
  const ft = stats.getDisplayedFrametimeMs();
  check(
    `${fps} FPS frame time`,
    approx(ft, 1000 / expected, (1000 / expected) * 0.01),
    `expected ~${fmt(1000 / expected)} ms, got ${fmt(ft)} ms`
  );
  console.log(
    `  ${String(fps).padStart(4)} FPS -> ${String(fmt(stats.fps)).padStart(9)}` +
      `  (err ${err.toFixed(3).padStart(6)})  ft ${fmt(ft).padStart(8)} ms` +
      `  expected ${fmt(1000 / expected)} ms`
  );
}

// ---------------------------------------------------------------------------
// 2. FPS / frame-time mutual consistency (section 5 of the brief)
// ---------------------------------------------------------------------------
console.log('\n[2] FPS <-> Frame Time consistency (1000 / fps)');
for (const fps of [60, 144, 240]) {
  const { stats } = runStream(fps, Math.round(fps * 2));
  const implied = 1000 / stats.getDisplayedFrametimeMs();
  check(
    `${fps} FPS round-trip`,
    approx(implied, stats.fps, 0.5),
    `1000/${fmt(stats.getDisplayedFrametimeMs())} = ${fmt(implied)} vs fps ${fmt(stats.fps)}`
  );
  console.log(
    `  fps ${fmt(stats.fps)} <-> ${fmt(stats.getDisplayedFrametimeMs())} ms` +
      ` (round-trip ${fmt(implied)} FPS)`
  );
}

// ---------------------------------------------------------------------------
// 3. Instantaneous frametime tracks the real per-frame duration
// ---------------------------------------------------------------------------
console.log('\n[3] Per-frame frametime (MangoHud `float frametime_ms = frametime_ns / 1e6`)');
{
  const steps = [6.8, 7.1, 6.9, 33.3, 16.67];
  let nowNs = 1_000_000_000_000n;
  const stats = new SwapchainStats();
  const seen = [];
  for (const ms of steps) {
    nowNs += BigInt(Math.round(ms * NS_PER_MS));
    stats.update(nowNs, BigInt(Math.round(ms * NS_PER_MS)), DEFAULT_FPS_SAMPLING_PERIOD_NS, null);
    seen.push(stats.frametime);
  }
  steps.forEach((expected, i) => {
    check(
      `frametime step ${i}`,
      approx(seen[i], expected, 0.0001),
      `expected ${expected}, got ${seen[i]}`
    );
  });
  console.log(`  observed: ${seen.map((v) => fmt(v)).join(', ')} ms`);
  console.log(`  expected: ${steps.join(', ')} ms`);
}

// ---------------------------------------------------------------------------
// 4. Smoothing: no absurd jumps (section 7)
// ---------------------------------------------------------------------------
console.log('\n[4] Smoothing -- output must not produce nonsensical spikes');
{
  const samples = [];
  const now = [];
  for (const fps of [60, 62, 61, 59, 120, 118, 121, 119, 240, 238, 242, 60]) {
    const { stats } = runStream(fps, Math.round(fps * 2));
    samples.push(stats.fps);
    now.push(fps);
  }
  let maxJump = 0;
  for (let i = 1; i < samples.length; i++) {
    const jump = Math.abs(samples[i] - samples[i - 1]) / Math.max(1, samples[i - 1]);
    maxJump = Math.max(maxJump, jump);
    // A windowed average can lag a genuine transition, but must never overshoot
    // far past the target rate.
    check(
      `transition ${now[i - 1]} -> ${now[i]} FPS`,
      samples[i] <= Math.max(now[i], now[i - 1]) * 1.05 + 1,
      `got ${fmt(samples[i])} for target ${now[i]}`
    );
  }
  console.log(`  ${now.join(' -> ')}`);
  console.log(
    `  measured: ${samples.map((v) => fmt(v)).join(' -> ')}`
  );
  console.log(`  max relative step: ${(maxJump * 100).toFixed(1)}%`);
}

// ---------------------------------------------------------------------------
// 5. History ring buffer + min/max (MangoHud frametime_data, 200 samples)
// ---------------------------------------------------------------------------
console.log('\n[5] Frametime history, min/max over the last 200 frames');
{
  const { stats } = runStream(144, 400);
  check(
    'minFrametime',
    approx(stats.minFrametime, 1000 / 144, 0.01),
    `expected ~${fmt(1000 / 144)}, got ${fmt(stats.minFrametime)}`
  );
  check(
    'maxFrametime',
    approx(stats.maxFrametime, 1000 / 144, 0.01),
    `expected ~${fmt(1000 / 144)}, got ${fmt(stats.maxFrametime)}`
  );
  const window = stats.getFrametimeWindow();
  check('history length is 200', window.length === 200, `got ${window.length}`);
  console.log(`  min ${fmt(stats.minFrametime)} ms  max ${fmt(stats.maxFrametime)} ms`);
  console.log(`  history window: ${window.length} samples`);
}

// min/max must react to an outlier within the window.
{
  const { stats } = runStream(144, 300, { spikeAt: [250], spikeMs: 60 });
  check(
    'max picks up spike',
    approx(stats.maxFrametime, 1000 / 144 + 60, 0.05),
    `expected ~${fmt(1000 / 144 + 60)}, got ${fmt(stats.maxFrametime)}`
  );
  check(
    'min ignores spike',
    approx(stats.minFrametime, 1000 / 144, 0.01),
    `expected ~${fmt(1000 / 144)}, got ${fmt(stats.minFrametime)}`
  );
  console.log(`  with a 60ms spike -> min ${fmt(stats.minFrametime)} ms, max ${fmt(stats.maxFrametime)} ms`);
}

// ---------------------------------------------------------------------------
// 6. Percentiles (MangoHud fpsMetrics::calculate)
//    sorted descending; idx = trunc(val * n) - 1; value = 1000 / sorted[idx]
// ---------------------------------------------------------------------------
console.log('\n[6] fpsMetrics percentiles (AVG / 1% low / 0.1% low)');
{
  // 500 frames: 490 at 6.94ms (144 FPS), 9 at 25ms, 1 at 100ms.
  const base = 1000 / 144;
  const frametimes = [];
  for (let i = 0; i < 500; i++) frametimes.push(base);
  for (let i = 0; i < 9; i++) frametimes.push(25);
  frametimes.push(100);

  const metrics = new MangoHudFpsMetrics(['AVG', '0.01', '0.001'], 10000);
  for (const ft of frametimes) metrics.update(ft);
  metrics.updateThread();
  // Statistics run on a worker thread; drain the event loop.
}

setTimeout(() => {
  {
    const base = 1000 / 144;
    const frametimes = [];
    for (let i = 0; i < 490; i++) frametimes.push(base);
    for (let i = 0; i < 9; i++) frametimes.push(25);
    frametimes.push(100);

    const metrics = new MangoHudFpsMetrics(['AVG', '0.01', '0.001'], 10000);
    for (const ft of frametimes) metrics.update(ft);
    metrics.updateThread();

    // Wait for the worker round-trip.
    setTimeout(() => {
      const results = metrics.copyMetrics();
      const avg = results.find((m) => m.displayName === 'AVG');
      const p1 = results.find((m) => m.displayName === '1%');
      const p01 = results.find((m) => m.displayName === '0.1%');

      // Hand-derived expectations straight from MangoHud's algorithm:
      //   sorted descending over 500 samples
      //   AVG  = 1000 / mean(all)
      //   1%   = 1000 / sorted[trunc(0.01*500) - 1]  = 1000 / sorted[4] = 1000/25
      //   0.1% = 1000 / sorted[trunc(0.001*500) - 1]= 1000 / sorted[-1 -> wraps -> skipped]
      const sum = frametimes.reduce((a, b) => a + b, 0);
      const expAvg = 1000 / (sum / frametimes.length);
      const sortedDesc = [...frametimes].sort((a, b) => b - a);
      const expP1 = 1000 / sortedDesc[4];

      check('AVG metric exists', !!avg);
      check('1% metric exists', !!p1);
      check('0.1% metric exists', !!p01);
      check(
        'AVG value',
        approx(avg.value, expAvg, 0.01),
        `expected ~${fmt(expAvg)}, got ${fmt(avg.value)}`
      );
      check(
        '1% low value',
        approx(p1.value, expP1, 0.01),
        `expected ~${fmt(expP1)}, got ${fmt(p1.value)}`
      );

      console.log(`  samples: 490 x ${fmt(base)}ms, 9 x 25ms, 1 x 100ms`);
      console.log(`  AVG  = ${fmt(avg.value)} (expected ${fmt(expAvg)})`);
      console.log(`  1%   = ${fmt(p1.value)} (expected ${fmt(expP1)} = 1000/25)`);
      // MangoHud's uint64 underflow: trunc(0.001*500)-1 == 0-1 wraps, so the
      // 0.1% metric is left at 0. Reproduced faithfully.
      console.log(`  0.1% = ${fmt(p01.value)} (MangoHud uint64 underflow -> skipped)`);
      check('0.1% underflow reproduced', p01.value === 0, `got ${fmt(p01.value)}`);

      metrics.dispose();

      runPercentileRemainder();
    }, 400);
  }
}, 200);

// ---------------------------------------------------------------------------
// 7. 0.1% low works when the sample count is large enough
// ---------------------------------------------------------------------------
function runPercentileRemainder() {
  console.log('\n[7] 0.1% low with a larger sample window (10000 frames)');
  const base = 1000 / 144;
  const frametimes = [];
  for (let i = 0; i < 10000; i++) frametimes.push(base);
  frametimes[9999] = 80; // one worst-frame in the last 0.01%

  const metrics = new MangoHudFpsMetrics(['AVG', '0.01', '0.001'], 10000);
  for (const ft of frametimes) metrics.update(ft);
  metrics.updateThread();

  setTimeout(() => {
    const results = metrics.copyMetrics();
    const p01 = results.find((m) => m.displayName === '0.1%');
    const p1 = results.find((m) => m.displayName === '1%');
    // trunc(0.001 * 10000) = 10 -> idx 9 (10th slowest) = 6.94ms -> ~144 FPS
    check('0.1% low computed', p01.value > 0, `got ${fmt(p01.value)}`);
    check(
      '0.1% low near base rate',
      approx(p01.value, 144, 1),
      `expected ~144, got ${fmt(p01.value)}`
    );
    console.log(`  1%   = ${fmt(p1.value)} FPS`);
    console.log(`  0.1% = ${fmt(p01.value)} FPS`);
    metrics.dispose();

    runRobustness();
  }, 400);
}

// ---------------------------------------------------------------------------
// 8. Robustness: high FPS, low FPS, stalls, reset (sections 13 / 14)
// ---------------------------------------------------------------------------
function runRobustness() {
  console.log('\n[8] Robustness');
  {
    const { stats, metrics } = runStream(1000, 3000);
    check('1000 FPS does not overflow', approx(stats.fps, 1000, 12), `got ${fmt(stats.fps)}`);
    check('frame count exact', stats.nFrames === 3000n, `got ${stats.nFrames}`);
    check('history bounded at 10000', metrics.capacity === 10000, `got ${metrics.capacity}`);
    console.log(`  1000 FPS -> ${fmt(stats.fps)} FPS, ${stats.nFrames} frames, cap ${metrics.capacity}`);

    metrics.dispose();
  }
  for (const fps of [10, 15, 20]) {
    const { stats, metrics } = runStream(fps, fps * 3);
    check(
      `${fps} FPS low-end`,
      approx(stats.fps, fps, fps * 0.02),
      `expected ~${fps}, got ${fmt(stats.fps)}`
    );
    console.log(`  ${String(fps).padStart(3)} FPS -> ${fmt(stats.fps)} FPS`);
    metrics.dispose();
  }

  // A single long frame must not permanently break the reading.
  //
  // NOTE: this is MangoHud's real behaviour, verified against its formula
  //   sw_stats.fps = 1000000000.0 * n_frames_since_update / elapsed;
  // A 300ms hitch that lands inside a 500ms sampling window means only ~29 real
  // frames fit in that window, so the window legitimately averages
  // 29 / 0.5014s = 57.8 FPS. MangoHud shows exactly the same dip. What matters
  // (and what we assert) is that it recovers on the following window.
  {
    const { stats, metrics } = runStream(144, 1200, { spikeAt: [380], spikeMs: 300 });
    check(
      'spike recovers to the true rate',
      approx(stats.fps, 144, 144 * 0.02),
      `expected ~144 after recovery, got ${fmt(stats.fps)}`
    );
    check(
      'frame time recovers with FPS',
      approx(stats.getDisplayedFrametimeMs(), 1000 / 144, 0.2),
      `expected ~${fmt(1000 / 144)} ms, got ${fmt(stats.getDisplayedFrametimeMs())} ms`
    );
    console.log(
      `  one 300ms spike -> FPS recovers to ${fmt(stats.fps)}` +
        ` (dip to ~57.8 FPS for one window is MangoHud's real behaviour)`
    );
    metrics.dispose();
  }

  // MangoHud's >100000ms guard must reject the initial garbage sample.
  {
    const stats = new SwapchainStats();
    const metrics = new MangoHudFpsMetrics(['AVG'], 10000);
    let nowNs = 1_000_000_000_000n;
    // First present with last_present_time == 0 => MangoHud's sentinel path.
    stats.update(nowNs, nowNs, DEFAULT_FPS_SAMPLING_PERIOD_NS, metrics);
    for (let i = 0; i < 200; i++) {
      const d = 1000 / 144;
      nowNs += BigInt(Math.round(d * NS_PER_MS));
      stats.update(nowNs, BigInt(Math.round(d * NS_PER_MS)), DEFAULT_FPS_SAMPLING_PERIOD_NS, metrics);
    }
    metrics.updateThread();
    setTimeout(() => {
      const avg = metrics.copyMetrics().find((m) => m.displayName === 'AVG');
      check(
        'garbage first frame rejected',
        approx(avg.value, 144, 3),
        `AVG expected ~144, got ${fmt(avg.value)}`
      );
      console.log(`  sentinel first frame ignored -> AVG ${fmt(avg.value)} (expected ~144)`);
      metrics.dispose();

      runVsyncAndLimiter();
    }, 300);
  }
}

// ---------------------------------------------------------------------------
// 9. VSync / limiter behaviour (sections 11 / 12) - measured, never guessed
// ---------------------------------------------------------------------------
function runVsyncAndLimiter() {
  console.log('\n[9] VSync / FPS limiter -- measured from real present intervals');
  const REFRESH_RATES = [60, 120, 144, 165, 240];
  for (const hz of REFRESH_RATES) {
    const { stats, metrics } = runStream(hz, hz * 3);
    const err = Math.abs(stats.fps - hz) / hz;
    check(
      `${hz} Hz vsync`,
      err < 0.01,
      `expected ~${hz}, got ${fmt(stats.fps)}`
    );
    check(
      `${hz} Hz vsync frame time`,
      approx(stats.getDisplayedFrametimeMs(), 1000 / hz, (1000 / hz) * 0.01),
      `expected ${fmt(1000 / hz)} ms, got ${fmt(stats.getDisplayedFrametimeMs())} ms`
    );
    console.log(
      `  ${String(hz).padStart(3)} Hz vsync -> ${fmt(stats.fps)} FPS / ` +
        `${fmt(stats.getDisplayedFrametimeMs())} ms`
    );
    metrics.dispose();
  }

  console.log('\n[10] Irregular frametime -- pacing is visible while FPS looks flat');
  {
    // Alternating 5ms / 11ms frames average to 8ms => ~125 FPS with visibly
    // uneven pacing. This is the case section 10 asks to be able to detect.
    //
    // runStream adds jitter ON TOP of the base frame time, so a 125 FPS base
    // (8ms) with [0,6,0,6,...] jitter alternates 8ms / 14ms => mean 11ms =>
    // ~90.9 FPS. Both FPS and frame time must reflect that true mean.
    const baseMs = 8;
    const jitter = [0, 6, 0, 6, 0, 6];
    const expectedMean = baseMs + jitter.reduce((a, b) => a + b, 0) / jitter.length;
    const expectedFps = 1000 / expectedMean;
    const { stats } = runStream(1000 / baseMs, 2000, { jitterMs: jitter });
    const ft = stats.getDisplayedFrametimeMs();
    check(
      'average FPS matches true mean frame time',
      approx(stats.fps, expectedFps, 1),
      `expected ~${fmt(expectedFps)}, got ${fmt(stats.fps)}`
    );
    check(
      'average frame time matches true mean',
      approx(ft, expectedMean, 0.1),
      `expected ~${expectedMean} ms, got ${fmt(ft)} ms`
    );
    check(
      'min/max reveal jitter despite flat FPS',
      stats.maxFrametime - stats.minFrametime > 4,
      `min ${fmt(stats.minFrametime)} max ${fmt(stats.maxFrametime)} spread ${fmt(
        stats.maxFrametime - stats.minFrametime
      )}`
    );
    console.log(`  alternating ${baseMs}ms / ${baseMs + 6}ms frames`);
    console.log(`  FPS ${fmt(stats.fps)} | avg ${fmt(ft)} ms (true mean ${expectedMean} ms)`);
    console.log(
      `  min ${fmt(stats.minFrametime)} ms / max ${fmt(stats.maxFrametime)} ms` +
        `  <- jitter is detectable while FPS looks flat`
    );
  }

  runMetricParsing();
}

// ---------------------------------------------------------------------------
// 11. Metric name parsing (MangoHud parse_fps_metrics)
// ---------------------------------------------------------------------------
function runMetricParsing() {
  console.log('\n[11] Metric name parsing (MangoHud display_name formatting)');
  const cases = [
    ['avg', 'avg', 'AVG', 0],
    ['0.01', 'percentile', '1%', 0.01],
    ['0.001', 'percentile', '0.1%', 0.001],
    ['0.1', 'percentile', '10%', 0.1],
    ['1', null, null, null], // >= 1.0 -> erased by MangoHud
    ['0', null, null, null], // <= 0.0 -> erased
    ['abc', null, null, null], // invalid_argument -> erased
  ];
  for (const [input, kind, displayName, value] of cases) {
    const spec = parseFpsMetricSpec(input);
    if (kind === null) {
      check(`reject "${input}"`, spec === null, `got ${JSON.stringify(spec)}`);
      console.log(`  ${input.padEnd(6)} -> rejected (as MangoHud does)`);
    } else {
      check(
        `parse "${input}"`,
        spec && spec.kind === kind && spec.displayName === displayName && spec.value === value,
        `got ${JSON.stringify(spec)}`
      );
      console.log(`  ${input.padEnd(6)} -> ${spec.kind} "${spec.displayName}"`);
    }
  }

  finish();
}

function finish() {
  console.log('\n============================================================');
  console.log(` Passed: ${passed}   Failed: ${failed}`);
  if (failures.length) {
    console.log('\n Failures:');
    for (const f of failures) console.log(`   - ${f}`);
  }
  console.log('============================================================');
  process.exit(failed === 0 ? 0 : 1);
}