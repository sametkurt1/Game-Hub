use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

use crate::models::{
    CpuTelemetry, DiskTelemetry, GpuTelemetry, MemoryTelemetry, SystemMetrics,
};

#[cfg(windows)]
mod win_telem {
    use super::*;
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::process::Command;
    use std::ptr;
    use windows_sys::Win32::Foundation::{FreeLibrary, FALSE, HMODULE, LUID};
    use windows_sys::Win32::Storage::FileSystem::{
        GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDriveStringsW,
    };
    use windows_sys::Win32::System::LibraryLoader::{
        GetModuleHandleA, GetProcAddress, LoadLibraryA,
    };
    use windows_sys::Win32::System::Registry::{
        RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_DWORD, RRF_RT_REG_SZ,
    };
    use windows_sys::Win32::System::SystemInformation::{
        GetLogicalProcessorInformationEx, GlobalMemoryStatusEx, RelationProcessorCore,
        MEMORYSTATUSEX, SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX,
    };

    const DRIVE_FIXED: u32 = 3;

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    pub struct SystemProcessorPerformanceInformation {
        pub idle_time: i64,
        pub kernel_time: i64,
        pub user_time: i64,
        pub dpc_time: i64,
        pub interrupt_time: i64,
        pub interrupt_count: u32,
        pub _pad: u32,
    }

    #[derive(Clone)]
    pub struct StaticCpuInfo {
        pub model: String,
        pub physical_cores: usize,
        pub logical_cores: usize,
        pub base_speed_mhz: u64,
    }

    pub fn query_static_cpu_info() -> StaticCpuInfo {
        let logical_cores = std::thread::available_parallelism()
            .map(|p| p.get())
            .unwrap_or(4);

        let physical_cores = unsafe { query_physical_core_count() }.unwrap_or(logical_cores);
        let (model, base_speed_mhz) = unsafe { query_cpu_registry_info() };

        StaticCpuInfo {
            model,
            physical_cores,
            logical_cores,
            base_speed_mhz,
        }
    }

    unsafe fn query_physical_core_count() -> Option<usize> {
        let mut len: u32 = 0;
        let _ = GetLogicalProcessorInformationEx(RelationProcessorCore, ptr::null_mut(), &mut len);
        if len == 0 {
            return None;
        }

        let mut buf = vec![0u8; len as usize];
        let ok = GetLogicalProcessorInformationEx(
            RelationProcessorCore,
            buf.as_mut_ptr() as *mut SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX,
            &mut len,
        );
        if ok == FALSE {
            return None;
        }

        let mut count = 0usize;
        let mut offset = 0usize;
        while offset + 8 <= len as usize {
            let entry = &*(buf.as_ptr().add(offset)
                as *const SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX);
            if entry.Size == 0 {
                break;
            }
            if entry.Relationship == RelationProcessorCore {
                count += 1;
            }
            offset += entry.Size as usize;
        }

        if count > 0 {
            Some(count)
        } else {
            None
        }
    }

    unsafe fn query_cpu_registry_info() -> (String, u64) {
        let subkey: Vec<u16> = "HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0"
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let name_val: Vec<u16> = "ProcessorNameString"
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let mhz_val: Vec<u16> = "~MHz".encode_utf16().chain(std::iter::once(0)).collect();

        let mut name_buf = [0u16; 256];
        let mut name_bytes = (name_buf.len() * size_of::<u16>()) as u32;
        let model = if RegGetValueW(
            HKEY_LOCAL_MACHINE,
            subkey.as_ptr(),
            name_val.as_ptr(),
            RRF_RT_REG_SZ,
            ptr::null_mut(),
            name_buf.as_mut_ptr() as *mut c_void,
            &mut name_bytes,
        ) == 0
        {
            let wide_len = (name_bytes as usize / 2).min(name_buf.len());
            let end = name_buf[..wide_len]
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(wide_len);
            String::from_utf16_lossy(&name_buf[..end]).trim().to_string()
        } else {
            "Processor".to_string()
        };

        let mut mhz: u32 = 0;
        let mut mhz_bytes = size_of::<u32>() as u32;
        let base_speed_mhz = if RegGetValueW(
            HKEY_LOCAL_MACHINE,
            subkey.as_ptr(),
            mhz_val.as_ptr(),
            RRF_RT_REG_DWORD,
            ptr::null_mut(),
            &mut mhz as *mut u32 as *mut c_void,
            &mut mhz_bytes,
        ) == 0
        {
            mhz as u64
        } else {
            0
        };

        (
            if model.is_empty() {
                "Processor".to_string()
            } else {
                model
            },
            base_speed_mhz,
        )
    }

