/**
 * Verification suite for the PresentMon CSV event source.
 *
 * Run with:  node scripts/test-presentmon-source.js
 *
 * PresentMon is the Windows stand-in for MangoHud's Present hook, so this suite
 * checks that the parser turns real PresentMon CSV output into correct present
 * events: correct column resolution, correct nanosecond timestamps, correct
 * swapchain grouping, correct process filtering, and no dropped-frame bias.
 */

'use strict';

const path = require('path');

const DIST = path.resolve(__dirname, '..', 'dist-electron', 'main', 'services', 'fps');
const { PresentMonSource } = require(path.join(DIST, 'presentmon-source.js'));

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

/**
 * Feed raw CSV text through a real PresentMonSource instance.
 * PresentMonSource only touches the filesystem in start()/stop(), so the parser
 * can be exercised directly through its private handlers.
 */
function parseCsv(csvText, opts = {}) {
  const events = [];
  const source = new PresentMonSource({
    presentMonPath: 'unused',
    targetAppName: opts.targetAppName || 'TestGame',
    targetExeName: opts.targetExeName || 'testgame.exe',
    ignoredProcesses: opts.ignoredProcesses || new Set(['explorer.exe', 'chrome.exe']),
    onPresent: (e) => events.push(e),
    onError: () => {},
  });

  // Drive the parser the same way the stdout stream does.
  // Real pipes always terminate records with a line break; the parser buffers a
  // trailing partial line on purpose so chunk boundaries are handled safely.
  source.ingest(Buffer.from(csvText.endsWith('\n') ? csvText : csvText + '\n', 'utf8'));
  return { events, source };
}

/** Realistic PresentMon v2 header. */
const V2_HEADER =
  'Application,ProcessID,SwapChainAddress,Runtime,SyncInterval,PresentFlags,AllowsTearing,' +
  'PresentMode,WasBatched,DwmNotified,Dropped,TimeInSeconds,msBetweenPresents,' +
  'msBetweenDisplayChange,msInPresentAPI,msUntilRenderComplete,msUntilDisplayed';

function v2Row({
  app = 'C:\\Games\\TestGame\\testgame.exe',
  procId = 1234,
  swapchain = '0x000001F4A0B30000',
  runtime = 'DX12',
  syncInterval = 1,
  dropped = 0,
  timeInSeconds = 1000.0,
  msBetweenPresents = 6.944444,
} = {}) {
  return [
    app,
    procId,
    swapchain,
    runtime,
    syncInterval,
    '0',
    '1',
    'Hardware: Independent Flip',
    '0',
    '1',
    dropped,
    timeInSeconds,
    msBetweenPresents,
    '6.9',
    '0.1',
    '5.0',
    '1.8',
  ].join(',');
}

console.log('============================================================');
console.log(' PresentMon event source - verification suite');
console.log('============================================================\n');

// ---------------------------------------------------------------------------
// 1. Column resolution
// ---------------------------------------------------------------------------
console.log('[1] CSV column resolution (header-driven, as MangoHud reads its swapchain data)');
{
  const cols = PresentMonSource.parseHeader(V2_HEADER);
  check('application column', cols.application === 0, `got ${cols.application}`);
  check('swapchain column', cols.swapChainAddress === 2, `got ${cols.swapChainAddress}`);
  check('runtime column', cols.runtime === 3, `got ${cols.runtime}`);
  check('syncInterval column', cols.syncInterval === 4, `got ${cols.syncInterval}`);
  check('timeInSeconds column', cols.timeInSeconds === 11, `got ${cols.timeInSeconds}`);
  check('msBetweenPresents column', cols.msBetweenPresents === 12, `got ${cols.msBetweenPresents}`);
  console.log(`  application=${cols.application} swapchain=${cols.swapChainAddress} runtime=${cols.runtime}`);
  console.log(`  timeInSeconds=${cols.timeInSeconds} msBetweenPresents=${cols.msBetweenPresents}`);

  // Older v1 layout must still resolve the columns we need.
  const v1 = PresentMonSource.parseHeader(
    'Application,ProcessID,SwapChainAddress,Runtime,Dropped,TimeInSeconds,' +
      'MsBetweenPresents,MsBetweenDisplayChange,MsInPresentAPI'
  );
  check('v1 application column', v1.application === 0, `got ${v1.application}`);
  check('v1 timeInSeconds column', v1.timeInSeconds === 5, `got ${v1.timeInSeconds}`);
  check('v1 msBetweenPresents column', v1.msBetweenPresents === 6, `got ${v1.msBetweenPresents}`);
  console.log(`  v1 layout resolves too: timeInSeconds=${v1.timeInSeconds}`);
}

