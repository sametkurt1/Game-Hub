/**
 * Bit-exact parity check against MangoHud's algorithm.
 *
 * Run with:  node scripts/test-mangohud-parity.js
 * (run `npm run build:electron` first)
 *
 * MangoHud's overlay.cpp is transcribed verbatim below and driven with long
 * randomised frame streams. The compiled engine must agree with it exactly --
 * not "approximately". This is the strongest available evidence that the
 * migration reproduces MangoHud rather than merely approximating it.
 */
'use strict';

const path = require('path');

const DIST = path.resolve(__dirname, '..', 'dist-electron', 'main', 'services', 'fps');
const { SwapchainStats, DEFAULT_FPS_SAMPLING_PERIOD_NS } = require(path.join(DIST, 'swapchain-stats.js'));

const NS_PER_MS = 1e6;
const BASE_NS = 1000000000000n;

/**
 * Verbatim transcription of MangoHud/src/overlay.cpp
 * update_hud_info_with_frametime() + update_hud_info().
 *
 *   uint64_t now = os_time_get_nano();
 *   auto elapsed = now - sw_stats.last_fps_update;
 *   float frametime_ms = frametime_ns / 1000000.f;
 *
 *   if (sw_stats.last_present_time) {
 *        sw_stats.frames_stats[f_idx].stats[OVERLAY_PLOTS_frame_timing] = frametime_ns;
 *      frametime_data.push_back(frametime_ms);
 *      frametime_data.erase(frametime_data.begin());
 *   }
 *   frametime = frametime_ms;
 *   fps = double(1000 / frametime_ms);
 *
 *   if (elapsed >= real_params->fps_sampling_period) {
 *      sw_stats.fps = 1000000000.0 * sw_stats.n_frames_since_update / elapsed;
 *      sw_stats.n_frames_since_update = 0;
 *      sw_stats.last_fps_update = now;
 *   }
 *   auto min = std::min_element(frametime_data.begin(), frametime_data.end());
 *   auto max = std::max_element(frametime_data.begin(), frametime_data.end());
 *   min_frametime = min[0];
 *   max_frametime = max[0];
 *
 *   sw_stats.last_present_time = now;
 *   sw_stats.n_frames++;
 *   sw_stats.n_frames_since_update++;
 */
function mangoHudReference(deltasNs, samplingPeriodNs) {
  let nFrames = 0n;
  let nFramesSinceUpdate = 0;
  let lastPresentTime = 0n;
  let lastFpsUpdate = 0n;
  let fps = 0;
  let minFrametime = 0;
  let maxFrametime = 0;
  // MangoHud: vector<float> frametime_data(200,0.f) -- float32 storage.
  let frametimeData = new Array(200).fill(0);
  let now = BASE_NS;

  for (const frametimeNs of deltasNs) {
    now = now + BigInt(frametimeNs);
    const elapsed = now - lastFpsUpdate;
    // float frametime_ms = frametime_ns / 1000000.f;
    const frametimeMs = Math.fround(Number(frametimeNs) / NS_PER_MS);

    if (lastPresentTime !== 0n) {
      frametimeData.push(frametimeMs);
      frametimeData.shift();
    }

    if (elapsed >= samplingPeriodNs) {
      if (Number(elapsed) > 0) {
        fps = (1e9 * nFramesSinceUpdate) / Number(elapsed);
      }
      nFramesSinceUpdate = 0;
      lastFpsUpdate = now;
    }

    minFrametime = Infinity;
    maxFrametime = -Infinity;
    for (const v of frametimeData) {
      if (v < minFrametime) minFrametime = v;
      if (v > maxFrametime) maxFrametime = v;
    }

    lastPresentTime = now;
    nFrames++;
    nFramesSinceUpdate++;
  }

  return { fps, minFrametime, maxFrametime, nFrames };
}

let failures = [];
let checks = 0;
function requireEqual(name, actual, expected) {
  checks++;
  if (actual !== expected) {
    failures.push(`${name}: engine=${actual} MangoHud=${expected}`);
  }
}

// Deterministic PRNG so results are reproducible.
let seed = 987654321;
const rnd = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};

console.log('============================================================');
console.log(' MangoHud parity check - bit-exact, 10..2000 FPS');
console.log('============================================================\n');

const TRIALS = 60;
let worstFpsDelta = 0;

for (let trial = 0; trial < TRIALS; trial++) {
  const targetMs = 1000 / (10 + rnd() * 1990);
  const deltas = [];
  for (let i = 0; i < 4000; i++) {
    let d = targetMs * (0.9 + rnd() * 0.2);
    if (rnd() < 0.01) d += rnd() * 50; // occasional hitch
    deltas.push(Math.round(d * NS_PER_MS));
  }

  const engine = new SwapchainStats();
  let now = BASE_NS;
  for (const delta of deltas) {
    now += BigInt(delta);
    engine.update(now, BigInt(delta), DEFAULT_FPS_SAMPLING_PERIOD_NS, null);
  }

  const ref = mangoHudReference(deltas, DEFAULT_FPS_SAMPLING_PERIOD_NS);

  requireEqual(`trial ${trial} fps`, engine.fps, ref.fps);
  requireEqual(`trial ${trial} minFrametime`, engine.minFrametime, ref.minFrametime);
  requireEqual(`trial ${trial} maxFrametime`, engine.maxFrametime, ref.maxFrametime);
  requireEqual(`trial ${trial} nFrames`, engine.nFrames, ref.nFrames);

  worstFpsDelta = Math.max(worstFpsDelta, Math.abs(engine.fps - ref.fps));
}

console.log(`  ${TRIALS} randomised streams, 4000 presents each`);
console.log(`  compared: sw_stats.fps, min_frametime, max_frametime, n_frames`);
console.log(`  worst FPS delta: ${worstFpsDelta.toExponential(2)}`);
console.log(`  checks run: ${checks}, failures: ${failures.length}`);

if (failures.length) {
  console.log('\n Failures (first 10):');
  for (const f of failures.slice(0, 10)) console.log(`   - ${f}`);
}

console.log('\n============================================================');
console.log(failures.length === 0 ? ' BIT-EXACT PARITY WITH MangoHud CONFIRMED' : ' PARITY FAILED');
console.log('============================================================');
process.exit(failures.length === 0 ? 0 : 1);