    pub unsafe fn query_cpu_performance(
        logical_cores: usize,
    ) -> Option<Vec<SystemProcessorPerformanceInformation>> {
        type NtQuerySystemInformationFn = unsafe extern "system" fn(
            system_information_class: i32,
            system_information: *mut c_void,
            system_information_length: u32,
            return_length: *mut u32,
        ) -> i32;

        let ntdll: HMODULE = GetModuleHandleA(b"ntdll.dll\0".as_ptr());
        if ntdll.is_null() {
            return None;
        }
        let proc = GetProcAddress(ntdll, b"NtQuerySystemInformation\0".as_ptr())?;
        let nt_query: NtQuerySystemInformationFn = std::mem::transmute(proc);

        let count = logical_cores.max(1);
        let mut buf = vec![SystemProcessorPerformanceInformation::default(); count];
        let mut ret_len: u32 = 0;
        // SystemProcessorPerformanceInformation = 8
        let status = nt_query(
            8,
            buf.as_mut_ptr() as *mut c_void,
            (buf.len() * size_of::<SystemProcessorPerformanceInformation>()) as u32,
            &mut ret_len,
        );
        if status < 0 {
            return None;
        }

        let actual = (ret_len as usize) / size_of::<SystemProcessorPerformanceInformation>();
        buf.truncate(actual);
        Some(buf)
    }

    pub unsafe fn query_memory() -> MemoryTelemetry {
        let mut status = MEMORYSTATUSEX {
            dwLength: size_of::<MEMORYSTATUSEX>() as u32,
            dwMemoryLoad: 0,
            ullTotalPhys: 0,
            ullAvailPhys: 0,
            ullTotalPageFile: 0,
            ullAvailPageFile: 0,
            ullTotalVirtual: 0,
            ullAvailVirtual: 0,
            ullAvailExtendedVirtual: 0,
        };

        if GlobalMemoryStatusEx(&mut status) != FALSE {
            let total = status.ullTotalPhys;
            let avail = status.ullAvailPhys;
            let used = total.saturating_sub(avail);
            let pct = if total > 0 {
                ((used as f64 / total as f64) * 100.0).round() as f32
            } else {
                0.0
            };
            MemoryTelemetry {
                total_bytes: total,
                used_bytes: used,
                available_bytes: avail,
                usage_percent: pct,
            }
        } else {
            MemoryTelemetry {
                total_bytes: 0,
                used_bytes: 0,
                available_bytes: 0,
                usage_percent: 0.0,
            }
        }
    }

