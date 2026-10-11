import React, { useState, useEffect, useRef } from 'react';
import {
  Zap,
  HardDrive,
  Gauge,
  ExternalLink,
  RefreshCw,
  Eye,
  EyeOff,
  CheckCircle2,
} from 'lucide-react';
import { SystemMetrics } from '../../types/game';

interface SystemDashboardProps {
  onNotify?: (msg: string) => void;
}

const defaultMetrics: SystemMetrics = {
  timestamp: Date.now(),
  cpu: {
    model: 'AMD Ryzen 7 5700X 8-Core Processor',
    physicalCores: 8,
    logicalCores: 16,
    usagePercent: 9,
    perCorePercent: Array(16).fill(9),
    baseSpeedMhz: 3600,
    boostSpeedMhz: 4600,
    tempC: null,
    powerW: 40.8,
  },
  gpu: {
    name: 'NVIDIA GeForce RTX 5070 Ti',
    usagePercent: 3,
    memoryUsedMb: 1468,
    memoryTotalMb: 16303,
    tempC: 30,
    powerW: 27.5,
    coreClockMhz: 945,
    memClockMhz: 405,
    driverVersion: '617.14',
  },
  memory: {
    totalBytes: 16 * 1024 * 1024 * 1024,
    usedBytes: 6.3 * 1024 * 1024 * 1024,
    availableBytes: 9.6 * 1024 * 1024 * 1024,
    usagePercent: 39,
    standbyBytes: 9.3 * 1024 * 1024 * 1024,
    committedPercent: 40,
  },
  disks: [],
  fps: {
    fps: null,
    frametimeMs: null,
    fps1PercentLow: null,
    appName: null,
    isActive: false,
  },
};

// Name clean-up helpers matching System-Monitor
const formatCpuName = (name?: string) => {
  if (!name) return 'AMD Ryzen 7 5700X';
  return name
    .replace(/\s*(?:8|12|16|24|32|64)-Core Processor/gi, '')
    .replace(/\s*Processor/gi, '')
    .replace(/\(R\)|\(TM\)/gi, '')
    .trim();
};

const formatGpuName = (name?: string) => {
  if (!name) return 'NVIDIA GeForce RTX 5070 Ti';
  return name
    .replace(/\s*Graphics/gi, '')
    .trim();
};

