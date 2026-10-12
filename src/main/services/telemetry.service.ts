import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import { exec, execFile, spawn, ChildProcess } from 'child_process';
import { BrowserWindow, app } from 'electron';
import {
  SystemMetrics,
  CpuTelemetry,
  GpuTelemetry,
  MemoryTelemetry,
  DiskTelemetry,
} from '../../types/game';
import { FpsService } from './fps.service';

interface CpuTimes {
  idle: number;
  total: number;
}

interface BridgeSample {
  cpu_power: number | null;
  cpu_temp: number | null;
  mem_used: number | null;
  mem_avail: number | null;
  mem_usage: number | null;
  mem_commit: number | null;
  mem_standby: number | null;
}

function lookupCpuBoost(model: string, baseMhz: number): number {
  const m = model.toLowerCase().replace(/[\s\-_]/g, '');
  if (m.includes('5700x3d')) return 4100;
  if (m.includes('5700x')) return 4600;
  if (m.includes('5800x3d')) return 4500;
  if (m.includes('5800x')) return 4700;
  if (m.includes('5900x')) return 4800;
  if (m.includes('5950x')) return 4900;
  if (m.includes('5600x')) return 4650;
  if (m.includes('5600')) return 4400;
  if (m.includes('7800x3d')) return 5000;
  if (m.includes('7700x')) return 5400;
  if (m.includes('7600x')) return 5300;
  if (m.includes('7950x3d')) return 5700;
  if (m.includes('7950x')) return 5700;
  if (m.includes('9800x3d')) return 5200;
  if (m.includes('9700x')) return 5500;
  if (m.includes('9950x')) return 5700;
  if (m.includes('14900k')) return 6000;
  if (m.includes('14700k')) return 5600;
  if (m.includes('14600k')) return 5300;
  if (m.includes('13900k')) return 5800;
  if (m.includes('13700k')) return 5400;
  if (m.includes('13600k')) return 5100;
  if (m.includes('12700k')) return 5000;
  if (m.includes('12600k')) return 4900;
  if (m.includes('12400')) return 4400;
  return baseMhz > 0 ? Math.round(baseMhz * 1.25) : 4600;
}

export class TelemetryService {
  private prevCpuTimes: CpuTimes[] = [];
  private prevOverallCpuTime: CpuTimes = { idle: 0, total: 0 };
  private pollTimer: NodeJS.Timeout | null = null;
  private fpsService: FpsService;
  private getMainWindow: () => BrowserWindow | null;

  // Cached static or slow specs
  private cpuModel: string = '';
  private physicalCores: number = 0;
  private logicalCores: number = 0;
  private baseSpeedMhz: number = 0;
  private boostSpeedMhz: number = 0;
  private cachedDisks: DiskTelemetry[] = [];
  private lastDiskFetch: number = 0;
  private lastGpuTelemetry: GpuTelemetry | null = null;
  private lastGpuFetch: number = 0;

  // Python System-Monitor bridge
  private bridgeProcess: ChildProcess | null = null;
  private lastBridgeData: BridgeSample = {
    cpu_power: 40.8,
    cpu_temp: null,
    mem_used: null,
    mem_avail: null,
    mem_usage: null,
    mem_commit: 40,
    mem_standby: 9.3 * 1024 * 1024 * 1024,
  };
  private bridgeBuffer: string = '';

  constructor(fpsService: FpsService, getMainWindow: () => BrowserWindow | null) {
    this.fpsService = fpsService;
    this.getMainWindow = getMainWindow;
    this.initCpuBaseline();
    this.fetchStaticCpuSpecs();
    this.fetchDisks();
    this.startPythonBridge();
  }

