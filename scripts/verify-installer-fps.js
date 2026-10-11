/**
 * app.asar içerik denetleyicisi.
 *
 * electron-builder'ın paketlediği app.asar dosyasını açmadan okur ve içinde
 * gerçekten hangi FPS sisteminin bulunduğunu doğrular:
 *   - yeni MangoHud katmanı (src/main/services/fps/*) paketlenmiş mi?
 *   - eski kendi yazdığımız FPS sistemi (mangohud-fps.js) tamamen silinmiş mi?
 *   - worker thread dosyası ayrı bir dosya olarak gelmiş mi? (asar içinde
 *     worker_threads tarafından runtime'da require edilebilmesi için şart)
 *
 * Kullanım: node scripts/verify-installer-fps.js
 */

'use strict';

const fs = require('fs');
const path = require('path');

const ASAR = path.resolve(__dirname, '..', 'release', 'win-unpacked', 'resources', 'app.asar');

if (!fs.existsSync(ASAR)) {
  console.error(`app.asar bulunamadi: ${ASAR}`);
  process.exit(1);
}

/**
 * asar başlığını çöz.
 *
 * Chromium Pickle formatı (asar v1):
 *   [0..4)   uint32  4                       (boyut alanının kendi boyutu)
 *   [4..8)   uint32  pickle toplam boyutu
 *   [8..12)  uint32  payload boyutu
 *   [12..16) uint32  JSON dize uzunluğu
 *   [16..)   utf-8  JSON dize
 */
function readAsarHeader(fd) {
  const prefix = Buffer.alloc(16);
  fs.readSync(fd, prefix, 0, 16, 0);
  const jsonLength = prefix.readUInt32LE(12);

  const headerBuf = Buffer.alloc(jsonLength);
  fs.readSync(fd, headerBuf, 0, jsonLength, 16);
  return JSON.parse(headerBuf.toString('utf8'));
}

/** JSON dizin ağacından tüm dosya yollarını topla. */
function collectFiles(node, prefix, out) {
  if (!node || !node.files) return out;
  for (const [name, child] of Object.entries(node.files)) {
    const full = prefix ? `${prefix}/${name}` : name;
    if (child.files) {
      collectFiles(child, full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

const fd = fs.openSync(ASAR, 'r');
let header;
try {
  header = readAsarHeader(fd);
} finally {
  fs.closeSync(fd);
}

const files = collectFiles(header, '', []);
const has = (p) => files.includes(p);

console.log('============================================================');
console.log(' Installer FPS sistemi denetimi');
console.log('============================================================');
console.log(` app.asar   : ${ASAR}`);
console.log(` boyut      : ${(fs.statSync(ASAR).size / 1024 / 1024).toFixed(1)} MB`);
console.log(` dosya sayisi: ${files.length}`);
console.log('');

console.log('[1] MangoHud FPS katmani paketlenmis mi?');
const REQUIRED = [
  'dist-electron/main/services/fps/index.js',
  'dist-electron/main/services/fps/swapchain-stats.js',
  'dist-electron/main/services/fps/fps-metrics.js',
  'dist-electron/main/services/fps/fps-metrics.worker.js',
  'dist-electron/main/services/fps/fps-metrics.types.js',
  'dist-electron/main/services/fps/monotonic-clock.js',
  'dist-electron/main/services/fps/presentmon-source.js',
];
let missing = 0;
for (const p of REQUIRED) {
  const ok = has(p);
  if (!ok) missing++;
  console.log(`   ${ok ? 'VAR' : 'YOK '}  ${p}`);
}
console.log('');

console.log('[2] Eski kendi FPS sistemimiz kaldirilmis mi?');
const LEGACY = ['dist-electron/main/services/mangohud-fps.js', 'dist-electron/main/services/mangohud-fps.ts'];
let legacyPresent = 0;
for (const p of LEGACY) {
  const ok = has(p);
  if (ok) legacyPresent++;
  console.log(`   ${ok ? 'VAR  <-- HATA!' : 'YOK '}  ${p}`);
}
console.log('');

console.log('[3] Lisans/attribution paketlenmis mi?');
const licenseFiles = files.filter((f) => /LICENSES\//i.test(f));
for (const f of licenseFiles) console.log(`   VAR  ${f}`);
if (!licenseFiles.length) console.log('   (LICENSES paketlenmemis)');
console.log('');

console.log('[4] Frame kaynagi (PresentMon) paketlenmis mi?');
console.log(`   ${has('assets/bin/PresentMon_x64.exe') ? 'VAR' : 'YOK '}  assets/bin/PresentMon_x64.exe`);
console.log('');

const ok = missing === 0 && legacyPresent === 0;
console.log('============================================================');
if (ok) {
  console.log(' SONUCE: Installer yeni MangoHud FPS sistemini tasiyor, eski sistem yok.');
} else {
  console.log(` SONUCE: HATA - eksik:${missing} eski-kalan:${legacyPresent}`);
}
console.log('============================================================');
process.exit(ok ? 0 : 1);