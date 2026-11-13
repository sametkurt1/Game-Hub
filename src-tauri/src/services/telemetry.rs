use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use sysinfo::{Disks, System};
use tauri::{AppHandle, Emitter};

use crate::models::{
    CpuTelemetry, DiskTelemetry, GpuTelemetry, MemoryTelemetry, SystemMetrics,
};

#[cfg(windows)]
unsafe fn query_dxgi_primary_gpu() -> Option<(String, u64)> {
    use windows_sys::Win32::Foundation::{FreeLibrary, HMODULE, LUID};
    use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryA};

    let dxgi_module: HMODULE = LoadLibraryA(b"dxgi.dll\0".as_ptr());
    if dxgi_module.is_null() {
        return None;
    }

    type CreateDXGIFactory1Fn = unsafe extern "system" fn(
        riid: *const std::ffi::c_void,
        pp_factory: *mut *mut std::ffi::c_void,
    ) -> i32;

    let proc = match GetProcAddress(dxgi_module, b"CreateDXGIFactory1\0".as_ptr()) {
        Some(p) => p,
        None => {
            FreeLibrary(dxgi_module);
            return None;
        }
    };
    let create_factory: CreateDXGIFactory1Fn = std::mem::transmute(proc);

    // IID_IDXGIFactory1: 770aae78-f26f-4dba-a829-253c83d1b387
    let iid_idxgi_factory1: [u8; 16] = [
        0x78, 0xae, 0x0a, 0x77, 0x6f, 0xf2, 0xba, 0x4d, 0xa8, 0x29, 0x25, 0x3c, 0x83, 0xd1, 0xb3, 0x87,
    ];

    let mut factory: *mut std::ffi::c_void = std::ptr::null_mut();
    if create_factory(iid_idxgi_factory1.as_ptr() as *const _, &mut factory) != 0 || factory.is_null() {
        FreeLibrary(dxgi_module);
        return None;
    }

    let vtbl = *(factory as *mut *mut usize);
    let enum_adapters1: unsafe extern "system" fn(*mut std::ffi::c_void, u32, *mut *mut std::ffi::c_void) -> i32 =
        std::mem::transmute(*vtbl.add(12));
    let release_factory: unsafe extern "system" fn(*mut std::ffi::c_void) -> u32 =
        std::mem::transmute(*vtbl.add(2));

    let mut primary_gpu: Option<(String, u64)> = None;

    #[repr(C)]
    struct DxgiAdapterDesc1 {
        description: [u16; 128],
        vendor_id: u32,
        device_id: u32,
        sub_sys_id: u32,
        revision: u32,
        dedicated_video_memory: usize,
        dedicated_system_memory: usize,
        shared_system_memory: usize,
        adapter_luid: LUID,
        flags: u32,
    }

    for i in 0..6 {
        let mut adapter: *mut std::ffi::c_void = std::ptr::null_mut();
        if enum_adapters1(factory, i, &mut adapter) != 0 || adapter.is_null() {
            break;
        }

        let adapter_vtbl = *(adapter as *mut *mut usize);
        let get_desc1: unsafe extern "system" fn(*mut std::ffi::c_void, *mut DxgiAdapterDesc1) -> i32 =
            std::mem::transmute(*adapter_vtbl.add(10));
        let release_adapter: unsafe extern "system" fn(*mut std::ffi::c_void) -> u32 =
            std::mem::transmute(*adapter_vtbl.add(2));

        let mut desc: DxgiAdapterDesc1 = std::mem::zeroed();
        if get_desc1(adapter, &mut desc) == 0 {
            // Flags bit 1 = DXGI_ADAPTER_FLAG_SOFTWARE (Microsoft Basic Render Driver)
            if desc.flags & 1 == 0 && desc.dedicated_video_memory > 0 {
                let null_pos = desc.description.iter().position(|&c| c == 0).unwrap_or(desc.description.len());
                let name = String::from_utf16_lossy(&desc.description[..null_pos]);
                let vram_mb = (desc.dedicated_video_memory / (1024 * 1024)) as u64;

                primary_gpu = Some((name, vram_mb));
                release_adapter(adapter);
                break;
            }
        }

        release_adapter(adapter);
    }

    release_factory(factory);
    FreeLibrary(dxgi_module);
    primary_gpu
}

