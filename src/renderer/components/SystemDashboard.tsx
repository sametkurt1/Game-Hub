import React, { useState, useEffect, useRef } from 'react';
import {
  Zap,
  HardDrive,
  RefreshCw,
  CheckCircle2,
  Cpu,
  Monitor,
} from 'lucide-react';
import { SystemMetrics } from '../../types/game';

interface SystemDashboardProps {
  onNotify?: (msg: string) => void;
}

const defaultMetrics: SystemMetrics = {
  timestamp: Date.now(),
  cpu: {
    model: 'İşlemci Yükleniyor...',
    physicalCores: 0,
    logicalCores: 0,
    usagePercent: 0,
    perCorePercent: [],
    baseSpeedMhz: 0,
  },
  gpu: null,
  memory: {
    totalBytes: 0,
    usedBytes: 0,
    availableBytes: 0,
    usagePercent: 0,
  },
  disks: [],
};

const formatCpuName = (name?: string) => {
  if (!name) return 'İşlemci';
  return (
    name
      .replace(/\s*(?:8|12|16|24|32|64)-Core Processor/gi, '')
      .replace(/\s*Processor/gi, '')
      .replace(/\(R\)|\(TM\)/gi, '')
      .trim() || 'İşlemci'
  );
};

const formatGpuName = (name?: string) => {
  if (!name) return 'GPU';
  return (
    name
      .replace(/\s*Graphics/gi, '')
      .trim() || 'GPU'
  );
};

const getGpuBadgeLabel = (name?: string) => {
  if (!name) return 'GPU';
  const lower = name.toLowerCase();
  if (lower.includes('nvidia') || lower.includes('geforce') || lower.includes('rtx') || lower.includes('gtx')) {
    return 'GPU (NVIDIA)';
  }
  if (lower.includes('amd') || lower.includes('radeon')) {
    return 'GPU (AMD)';
  }
  if (lower.includes('intel')) {
    return 'GPU (INTEL)';
  }
  return 'GPU';
};

// Circular Ring Gauge Component
const CircularGauge: React.FC<{
  percent: number;
  strokeColor?: string;
  size?: number;
}> = ({ percent, strokeColor = '#38bdf8', size = 100 }) => {
  const radius = 38;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.round(Math.min(100, Math.max(0, percent || 0)));
  const strokeDashoffset = circumference - (clamped / 100) * circumference;

  return (
    <div className="relative flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
      <svg className="w-full h-full -rotate-90 transform" viewBox="0 0 96 96">
        <circle
          cx="48"
          cy="48"
          r={radius}
          fill="none"
          stroke="#172033"
          strokeWidth="6"
        />
        <circle
          cx="48"
          cy="48"
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={strokeDashoffset}
          className="transition-all duration-500 ease-out"
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none select-none">
        <span className="text-2xl font-black text-white font-mono tracking-tight drop-shadow-md">
          {clamped}<span className="text-base font-normal text-slate-300 ml-0.5">%</span>
        </span>
      </div>
    </div>
  );
};

// Smooth Bottom Wave Sparkline
const SparklineWave: React.FC<{
  history: number[];
  color?: string;
  height?: number;
}> = ({ history, color = '#38bdf8', height = 24 }) => {
  const points = history.length >= 2 ? history : [0, 0];
  const max = Math.max(100, ...points);
  const min = 0;
  const range = max - min || 1;
  const width = 280;

  const coords = points.map((val, idx) => {
    const x = (idx / (points.length - 1 || 1)) * width;
    const y = height - ((val - min) / range) * (height - 6) - 3;
    return `${x},${y}`;
  });

  const lastPoint = coords[coords.length - 1]?.split(',');
  const pathD = coords.reduce((acc, curr, idx) => {
    return idx === 0 ? `M ${curr}` : `${acc} L ${curr}`;
  }, '');

  return (
    <div className="w-full h-7 bg-slate-950/70 rounded-lg px-2 border border-slate-800/60 flex items-center overflow-hidden relative">
      <svg className="w-full h-full overflow-visible" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
        <path
          d={pathD}
          fill="none"
          stroke={color}
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="transition-all duration-300 ease-linear"
        />
        {lastPoint && lastPoint.length === 2 && (
          <circle
            cx={lastPoint[0]}
            cy={lastPoint[1]}
            r="2.8"
            fill={color}
            className="animate-pulse"
          />
        )}
      </svg>
    </div>
  );
};