    pub unsafe fn query_disks() -> Vec<DiskTelemetry> {
        let mut buf = [0u16; 512];
        let len = GetLogicalDriveStringsW(buf.len() as u32, buf.as_mut_ptr()) as usize;
        if len == 0 || len > buf.len() {
            return Vec::new();
        }

        let mut disks = Vec::new();
        let mut start = 0usize;
        while start < len {
            let rel_end = buf[start..len]
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(len - start);
            if rel_end == 0 {
                break;
            }
            let slice = &buf[start..start + rel_end + 1]; // null-terminated
            start += rel_end + 1;

            if GetDriveTypeW(slice.as_ptr()) != DRIVE_FIXED {
                continue;
            }

            let mut free_avail: u64 = 0;
            let mut total_bytes: u64 = 0;
            let mut total_free: u64 = 0;
            if GetDiskFreeSpaceExW(
                slice.as_ptr(),
                &mut free_avail,
                &mut total_bytes,
                &mut total_free,
            ) != FALSE
                && total_bytes > 0
            {
                let used = total_bytes.saturating_sub(free_avail);
                let gb = 1024.0 * 1024.0 * 1024.0;
                let total_gb = ((total_bytes as f64 / gb) * 10.0).round() / 10.0;
                let used_gb = ((used as f64 / gb) * 10.0).round() / 10.0;
                let free_gb = ((free_avail as f64 / gb) * 10.0).round() / 10.0;
                let usage_percent = ((used as f64 / total_bytes as f64) * 100.0).round() as f32;

                let drive_str = String::from_utf16_lossy(&slice[..rel_end]);
                disks.push(DiskTelemetry {
                    drive: drive_str,
                    total_gb,
                    used_gb,
                    free_gb,
                    usage_percent,
                });
            }
        }

        disks
    }

