use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use sysinfo::{Disks, System};
use tauri::{AppHandle, Emitter};

use crate::models::{
    CpuTelemetry, DiskTelemetry, GpuTelemetry, MemoryTelemetry, SystemMetrics,
};

pub struct TelemetryService {
    system: Mutex<System>,
    physical_cores: usize,
    cached_gpu: Mutex<Option<(Instant, GpuTelemetry)>>,
    has_nvidia: AtomicBool,
    subscribed: AtomicBool,
}

impl TelemetryService {
    pub fn new() -> Self {
        let mut system = System::new_all();
        system.refresh_all();

        let physical_cores = system.physical_core_count().unwrap_or_else(|| {
            std::thread::available_parallelism()
                .map(|p| p.get())
                .unwrap_or(4)
        });

        // Test if nvidia-smi is available
        let has_nvidia = if cfg!(windows) {
            Command::new("where.exe")
                .arg("nvidia-smi")
                .output()
                .map(|o| o.status.success())
                .unwrap_or(false)
        } else {
            false
        };

        Self {
            system: Mutex::new(system),
            physical_cores,
            cached_gpu: Mutex::new(None),
            has_nvidia: AtomicBool::new(has_nvidia),
            subscribed: AtomicBool::new(false),
        }
    }

    pub fn subscribe(&self) {
        self.subscribed.store(true, Ordering::SeqCst);
    }

    pub fn unsubscribe(&self) {
        self.subscribed.store(false, Ordering::SeqCst);
    }

    pub fn is_subscribed(&self) -> bool {
        self.subscribed.load(Ordering::SeqCst)
    }

    fn query_nvidia_gpu(&self) -> Option<GpuTelemetry> {
        if !self.has_nvidia.load(Ordering::Relaxed) {
            return None;
        }

        // Use cache if within 2.5 seconds
        if let Ok(guard) = self.cached_gpu.lock() {
            if let Some((time, ref gpu)) = *guard {
                if time.elapsed() < Duration::from_millis(2500) {
                    return Some(gpu.clone());
                }
            }
        }

        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;

            let output = Command::new("nvidia-smi")
                .args([
                    "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,clocks.current.graphics,clocks.current.memory,driver_version",
                    "--format=csv,noheader,nounits",
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .ok()?;

            if output.status.success() {
                let stdout = String::from_utf8_lossy(&output.stdout);
                if let Some(line) = stdout.lines().next() {
                    let parts: Vec<&str> = line.split(',').map(|s| s.trim()).collect();
                    if parts.len() >= 5 {
                        let name = parts[0].to_string();
                        let usage_percent = parts[1].parse::<f32>().unwrap_or(0.0);
                        let memory_used_mb = parts[2].parse::<u64>().unwrap_or(0);
                        let memory_total_mb = parts[3].parse::<u64>().unwrap_or(0);
                        let temp_c = parts[4].parse::<f32>().unwrap_or(0.0);
                        let power_w = parts.get(5).and_then(|s| s.parse::<f32>().ok());
                        let core_clock_mhz = parts.get(6).and_then(|s| s.parse::<u32>().ok());
                        let mem_clock_mhz = parts.get(7).and_then(|s| s.parse::<u32>().ok());
                        let driver_version = parts.get(8).map(|s| s.to_string());

                        let gpu = GpuTelemetry {
                            name,
                            usage_percent,
                            memory_used_mb,
                            memory_total_mb,
                            temp_c,
                            power_w,
                            core_clock_mhz,
                            mem_clock_mhz,
                            driver_version,
                        };

                        if let Ok(mut guard) = self.cached_gpu.lock() {
                            *guard = Some((Instant::now(), gpu.clone()));
                        }

                        return Some(gpu);
                    }
                }
            }
        }

        None
    }

    pub fn get_metrics(&self) -> SystemMetrics {
        let mut sys = self.system.lock().unwrap();
        sys.refresh_cpu_all();
        sys.refresh_memory();

        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();

        // CPU metrics
        let cpus = sys.cpus();
        let cpu_model = cpus
            .first()
            .map(|c| c.brand().trim().to_string())
            .unwrap_or_else(|| "Processor".to_string());
        let base_speed_mhz = cpus.first().map(|c| c.frequency()).unwrap_or(0);
        let logical_cores = cpus.len();
        let usage_percent = sys.global_cpu_usage();
        let per_core_percent: Vec<f32> = cpus.iter().map(|c| c.cpu_usage()).collect();

        let cpu = CpuTelemetry {
            model: cpu_model,
            physical_cores: self.physical_cores,
            logical_cores,
            usage_percent,
            per_core_percent,
            base_speed_mhz,
        };

        // Memory metrics
        let total_bytes = sys.total_memory();
        let used_bytes = sys.used_memory();
        let available_bytes = sys.available_memory();
        let mem_usage_percent = if total_bytes > 0 {
            (used_bytes as f32 / total_bytes as f32) * 100.0
        } else {
            0.0
        };

        let memory = MemoryTelemetry {
            total_bytes,
            used_bytes,
            available_bytes,
            usage_percent: mem_usage_percent,
        };

        // Disks
        let disks_info = Disks::new_with_refreshed_list();
        let mut disks: Vec<DiskTelemetry> = Vec::new();
        for disk in &disks_info {
            let drive = disk.mount_point().to_string_lossy().to_string();
            let total = disk.total_space();
            let available = disk.available_space();
            let used = total.saturating_sub(available);

            let total_gb = total as f64 / (1024.0 * 1024.0 * 1024.0);
            let used_gb = used as f64 / (1024.0 * 1024.0 * 1024.0);
            let free_gb = available as f64 / (1024.0 * 1024.0 * 1024.0);
            let usage_percent = if total > 0 {
                (used as f32 / total as f32) * 100.0
            } else {
                0.0
            };

            disks.push(DiskTelemetry {
                drive,
                total_gb,
                used_gb,
                free_gb,
                usage_percent,
            });
        }

        // GPU metrics
        let gpu = self.query_nvidia_gpu();

        SystemMetrics {
            timestamp,
            cpu,
            gpu,
            memory,
            disks,
        }
    }

    pub fn start_background_loop(service: Arc<Self>, app_handle: AppHandle) {
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_millis(1500));
            if service.is_subscribed() {
                let metrics = service.get_metrics();
                let _ = app_handle.emit("system:metrics-updated", &metrics);
            }
        });
    }
}