// ---------------------------------------------------------------------------
// 2. Nanosecond timestamps -> frame durations
// ---------------------------------------------------------------------------
console.log('\n[2] Present timestamps become real frame durations');
{
  const csv = [
    V2_HEADER,
    v2Row({ timeInSeconds: 1000.0 }),
    v2Row({ timeInSeconds: 1000.006944444 }),
    v2Row({ timeInSeconds: 1000.013888888 }),
    v2Row({ timeInSeconds: 1000.020833332 }),
  ].join('\n');

  const { events } = parseCsv(csv);
  check('all rows emitted', events.length === 4, `got ${events.length}`);

  // MangoHud: frametime_ns = now - last_present_time
  const d0 = 0; // first frame is the sentinel baseline
  const d1 = Number(events[2].presentTimeNs - events[1].presentTimeNs) / 1e6;
  const d2 = Number(events[3].presentTimeNs - events[2].presentTimeNs) / 1e6;
  check(
    '144 FPS frame duration',
    Math.abs(d1 - 1000 / 144) < 0.01,
    `expected ~${(1000 / 144).toFixed(4)} ms, got ${d1.toFixed(6)} ms`
  );
  check(
    'second frame duration consistent',
    Math.abs(d2 - d1) < 0.01,
    `first ${d1.toFixed(6)} ms vs second ${d2.toFixed(6)} ms`
  );
  console.log(`  row spacing: ${d1.toFixed(6)} ms, ${d2.toFixed(6)} ms (144 FPS => ${(1000 / 144).toFixed(4)} ms)`);
}

// ---------------------------------------------------------------------------
// 3. Sub-millisecond precision survives (the old system lost this)
// ---------------------------------------------------------------------------
console.log('\n[3] Nanosecond precision at very high FPS');
{
  // 1000 FPS => 1ms spacing. QPC-derived nanosecond differences must be exact.
  const rows = [V2_HEADER];
  let t = 2000.0;
  for (let i = 0; i < 50; i++) {
    rows.push(v2Row({ timeInSeconds: t, msBetweenPresents: 1 }));
    t += 0.001;
  }
  const { events } = parseCsv(rows.join('\n'));
  const d = Number(events[10].presentTimeNs - events[9].presentTimeNs) / 1e6;
  check('1000 FPS spacing', Math.abs(d - 1) < 0.001, `expected 1.000000 ms, got ${d.toFixed(6)} ms`);
  console.log(`  1000 FPS spacing measured as ${d.toFixed(6)} ms (no rounding to the 16.6ms grid)`);
}

