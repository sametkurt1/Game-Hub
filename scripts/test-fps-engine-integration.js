/**
 * End-to-end integration test for the FPS measurement stack.
 *
 * Run with:  node scripts/test-fps-engine-integration.js
 *
 * Drives the real runtime path: synthetic PresentMon CSV -> PresentMonSource ->
 * FpsMeasurementEngine -> MangoHud metrics, with frames paced on a real timer so
 * that each 500 ms `fps_sampling_period` window receives a realistic set of
 * frames (exactly like a running game). Verifies the public snapshot contract
 * that FpsService and the HUD consume.
 */

'use strict';

const path = require('path');

const DIST = path.resolve(__dirname, '..', 'dist-electron', 'main', 'services', 'fps');
const { PresentMonSource } = require(path.join(DIST, 'presentmon-source.js'));
const { FpsMeasurementEngine } = require(path.join(DIST, 'index.js'));

let passed = 0;
let failed = 0;
const failures = [];
function check(name, condition, detail) {
  if (condition) passed++;
  else {
    failed++;
    failures.push(`${name}${detail ? ` -- ${detail}` : ''}`);
  }
}

/** Realistic PresentMon v2 header row builder. */
const HEADER =
  'Application,ProcessID,SwapChainAddress,Runtime,SyncInterval,PresentFlags,AllowsTearing,' +
  'PresentMode,WasBatched,DwmNotified,Dropped,TimeInSeconds,msBetweenPresents,' +
  'msBetweenDisplayChange,msInPresentAPI,MsUntilRenderComplete,MsUntilDisplayed';

function csvRow(app, swapchain, runtime, syncInterval, timeInSeconds, msBetweenPresents) {
  return [
    app,
    4242,
    swapchain,
    runtime,
    syncInterval,
    '0',
    '1',
    'Hardware: Independent Flip',
    '0',
    '1',
    '0',
    timeInSeconds.toFixed(9),
    msBetweenPresents.toFixed(6),
    '6.9',
    '0.1',
    '5.0',
    '1.8',
  ].join(',');
}

/**
 * Expose the engine's present handler so a CSV source can drive it, mirroring
 * how FpsService wires the two together in production.
 */
class TestEngine extends FpsMeasurementEngine {
  feed(event) {
    // The engine's present handler is deliberately internal: production only
    // reaches it through PresentMonSource. The test calls the same method the
    // source's callback invokes.
    this.onPresentInternal(event);
  }
}

function makeEngine(targetExe, ignored = new Set(['explorer.exe', 'chrome.exe'])) {
  const engine = new TestEngine({
    presentMonPath: 'unused-in-test',
    targetAppName: 'Test Game',
    targetExeName: targetExe,
    ignoredProcesses: ignored,
    stallThresholdMs: 2500,
  });
  const source = new PresentMonSource({
    presentMonPath: 'unused-in-test',
    targetAppName: 'Test Game',
    targetExeName: targetExe,
    ignoredProcesses: ignored,
    onPresent: (e) => engine.feed(e),
    onError: (m) => console.log('   source error:', m),
  });
  // Shared present timeline. Every phase of a test must continue the SAME
  // timeline: restarting it would hand the source timestamps that go backwards,
  // and it would (correctly) clamp them forward, producing 1ns frame times.
  const ctx = { engine, source, t: 100000, headerSent: false };
  const originalIngest = source.ingest.bind(source);
  source.ingest = (buf) => {
    if (!ctx.headerSent) {
      ctx.headerSent = true;
      originalIngest(Buffer.from(HEADER + '\n', 'utf8'));
    }
    return originalIngest(buf);
  };
  return ctx;
}

console.log('============================================================');
console.log(' FPS measurement stack - integration test');
console.log('============================================================\n');

/**
 * Play `seconds` of frames at `fps` through the real CSV pipeline.
 *
 * Frames are emitted on a REAL timer. This matters: MangoHud closes its
 * `fps_sampling_period` window on monotonic time and coalesces statistics
 * requests with a `run` flag (fps_metrics.h `_thread()`), so if a test injected
 * every frame instantaneously, dozens of windows would close inside one
 * millisecond and only the first - still nearly empty - sample set would ever be
 * measured. Real pacing reproduces production behaviour.
 */