export const SystemDashboard: React.FC<SystemDashboardProps> = ({ onNotify }) => {
  const [metrics, setMetrics] = useState<SystemMetrics>(defaultMetrics);
  const [isCleaningRam, setIsCleaningRam] = useState(false);
  const [cleanMessage, setCleanMessage] = useState<string | null>(null);

  const [cpuHistory, setCpuHistory] = useState<number[]>([]);
  const [gpuHistory, setGpuHistory] = useState<number[]>([]);
  const [memHistory, setMemHistory] = useState<number[]>([]);
  const cleanTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const historyLength = 16;

  useEffect(() => {
    let mounted = true;

    // Subscribe to telemetry updates on mount
    window.gameHub?.subscribeTelemetry?.();

    if (window.gameHub?.getSystemMetrics) {
      window.gameHub
        .getSystemMetrics()
        .then((data) => {
          if (mounted && data) {
            setMetrics(data);
          }
        })
        .catch(() => {});
    }

    let unsubscribe: (() => void) | undefined;
    if (window.gameHub?.onSystemMetricsUpdate) {
      try {
        unsubscribe = window.gameHub.onSystemMetricsUpdate((data) => {
          if (mounted && data) {
            setMetrics(data);
            setCpuHistory((prev) => [...prev.slice(-historyLength), data.cpu?.usagePercent || 0]);
            setGpuHistory((prev) => [...prev.slice(-historyLength), data.gpu?.usagePercent || 0]);
            setMemHistory((prev) => [...prev.slice(-historyLength), data.memory?.usagePercent || 0]);
          }
        });
      } catch (err) {
        console.warn('Telemetry update listener error:', err);
      }
    }

    return () => {
      mounted = false;
      if (cleanTimerRef.current) {
        clearTimeout(cleanTimerRef.current);
        cleanTimerRef.current = null;
      }
      // Unsubscribe when leaving dashboard
      window.gameHub?.unsubscribeTelemetry?.();
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, []);

  const handleCleanRam = async () => {
    if (isCleaningRam) return;
    setIsCleaningRam(true);
    setCleanMessage(null);
    try {
      if (window.gameHub?.cleanRamComplete) {
        const res = await window.gameHub.cleanRamComplete();
        setCleanMessage(res.message);
        if (onNotify) onNotify(res.message);
        const updated = await window.gameHub.getSystemMetrics?.();
        if (updated) setMetrics(updated);
      } else {
        setCleanMessage('RAM temizleme servisi hazır değil.');
      }
    } catch {
      setCleanMessage('RAM temizleme sırasında bir sorun oluştu.');
    } finally {
      setIsCleaningRam(false);
      if (cleanTimerRef.current) clearTimeout(cleanTimerRef.current);
      cleanTimerRef.current = setTimeout(() => setCleanMessage(null), 5000);
    }
  };

  const cpu = metrics?.cpu || defaultMetrics.cpu;
  const gpu = metrics?.gpu;
  const mem = metrics?.memory || defaultMetrics.memory;
  const disks = metrics?.disks || [];

  const totalRamGb = mem.totalBytes ? Math.round(mem.totalBytes / (1024 * 1024 * 1024)) : 0;
  const usedRamGb = mem.usedBytes ? (mem.usedBytes / (1024 * 1024 * 1024)).toFixed(1) : '--';
  const availRamGb = mem.availableBytes ? (mem.availableBytes / (1024 * 1024 * 1024)).toFixed(1) : '--';

  const vramPct =
    gpu && gpu.memoryTotalMb && gpu.memoryUsedMb
      ? Math.round((gpu.memoryUsedMb / gpu.memoryTotalMb) * 100)
      : 0;
  const vramUsedGb = gpu?.memoryUsedMb ? (gpu.memoryUsedMb / 1024).toFixed(1) : '--';
  const vramTotalGb = gpu?.memoryTotalMb ? (gpu.memoryTotalMb / 1024).toFixed(1) : '--';

  return (
    <div className="w-full px-6 py-6 space-y-6 max-w-7xl mx-auto pb-16">
      {/* Top Banner & Quick Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-5 rounded-2xl bg-gradient-to-r from-slate-900 via-slate-900/95 to-slate-950 border border-slate-800/80 shadow-xl">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
              <Zap className="w-5 h-5 text-cyan-400" />
            </div>
            <h2 className="text-xl font-bold text-white tracking-wide">
              Sistem Monitörü &amp; Donanım Telemetrisi
            </h2>
          </div>
          <p className="text-xs text-slate-400 max-w-2xl">
            Gerçek zamanlı işlemci, ekran kartı ve bellek kullanımı. Tek tıkla RAM optimizasyonu.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={handleCleanRam}
            disabled={isCleaningRam}
            className={`flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl text-white transition-all duration-200 active:scale-95 cursor-pointer shadow-lg ${
              isCleaningRam
                ? 'bg-emerald-600/60 cursor-not-allowed'
                : 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 shadow-emerald-600/20 hover:shadow-emerald-600/35'
            }`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isCleaningRam ? 'animate-spin' : ''}`} />
            <span>{isCleaningRam ? 'RAM Temizleniyor...' : "RAM'i Temizle ⚡"}</span>
          </button>
        </div>
      </div>

      {/* Notification Toast */}
      {cleanMessage && (
        <div className="flex items-center gap-2.5 p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-medium">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{cleanMessage}</span>
        </div>
      )}

      {/* 3 Core System Cards: CPU, GPU (NVIDIA), MEMORY */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* CARD 1: CPU */}
        <div className="bg-[#0b0f17] border border-slate-800/90 rounded-2xl p-4 sm:p-5 flex flex-col justify-between space-y-4 shadow-xl hover:border-slate-700 transition-all overflow-hidden">
          <div className="flex items-center justify-between">
            <span className="px-2.5 py-0.5 rounded-md text-xs font-black tracking-wider uppercase text-[#38bdf8] bg-sky-950/40 border border-sky-500/20 flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5" />
              <span>CPU</span>
            </span>
            <span className="px-2 py-0.5 rounded text-[11px] font-semibold text-slate-400 bg-slate-900 border border-slate-800 font-mono">
              {cpu.physicalCores ? `${cpu.physicalCores}C / ${cpu.logicalCores}T` : '--'}
            </span>
          </div>

          <div className="flex items-center gap-3 py-1 min-w-0">
            <CircularGauge percent={cpu.usagePercent} strokeColor="#38bdf8" />

            <div className="flex-1 min-w-0 space-y-1.5 text-xs">
              <div
                className="font-bold text-white text-[13px] truncate tracking-wide mb-1"
                title={cpu.model}
              >
                {formatCpuName(cpu.model)}
              </div>

              <div className="flex justify-between items-center text-slate-400 gap-1.5">
                <span className="truncate pr-1">Frekans</span>
                <span className="font-bold text-white font-mono shrink-0 whitespace-nowrap">
                  {cpu.baseSpeedMhz ? `${(cpu.baseSpeedMhz / 1000).toFixed(2)} GHz` : '--'}
                </span>
              </div>

              <div className="flex justify-between items-center text-slate-400 gap-1.5">
                <span className="truncate pr-1">Çekirdekler</span>
                <span className="font-bold text-white font-mono shrink-0 whitespace-nowrap">
                  {cpu.physicalCores || '--'} Fiziksel
                </span>
              </div>

              <div className="flex justify-between items-center text-slate-400 gap-1.5">
                <span className="truncate pr-1">İş Parçacıkları</span>
                <span className="font-bold text-white font-mono shrink-0 whitespace-nowrap">
                  {cpu.logicalCores || '--'} Mantıksal
                </span>
              </div>
            </div>
          </div>

          <SparklineWave history={cpuHistory} color="#38bdf8" />
        </div>

        {/* CARD 2: GPU (NVIDIA) */}
        <div className="bg-[#0b0f17] border border-slate-800/90 rounded-2xl p-4 sm:p-5 flex flex-col justify-between space-y-4 shadow-xl hover:border-slate-700 transition-all overflow-hidden">
          <div className="flex items-center justify-between">
            <span className="px-2.5 py-0.5 rounded-md text-xs font-black tracking-wider uppercase text-[#c084fc] bg-purple-950/40 border border-purple-500/20 flex items-center gap-1.5">
              <Monitor className="w-3.5 h-3.5" />
              <span>{getGpuBadgeLabel(gpu?.name)}</span>
            </span>
            <span className="px-2 py-0.5 rounded text-[11px] font-semibold text-slate-400 bg-slate-900 border border-slate-800 font-mono">
              {gpu?.driverVersion ? `v${gpu.driverVersion}` : '--'}
            </span>
          </div>

          {gpu ? (
            <div className="flex items-center gap-3 py-1 min-w-0">
              <CircularGauge percent={gpu.usagePercent} strokeColor="#c084fc" />

              <div className="flex-1 min-w-0 space-y-1.5 text-xs">
                <div
                  className="font-bold text-white text-[13px] truncate tracking-wide mb-1"
                  title={gpu.name}
                >
                  {formatGpuName(gpu.name)}
                </div>

                <div className="flex justify-between items-center text-slate-400 gap-1.5">
                  <span className="truncate">Sıcaklık</span>
                  <span className="font-bold text-white font-mono shrink-0 whitespace-nowrap">
                    {gpu.tempC ? `${gpu.tempC} °C` : '--'}
                  </span>
                </div>

                <div className="flex justify-between items-center text-slate-400 gap-1.5">
                  <span className="truncate">Güç</span>
                  <span className="font-bold text-white font-mono shrink-0 whitespace-nowrap">
                    {gpu.powerW ? `${gpu.powerW} W` : '--'}
                  </span>
                </div>

                <div className="flex justify-between items-center text-slate-400 gap-1.5">
                  <span className="truncate">Saat Hızı</span>
                  <span className="font-bold text-white font-mono shrink-0 whitespace-nowrap">
                    {gpu.coreClockMhz ? `${gpu.coreClockMhz} MHz` : '--'}
                  </span>
                </div>

                <div className="flex justify-between items-center text-slate-400 gap-1.5">
                  <span className="truncate">Bellek Hızı</span>
                  <span className="font-bold text-white font-mono shrink-0 whitespace-nowrap">
                    {gpu.memClockMhz ? `${gpu.memClockMhz} MHz` : '--'}
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="py-8 text-center text-xs text-slate-500">
              NVIDIA GPU veya nvidia-smi bulunamadı.
            </div>
          )}

          <SparklineWave history={gpuHistory} color="#c084fc" />
        </div>

        {/* CARD 3: MEMORY */}
        <div className="bg-[#0b0f17] border border-slate-800/90 rounded-2xl p-4 sm:p-5 flex flex-col justify-between space-y-4 shadow-xl hover:border-slate-700 transition-all overflow-hidden">
          <div className="flex items-center justify-between">
            <span className="px-2.5 py-0.5 rounded-md text-xs font-black tracking-wider uppercase text-[#34d399] bg-emerald-950/40 border border-emerald-500/20">
              BELLEK
            </span>
            <span className="px-2 py-0.5 rounded text-[11px] font-semibold text-slate-400 bg-slate-900 border border-slate-800 font-mono">
              {totalRamGb} GB Toplam
            </span>
          </div>

          <div className="space-y-3 py-1 text-xs">
            {/* RAM Bar */}
            <div className="flex items-center gap-3">
              <span className="w-10 text-slate-400 font-semibold">RAM</span>
              <div className="flex-1 h-2 bg-slate-900 rounded-full overflow-hidden border border-slate-800">
                <div
                  className="h-full bg-gradient-to-r from-sky-500 to-cyan-400 rounded-full transition-all duration-500"
                  style={{ width: `${Math.min(100, Math.max(3, mem.usagePercent))}%` }}
                />
              </div>
              <span className="w-10 text-right font-bold text-white font-mono shrink-0">{Math.round(mem.usagePercent || 0)}%</span>
            </div>

            {/* VRAM Bar */}
            {gpu && (
              <div className="flex items-center gap-3">
                <span className="w-10 text-slate-400 font-semibold">VRAM</span>
                <div className="flex-1 h-2 bg-slate-900 rounded-full overflow-hidden border border-slate-800">
                  <div
                    className="h-full bg-gradient-to-r from-purple-500 to-pink-500 rounded-full transition-all duration-500"
                    style={{ width: `${Math.min(100, Math.max(2, vramPct))}%` }}
                  />
                </div>
                <span className="w-10 text-right font-bold text-white font-mono shrink-0">{vramPct}%</span>
              </div>
            )}

            {/* Stats Rows */}
            <div className="pt-1 space-y-1.5">
              <div className="flex justify-between items-center text-slate-400 gap-1.5">
                <span>Kullanılan RAM</span>
                <span className="font-bold text-white font-mono shrink-0 whitespace-nowrap">{usedRamGb} GB</span>
              </div>
              <div className="flex justify-between items-center text-slate-400 gap-1.5">
                <span>Kullanılabilir RAM</span>
                <span className="font-bold text-white font-mono shrink-0 whitespace-nowrap">{availRamGb} GB</span>
              </div>
              {gpu && (
                <div className="flex justify-between items-center text-slate-400 gap-1.5">
                  <span>Kullanılan VRAM</span>
                  <span className="font-bold text-white font-mono shrink-0 whitespace-nowrap">{vramUsedGb} / {vramTotalGb} GB</span>
                </div>
              )}
            </div>
          </div>

          <SparklineWave history={memHistory} color="#34d399" />
        </div>
      </div>

      {/* Disks & Storage Section */}
      <div className="space-y-3 pt-2">
        <h3 className="text-sm font-bold text-slate-300 uppercase tracking-wider flex items-center gap-2">
          <HardDrive className="w-4 h-4 text-slate-400" />
          <span>Sürücüler &amp; Depolama</span>
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {disks.length > 0 ? (
            disks.map((d) => (
              <div
                key={d.drive}
                className="p-4 rounded-xl bg-[#0b0f17] border border-slate-800/90 space-y-2.5 shadow-md"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-center font-bold text-sm text-cyan-400 font-mono">
                      {d.drive}
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-slate-200">
                        {d.drive.startsWith('C') ? 'Sistem Sürücüsü' : 'Depolama Sürücüsü'}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono">
                        {Number(d.freeGb).toFixed(1)} GB boş / {Number(d.totalGb).toFixed(1)} GB
                      </div>
                    </div>
                  </div>
                  <span className="text-sm font-bold text-slate-300 font-mono">{Math.round(d.usagePercent || 0)}%</span>
                </div>

                <div className="w-full bg-slate-900 h-2 rounded-full overflow-hidden border border-slate-800/60">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      d.usagePercent > 90 ? 'bg-rose-500' : d.usagePercent > 75 ? 'bg-amber-400' : 'bg-cyan-500'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(3, d.usagePercent || 0))}%` }}
                  />
                </div>
              </div>
            ))
          ) : (
            <div className="col-span-full p-4 rounded-xl bg-slate-900/40 border border-slate-800 text-xs text-slate-400">
              Sürücü bilgileri taranıyor...
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