// ---------------------------------------------------------------------------
// 4. Process filtering
// ---------------------------------------------------------------------------
console.log('\n[4] Process filtering (desktop noise must not pollute FPS)');
{
  const csv = [
    V2_HEADER,
    v2Row({ app: 'C:\\Games\\TestGame\\testgame.exe' }),
    v2Row({ app: 'C:\\Windows\\explorer.exe' }),
    v2Row({ app: 'C:\\Program Files\\Google\\Chrome\\chrome.exe' }),
    v2Row({ app: 'C:\\Games\\Other\\othergame.exe' }),
    v2Row({ app: 'C:\\Games\\TestGame\\testgame.exe', timeInSeconds: 1000.0069 }),
  ].join('\n');

  const { events } = parseCsv(csv);
  check('only the target game is kept', events.length === 2, `got ${events.length}`);
  check(
    'all events belong to the target',
    events.every((e) => e.appName.toLowerCase().endsWith('testgame.exe')),
    JSON.stringify(events.map((e) => e.appName))
  );
  console.log(`  5 rows in -> ${events.length} events out (explorer + chrome + othergame dropped)`);

  // A second running game must never be able to take over the measurement.
  const { events: mixed } = parseCsv(
    [
      V2_HEADER,
      v2Row({ app: 'C:\\Games\\A\\a.exe' }),
      v2Row({ app: 'C:\\Games\\B\\b.exe' }),
      v2Row({ app: 'C:\\Games\\B\\b.exe', timeInSeconds: 1000.01 }),
      v2Row({ app: 'C:\\Games\\A\\a.exe', timeInSeconds: 1000.02 }),
    ].join('\n'),
    { targetExeName: 'a.exe' }
  );
  check(
    'only the targeted exe is measured',
    mixed.length === 2 && mixed.every((e) => e.appName.toLowerCase().endsWith('a.exe')),
    JSON.stringify(mixed.map((e) => e.appName))
  );
  console.log(`  second game excluded: ${mixed.length} events, all from a.exe`);

  // The target must win even if it is also listed as ignored.
  const { events: forced } = parseCsv(
    [V2_HEADER, v2Row({ app: 'C:\\x\\testgame.exe' })].join('\n'),
    { ignoredProcesses: new Set(['testgame.exe']) }
  );
  check('explicit target overrides the ignore list', forced.length === 1, `got ${forced.length}`);
  console.log(`  target wins over the ignore list: ${forced.length} event`);

  // Smart matching: child shipping executables (Unreal/Unity/DirectX) match their launcher
  const { events: shippingMatch } = parseCsv(
    [
      V2_HEADER,
      v2Row({ app: 'C:\\Games\\Palworld\\Palworld-Win64-Shipping.exe' }),
      v2Row({ app: 'C:\\Games\\Cyberpunk\\Cyberpunk2077_d3d12.exe', timeInSeconds: 1000.01 }),
    ].join('\n'),
    { targetExeName: 'palworld.exe' }
  );
  check('shipping child executable matches target launcher', shippingMatch.length === 1, `got ${shippingMatch.length}`);
  console.log(`  shipping executable matched: ${shippingMatch[0]?.appName}`);
}

// ---------------------------------------------------------------------------
// 5. Dropped frames are NOT filtered (MangoHud counts every Present)
// ---------------------------------------------------------------------------
console.log('\n[5] Dropped frames are counted, like MangoHud\'s Present hook');
{
  const csv = [
    V2_HEADER,
    v2Row({ dropped: 0, timeInSeconds: 1000.0 }),
    v2Row({ dropped: 1, timeInSeconds: 1000.0069 }),
    v2Row({ dropped: 0, timeInSeconds: 1000.0139 }),
  ].join('\n');
  const { events } = parseCsv(csv);
  check('dropped frame still emitted', events.length === 3, `got ${events.length}`);
  console.log(`  3 rows in -> ${events.length} events (a dropped present is still a Present call)`);
}

// ---------------------------------------------------------------------------
// 6. Swapchain separation (a game with several swapchains must not be averaged)
// ---------------------------------------------------------------------------
console.log('\n[6] Swapchain identity is preserved per present');
{
  const csv = [
    V2_HEADER,
    v2Row({ swapchain: '0xAAA', timeInSeconds: 1000.0 }),
    v2Row({ swapchain: '0xBBB', timeInSeconds: 1000.0 }),
    v2Row({ swapchain: '0xAAA', timeInSeconds: 1000.0069 }),
  ].join('\n');
  const { events } = parseCsv(csv);
  check('swapchain addresses captured', events[0].swapchain === '0xAAA' && events[1].swapchain === '0xBBB',
    JSON.stringify(events.map((e) => e.swapchain)));
  console.log(`  swapchains: ${[...new Set(events.map((e) => e.swapchain))].join(', ')}`);
}