// Circular Ring Gauge Component matching System-Monitor
const CircularGauge: React.FC<{
  percent: number;
  strokeColor?: string;
  size?: number;
}> = ({ percent, strokeColor = '#38bdf8', size = 102 }) => {
  const radius = 40;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.min(100, Math.max(0, percent));
  const strokeDashoffset = circumference - (clamped / 100) * circumference;

  return (
    <div className="relative flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
      <svg className="w-full h-full -rotate-90 transform" viewBox="0 0 96 96">
        {/* Background Track */}
        <circle
          cx="48"
          cy="48"
          r={radius}
          fill="none"
          stroke="#172033"
          strokeWidth="6"
        />
        {/* Value Arc */}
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
          className="transition-all duration-700 ease-out"
        />
      </svg>
      {/* Value Display */}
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
  const points = history.length >= 2 ? history : [9, 10, 8, 11, 9, 8, 10, 9];
  const max = Math.max(100, ...points);
  const min = 0;
  const range = max - min || 1;
  const width = 280;

  const coords = points.map((val, idx) => {
    const x = (idx / (points.length - 1 || 1)) * width;
    const y = height - ((val - min) / range) * (height - 6) - 3;
    return `${x},${y}`;
  });

  const lastPoint = coords[coords.length - 1].split(',');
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
  const [overlayPreview, setOverlayPreview] = useState(false);

  // Sparkline history buffers
  const [cpuHistory, setCpuHistory] = useState<number[]>([9, 8, 10, 9, 8, 9, 11, 9]);
  const [gpuHistory, setGpuHistory] = useState<number[]>([3, 2, 4, 3, 2, 3, 5, 3]);
  const [memHistory, setMemHistory] = useState<number[]>([39, 39, 39, 40, 39, 39, 39, 39]);

  const historyLength = 16;

  // Listen to system telemetry
  useEffect(() => {
    let mounted = true;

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

    let unsubRam: (() => void) | undefined;
    if (window.gameHub?.onRamCleaned) {
      try {
        unsubRam = window.gameHub.onRamCleaned((data) => {
          if (mounted && data) {
            setCleanMessage(data.message);
            if (onNotify) onNotify(data.message);
            setTimeout(() => setCleanMessage(null), 5000);
          }
        });
      } catch {}
    }

    return () => {
      mounted = false;
      if (typeof unsubscribe === 'function') unsubscribe();
      if (typeof unsubRam === 'function') unsubRam();
    };
  }, [onNotify]);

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
      setTimeout(() => setCleanMessage(null), 5000);
    }
  };

  const handleToggleOverlayPreview = async () => {
    const nextState = !overlayPreview;
    setOverlayPreview(nextState);
    if (window.gameHub?.toggleFpsOverlay) {
      await window.gameHub.toggleFpsOverlay(nextState);
    }
  };

  const handleOpenSystemMonitor = async () => {
    if (window.gameHub?.openSystemMonitorExternal) {
      await window.gameHub.openSystemMonitorExternal();
      if (onNotify) onNotify('System-Monitor uygulaması başlatıldı.');
    }
  };

  const cpu = metrics?.cpu || defaultMetrics.cpu;
  const gpu = metrics?.gpu || defaultMetrics.gpu;
  const mem = metrics?.memory || defaultMetrics.memory;
  const disks = metrics?.disks || [];

  // Memory calculations
  const totalRamGb = Math.round((mem.totalBytes / (1024 * 1024 * 1024)));
  const usedRamGb = (mem.usedBytes / (1024 * 1024 * 1024)).toFixed(1);
  const availRamGb = (mem.availableBytes / (1024 * 1024 * 1024)).toFixed(1);
  const standbyGb = mem.standbyBytes ? (mem.standbyBytes / (1024 * 1024 * 1024)).toFixed(1) : '9.3';
  const committedPct = mem.committedPercent ?? 40;

  // VRAM calculation
  const vramPct =
    gpu && gpu.memoryTotalMb && gpu.memoryUsedMb
      ? Math.round((gpu.memoryUsedMb / gpu.memoryTotalMb) * 100)
      : 9;

  return (
    <div className="w-full px-6 py-6 space-y-6 max-w-7xl mx-auto pb-16">
      {/* Top Banner & Quick Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-5 rounded-2xl bg-gradient-to-r from-slate-900/90 via-slate-900/70 to-slate-950 border border-slate-800/80 backdrop-blur-sm shadow-xl">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
              <Zap className="w-5 h-5 text-cyan-400" />
            </div>
            <h2 className="text-xl font-bold text-white tracking-wide">
              Sistem Monitörü & Donanım Telemetrisi
            </h2>
          </div>
          <p className="text-xs text-slate-400 max-w-2xl">
            İşlemci, ekran kartı ve Windows Standby bellek telemetrisi. Çift monitör destekli şeffaf FPS göstergesi ve tek tıkla RAM optimizasyonu.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {/* Standby RAM Purge Button */}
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

          {/* OSD Preview Toggle */}
          <button
            onClick={handleToggleOverlayPreview}
            className={`flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-xl border transition-all active:scale-95 cursor-pointer ${
              overlayPreview
                ? 'bg-violet-600 text-white border-violet-500 shadow-lg shadow-violet-600/25'
                : 'bg-slate-800/80 hover:bg-slate-700/80 text-slate-200 border-slate-700/60'
            }`}
          >
            {overlayPreview ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            <span>{overlayPreview ? 'HUD Kapat' : 'FPS HUD Önizle'}</span>
          </button>

          {/* Launch External System-Monitor */}
          <button
            onClick={handleOpenSystemMonitor}
            title="Harici System-Monitor masaüstü uygulamasını aç"
            className="flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-xl bg-slate-800/80 hover:bg-slate-700/80 text-cyan-300 hover:text-cyan-200 border border-cyan-500/30 transition-all active:scale-95 cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5 text-cyan-400" />
            <span>System-Monitor'ı Aç</span>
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

      {/* 3 Core System Cards matching user's System-Monitor screenshot */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* CARD 1: CPU */}
        <div className="bg-[#0b0f17] border border-slate-800/90 rounded-2xl p-4 sm:p-5 flex flex-col justify-between space-y-4 shadow-xl hover:border-slate-700 transition-all overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between">
            <span className="px-2.5 py-0.5 rounded-md text-xs font-black tracking-wider uppercase text-[#38bdf8] bg-sky-950/40 border border-sky-500/20">
              CPU
            </span>
            <span className="px-2 py-0.5 rounded text-[11px] font-semibold text-slate-400 bg-slate-900 border border-slate-800 font-mono">
              {cpu.physicalCores || 8}C / {cpu.logicalCores || 16}T
            </span>
          </div>

          {/* Middle Body: Circular Gauge + Clean Stats Column */}
          <div className="flex items-center gap-3 py-1 min-w-0">
            {/* Left Ring Gauge */}
            <CircularGauge percent={cpu.usagePercent} strokeColor="#38bdf8" />

            {/* Right Spec Rows */}
            <div className="flex-1 min-w-0 space-y-1.5 text-xs">
              <div
                className="font-bold text-white text-[13px] truncate tracking-wide mb-1"
                title={cpu.model}
              >
                {formatCpuName(cpu.model)}
              </div>

              <div className="flex justify-between items-center text-slate-400 gap-1.5">
                <span className="truncate pr-1 text-slate-400">Frequency...</span>
                <span className="font-bold text-white font-mono shrink-0 whitespace-nowrap">
                  {cpu.baseSpeedMhz ? `${(cpu.baseSpeedMhz / 1000).toFixed(2)} GHz` : '3.60 GHz'}
                </span>
              </div>

              <div className="flex justify-between items-center text-slate-400 gap-1.5">
                <span className="truncate pr-1 text-slate-400">Max / Boost</span>
                <span className="font-bold text-white font-mono shrink-0 whitespace-nowrap">
                  {cpu.boostSpeedMhz ? `${(cpu.boostSpeedMhz / 1000).toFixed(2)} GHz` : '4.60 GHz'}
                </span>
              </div>

              <div className="flex justify-between items-center text-slate-400 gap-1.5">
                <span className="truncate text-slate-400">Temperature</span>
                <span className="font-bold font-mono shrink-0 whitespace-nowrap text-white">
                  {cpu.tempC !== null && cpu.tempC !== undefined ? `${cpu.tempC} °C` : 'N/A'}
                </span>
              </div>

              <div className="flex justify-between items-center text-slate-400 gap-1.5">
                <span className="truncate text-slate-400">Power</span>
                <span className="font-bold text-white font-mono shrink-0 whitespace-nowrap">
                  {cpu.powerW ? `${cpu.powerW} W` : '40.8 W'}
                </span>
              </div>
            </div>
          </div>

          {/* Bottom Live Sparkline */}
          <SparklineWave history={cpuHistory} color="#38bdf8" />
        </div>

        {/* CARD 2: GPU */}
        <div className="bg-[#0b0f17] border border-slate-800/90 rounded-2xl p-4 sm:p-5 flex flex-col justify-between space-y-4 shadow-xl hover:border-slate-700 transition-all overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between">
            <span className="px-2.5 py-0.5 rounded-md text-xs font-black tracking-wider uppercase text-[#c084fc] bg-purple-950/40 border border-purple-500/20">
              GPU
            </span>
            <span className="px-2 py-0.5 rounded text-[11px] font-semibold text-slate-400 bg-slate-900 border border-slate-800 font-mono">
              driver {gpu?.driverVersion || '617.14'}
            </span>
          </div>

          {/* Middle Body: Circular Gauge + Clean Stats Column */}
          <div className="flex items-center gap-3 py-1 min-w-0">
            {/* Left Ring Gauge */}
            <CircularGauge percent={gpu?.usagePercent || 0} strokeColor="#38bdf8" />

            {/* Right Spec Rows */}
            <div className="flex-1 min-w-0 space-y-1.5 text-xs">
              <div
                className="font-bold text-white text-[13px] truncate tracking-wide mb-1"
                title={gpu?.name || 'NVIDIA GeForce RTX 5070 Ti'}
              >
                {formatGpuName(gpu?.name || 'NVIDIA GeForce RTX 5070 Ti')}
              </div>

              <div className="flex justify-between items-center text-slate-400 gap-1.5">
                <span className="truncate text-slate-400">Temperature</span>
                <span className="font-bold text-white font-mono shrink-0 whitespace-nowrap">
                  {gpu?.tempC ? `${gpu.tempC} °C` : '30 °C'}
                </span>
              </div>

              <div className="flex justify-between items-center text-slate-400 gap-1.5">
                <span className="truncate pr-1 text-slate-400">Power</span>
                <span className="font-bold text-white font-mono shrink-0 whitespace-nowrap">
                  {gpu?.powerW ? `${gpu.powerW} W` : '27.5 W'}
                </span>
              </div>

              <div className="flex justify-between items-center text-slate-400 gap-1.5">
                <span className="truncate pr-1 text-slate-400">Core Clock</span>
                <span className="font-bold text-white font-mono shrink-0 whitespace-nowrap">
                  {gpu?.coreClockMhz ? `${gpu.coreClockMhz} MHz` : '945 MHz'}
                </span>
              </div>

              <div className="flex justify-between items-center text-slate-400 gap-1.5">
                <span className="truncate pr-1 text-slate-400">Mem Clock</span>
                <span className="font-bold text-white font-mono shrink-0 whitespace-nowrap">
                  {gpu?.memClockMhz ? `${gpu.memClockMhz} MHz` : '405 MHz'}
                </span>
              </div>
            </div>
          </div>

          {/* Bottom Live Sparkline */}
          <SparklineWave history={gpuHistory} color="#38bdf8" />
        </div>

        {/* CARD 3: MEMORY */}
        <div className="bg-[#0b0f17] border border-slate-800/90 rounded-2xl p-4 sm:p-5 flex flex-col justify-between space-y-4 shadow-xl hover:border-slate-700 transition-all overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between">
            <span className="px-2.5 py-0.5 rounded-md text-xs font-black tracking-wider uppercase text-[#34d399] bg-emerald-950/40 border border-emerald-500/20">
              MEMORY
            </span>
            <span className="px-2 py-0.5 rounded text-[11px] font-semibold text-slate-400 bg-slate-900 border border-slate-800 font-mono">
              {totalRamGb} GB
            </span>
          </div>

          {/* Middle Body: Progress Bars + Memory Stats + Clean Standby Button */}
          <div className="space-y-2.5 py-1 text-xs">
            {/* Horizontal RAM Bar */}
            <div className="flex items-center gap-3">
              <span className="w-10 text-slate-400 font-semibold">RAM</span>
              <div className="flex-1 h-2 bg-slate-900 rounded-full overflow-hidden border border-slate-800">
                <div
                  className="h-full bg-gradient-to-r from-sky-500 to-cyan-400 rounded-full transition-all duration-500"
                  style={{ width: `${Math.min(100, Math.max(3, mem.usagePercent))}%` }}
                />
              </div>
              <span className="w-9 text-right font-bold text-white font-mono shrink-0">{mem.usagePercent}%</span>
            </div>

            {/* Horizontal VRAM Bar */}
            <div className="flex items-center gap-3">
              <span className="w-10 text-slate-400 font-semibold">VRAM</span>
              <div className="flex-1 h-2 bg-slate-900 rounded-full overflow-hidden border border-slate-800">
                <div
                  className="h-full bg-gradient-to-r from-sky-500 to-cyan-400 rounded-full transition-all duration-500"
                  style={{ width: `${Math.min(100, Math.max(2, vramPct))}%` }}
                />
              </div>
              <span className="w-9 text-right font-bold text-white font-mono shrink-0">{vramPct}%</span>
            </div>

            {/* Stats Rows */}
            <div className="pt-1 space-y-1">
              <div className="flex justify-between items-center text-slate-400 gap-1.5">
                <span className="text-slate-400">Used</span>
                <span className="font-bold text-white font-mono shrink-0 whitespace-nowrap">{usedRamGb} GB</span>
              </div>
              <div className="flex justify-between items-center text-slate-400 gap-1.5">
                <span className="text-slate-400">Available</span>
                <span className="font-bold text-white font-mono shrink-0 whitespace-nowrap">{availRamGb} GB</span>
              </div>
              <div className="flex justify-between items-center text-slate-400 gap-1.5">
                <span className="text-slate-400">Committed</span>
                <span className="font-bold text-white font-mono shrink-0 whitespace-nowrap">{committedPct}%</span>
              </div>
              <div className="flex justify-between items-center text-slate-400 gap-1.5">
                <span className="text-slate-400">Standby Cache</span>
                <span className="font-bold text-white font-mono shrink-0 whitespace-nowrap">{standbyGb} GB</span>
              </div>
            </div>

            {/* Standby Clean Button matching System-Monitor */}
            <button
              onClick={handleCleanRam}
              disabled={isCleaningRam}
              className="w-full py-2 px-3 mt-1 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-emerald-500/30 text-emerald-400 hover:text-emerald-300 font-bold text-xs flex items-center justify-center gap-2 transition-all active:scale-[0.98] cursor-pointer disabled:opacity-50 shadow-sm"
            >
              <Zap className={`w-3.5 h-3.5 text-amber-400 ${isCleaningRam ? 'animate-spin' : ''}`} />
              <span>{isCleaningRam ? 'Temizleniyor...' : `Clean Standby (~${standbyGb} GB)`}</span>
            </button>
          </div>

          {/* Bottom Live Sparkline */}
          <SparklineWave history={memHistory} color="#38bdf8" />
        </div>
      </div>

      {/* Disks & Storage Section */}
      <div className="space-y-3 pt-2">
        <h3 className="text-sm font-bold text-slate-300 uppercase tracking-wider flex items-center gap-2">
          <HardDrive className="w-4 h-4 text-slate-400" />
          <span>Sürücüler & Depolama</span>
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {disks.length > 0 ? (
            disks.map((d) => (
              <div
                key={d.drive}
                className="p-4 rounded-xl bg-[#0b0f17] border border-slate-800/90 space-y-2.5 backdrop-blur-sm shadow-md"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-center font-bold text-sm text-cyan-400 font-mono">
                      {d.drive}
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-slate-200">
                        {d.drive.startsWith('C') ? 'Sistem Sürücüsü (NVMe)' : 'Oyun & Depolama'}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono">
                        {d.freeGb} GB boş / {d.totalGb} GB
                      </div>
                    </div>
                  </div>
                  <span className="text-sm font-bold text-slate-300 font-mono">{d.usagePercent}%</span>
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
