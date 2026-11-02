import * as os from 'os';
import { exec, execFile } from 'child_process';
import { BrowserWindow } from 'electron';
import {
  SystemMetrics,
  CpuTelemetry,
  GpuTelemetry,
  MemoryTelemetry,
  DiskTelemetry,
} from '../../types/game';
import { logger } from '../logger';

interface CpuTimes {
  idle: number;
  total: number;
}

export class TelemetryService {
  private prevCpuTimes: CpuTimes[] = [];
  private prevOverallCpuTime: CpuTimes = { idle: 0, total: 0 };
  private pollTimer: NodeJS.Timeout | null = null;
  private subscribers = new Set<string>();
  private getMainWindow: () => BrowserWindow | null;

  // Cached CPU specs
  private cpuModel: string = '';
  private logicalCores: number = 0;
  private physicalCores: number = 0;
  private baseSpeedMhz: number = 0;

  // Cached Disks
  private cachedDisks: DiskTelemetry[] = [];
  private lastDiskFetch: number = 0;
  private diskFetchInProgress = false;

  // Cached NVIDIA GPU
  private hasNvidiaGpu: boolean | null = null;
  private lastGpuTelemetry: GpuTelemetry | null = null;
  private lastGpuFetch: number = 0;
  private gpuFetchInProgress = false;

  constructor(getMainWindow: () => BrowserWindow | null) {
    this.getMainWindow = getMainWindow;
    this.initCpuBaseline();
    this.detectHardware();
  }

  private initCpuBaseline() {
    const cpus = os.cpus();
    this.logicalCores = cpus.length;
    this.cpuModel = cpus[0]?.model || 'Processor';
    this.baseSpeedMhz = cpus[0]?.speed || 0;
    this.physicalCores = Math.max(1, Math.floor(this.logicalCores / 2));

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

  private detectHardware() {
    if (process.platform !== 'win32') {
      this.hasNvidiaGpu = false;
      return;
    }

    // Check physical cores via CimInstance
    exec(
      'powershell.exe -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Processor | Select-Object -ExpandProperty NumberOfCores"',
      { windowsHide: true },
      (err, stdout) => {
        if (!err && stdout) {
          const parsed = parseInt(stdout.trim(), 10);
          if (!isNaN(parsed) && parsed > 0) {
            this.physicalCores = parsed;
          }
        }
      }
    );

    // Probe nvidia-smi
    execFile('where.exe', ['nvidia-smi'], { windowsHide: true }, (err) => {
      if (err) {
        this.hasNvidiaGpu = false;
        logger.info('NVIDIA GPU or nvidia-smi not detected on this system.');
      } else {
        this.hasNvidiaGpu = true;
        logger.info('NVIDIA GPU detected and available via nvidia-smi.');
      }
    });
  }

  private async fetchDisks(): Promise<DiskTelemetry[]> {
    const now = Date.now();
    // Cache disks for 30 seconds
    if (this.cachedDisks.length > 0 && now - this.lastDiskFetch < 30000) {
      return this.cachedDisks;
    }

    if (this.diskFetchInProgress || process.platform !== 'win32') {
      return this.cachedDisks;
    }

    this.diskFetchInProgress = true;

    return new Promise((resolve) => {
      exec(
        'powershell.exe -NoProfile -NonInteractive -Command "Get-CimInstance Win32_LogicalDisk -Filter \\"DriveType=3\\" | Select-Object DeviceID, Size, FreeSpace | ConvertTo-Json"',
        { windowsHide: true },
        (err, stdout) => {
          this.diskFetchInProgress = false;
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
              .filter((item: Record<string, unknown>) => item && item.DeviceID && item.Size)
              .map((item: Record<string, unknown>) => {
                const totalBytes = Number(item.Size);
                const freeBytes = Number(item.FreeSpace || 0);
                const usedBytes = Math.max(0, totalBytes - freeBytes);

                const totalGb = Math.round((totalBytes / (1024 * 1024 * 1024)) * 10) / 10;
                const freeGb = Math.round((freeBytes / (1024 * 1024 * 1024)) * 10) / 10;
                const usedGb = Math.round((usedBytes / (1024 * 1024 * 1024)) * 10) / 10;
                const usagePercent = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 100) : 0;

                return {
                  drive: String(item.DeviceID),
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
    if (this.hasNvidiaGpu === false) {
      return null;
    }

    const now = Date.now();
    // Cache GPU telemetry for 1000ms
    if (this.lastGpuTelemetry && now - this.lastGpuFetch < 1000) {
      return this.lastGpuTelemetry;
    }

    if (this.gpuFetchInProgress) {
      return this.lastGpuTelemetry;
    }

    this.gpuFetchInProgress = true;

    return new Promise((resolve) => {
      execFile(
        'nvidia-smi',
        [
          '--query-gpu=utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,clocks.current.graphics,clocks.current.memory,driver_version,name',
          '--format=csv,noheader,nounits',
        ],
        { windowsHide: true },
        (err, stdout) => {
          this.gpuFetchInProgress = false;
          if (err || !stdout) {
            if (this.hasNvidiaGpu === null) {
              this.hasNvidiaGpu = false;
            }
            resolve(this.lastGpuTelemetry);
            return;
          }

          try {
            this.hasNvidiaGpu = true;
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
              const name = parts[8] || 'NVIDIA GeForce GPU';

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
          } catch {
            // ignore parse error
          }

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
    const { overallPercent, perCorePercent } = this.sampleCpu();
    const gpu = await this.fetchGpu();
    const disks = await this.fetchDisks();

    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = Math.max(0, totalMem - freeMem);
    const usagePercent = totalMem > 0 ? Math.round((usedMem / totalMem) * 100) : 0;

    const memory: MemoryTelemetry = {
      totalBytes: totalMem,
      usedBytes: usedMem,
      availableBytes: freeMem,
      usagePercent,
    };

    const cpu: CpuTelemetry = {
      model: this.cpuModel,
      physicalCores: this.physicalCores,
      logicalCores: this.logicalCores,
      usagePercent: overallPercent,
      perCorePercent,
      baseSpeedMhz: this.baseSpeedMhz,
    };

    return {
      timestamp: Date.now(),
      cpu,
      gpu,
      memory,
      disks,
    };
  }

  public subscribe(subscriberId: string) {
    this.subscribers.add(subscriberId);
    this.ensurePolling();
  }

  public unsubscribe(subscriberId: string) {
    this.subscribers.delete(subscriberId);
    if (this.subscribers.size === 0) {
      this.stopPolling();
    }
  }

  private ensurePolling() {
    if (this.pollTimer || this.subscribers.size === 0) return;

    this.pollTimer = setInterval(async () => {
      const win = this.getMainWindow();
      if (!win || win.isDestroyed() || !win.isVisible()) {
        return;
      }

      try {
        const metrics = await this.getMetrics();
        if (win && !win.isDestroyed() && win.isVisible()) {
          win.webContents.send('system:metrics-updated', metrics);
        }
      } catch (err) {
        logger.warn('Telemetry polling error:', err);
      }
    }, 1500);
  }

  public stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  public destroy() {
    this.subscribers.clear();
    this.stopPolling();
  }
}