// ---------------------------------------------------------------------------
// 7. API + vsync metadata
// ---------------------------------------------------------------------------
console.log('\n[7] Graphics API and sync interval are reported, never inferred');
{
  const csv = [
    V2_HEADER,
    v2Row({ runtime: 'DX12', syncInterval: 1 }),
    v2Row({ runtime: 'DX12', syncInterval: 1, timeInSeconds: 1000.0069 }),
  ].join('\n');
  const { events } = parseCsv(csv);
  check('runtime captured', events[0].runtime === 'DX12', `got ${events[0].runtime}`);
  check('syncInterval captured', events[0].syncInterval === 1, `got ${events[0].syncInterval}`);
  console.log(`  runtime=${events[0].runtime} syncInterval=${events[0].syncInterval}`);
}

// ---------------------------------------------------------------------------
// 8. Chunked stdout (real pipes split mid-line) and monotonicity
// ---------------------------------------------------------------------------
console.log('\n[8] Chunk boundaries and monotonic timestamps');
{
  const events = [];
  const source = new PresentMonSource({
    presentMonPath: 'unused',
    targetAppName: 'TestGame',
    targetExeName: 'testgame.exe',
    ignoredProcesses: new Set(),
    onPresent: (e) => events.push(e),
    onError: () => {},
  });

  const rows = [V2_HEADER];
  let t = 3000.0;
  for (let i = 0; i < 20; i++) {
    rows.push(v2Row({ timeInSeconds: t }));
    t += 0.0069;
  }
  const full = rows.join('\n');

  // Deliver the exact same payload one byte at a time, including the final
  // newline so the last record is not left sitting in the partial-line buffer.
  const fullWithNewline = full + '\n';
  for (let i = 0; i < fullWithNewline.length; i++) {
    source.ingest(Buffer.from(fullWithNewline[i], 'utf8'));
  }
  check('byte-by-byte delivery yields all rows', events.length === 20, `got ${events.length}`);

  let monotonic = true;
  for (let i = 1; i < events.length; i++) {
    if (events[i].presentTimeNs <= events[i - 1].presentTimeNs) monotonic = false;
  }
  check('timestamps strictly increasing', monotonic);
  console.log(`  ${events.length} rows recovered from byte-wise delivery, monotonic=${monotonic}`);

  // Out-of-order / duplicate ETW delivery must still yield positive durations.
  const ev2 = [];
  const src2 = new PresentMonSource({
    presentMonPath: 'unused',
    targetAppName: 'TestGame',
    targetExeName: 'testgame.exe',
    ignoredProcesses: new Set(),
    onPresent: (e) => ev2.push(e),
    onError: () => {},
  });
  src2.ingest(
    Buffer.from(
      [
        V2_HEADER,
        v2Row({ timeInSeconds: 4000.0 }),
        v2Row({ timeInSeconds: 4000.0069 }),
        v2Row({ timeInSeconds: 4000.0069 }), // duplicate timestamp
        v2Row({ timeInSeconds: 3999.9 }), // out of order
      ].join('\n') + '\n',
      'utf8'
    )
  );
  let allPositive = true;
  for (let i = 1; i < ev2.length; i++) {
    if (ev2[i].presentTimeNs - ev2[i - 1].presentTimeNs <= 0n) allPositive = false;
  }
  check('duplicate/out-of-order rows still increase', allPositive);
  console.log(`  duplicate + out-of-order rows clamped forward: ${ev2.length} events, all positive`);
}