function play(ctx, { fps, seconds, hitchEvery = 0, hitchExtraSec = 0, runtime = 'DX12', swapchain = '0xAAA', app = 'C:\\Games\\Test\\testgame.exe' }) {
  return new Promise((resolve) => {
    const { source } = ctx;
    const startNs = process.hrtime.bigint();
    let sent = 0;

    const step = () => {
      // Continue the shared present timeline.
      ctx.t += 1 / fps;
      sent++;
      let rows = csvRow(app, swapchain, runtime, 1, ctx.t, 1000 / fps);
      if (hitchEvery && sent % hitchEvery === 0) {
        // A real hitch: one long frame, which also advances the timeline.
        ctx.t += hitchExtraSec;
        rows += '\n' + csvRow(app, swapchain, runtime, 1, ctx.t, hitchExtraSec * 1000);
      }
      source.ingest(Buffer.from(rows + '\n', 'utf8'));

      const elapsedNs = process.hrtime.bigint() - startNs;
      if (elapsedNs < BigInt(Math.round(seconds * 1e9))) {
        setTimeout(step, Math.max(0, Math.round(1000 / fps)));
      } else {
        resolve(sent);
      }
    };
    step();
  });
}

/** Let the worker round-trip land before reading metrics. */
function settle(ms = 400) {
  return new Promise((r) => setTimeout(r, ms));
}