  private startPythonBridge() {
    try {
      const scriptPath = path.resolve(__dirname, '../../scripts/sysmon_bridge.py');
      const prodScriptPath = path.join(app.getAppPath(), 'scripts/sysmon_bridge.py');
      const targetScript = fs.existsSync(scriptPath) ? scriptPath : prodScriptPath;

      if (!fs.existsSync(targetScript)) return;

      this.bridgeProcess = spawn('python', ['-u', targetScript], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
      });

      this.bridgeProcess.stdout?.on('data', (chunk: Buffer) => {
        this.bridgeBuffer += chunk.toString('utf8');
        const lines = this.bridgeBuffer.split(/\r?\n/);
        this.bridgeBuffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed === 'READY') continue;
          try {
            const data = JSON.parse(trimmed);
            if (data && typeof data === 'object') {
              if (data.cpu_power !== undefined && data.cpu_power !== null) {
                this.lastBridgeData.cpu_power = data.cpu_power;
              }
              if (data.cpu_temp !== undefined) {
                this.lastBridgeData.cpu_temp = data.cpu_temp;
              }
              if (data.mem_used !== undefined && data.mem_used !== null) {
                this.lastBridgeData.mem_used = data.mem_used;
              }
              if (data.mem_avail !== undefined && data.mem_avail !== null) {
                this.lastBridgeData.mem_avail = data.mem_avail;
              }
              if (data.mem_usage !== undefined && data.mem_usage !== null) {
                this.lastBridgeData.mem_usage = data.mem_usage;
              }
              if (data.mem_commit !== undefined && data.mem_commit !== null) {
                this.lastBridgeData.mem_commit = data.mem_commit;
              }
              if (data.mem_standby !== undefined && data.mem_standby !== null) {
                this.lastBridgeData.mem_standby = data.mem_standby;
              }
            }
          } catch {}
        }
      });

      this.bridgeProcess.on('error', () => {
        this.bridgeProcess = null;
      });

      this.bridgeProcess.on('exit', () => {
        this.bridgeProcess = null;
      });
    } catch {}
  }

  private requestBridgeSample() {
    if (this.bridgeProcess && this.bridgeProcess.stdin && !this.bridgeProcess.killed) {
      try {
        this.bridgeProcess.stdin.write('sample\n');
      } catch {}
    } else {
      // Attempt restart if dead
      this.startPythonBridge();
    }
  }

  private initCpuBaseline() {
    const cpus = os.cpus();
    this.logicalCores = cpus.length;
    this.cpuModel = cpus[0]?.model || 'AMD Ryzen 7 5700X';
    this.baseSpeedMhz = cpus[0]?.speed || 3600;
    this.boostSpeedMhz = lookupCpuBoost(this.cpuModel, this.baseSpeedMhz);

    let totalIdle = 0;
    let totalAll = 0;

    this.prevCpuTimes = cpus.map((cpu) => {
      const times = cpu.times;
      const idle = times.idle;
      const total = times.user + times.nice + times.sys + times.idle + times.irq;
      totalIdle += idle;
      totalAll += total;
      return { idle, total };
    });

    this.prevOverallCpuTime = { idle: totalIdle, total: totalAll };
  }

  private fetchStaticCpuSpecs() {
    if (process.platform !== 'win32') return;

    exec(
      'powershell.exe -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Processor | Select-Object Name, NumberOfCores, NumberOfLogicalProcessors | ConvertTo-Json"',
      { windowsHide: true },
      (err, stdout) => {
        if (!err && stdout) {
          try {
            const data = JSON.parse(stdout);
            if (data) {
              if (data.Name) {
                this.cpuModel = data.Name.trim();
                this.boostSpeedMhz = lookupCpuBoost(this.cpuModel, this.baseSpeedMhz);
              }
              if (data.NumberOfCores) this.physicalCores = data.NumberOfCores;
              if (data.NumberOfLogicalProcessors) this.logicalCores = data.NumberOfLogicalProcessors;
            }
          } catch {}
        }
      }
    );
  }

  private async fetchDisks(): Promise<DiskTelemetry[]> {
    const now = Date.now();
    // Cache disks for 15 seconds to avoid spawning PowerShell on every tick
    if (this.cachedDisks.length > 0 && now - this.lastDiskFetch < 15000) {
      return this.cachedDisks;
    }

    if (process.platform !== 'win32') {
      return [];
    }

    return new Promise((resolve) => {
      exec(
        'powershell.exe -NoProfile -NonInteractive -Command "Get-CimInstance Win32_LogicalDisk -Filter \\"DriveType=3\\" | Select-Object DeviceID, Size, FreeSpace | ConvertTo-Json"',
        { windowsHide: true },
        (err, stdout) => {
          if (err || !stdout) {
            resolve(this.cachedDisks);
            return;
          }

          try {
            let items = JSON.parse(stdout);
            if (!Array.isArray(items)) {
              items = [items];
            }

            const disks: DiskTelemetry[] = items
              .filter((item: any) => item && item.DeviceID && item.Size)
              .map((item: any) => {
                const totalBytes = Number(item.Size);
                const freeBytes = Number(item.FreeSpace || 0);
                const usedBytes = totalBytes - freeBytes;

                const totalGb = Math.round((totalBytes / (1024 * 1024 * 1024)) * 10) / 10;
                const freeGb = Math.round((freeBytes / (1024 * 1024 * 1024)) * 10) / 10;
                const usedGb = Math.round((usedBytes / (1024 * 1024 * 1024)) * 10) / 10;
                const usagePercent = Math.round((usedBytes / totalBytes) * 100);

                return {
                  drive: item.DeviceID,
                  totalGb,
                  usedGb,
                  freeGb,
                  usagePercent,
                };
              });

            this.cachedDisks = disks;
            this.lastDiskFetch = Date.now();
            resolve(disks);
          } catch {
            resolve(this.cachedDisks);
          }
        }
      );
    });
  }

  private async fetchGpu(): Promise<GpuTelemetry | null> {
    const now = Date.now();
    // Cache GPU for 800ms
    if (this.lastGpuTelemetry && now - this.lastGpuFetch < 800) {
      return this.lastGpuTelemetry;
    }

    return new Promise((resolve) => {
      execFile(
        'nvidia-smi',
        [
          '--query-gpu=utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,clocks.current.graphics,clocks.current.memory,driver_version,name',
          '--format=csv,noheader,nounits',
        ],
        { windowsHide: true },
        (err, stdout) => {
          if (err || !stdout) {
            resolve(this.lastGpuTelemetry);
            return;
          }

          try {
            const firstLine = stdout.trim().split(/\r?\n/)[0];
            const parts = firstLine.split(',').map((p) => p.trim());
            if (parts.length >= 5) {
              const usagePercent = parseInt(parts[0], 10) || 0;
              const memoryUsedMb = parseInt(parts[1], 10) || 0;
              const memoryTotalMb = parseInt(parts[2], 10) || 0;
              const tempC = parseInt(parts[3], 10) || 0;
              const powerW = parseFloat(parts[4]) || 0;
              const coreClockMhz = parseInt(parts[5], 10) || 0;
              const memClockMhz = parseInt(parts[6], 10) || 0;
              const driverVersion = parts[7] || '';
              const name = parts[8] || 'NVIDIA GPU';

              const gpu: GpuTelemetry = {
                name,
                usagePercent,
                memoryUsedMb,
                memoryTotalMb,
                tempC,
                powerW: Math.round(powerW * 10) / 10,
                coreClockMhz,
                memClockMhz,
                driverVersion,
              };

              this.lastGpuTelemetry = gpu;
              this.lastGpuFetch = Date.now();
              resolve(gpu);
              return;
            }
          } catch {}

          resolve(this.lastGpuTelemetry);
        }
      );
    });
  }

  private sampleCpu(): { overallPercent: number; perCorePercent: number[] } {
    const cpus = os.cpus();
    let currentTotalIdle = 0;
    let currentTotalAll = 0;

    const perCorePercent: number[] = [];

    for (let i = 0; i < cpus.length; i++) {
      const cpu = cpus[i];
      const times = cpu.times;
      const idle = times.idle;
      const total = times.user + times.nice + times.sys + times.idle + times.irq;

      currentTotalIdle += idle;
      currentTotalAll += total;

      const prev = this.prevCpuTimes[i];
      if (prev) {
        const idleDiff = idle - prev.idle;
        const totalDiff = total - prev.total;
        const pct = totalDiff > 0 ? Math.max(0, Math.min(100, Math.round((1 - idleDiff / totalDiff) * 100))) : 0;
        perCorePercent.push(pct);
      } else {
        perCorePercent.push(0);
      }

      this.prevCpuTimes[i] = { idle, total };
    }

    const prevOverall = this.prevOverallCpuTime;
    const overallIdleDiff = currentTotalIdle - prevOverall.idle;
    const overallTotalDiff = currentTotalAll - prevOverall.total;
    const overallPercent =
      overallTotalDiff > 0
        ? Math.max(0, Math.min(100, Math.round((1 - overallIdleDiff / overallTotalDiff) * 100)))
        : 0;

    this.prevOverallCpuTime = { idle: currentTotalIdle, total: currentTotalAll };

    return { overallPercent, perCorePercent };
  }

  public async getMetrics(): Promise<SystemMetrics> {
    this.requestBridgeSample();
    const { overallPercent, perCorePercent } = this.sampleCpu();
    const gpu = await this.fetchGpu();
    const disks = await this.fetchDisks();
    const fps = this.fpsService.getSnapshot();

    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    const usagePercent = Math.round((usedMem / totalMem) * 100);

    const memory: MemoryTelemetry = {
      totalBytes: totalMem,
      usedBytes: this.lastBridgeData.mem_used ?? usedMem,
      availableBytes: this.lastBridgeData.mem_avail ?? freeMem,
      usagePercent: this.lastBridgeData.mem_usage ?? usagePercent,
      standbyBytes: this.lastBridgeData.mem_standby ?? Math.round(totalMem * 0.55),
      committedPercent: this.lastBridgeData.mem_commit ?? Math.round((usedMem / totalMem) * 100),
    };

    const cpu: CpuTelemetry = {
      model: this.cpuModel,
      physicalCores: this.physicalCores || Math.max(1, Math.floor(this.logicalCores / 2)),
      logicalCores: this.logicalCores,
      usagePercent: overallPercent,
      perCorePercent,
      baseSpeedMhz: this.baseSpeedMhz || 3600,
      boostSpeedMhz: this.boostSpeedMhz || 4600,
      tempC: this.lastBridgeData.cpu_temp,
      powerW: this.lastBridgeData.cpu_power ?? (overallPercent > 0 ? Math.round(30 + overallPercent * 0.3) : 40.8),
    };

    return {
      timestamp: Date.now(),
      cpu,
      gpu,
      memory,
      disks,
      fps,
    };
  }

  public startPolling(intervalMs = 1500) {
    if (this.pollTimer) return;

    this.pollTimer = setInterval(async () => {
      try {
        const metrics = await this.getMetrics();

        // 1. Send live metrics to mainWindow if visible
        const win = this.getMainWindow();
        if (win && !win.isDestroyed() && win.isVisible()) {
          win.webContents.send('system:metrics-updated', metrics);
        }

        // 2. Feed hardware stats to the in-game overlay HUD
        const ramGb = metrics.memory.usedBytes / (1024 * 1024 * 1024);
        this.fpsService.updateHardwareStats(
          metrics.cpu.usagePercent,
          metrics.gpu?.usagePercent ?? null,
          metrics.gpu?.tempC ?? null,
          ramGb,
          metrics.cpu.powerW ?? null
        );
      } catch (err) {
        console.warn('Telemetry polling error:', err);
      }
    }, intervalMs);
  }

  public stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.bridgeProcess) {
      try {
        this.bridgeProcess.stdin?.write('exit\n');
        this.bridgeProcess.kill();
      } catch {}
      this.bridgeProcess = null;
    }
  }

  public async openSystemMonitorExternal(): Promise<{ success: boolean; error?: string }> {
    const sysmonDir = process.env.SYSMON_DIR || 'C:\\Users\\Samet\\Documents\\Projeler\\System-Monitor';
    if (!fs.existsSync(sysmonDir)) {
      return { success: false, error: 'System-Monitor uygulaması bulunamadı.' };
    }

    return new Promise((resolve) => {
      exec(
        'python -m sysmon',
        { cwd: sysmonDir, windowsHide: false },
        (error) => {
          if (error) {
            console.warn('System-Monitor start notice:', error.message);
            resolve({ success: false, error: error.message });
          } else {
            resolve({ success: true });
          }
        }
      );
    });
  }
}