// ---------------------------------------------------------------------------
// 9. Garbage tolerance
// ---------------------------------------------------------------------------
console.log('\n[9] Malformed input tolerance');
{
  const { events } = parseCsv(
    [V2_HEADER, '', v2Row({ timeInSeconds: 5000.0 }), 'garbage,row,without,numbers', v2Row({ timeInSeconds: 5000.0069 })].join('\n')
  );
  check('valid rows still parsed', events.length === 2, `got ${events.length}`);
  console.log(`  blank line + junk row skipped, ${events.length} valid events kept`);

  // Rows with unusable absolute timestamps are skipped outright. They must NOT
  // silently fall back to reconstructing an instant from MsBetweenPresents, which
  // would fabricate frame times out of a malformed row.
  const { events: bad } = parseCsv(
    [V2_HEADER, v2Row({ timeInSeconds: 0 }), v2Row({ timeInSeconds: -5 }), v2Row({ timeInSeconds: 5000.0 })].join('\n')
  );
  check('invalid timestamps skipped, not reconstructed', bad.length === 1, `got ${bad.length}`);
  console.log(`  zero/negative timestamps skipped, ${bad.length} valid event kept`);

  // With no absolute column at all, the delta fallback must still work.
  const NO_TS_HEADER =
    'Application,ProcessID,SwapChainAddress,Runtime,Dropped,msBetweenPresents';
  const noTsEvents = [];
  const noTsSource = new PresentMonSource({
    presentMonPath: 'unused',
    targetAppName: 'TestGame',
    targetExeName: 'testgame.exe',
    ignoredProcesses: new Set(),
    onPresent: (e) => noTsEvents.push(e),
    onError: () => {},
  });
  noTsSource.ingest(
    Buffer.from(
      [
        NO_TS_HEADER,
        'testgame.exe,1,0xAAA,DX12,0,6.944444',
        'testgame.exe,1,0xAAA,DX12,0,6.944444',
        'testgame.exe,1,0xAAA,DX12,0,6.944444',
      ].join('\n') + '\n',
      'utf8'
    )
  );
  check('delta fallback used when no absolute column', noTsEvents.length === 3, `got ${noTsEvents.length}`);
  const fbDelta =
    (Number(noTsEvents[2].presentTimeNs - noTsEvents[1].presentTimeNs) / 1e6);
  check(
    'fallback delta is 144 FPS',
    Math.abs(fbDelta - 1000 / 144) < 0.01,
    `got ${fbDelta.toFixed(6)} ms`
  );
  console.log(`  no-timestamp build still measured: ${fbDelta.toFixed(6)} ms per frame`);
}

// ---------------------------------------------------------------------------
// 10. Throughput sanity (overhead check, section 20)
// ---------------------------------------------------------------------------
console.log('\n[10] Parser throughput');
{
  const rows = [V2_HEADER];
  let t = 6000.0;
  for (let i = 0; i < 20000; i++) {
    rows.push(v2Row({ timeInSeconds: t }));
    t += 0.001;
  }
  const payload = Buffer.from(rows.join('\n') + '\n', 'utf8');

  let count = 0;
  const source = new PresentMonSource({
    presentMonPath: 'unused',
    targetAppName: 'TestGame',
    targetExeName: 'testgame.exe',
    ignoredProcesses: new Set(),
    onPresent: () => {
      count++;
    },
    onError: () => {},
  });

  const start = process.hrtime.bigint();
  source.ingest(payload);
  const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;

  check('all rows parsed', count === 20000, `got ${count}`);
  // 20000 presents is far more than any real frame rate; it must still be fast.
  check('parsing is fast', elapsedMs < 250, `${elapsedMs.toFixed(1)} ms for 20000 rows`);
  const perFrameUs = (elapsedMs * 1000) / 20000;
  console.log(`  20000 rows in ${elapsedMs.toFixed(1)} ms (${perFrameUs.toFixed(2)} us per present)`);
  console.log(`  at 500 FPS that is ${((perFrameUs * 500) / 1000).toFixed(3)}% of one core`);
}

console.log('\n============================================================');
console.log(` Passed: ${passed}   Failed: ${failed}`);
if (failures.length) {
  console.log('\n Failures:');
  for (const f of failures) console.log(`   - ${f}`);
}
console.log('============================================================');
process.exit(failed === 0 ? 0 : 1);