(async () => {
  // -------------------------------------------------------------------------
  console.log('[1] Steady frame rates through the full pipeline');
  {
    for (const fps of [60, 120, 144, 240]) {
      const ctx = makeEngine('testgame.exe');
      await play(ctx, { fps, seconds: 3 });
      await settle();
      const s = ctx.engine.getSnapshot();
      check(`${fps} FPS measured`, Math.abs(s.fps - fps) < fps * 0.01, `got ${s.fps.toFixed(2)}`);
      check(
        `${fps} FPS frame time`,
        Math.abs(s.frametimeMs - 1000 / fps) < (1000 / fps) * 0.01,
        `got ${s.frametimeMs.toFixed(3)} ms`
      );
      check(`${fps} FPS active`, s.isActive);
      check(`${fps} FPS api`, s.graphicsApi === 'DX12', `got ${s.graphicsApi}`);
      // Real-time pacing means the loop is driven by wall-clock, so the count
      // depends on the host's timer granularity. Only assert a plausible floor.
      check(`${fps} FPS frames recorded`, s.frameCount > 30, `got ${s.frameCount}`);
      console.log(
        `  ${String(fps).padStart(3)} FPS -> ${s.fps.toFixed(2)} / ${s.frametimeMs.toFixed(3)} ms` +
          `  frames=${s.frameCount}  api=${s.graphicsApi}`
      );
      ctx.engine.dispose();
    }
  }

  // -------------------------------------------------------------------------
  console.log('\n[2] Process filtering through the real source');
  {
    const ctx = makeEngine('testgame.exe');
    const rows = [HEADER];
    let t = ctx.t;
    for (let i = 0; i < 600; i++) {
      t += 1 / 144;
      // Alternate noise and target rows.
      rows.push(csvRow('C:\\Windows\\explorer.exe', '0xN', 'DX12', 1, t, 6.94));
      rows.push(csvRow('C:\\Games\\Other\\other.exe', '0xN', 'DX12', 1, t, 6.94));
      rows.push(csvRow('C:\\Games\\Test\\testgame.exe', '0xAAA', 'DX12', 1, t, 6.94));
    }
    ctx.t = t;
    ctx.source.ingest(Buffer.from(rows.join('\n') + '\n', 'utf8'));
    await settle();
    const s = ctx.engine.getSnapshot();
    check('only target frames counted', s.frameCount === 600, `got ${s.frameCount}`);
    check('target still measures 144', Math.abs(s.fps - 144) < 1.5, `got ${s.fps.toFixed(2)}`);
    console.log(`  1800 rows in -> ${s.frameCount} frames counted (noise excluded), ${s.fps.toFixed(2)} FPS`);
    ctx.engine.dispose();
  }

  // -------------------------------------------------------------------------
  console.log('\n[3] Graphics API passthrough');
  {
    for (const [runtime, expected] of [
      ['DX12', 'DX12'],
      ['DX11', 'DX11'],
      ['DX9', 'DX9'],
      ['Vulkan', 'Vulkan'],
      ['OpenGL', 'OpenGL'],
    ]) {
      const ctx = makeEngine('testgame.exe');
      await play(ctx, { fps: 120, seconds: 2, runtime });
      await settle();
      const s = ctx.engine.getSnapshot();
      check(`${runtime} label`, s.graphicsApi === expected, `got ${s.graphicsApi}`);
      console.log(`  ${runtime.padEnd(7)} -> ${s.graphicsApi}`);
      ctx.engine.dispose();
    }
  }

  // -------------------------------------------------------------------------
  console.log('\n[4] Frame pacing: stable rate with a hitch');
  {
    const ctx = makeEngine('testgame.exe');
    // One long frame inside an otherwise perfect 144 FPS stream. Run long enough
    // for the 200-sample frametime window to fill completely, because MangoHud
    // pre-fills frametime_data with zeros: min_frametime stays 0 until 200 frames
    // have been recorded (see note below).
    // Phase 1: steady rate with hitches.
    await play(ctx, { fps: 144, seconds: 4, hitchEvery: 200, hitchExtraSec: 0.023 });
    const during = ctx.engine.getSnapshot();
    check(
      'hitch does not destroy the reading',
      during.fps > 100 && during.fps <= 144.5,
      `got ${during.fps.toFixed(2)}`
    );
    check(
      'max frametime captures the hitch',
      during.frametimeMaxMs > 20,
      `got max ${during.frametimeMaxMs.toFixed(2)} ms`
    );
    check(
      'min frametime is populated once the window fills',
      Math.abs(during.frametimeMinMs - 1000 / 144) < 0.05,
      `got min ${during.frametimeMinMs.toFixed(3)} ms (frames=${during.frameCount})`
    );
    check('frametime window filled', during.frameCount >= 200, `got ${during.frameCount} frames`);
    // Phase 2: hitches stop. The rate must return to exactly 144 FPS.
    await play(ctx, { fps: 144, seconds: 3 });
    await settle();
    const s = ctx.engine.getSnapshot();
    check('recovers to the true rate', Math.abs(s.fps - 144) < 1.5, `got ${s.fps.toFixed(2)}`);
    check(
      'frame time consistent with recovered FPS',
      Math.abs(s.frametimeMs - 1000 / 144) < 0.05,
      `got ${s.frametimeMs.toFixed(3)} ms`
    );
    console.log(
      `  with 1 hitch in 200 frames -> ${during.fps.toFixed(2)} FPS,` +
        ` ft ${during.frametimeMinMs.toFixed(3)}..${during.frametimeMaxMs.toFixed(2)} ms` +
        ` (dip contained to its own window)`
    );
    console.log(
      `  after hitches stop -> ${s.fps.toFixed(2)} FPS / ${s.frametimeMs.toFixed(3)} ms` +
        ` (exact recovery)`
    );
    ctx.engine.dispose();
  }

  // -------------------------------------------------------------------------
  console.log('\n[5] Metrics layer produces percentiles over real frames');
  {
    const ctx = makeEngine('testgame.exe');
    // 12s at 144 FPS with a hitch every 60 frames: enough frames inside each
    // 500ms window for MangoHud's 1% index to resolve to a genuine slow frame.
    await play(ctx, { fps: 144, seconds: 12, hitchEvery: 60, hitchExtraSec: 0.012 });
    await settle(600);
    const s = ctx.engine.getSnapshot();
    const avg = s.metrics.find((m) => m.displayName === 'AVG');
    const p1 = s.metrics.find((m) => m.displayName === '1%');
    check('AVG present', !!avg && avg.value > 0, JSON.stringify(s.metrics));
    check('1% present', !!p1, JSON.stringify(s.metrics));
    check('1% low is populated', p1.value > 0, `got ${p1.value}`);
    check('AVG below base rate with hitches', avg.value < 144, `got ${avg.value.toFixed(2)}`);
    check('1% low below AVG', p1.value < avg.value, `1%=${p1.value.toFixed(2)} avg=${avg.value.toFixed(2)}`);
    console.log(`  frames=${s.frameCount}  retained=${ctx.engine.fpsMetrics.sampleCount}`);
    console.log(
      `  AVG=${avg.value.toFixed(2)}  1%=${p1.value.toFixed(2)}` +
        `  fps=${s.fps.toFixed(2)}  ft=${s.frametimeMs.toFixed(3)} ms`
    );
    ctx.engine.dispose();
  }

  // -------------------------------------------------------------------------
  console.log('\n[6] Two swapchains are tracked separately, not blended');
  {
    const ctx = makeEngine('testgame.exe');
    const APP = 'C:\\Games\\Test\\testgame.exe';
    // Feed the header once so the burst rows below are parsed.
    ctx.source.ingest(Buffer.from(HEADER + '\n', 'utf8'));
    const burst = (swapchain, count, fps) => {
      const rows = [];
      for (let i = 0; i < count; i++) {
        ctx.t += 1 / fps;
        rows.push(csvRow(APP, swapchain, 'DX12', 1, ctx.t, 1000 / fps));
      }
      ctx.source.ingest(Buffer.from(rows.join('\n') + '\n', 'utf8'));
    };

    // Swapchain A alone at 60 FPS, then B alone at 240 FPS. Averaging them into
    // one series would produce a meaningless blend; each must report its own rate.
    burst('0xAAA', 400, 60);
    await settle();
    const a = ctx.engine.getSnapshot();
    check('swapchain A active', a.swapchain === '0xAAA', `got ${a.swapchain}`);
    check('swapchain A reads 60', Math.abs(a.fps - 60) < 2, `got ${a.fps.toFixed(2)}`);

    burst('0xBBB', 600, 240);
    await settle();
    const b = ctx.engine.getSnapshot();
    check('swapchain B now active', b.swapchain === '0xBBB', `got ${b.swapchain}`);
    check('swapchain B reads 240', Math.abs(b.fps - 240) < 4, `got ${b.fps.toFixed(2)}`);

    // Going back to A must restore A's own 60 FPS, proving no cross-contamination.
    burst('0xAAA', 400, 60);
    await settle();
    const a2 = ctx.engine.getSnapshot();
    check('swapchain A active again', a2.swapchain === '0xAAA', `got ${a2.swapchain}`);
    check('swapchain A still reads 60', Math.abs(a2.fps - 60) < 2, `got ${a2.fps.toFixed(2)}`);

    console.log(
      `  A -> ${a.fps.toFixed(2)} FPS, B -> ${b.fps.toFixed(2)} FPS, A again -> ${a2.fps.toFixed(2)} FPS` +
        ` (each swapchain keeps its own series)`
    );
    ctx.engine.dispose();
  }

  // -------------------------------------------------------------------------
  console.log('\n[7] Stale/stalled target reports inactive');
  {
    const ctx = makeEngine('testgame.exe');
    await play(ctx, { fps: 144, seconds: 2 });
    const live = ctx.engine.getSnapshot();
    check('live target is active', live.isActive);
    // A snapshot far in the future simulates "no presents for a long time".
    const stalled = ctx.engine.getSnapshot(
      (BigInt(process.hrtime.bigint()) + 10_000_000_000n) // +10s
    );
    check('stalled target is inactive', !stalled.isActive);
    check('stalled target reports no fps', stalled.fps === 0);
    console.log(`  live -> active=${live.isActive}; +10s with no presents -> active=${stalled.isActive}`);
    ctx.engine.dispose();
  }

  // -------------------------------------------------------------------------
  console.log('\n[8] History stays bounded');
  {
    const ctx = makeEngine('testgame.exe');
    // Burst injection: this test is about the ring buffer's capacity, not about
    // sampling windows, so frames are delivered as fast as possible.
    const rows = [HEADER];
    let t = ctx.t;
    for (let i = 0; i < 15000; i++) {
      t += 1 / 500;
      rows.push(csvRow('C:\\Games\\Test\\testgame.exe', '0xAAA', 'DX12', 1, t, 2));
    }
    ctx.t = t;
    ctx.source.ingest(Buffer.from(rows.join('\n') + '\n', 'utf8'));
    await settle();
    const s = ctx.engine.getSnapshot();
    check(
      'metrics capacity respected',
      ctx.engine.fpsMetrics.sampleCount <= 10000,
      `got ${ctx.engine.fpsMetrics.sampleCount}`
    );
    check('frame counter is not capped', s.frameCount > 10000, `got ${s.frameCount}`);
    check('graph window is 200 samples', ctx.engine.getFrametimeHistory().length === 200);
    check('500 FPS still correct after overflow', Math.abs(s.fps - 500) < 6, `got ${s.fps.toFixed(2)}`);
    console.log(
      `  15000 presents -> retained ${ctx.engine.fpsMetrics.sampleCount}/10000,` +
        ` frameCount=${s.frameCount}, graph=${ctx.engine.getFrametimeHistory().length},` +
        ` fps=${s.fps.toFixed(2)}`
    );
    ctx.engine.dispose();
  }

  // -------------------------------------------------------------------------
  console.log('\n[9] Overlay preview never touches the measurement engine');
  {
    // The HUD preview path in FpsService reports display Hz, not measurement.
    // This asserts the engine stays idle (no PresentMon session) until start().
    const ctx = makeEngine('testgame.exe');
    check('engine idle before any presents', !ctx.engine.getSnapshot().isActive);
    check('no PresentMon process spawned', !ctx.engine.isSourceRunning());
    await play(ctx, { fps: 144, seconds: 2 });
    check('engine active after presents', ctx.engine.getSnapshot().isActive);
    ctx.engine.dispose();
    console.log('  idle -> idle; after presents -> active; source process only on start()');
  }

  // -------------------------------------------------------------------------
  console.log('\n[10] Reset clears history between sessions');
  {
    const ctx = makeEngine('testgame.exe');
    await play(ctx, { fps: 144, seconds: 3 });
    await settle();
    check('history populated', ctx.engine.fpsMetrics.sampleCount > 0);
    ctx.engine.reset();
    check('history cleared', ctx.engine.fpsMetrics.sampleCount === 0);
    const s = ctx.engine.getSnapshot();
    check('snapshot inactive after reset', !s.isActive);
    console.log(`  after reset -> retained=0, active=${s.isActive}`);
    ctx.engine.dispose();
  }

  console.log('\n============================================================');
  console.log(` Passed: ${passed}   Failed: ${failed}`);
  if (failures.length) {
    console.log('\n Failures:');
    for (const f of failures) console.log(`   - ${f}`);
  }
  console.log('============================================================');
  process.exit(failed === 0 ? 0 : 1);
})();