pub struct TelemetryService {
    system: Mutex<System>,
    physical_cores: usize,
    cached_gpu: Mutex<Option<(Instant, GpuTelemetry)>>,
    cached_disks: Mutex<Option<(Instant, Vec<DiskTelemetry>)>>,
    latest_snapshot: Mutex<Option<(Instant, SystemMetrics)>>,
    has_nvidia: AtomicBool,
    dxgi_gpu_info: std::sync::OnceLock<Option<(String, u64)>>,
    subscribed: AtomicBool,
}

impl TelemetryService {
    pub fn new() -> Self {
        let physical_cores = std::thread::available_parallelism()
            .map(|p| p.get())
            .unwrap_or(4);

        Self {
            system: Mutex::new(System::new()),
            physical_cores,
            cached_gpu: Mutex::new(None),
            cached_disks: Mutex::new(None),
            latest_snapshot: Mutex::new(None),
            has_nvidia: AtomicBool::new(false),
            dxgi_gpu_info: std::sync::OnceLock::new(),
            subscribed: AtomicBool::new(false),
        }
    }

    fn get_or_init_dxgi_gpu_info(&self) -> Option<(String, u64)> {
        self.dxgi_gpu_info
            .get_or_init(|| {
                #[cfg(windows)]
                let info = unsafe { query_dxgi_primary_gpu() };
                #[cfg(not(windows))]
                let info = None;

                if let Some((ref name, _)) = info {
                    let lower = name.to_lowercase();
                    if lower.contains("nvidia") || lower.contains("geforce") {
                        self.has_nvidia.store(true, Ordering::SeqCst);
                    }
                }
                info
            })
            .clone()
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

    fn query_gpu(&self) -> Option<GpuTelemetry> {
        // 1. Check cache (reuse within 3.5 seconds to eliminate process spawn churn)
        if let Ok(guard) = self.cached_gpu.lock() {
            if let Some((time, ref gpu)) = *guard {
                if time.elapsed() < Duration::from_millis(3500) {
                    return Some(gpu.clone());
                }
            }
        }

        let dxgi_info = self.get_or_init_dxgi_gpu_info();

        // 2. If NVIDIA GPU detected, try getting detailed metrics via nvidia-smi
        if self.has_nvidia.load(Ordering::Relaxed) {
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                const CREATE_NO_WINDOW: u32 = 0x08000000;

                if let Ok(output) = Command::new("nvidia-smi")
                    .args([
                        "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,clocks.current.graphics,clocks.current.memory,driver_version",
                        "--format=csv,noheader,nounits",
                    ])
                    .creation_flags(CREATE_NO_WINDOW)
                    .output()
                {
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
            }
        }

        // 3. Fallback to native DXGI adapter info for AMD, Intel, or if nvidia-smi is unavailable
        if let Some((ref name, vram_mb)) = dxgi_info {
            let gpu = GpuTelemetry {
                name: name.clone(),
                usage_percent: 0.0,
                memory_used_mb: 0,
                memory_total_mb: vram_mb,
                temp_c: 0.0,
                power_w: None,
                core_clock_mhz: None,
                mem_clock_mhz: None,
                driver_version: None,
            };

            if let Ok(mut guard) = self.cached_gpu.lock() {
                *guard = Some((Instant::now(), gpu.clone()));
            }

            return Some(gpu);
        }

        None
    }

    fn get_cached_disks(&self) -> Vec<DiskTelemetry> {
        let mut guard = self.cached_disks.lock().unwrap();
        if let Some((time, ref disks)) = *guard {
            // Refresh disk capacity on a separate 30-second interval
            if time.elapsed() < Duration::from_secs(30) {
                return disks.clone();
            }
        }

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

        *guard = Some((Instant::now(), disks.clone()));
        disks
    }

    pub fn get_metrics(&self) -> SystemMetrics {
        // Return recent snapshot if requested within 800ms
        if let Ok(guard) = self.latest_snapshot.lock() {
            if let Some((time, ref snapshot)) = *guard {
                if time.elapsed() < Duration::from_millis(800) {
                    return snapshot.clone();
                }
            }
        }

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

        // Disks (cached on 30s interval)
        let disks = self.get_cached_disks();

        // GPU metrics
        let gpu = self.query_gpu();

        let metrics = SystemMetrics {
            timestamp,
            cpu,
            gpu,
            memory,
            disks,
        };

        if let Ok(mut guard) = self.latest_snapshot.lock() {
            *guard = Some((Instant::now(), metrics.clone()));
        }

        metrics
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
