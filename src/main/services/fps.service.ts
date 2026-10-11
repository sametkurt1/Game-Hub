import * as path from 'path';
import * as fs from 'fs';
import { BrowserWindow, screen, app } from 'electron';
import { FpsTelemetry, AppSettings } from '../../types/game';
import { FpsMeasurementEngine, FpsMeasurementSnapshot } from './fps';
import { PresentMonSource } from './fps/presentmon-source';

/** Neutral snapshot used before a game has been launched. */
const emptySnapshot: FpsMeasurementSnapshot = {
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

const IGNORED_PROCESSES = new Set([
  'explorer.exe', 'dwm.exe', 'searchhost.exe', 'searchui.exe',
  'shellexperiencehost.exe', 'startmenuexperiencehost.exe',
  'peopleexperiencehost.exe', 'taskhostw.exe', 'taskmgr.exe',
  'systemsettings.exe', 'lockapp.exe', 'textinputhost.exe',
  'applicationframehost.exe', 'sihost.exe', 'fontdrvhost.exe',
  'ctfmon.exe', 'widgets.exe', 'widgetboard.exe', 'smss.exe',
  'csrss.exe', 'winlogon.exe', 'lsass.exe', 'services.exe',
  'svchost.exe', 'screentoplayer.exe', 'wallpaperengine.exe',
  'python.exe', 'pythonw.exe', 'sysmon.exe', 'cmd.exe', 'conhost.exe',
  'powershell.exe', 'pwsh.exe', 'windowsterminal.exe', 'wt.exe',
  'obs64.exe', 'obs32.exe', 'nvcontainer.exe', 'nvidia app.exe',
  'nvidia overlay.exe', 'nvsdkhelper.exe', 'shadowplay.exe',
  'gamebar.exe', 'gameoverlayui.exe', 'gameoverlayrenderer.exe',
  'discord.exe', 'steam.exe', 'steamwebhelper.exe', 'epicgameslauncher.exe',
  'battle.net.exe', 'eabackgroundservice.exe', 'origin.exe',
  'galaxyclient.exe', 'upc.exe', 'chrome.exe', 'msedge.exe',
  'firefox.exe', 'brave.exe', 'opera.exe', 'opera_gx.exe',
  'electron.exe', 'game hub.exe', 'gamehub.exe'
]);

export class FpsService {
  private overlayWindow: BrowserWindow | null = null;

  /**
   * Single source of truth for FPS / Frame Time.
   *
   * The previous implementation ran a bespoke counter in this file (a
   * `frameCount++ / elapsed >= 1s` style FPS plus an independent frametime
   * average), which produced unstable numbers. It has been removed entirely.
   * All FPS and Frame Time values now come from the MangoHud-derived engine in
   * ./fps, which measures real ETW present events.
   */
  private engine: FpsMeasurementEngine | null = null;

  private targetGameName: string | null = null;
  private targetGameExe: string | null = null;
  private isPreview: boolean = false;
  private currentPosition: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' = 'top-left';
  private currentMode: 'full' | 'compact' = 'full';
  private topmostInterval: NodeJS.Timeout | null = null;
  private overlayUpdateTimer: NodeJS.Timeout | null = null;
  /** Last settings seen; drives which MangoHud metrics the HUD renders. */
  private currentSettings: AppSettings = {} as AppSettings;
  private lastActiveDisplayId: number | null = null;

  // Cached hardware statistics for combined OSD rendering
  private lastHwStats = {
    cpuUsage: 0,
    gpuUsage: null as number | null,
    gpuTemp: null as number | null,
    ramGb: 0,
    cpuPowerW: null as number | null,
  };

  constructor() {}

  private getActiveDisplay(): Electron.Display {
    try {
      const cursorPoint = screen.getCursorScreenPoint();
      const display = screen.getDisplayNearestPoint(cursorPoint);
      if (display) return display;
    } catch {}
    return screen.getPrimaryDisplay();
  }

  /**
   * Map the MangoHud metrics layer snapshot onto the app's telemetry shape.
   *
   * This is the only place that knows the engine's field names; the HUD and the
   * dashboard stay decoupled from the measurement implementation.
   */
  private static toTelemetry(snap: FpsMeasurementSnapshot, fallbackName: string | null): FpsTelemetry {
    const inactive: FpsTelemetry = {
      fps: null,
      frametimeMs: null,
      fps1PercentLow: null,
      fps01PercentLow: null,
      fpsAvg: null,
      frametimeLastMs: null,
      frametimeMinMs: null,
      frametimeMaxMs: null,
      frameCount: null,
      graphicsApi: snap.graphicsApi,
      appName: fallbackName,
      isActive: false,
    };
    if (!snap.isActive) return inactive;

    const round = (value: number): number | null =>
      Number.isFinite(value) && value > 0 ? Math.round(value) : null;

    return {
      fps: snap.fps > 0 ? Math.round(snap.fps) : null,
      // MangoHud prints frame time as 1000/fps with one decimal; keep that.
      frametimeMs: snap.fps > 0 ? Math.round((1000 / snap.fps) * 10) / 10 : null,
      fpsAvg: round(snap.metrics.find((m) => m.displayName === 'AVG')?.value ?? 0),
      fps1PercentLow: round(snap.metrics.find((m) => m.displayName === '1%')?.value ?? 0),
      fps01PercentLow: round(snap.metrics.find((m) => m.displayName === '0.1%')?.value ?? 0),
      frametimeLastMs: Math.round(snap.frametimeLastMs * 100) / 100,
      frametimeMinMs: Math.round(snap.frametimeMinMs * 100) / 100,
      frametimeMaxMs: Math.round(snap.frametimeMaxMs * 100) / 100,
      frameCount: snap.frameCount,
      graphicsApi: snap.graphicsApi,
      appName: snap.appName || fallbackName,
      isActive: true,
    };
  }

  /**
   * OSD preview values.
   *
   * This is a layout preview only: it shows the display's refresh rate so the
   * user can position the HUD before a game starts. It is clearly labelled as a
   * preview and never written into the measurement engine, so a previewed
   * number can never be mistaken for, or blended with, a measured one.
   */
  public getPreviewSnapshot(): FpsTelemetry {
    const activeDisplay = this.getActiveDisplay();
    const refreshHz =
      activeDisplay && activeDisplay.displayFrequency ? activeDisplay.displayFrequency : 240;
    const ft = Math.round((1000 / refreshHz) * 100) / 100;
    return {
      fps: refreshHz,
      frametimeMs: ft,
      fps1PercentLow: Math.round(refreshHz * 0.9),
      fps01PercentLow: Math.round(refreshHz * 0.82),
      fpsAvg: refreshHz,
      graphicsApi: 'DX12',
      appName: `Önizleme (${refreshHz}Hz Ekran)`,
      isActive: true,
    };
  }

  public getSnapshot(): FpsTelemetry {
    if (this.isPreview) {
      return this.getPreviewSnapshot();
    }

    if (!this.engine) {
      return FpsService.toTelemetry(emptySnapshot, this.targetGameName);
    }
    return FpsService.toTelemetry(this.engine.getSnapshot(), this.targetGameName);
  }

  public startForGame(gameName: string, exePath: string, settings: AppSettings) {
    this.targetGameName = gameName;
    this.targetGameExe = exePath ? path.basename(exePath).toLowerCase() : null;
    this.isPreview = false;
    this.currentPosition = settings.fpsOverlayPosition || 'top-left';
    this.currentMode = settings.fpsOverlayMode || 'full';
    this.currentSettings = { ...settings };

    const pmPath = PresentMonSource.resolvePresentMonPath(
      path.resolve(__dirname, '../../assets/bin/PresentMon_x64.exe'),
      path.join(process.resourcesPath || __dirname, 'assets/bin/PresentMon_x64.exe'),
      path.join(app.getAppPath(), 'assets/bin/PresentMon_x64.exe'),
      'C:\\Users\\Samet\\Documents\\Projeler\\System-Monitor\\sysmon\\sensors\\PresentMon_x64.exe'
    );

    // Tear down any previous engine before creating a new one so a relaunch
    // never leaves two PresentMon sessions or two statistics threads running.
    this.stopEngine();

    if (!pmPath) {
      console.warn('PresentMon executable not found - FPS measurement disabled');
      return;
    }

    // MangoHud `fps_metrics=AVG,0.01,0.001` -> AVG, 1% low, 0.1% low.
    this.engine = new FpsMeasurementEngine({
      presentMonPath: pmPath,
      targetAppName: gameName,
      targetExeName: this.targetGameExe ?? '',
      ignoredProcesses: IGNORED_PROCESSES,
      onError: (msg) => console.warn(`[FPS] ${msg}`),
    });
    this.engine.start();

    if (settings.showFpsOverlay) {
      this.createOverlayWindow();
      this.startOverlayUpdateLoop();
    }
  }

  private stopEngine() {
    if (this.engine) {
      this.engine.dispose();
      this.engine = null;
    }
  }

  public stop() {
    this.stopEngine();
    this.stopOverlayUpdateLoop();
    this.targetGameName = null;
    this.targetGameExe = null;
    this.isPreview = false;

    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      this.overlayWindow.close();
      this.overlayWindow = null;
    }

    if (this.topmostInterval) {
      clearInterval(this.topmostInterval);
      this.topmostInterval = null;
    }
  }

  public toggleOverlayPreview(
    show: boolean,
    position?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right',
    mode?: 'full' | 'compact'
  ) {
    if (position) this.currentPosition = position;
    if (mode) this.currentMode = mode;

    if (show) {
      this.isPreview = true;
      const display = this.getActiveDisplay();
      const hz = display.displayFrequency || 240;
      this.targetGameName = `OSD Önizleme (${hz}Hz)`;
      this.createOverlayWindow();
      this.startOverlayUpdateLoop();
    } else {
      this.isPreview = false;
      this.stopOverlayUpdateLoop();
      if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
        this.overlayWindow.close();
        this.overlayWindow = null;
      }
    }
  }

  public setPosition(position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right') {
    this.currentPosition = position;
    this.applyWindowPosition();
  }

  public setMode(mode: 'full' | 'compact') {
    this.currentMode = mode;
    this.applyWindowPosition();
    this.pushOverlayUpdate();
  }

  /**
   * Apply updated settings to a running session (metric visibility, position,
   * mode) without restarting measurement.
   */
  public applySettings(settings: AppSettings): void {
    this.currentSettings = { ...this.currentSettings, ...settings };
    if (settings.fpsOverlayPosition) this.currentPosition = settings.fpsOverlayPosition;
    if (settings.fpsOverlayMode) this.currentMode = settings.fpsOverlayMode;
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      this.applyWindowPosition();
      this.pushOverlayUpdate();
    }
  }

  /*
   * The previous PresentMon parser lived here (startPresentMon/stopPresentMon).
   * It was moved into ./fps/presentmon-source.ts together with the measurement
   * logic so that the frame source, the MangoHud metrics and the HUD stay
   * separated. PresentMon is now owned by FpsMeasurementEngine.
   *
   * Behaviour changes made there, and why:
   *   - '--v1_metrics' removed: the v2 header exposes SwapChainAddress and
   *     Runtime, which we need to keep per-swapchain/per-API accounting.
   *   - '--exclude_dropped' removed: MangoHud's Present hook fires on every
   *     Present call, including ones the compositor never displayed, so
   *     dropping them would bias both FPS and frame time.
   *   - frame duration is now derived from present timestamps
   *     (now - last_present_time), exactly like MangoHud, instead of from
   *     PresentMon's MsBetweenPresents column.
   */

  private startOverlayUpdateLoop() {
    this.stopOverlayUpdateLoop();
    // Smooth 250ms cadence (4 updates per second) matching MangoHud's responsive UI refresh rate
    this.overlayUpdateTimer = setInterval(() => {
      this.pushOverlayUpdate();
    }, 250);
  }

  private stopOverlayUpdateLoop() {
    if (this.overlayUpdateTimer) {
      clearInterval(this.overlayUpdateTimer);
      this.overlayUpdateTimer = null;
    }
  }

  private isDisplay2K(display: Electron.Display): boolean {
    const { bounds } = display;
    return Boolean(bounds.width >= 2560 || bounds.height >= 1440 || (display.scaleFactor !== undefined && display.scaleFactor >= 1.25));
  }

  private createOverlayWindow() {
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      this.overlayWindow.show();
      this.applyWindowPosition();
      return;
    }

    const activeDisplay = this.getActiveDisplay();
    const is2K = this.isDisplay2K(activeDisplay);
    const isCompact = this.currentMode === 'compact';
    const width = is2K ? (isCompact ? 390 : 530) : (isCompact ? 320 : 430);
    const height = is2K ? (isCompact ? 56 : 96) : (isCompact ? 46 : 76);

    this.overlayWindow = new BrowserWindow({
      width,
      height,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      focusable: false,
      skipTaskbar: true,
      resizable: false,
      show: false,
      backgroundColor: '#00000000',
      hasShadow: false,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: false,
      },
    });

    // Make window click-through so mouse events pass unobstructed into the running game
    this.overlayWindow.setIgnoreMouseEvents(true, { forward: true });
    this.overlayWindow.setAlwaysOnTop(true, 'screen-saver');

    // Load overlay HTML
    const html = this.getOverlayHtml();
    this.overlayWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);

    this.overlayWindow.once('ready-to-show', () => {
      this.applyWindowPosition();
      this.overlayWindow?.show();
      this.pushOverlayUpdate();
    });

    // Enforce topmost periodically for borderless and fullscreen games
    if (this.topmostInterval) clearInterval(this.topmostInterval);
    this.topmostInterval = setInterval(() => {
      if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
        this.overlayWindow.setAlwaysOnTop(true, 'screen-saver');
      }
    }, 1000);
  }

  private applyWindowPosition() {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return;

    // Detect which monitor is active (dual monitor support: 240Hz vs 144Hz, 2K resolution)
    const activeDisplay = this.getActiveDisplay();
    const is2K = this.isDisplay2K(activeDisplay);
    const { bounds } = activeDisplay;

    const isCompact = this.currentMode === 'compact';
    const width = is2K ? (isCompact ? 390 : 530) : (isCompact ? 320 : 430);
    const height = is2K ? (isCompact ? 56 : 96) : (isCompact ? 46 : 76);
    this.overlayWindow.setSize(width, height);

    const margin = 20;
    let x = bounds.x + margin;
    let y = bounds.y + margin;

    switch (this.currentPosition) {
      case 'top-right':
        x = bounds.x + bounds.width - width - margin;
        y = bounds.y + margin;
        break;
      case 'bottom-left':
        x = bounds.x + margin;
        y = bounds.y + bounds.height - height - margin;
        break;
      case 'bottom-right':
        x = bounds.x + bounds.width - width - margin;
        y = bounds.y + bounds.height - height - margin;
        break;
      case 'top-left':
      default:
        x = bounds.x + margin;
        y = bounds.y + margin;
        break;
    }

    this.overlayWindow.setPosition(x, y);
  }

  public updateHardwareStats(
    cpuUsage: number,
    gpuUsage: number | null,
    gpuTemp: number | null,
    ramGb: number,
    cpuPowerW?: number | null
  ) {
    this.lastHwStats = {
      cpuUsage,
      gpuUsage,
      gpuTemp,
      ramGb,
      cpuPowerW: cpuPowerW ?? null,
    };

    this.pushOverlayUpdate();
  }

  private pushOverlayUpdate() {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return;
    const activeDisplay = this.getActiveDisplay();
    if (this.lastActiveDisplayId !== activeDisplay.id) {
      this.lastActiveDisplayId = activeDisplay.id;
      this.applyWindowPosition();
    }
    const is2K = this.isDisplay2K(activeDisplay);
    const snap = this.getSnapshot();

    // Pre-format every string here (main process) so the HUD's per-update work is
    // a handful of innerText assignments and nothing else.
    const data = {
      fps: snap.fps !== null ? snap.fps : '--',
      frametime: snap.frametimeMs !== null ? `${snap.frametimeMs} ms` : '-- ms',
      low1: snap.fps1PercentLow !== null ? snap.fps1PercentLow : '--',
      low01: snap.fps01PercentLow !== null ? snap.fps01PercentLow : '--',
      avg: snap.fpsAvg !== null ? snap.fpsAvg : '--',
      ftRange:
        snap.frametimeMinMs !== null && snap.frametimeMaxMs !== null
          ? `${snap.frametimeMinMs}-${snap.frametimeMaxMs}`
          : '--',
      api: snap.graphicsApi || '',
      game: snap.appName || 'Game',
      cpu: `${Math.round(this.lastHwStats.cpuUsage)}%`,
      cpuPower: this.lastHwStats.cpuPowerW ? ` ${this.lastHwStats.cpuPowerW}W` : '',
      gpu: this.lastHwStats.gpuUsage !== null ? `${Math.round(this.lastHwStats.gpuUsage)}%` : '--',
      gpuTemp: this.lastHwStats.gpuTemp !== null ? `${Math.round(this.lastHwStats.gpuTemp)}°C` : '',
      ram: `${this.lastHwStats.ramGb.toFixed(1)} GB`,
      mode: this.currentMode,
      showFrametime: this.currentSettings.fpsOverlayShowFrametime !== false,
      showLow1: this.currentSettings.fpsOverlayShow1PercentLow !== false,
      showLow01: this.currentSettings.fpsOverlayShow01PercentLow !== false,
      showMinMax: this.currentSettings.fpsOverlayShowMinMax === true,
      is2K,
    };

    const script = `if (window.updateStats) { window.updateStats(${JSON.stringify(data)}); }`;
    this.overlayWindow.webContents.executeJavaScript(script).catch(() => {});
  }

  private getOverlayHtml(): string {
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; user-select: none; }
  html, body {
    background: transparent !important;
    width: 100%;
    height: 100%;
    overflow: hidden;
    pointer-events: none;
    -webkit-app-region: no-drag;
  }
  body {
    font-family: 'Consolas', 'Segoe UI', 'Trebuchet MS', 'Arial Black', sans-serif;
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
    text-rendering: geometricPrecision;
    padding: 3px 6px;
    transform: translateZ(0);
  }
  .hud-wrap {
    background: transparent !important;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .hud-line {
    display: flex;
    align-items: baseline;
    gap: 8px;
    white-space: nowrap;
    line-height: 1.15;
  }
  .hud-text {
    color: #ffffff !important;
    font-weight: 850;
    /* Razor-sharp 8-directional integer offset outline with 0 gaussian blur */
    text-shadow:
      -2px -2px 0 #000000,
       0   -2px 0 #000000,
       2px -2px 0 #000000,
      -2px  0   0 #000000,
       2px  0   0 #000000,
      -2px  2px 0 #000000,
       0    2px 0 #000000,
       2px  2px 0 #000000,
      -1px -1px 0 #000000,
       1px -1px 0 #000000,
      -1px  1px 0 #000000,
       1px  1px 0 #000000;
    letter-spacing: 0.5px;
  }
  .fps-main {
    font-size: 26px;
    font-variant-numeric: tabular-nums;
    font-weight: 900;
  }
  .fps-sub {
    font-size: 15px;
    font-variant-numeric: tabular-nums;
    opacity: 0.95;
  }
  .fps-low {
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    opacity: 0.92;
  }
  .api-badge {
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.5px;
    padding: 1px 5px;
    border-radius: 3px;
    background: rgba(0, 0, 0, 0.45);
    border: 1px solid rgba(255, 255, 255, 0.45);
    display: none;
    vertical-align: middle;
  }
  .hw-line {
    font-size: 13px;
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 2px;
  }
  .sep {
    opacity: 0.75;
  }

  /* 2K (1440p) High-DPI Sharp Scaling */
  body.res-2k .fps-main {
    font-size: 32px;
  }
  body.res-2k .fps-sub {
    font-size: 18px;
  }
  body.res-2k .fps-low {
    font-size: 16px;
  }
  body.res-2k .api-badge {
    font-size: 13px;
    padding: 2px 7px;
  }
  body.res-2k .hw-line {
    font-size: 15px;
    gap: 10px;
    margin-top: 4px;
  }
  body.res-2k .hud-text {
    text-shadow:
      -2.5px -2.5px 0 #000000,
       0     -2.5px 0 #000000,
       2.5px -2.5px 0 #000000,
      -2.5px  0     0 #000000,
       2.5px  0     0 #000000,
      -2.5px  2.5px 0 #000000,
       0      2.5px 0 #000000,
       2.5px  2.5px 0 #000000,
      -1.5px -1.5px 0 #000000,
       1.5px -1.5px 0 #000000,
      -1.5px  1.5px 0 #000000,
       1.5px  1.5px 0 #000000;
  }

  body.compact .hw-line {
    display: none !important;
  }
</style>
</head>
<body>
<div class="hud-wrap">
  <div class="hud-line">
    <span class="hud-text fps-main" id="fps-val">FPS --</span>
    <span class="hud-text fps-sub" id="frametime-val">-- ms</span>
    <span class="hud-text fps-low" id="low-val">(1% Low: --)</span>
    <span class="hud-text fps-low" id="low01-val"></span>
    <span class="hud-text fps-low" id="avg-val"></span>
    <span class="hud-text fps-low" id="ft-range-val"></span>
    <span class="hud-text api-badge" id="api-val"></span>
  </div>
  <div class="hud-line hw-line">
    <span class="hud-text" id="gpu-text">GPU: --%</span>
    <span class="hud-text sep">|</span>
    <span class="hud-text" id="cpu-text">CPU: --%</span>
    <span class="hud-text sep">|</span>
    <span class="hud-text" id="ram-text">RAM: -- GB</span>
  </div>
</div>
<script>
// Values arrive pre-formatted from the main process; this script only toggles
// visibility and assigns text, so a HUD update costs no formatting work.
var el = {};
function byId(id) {
  if (!el[id]) el[id] = document.getElementById(id);
  return el[id];
}
function setVisible(node, visible) {
  node.style.display = visible ? 'inline-block' : 'none';
}
window.updateStats = function(d) {
  if (d.mode === 'compact') {
    document.body.classList.add('compact');
  } else {
    document.body.classList.remove('compact');
  }
  if (d.is2K) {
    document.body.classList.add('res-2k');
  } else {
    document.body.classList.remove('res-2k');
  }

  byId('fps-val').innerText = 'FPS ' + d.fps;
  byId('frametime-val').innerText = d.frametime;

  var low1 = byId('low-val');
  low1.innerText = '(1% Low: ' + d.low1 + ')';
  setVisible(low1, d.showLow1 !== false);

  var low01 = byId('low01-val');
  low01.innerText = '(0.1% Low: ' + d.low01 + ')';
  setVisible(low01, d.showLow01 === true);

  var avg = byId('avg-val');
  avg.innerText = '(Avg: ' + d.avg + ')';
  setVisible(avg, d.showMinMax === true);

  var range = byId('ft-range-val');
  range.innerText = '[' + d.ftRange + ' ms]';
  setVisible(range, d.showMinMax === true);

  var apiElem = byId('api-val');
  if (d.api) {
    apiElem.innerText = d.api;
    apiElem.style.display = 'inline-block';
  } else {
    apiElem.style.display = 'none';
  }

  byId('gpu-text').innerText = 'GPU: ' + (d.gpu || '--') + (d.gpuTemp ? ' ' + d.gpuTemp : '');
  byId('cpu-text').innerText = 'CPU: ' + (d.cpu || '--') + (d.cpuPower ? d.cpuPower : '');
  byId('ram-text').innerText = 'RAM: ' + (d.ram || '--');
};
</script>
</body>
</html>`;
  }
}