    pub unsafe fn query_dxgi_primary_gpu() -> Option<(String, u64)> {
        let dxgi_module: HMODULE = LoadLibraryA(b"dxgi.dll\0".as_ptr());
        if dxgi_module.is_null() {
            return None;
        }

        type CreateDXGIFactory1Fn = unsafe extern "system" fn(
            riid: *const c_void,
            pp_factory: *mut *mut c_void,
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
            0x78, 0xae, 0x0a, 0x77, 0x6f, 0xf2, 0xba, 0x4d, 0xa8, 0x29, 0x25, 0x3c, 0x83, 0xd1,
            0xb3, 0x87,
        ];

        let mut factory: *mut c_void = ptr::null_mut();
        if create_factory(iid_idxgi_factory1.as_ptr() as *const _, &mut factory) != 0
            || factory.is_null()
        {
            FreeLibrary(dxgi_module);
            return None;
        }

        let vtbl = *(factory as *mut *mut usize);
        let enum_adapters1: unsafe extern "system" fn(*mut c_void, u32, *mut *mut c_void) -> i32 =
            std::mem::transmute(*vtbl.add(12));
        let release_factory: unsafe extern "system" fn(*mut c_void) -> u32 =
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
            let mut adapter: *mut c_void = ptr::null_mut();
            if enum_adapters1(factory, i, &mut adapter) != 0 || adapter.is_null() {
                break;
            }

            let adapter_vtbl = *(adapter as *mut *mut usize);
            let get_desc1: unsafe extern "system" fn(*mut c_void, *mut DxgiAdapterDesc1) -> i32 =
                std::mem::transmute(*adapter_vtbl.add(10));
            let release_adapter: unsafe extern "system" fn(*mut c_void) -> u32 =
                std::mem::transmute(*adapter_vtbl.add(2));

            let mut desc: DxgiAdapterDesc1 = std::mem::zeroed();
            if get_desc1(adapter, &mut desc) == 0 {
                // Flags bit 1 = DXGI_ADAPTER_FLAG_SOFTWARE (Microsoft Basic Render Driver)
                if desc.flags & 1 == 0 && desc.dedicated_video_memory > 0 {
                    let null_pos = desc
                        .description
                        .iter()
                        .position(|&c| c == 0)
                        .unwrap_or(desc.description.len());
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

    /// Lightweight in-process NVML handle (zero `nvidia-smi.exe` spawns while monitoring,
    /// unloaded immediately when leaving the System tab so 0 bytes linger in RAM).
    pub struct NvmlSession {
        module: HMODULE,
        device: *mut c_void,
        shutdown_fn: unsafe extern "C" fn() -> i32,
        get_name_fn: unsafe extern "C" fn(*mut c_void, *mut u8, u32) -> i32,
        get_driver_fn: Option<unsafe extern "C" fn(*mut u8, u32) -> i32>,
        get_util_fn: unsafe extern "C" fn(*mut c_void, *mut NvmlUtilization) -> i32,
        get_mem_fn: unsafe extern "C" fn(*mut c_void, *mut NvmlMemory) -> i32,
        get_temp_fn: Option<unsafe extern "C" fn(*mut c_void, u32, *mut u32) -> i32>,
        get_power_fn: Option<unsafe extern "C" fn(*mut c_void, *mut u32) -> i32>,
        get_clock_fn: Option<unsafe extern "C" fn(*mut c_void, u32, *mut u32) -> i32>,
        cached_name: String,
        cached_driver: Option<String>,
    }

    // SAFETY: NVML calls are serialized behind TelemetryService's Mutex.
    unsafe impl Send for NvmlSession {}

    #[repr(C)]
    struct NvmlUtilization {
        gpu: u32,
        memory: u32,
    }

    #[repr(C)]
    struct NvmlMemory {
        total: u64,
        free: u64,
        used: u64,
    }

    impl NvmlSession {
        pub unsafe fn open() -> Option<Self> {
            let mut module = LoadLibraryA(b"nvml.dll\0".as_ptr());
            if module.is_null() {
                module = LoadLibraryA(
                    b"C:\\Program Files\\NVIDIA Corporation\\NVSMI\\nvml.dll\0".as_ptr(),
                );
            }
            if module.is_null() {
                return None;
            }

            let init_proc = GetProcAddress(module, b"nvmlInit_v2\0".as_ptr())
                .or_else(|| GetProcAddress(module, b"nvmlInit\0".as_ptr()));
            let shutdown_proc = GetProcAddress(module, b"nvmlShutdown\0".as_ptr());
            let handle_proc = GetProcAddress(module, b"nvmlDeviceGetHandleByIndex_v2\0".as_ptr())
                .or_else(|| GetProcAddress(module, b"nvmlDeviceGetHandleByIndex\0".as_ptr()));
            let name_proc = GetProcAddress(module, b"nvmlDeviceGetName\0".as_ptr());
            let util_proc = GetProcAddress(module, b"nvmlDeviceGetUtilizationRates\0".as_ptr());
            let mem_proc = GetProcAddress(module, b"nvmlDeviceGetMemoryInfo\0".as_ptr());

            let (init_p, shutdown_p, handle_p, name_p, util_p, mem_p) = match (
                init_proc,
                shutdown_proc,
                handle_proc,
                name_proc,
                util_proc,
                mem_proc,
            ) {
                (Some(a), Some(b), Some(c), Some(d), Some(e), Some(f)) => (a, b, c, d, e, f),
                _ => {
                    FreeLibrary(module);
                    return None;
                }
            };

            let init_fn: unsafe extern "C" fn() -> i32 = std::mem::transmute(init_p);
            let shutdown_fn: unsafe extern "C" fn() -> i32 = std::mem::transmute(shutdown_p);
            let get_handle_fn: unsafe extern "C" fn(u32, *mut *mut c_void) -> i32 =
                std::mem::transmute(handle_p);
            let get_name_fn: unsafe extern "C" fn(*mut c_void, *mut u8, u32) -> i32 =
                std::mem::transmute(name_p);
            let get_util_fn: unsafe extern "C" fn(*mut c_void, *mut NvmlUtilization) -> i32 =
                std::mem::transmute(util_p);
            let get_mem_fn: unsafe extern "C" fn(*mut c_void, *mut NvmlMemory) -> i32 =
                std::mem::transmute(mem_p);

            if init_fn() != 0 {
                FreeLibrary(module);
                return None;
            }

            let mut device: *mut c_void = ptr::null_mut();
            if get_handle_fn(0, &mut device) != 0 || device.is_null() {
                let _ = shutdown_fn();
                FreeLibrary(module);
                return None;
            }

            let get_driver_fn = GetProcAddress(module, b"nvmlSystemGetDriverVersion\0".as_ptr())
                .map(|p| std::mem::transmute(p));
            let get_temp_fn = GetProcAddress(module, b"nvmlDeviceGetTemperature\0".as_ptr())
                .map(|p| std::mem::transmute(p));
            let get_power_fn = GetProcAddress(module, b"nvmlDeviceGetPowerUsage\0".as_ptr())
                .map(|p| std::mem::transmute(p));
            let get_clock_fn = GetProcAddress(module, b"nvmlDeviceGetClockInfo\0".as_ptr())
                .map(|p| std::mem::transmute(p));

            let mut name_buf = [0u8; 96];
            let cached_name = if get_name_fn(device, name_buf.as_mut_ptr(), name_buf.len() as u32)
                == 0
            {
                let end = name_buf.iter().position(|&b| b == 0).unwrap_or(name_buf.len());
                String::from_utf8_lossy(&name_buf[..end]).trim().to_string()
            } else {
                "NVIDIA GPU".to_string()
            };

            let cached_driver = get_driver_fn.and_then(|f: unsafe extern "C" fn(*mut u8, u32) -> i32| {
                let mut drv_buf = [0u8; 80];
                if f(drv_buf.as_mut_ptr(), drv_buf.len() as u32) == 0 {
                    let end = drv_buf.iter().position(|&b| b == 0).unwrap_or(drv_buf.len());
                    let s = String::from_utf8_lossy(&drv_buf[..end]).trim().to_string();
                    if s.is_empty() { None } else { Some(s) }
                } else {
                    None
                }
            });

            Some(Self {
                module,
                device,
                shutdown_fn,
                get_name_fn,
                get_driver_fn,
                get_util_fn,
                get_mem_fn,
                get_temp_fn,
                get_power_fn,
                get_clock_fn,
                cached_name,
                cached_driver,
            })
        }

        pub unsafe fn query(&self) -> Option<GpuTelemetry> {
            let _ = self.get_name_fn;
            let _ = self.get_driver_fn;

            let mut util = NvmlUtilization { gpu: 0, memory: 0 };
            let usage_percent = if (self.get_util_fn)(self.device, &mut util) == 0 {
                util.gpu as f32
            } else {
                0.0
            };

            let mut mem = NvmlMemory {
                total: 0,
                free: 0,
                used: 0,
            };
            let (memory_used_mb, memory_total_mb) = if (self.get_mem_fn)(self.device, &mut mem) == 0
            {
                (mem.used / (1024 * 1024), mem.total / (1024 * 1024))
            } else {
                (0, 0)
            };

            let temp_c = self
                .get_temp_fn
                .and_then(|f| {
                    let mut t: u32 = 0;
                    if f(self.device, 0, &mut t) == 0 {
                        Some(t as f32)
                    } else {
                        None
                    }
                })
                .unwrap_or(0.0);

            let power_w = self.get_power_fn.and_then(|f| {
                let mut mw: u32 = 0;
                if f(self.device, &mut mw) == 0 {
                    Some(((mw as f32 / 1000.0) * 10.0).round() / 10.0)
                } else {
                    None
                }
            });

            let core_clock_mhz = self.get_clock_fn.and_then(|f| {
                let mut clk: u32 = 0;
                if f(self.device, 0, &mut clk) == 0 {
                    Some(clk)
                } else {
                    None
                }
            });

            let mem_clock_mhz = self.get_clock_fn.and_then(|f| {
                let mut clk: u32 = 0;
                if f(self.device, 2, &mut clk) == 0 {
                    Some(clk)
                } else {
                    None
                }
            });

            Some(GpuTelemetry {
                name: self.cached_name.clone(),
                usage_percent,
                memory_used_mb,
                memory_total_mb,
                temp_c,
                power_w,
                core_clock_mhz,
                mem_clock_mhz,
                driver_version: self.cached_driver.clone(),
            })
        }
    }

    impl Drop for NvmlSession {
        fn drop(&mut self) {
            unsafe {
                let _ = (self.shutdown_fn)();
                if !self.module.is_null() {
                    FreeLibrary(self.module);
                    self.module = ptr::null_mut();
                }
            }
        }
    }

    pub fn query_nvidia_smi_fallback() -> Option<GpuTelemetry> {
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

        if !output.status.success() {
            return None;
        }

        let stdout = String::from_utf8_lossy(&output.stdout);
        let line = stdout.lines().next()?;
        let parts: Vec<&str> = line.split(',').map(|s| s.trim()).collect();
        if parts.len() < 5 {
            return None;
        }

        Some(GpuTelemetry {
            name: parts[0].to_string(),
            usage_percent: parts[1].parse::<f32>().unwrap_or(0.0).round(),
            memory_used_mb: parts[2].parse::<u64>().unwrap_or(0),
            memory_total_mb: parts[3].parse::<u64>().unwrap_or(0),
            temp_c: parts[4].parse::<f32>().unwrap_or(0.0).round(),
            power_w: parts.get(5).and_then(|s| s.parse::<f32>().ok()),
            core_clock_mhz: parts.get(6).and_then(|s| s.parse::<u32>().ok()),
            mem_clock_mhz: parts.get(7).and_then(|s| s.parse::<u32>().ok()),
            driver_version: parts.get(8).map(|s| s.to_string()),
        })
    }
}

pub struct TelemetryService {
    #[cfg(windows)]
    static_cpu: OnceLock<win_telem::StaticCpuInfo>,
    #[cfg(windows)]
    prev_cpu_perf: Mutex<Option<Vec<win_telem::SystemProcessorPerformanceInformation>>>,
    #[cfg(windows)]
    nvml: Mutex<Option<win_telem::NvmlSession>>,
    nvml_failed: AtomicBool,
    cached_gpu: Mutex<Option<(Instant, GpuTelemetry)>>,
    cached_disks: Mutex<Option<(Instant, Vec<DiskTelemetry>)>>,
    latest_snapshot: Mutex<Option<(Instant, SystemMetrics)>>,
    has_nvidia: AtomicBool,
    dxgi_gpu_info: OnceLock<Option<(String, u64)>>,
    // Event-driven wakeup: 0 wakeups & 0% CPU when not subscribed or window is hidden/minimized!
    active_state: Mutex<(bool, bool)>, // (ui_subscribed, window_visible)
    wake_cond: Condvar,
}

impl TelemetryService {
    pub fn new() -> Self {
        Self {
            #[cfg(windows)]
            static_cpu: OnceLock::new(),
            #[cfg(windows)]
            prev_cpu_perf: Mutex::new(None),
            #[cfg(windows)]
            nvml: Mutex::new(None),
            nvml_failed: AtomicBool::new(false),
            cached_gpu: Mutex::new(None),
            cached_disks: Mutex::new(None),
            latest_snapshot: Mutex::new(None),
            has_nvidia: AtomicBool::new(false),
            dxgi_gpu_info: OnceLock::new(),
            active_state: Mutex::new((false, true)),
            wake_cond: Condvar::new(),
        }
    }

    pub fn subscribe(&self) {
        if let Ok(mut st) = self.active_state.lock() {
            st.0 = true;
            self.wake_cond.notify_all();
        }
    }

    pub fn unsubscribe(&self) {
        if let Ok(mut st) = self.active_state.lock() {
            st.0 = false;
        }
        self.release_idle_caches();
    }

    /// Pauses telemetry whenever the window is hidden to tray or minimized, even if System tab is open.
    pub fn set_window_visible(&self, visible: bool) {
        if let Ok(mut st) = self.active_state.lock() {
            st.1 = visible;
            if visible && st.0 {
                self.wake_cond.notify_all();
            }
        }
        if !visible {
            self.release_idle_caches();
        }
    }

    fn release_idle_caches(&self) {
        #[cfg(windows)]
        if let Ok(mut g) = self.nvml.lock() {
            *g = None; // Unloads nvml.dll immediately when idle
        }
        if let Ok(mut g) = self.cached_gpu.lock() {
            *g = None;
        }
        if let Ok(mut g) = self.cached_disks.lock() {
            *g = None;
        }
        if let Ok(mut g) = self.latest_snapshot.lock() {
            *g = None;
        }
    }

    /// Invalidates the short-lived telemetry snapshot cache so the next query
    /// immediately reflects post-RAM-clean memory numbers.
    pub fn invalidate_cache(&self) {
        if let Ok(mut g) = self.latest_snapshot.lock() {
            *g = None;
        }
    }

    fn get_or_init_dxgi_gpu_info(&self) -> Option<(String, u64)> {
        self.dxgi_gpu_info
            .get_or_init(|| {
                #[cfg(windows)]
                let info = unsafe { win_telem::query_dxgi_primary_gpu() };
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

    fn query_cpu(&self) -> CpuTelemetry {
        #[cfg(windows)]
        {
            let info = self
                .static_cpu
                .get_or_init(win_telem::query_static_cpu_info);

            let current = unsafe { win_telem::query_cpu_performance(info.logical_cores) };
            let mut per_core_percent = Vec::new();
            let mut usage_percent = 0.0f32;

            if let Some(curr) = current {
                if let Ok(mut prev_guard) = self.prev_cpu_perf.lock() {
                    if let Some(ref prev) = *prev_guard {
                        let n = curr.len().min(prev.len());
                        let mut sum_busy = 0i64;
                        let mut sum_total = 0i64;
                        per_core_percent.reserve(n);

                        for i in 0..n {
                            let d_idle = curr[i].idle_time.saturating_sub(prev[i].idle_time);
                            let d_kernel = curr[i].kernel_time.saturating_sub(prev[i].kernel_time);
                            let d_user = curr[i].user_time.saturating_sub(prev[i].user_time);
                            let d_total = d_kernel.saturating_add(d_user);
                            let d_busy = d_total.saturating_sub(d_idle).max(0);

                            sum_busy = sum_busy.saturating_add(d_busy);
                            sum_total = sum_total.saturating_add(d_total.max(0));

                            let pct = if d_total > 0 {
                                ((d_busy as f64 / d_total as f64) * 100.0).clamp(0.0, 100.0) as f32
                            } else {
                                0.0
                            };
                            per_core_percent.push(pct.round());
                        }

                        if sum_total > 0 {
                            usage_percent = (((sum_busy as f64 / sum_total as f64) * 100.0)
                                .clamp(0.0, 100.0)
                                .round()) as f32;
                        }
                    }
                    *prev_guard = Some(curr);
                }
            }

            CpuTelemetry {
                model: info.model.clone(),
                physical_cores: info.physical_cores,
                logical_cores: info.logical_cores,
                usage_percent,
                per_core_percent,
                base_speed_mhz: info.base_speed_mhz,
            }
        }

        #[cfg(not(windows))]
        {
            CpuTelemetry {
                model: "Processor".to_string(),
                physical_cores: 4,
                logical_cores: 4,
                usage_percent: 0.0,
                per_core_percent: Vec::new(),
                base_speed_mhz: 0,
            }
        }
    }

    fn query_gpu(&self) -> Option<GpuTelemetry> {
        // Reuse recent GPU telemetry within 2s (or 3.5s when falling back to nvidia-smi)
        let cache_ttl = if self.nvml_failed.load(Ordering::Relaxed) {
            Duration::from_millis(3500)
        } else {
            Duration::from_millis(1400)
        };

        if let Ok(guard) = self.cached_gpu.lock() {
            if let Some((time, ref gpu)) = *guard {
                if time.elapsed() < cache_ttl {
                    return Some(gpu.clone());
                }
            }
        }

        let dxgi_info = self.get_or_init_dxgi_gpu_info();

        #[cfg(windows)]
        if self.has_nvidia.load(Ordering::Relaxed) {
            // 1. Prefer zero-spawn in-process NVML DLL
            if !self.nvml_failed.load(Ordering::Relaxed) {
                if let Ok(mut nvml_guard) = self.nvml.lock() {
                    if nvml_guard.is_none() {
                        *nvml_guard = unsafe { win_telem::NvmlSession::open() };
                        if nvml_guard.is_none() {
                            self.nvml_failed.store(true, Ordering::Relaxed);
                        }
                    }
                    if let Some(ref session) = *nvml_guard {
                        if let Some(gpu) = unsafe { session.query() } {
                            if let Ok(mut cache) = self.cached_gpu.lock() {
                                *cache = Some((Instant::now(), gpu.clone()));
                            }
                            return Some(gpu);
                        }
                    }
                }
            }

            // 2. Fallback to nvidia-smi only if NVML DLL wasn't available
            if let Some(gpu) = win_telem::query_nvidia_smi_fallback() {
                if let Ok(mut cache) = self.cached_gpu.lock() {
                    *cache = Some((Instant::now(), gpu.clone()));
                }
                return Some(gpu);
            }
        }

        // 3. Fallback to native DXGI adapter info for AMD, Intel, or non-NVML GPUs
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

            if let Ok(mut cache) = self.cached_gpu.lock() {
                *cache = Some((Instant::now(), gpu.clone()));
            }
            return Some(gpu);
        }

        None
    }

    fn get_cached_disks(&self) -> Vec<DiskTelemetry> {
        let mut guard = self.cached_disks.lock().unwrap();
        if let Some((time, ref disks)) = *guard {
            if time.elapsed() < Duration::from_secs(30) {
                return disks.clone();
            }
        }

        #[cfg(windows)]
        let disks = unsafe { win_telem::query_disks() };
        #[cfg(not(windows))]
        let disks = Vec::new();

        *guard = Some((Instant::now(), disks.clone()));
        disks
    }

    pub fn get_metrics(&self) -> SystemMetrics {
        if let Ok(guard) = self.latest_snapshot.lock() {
            if let Some((time, ref snapshot)) = *guard {
                if time.elapsed() < Duration::from_millis(800) {
                    return snapshot.clone();
                }
            }
        }

        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();

        let cpu = self.query_cpu();

        #[cfg(windows)]
        let memory = unsafe { win_telem::query_memory() };
        #[cfg(not(windows))]
        let memory = MemoryTelemetry {
            total_bytes: 0,
            used_bytes: 0,
            available_bytes: 0,
            usage_percent: 0.0,
        };

        let disks = self.get_cached_disks();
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
        let _ = std::thread::Builder::new()
            .name("telemetry".into())
            .stack_size(128 * 1024)
            .spawn(move || loop {
                // Block completely with ZERO CPU wakeups until subscribed AND window is visible
                {
                    let mut st = match service.active_state.lock() {
                        Ok(g) => g,
                        Err(_) => break,
                    };
                    while !(st.0 && st.1) {
                        st = match service.wake_cond.wait(st) {
                            Ok(g) => g,
                            Err(_) => return,
                        };
                    }
                }

                let metrics = service.get_metrics();
                let _ = app_handle.emit("system:metrics-updated", &metrics);

                // Interruptible wait for 1500ms so unsubscribe/hide pauses immediately
                if let Ok(st) = service.active_state.lock() {
                    let _ = service
                        .wake_cond
                        .wait_timeout(st, Duration::from_millis(1500));
                }
            });
    }
}
