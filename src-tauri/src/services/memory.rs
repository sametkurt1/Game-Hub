use crate::models::{CleanRamResult, TrimMemoryResult};

#[cfg(windows)]
mod win_impl {
    use super::*;
    use crate::services::win_util::win_impl::{
        get_all_pids_dynamic, get_process_tree_pids, AutoHandle,
    };
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::ptr;
    use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
    use windows_sys::Win32::Foundation::{
        GetLastError, SetLastError, BOOL, FALSE, HANDLE, HMODULE, LUID,
    };
    use windows_sys::Win32::Security::{
        AdjustTokenPrivileges, LookupPrivilegeValueW, LUID_AND_ATTRIBUTES,
        TOKEN_ADJUST_PRIVILEGES, TOKEN_PRIVILEGES, TOKEN_QUERY,
    };
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleA;
    use windows_sys::Win32::System::ProcessStatus::EmptyWorkingSet;
    use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    use windows_sys::Win32::System::Threading::{
        GetCurrentProcess, OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION,
        PROCESS_SET_QUOTA,
    };

    static WEBVIEW_BROWSER_PID: AtomicU32 = AtomicU32::new(0);
    static WEBVIEW_SUSPENDED: AtomicBool = AtomicBool::new(false);

    pub fn register_webview_browser_pid(pid: u32) {
        if pid > 4 {
            WEBVIEW_BROWSER_PID.store(pid, Ordering::Relaxed);
        }
    }

    pub fn is_webview_suspended() -> bool {
        WEBVIEW_SUSPENDED.load(Ordering::Relaxed)
    }

    type NtSetSystemInformationFn = unsafe extern "system" fn(
        system_information_class: i32,
        system_information: *const c_void,
        system_information_length: u32,
    ) -> i32;

    type SetSystemFileCacheSizeFn = unsafe extern "system" fn(
        minimum_file_cache_size: usize,
        maximum_file_cache_size: usize,
        flags: u32,
    ) -> BOOL;

    unsafe fn enable_privilege(priv_name: &str) -> bool {
        let mut token_raw: HANDLE = ptr::null_mut();
        if OpenProcessToken(
            GetCurrentProcess(),
            TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY,
            &mut token_raw,
        ) == FALSE
        {
            return false;
        }

        let token = AutoHandle::new(token_raw);

        let wide_name: Vec<u16> = priv_name.encode_utf16().chain(std::iter::once(0)).collect();
        let mut luid = LUID {
            LowPart: 0,
            HighPart: 0,
        };

        if LookupPrivilegeValueW(ptr::null(), wide_name.as_ptr(), &mut luid) == FALSE {
            return false;
        }

        let mut tp = TOKEN_PRIVILEGES {
            PrivilegeCount: 1,
            Privileges: [LUID_AND_ATTRIBUTES {
                Luid: luid,
                Attributes: 0x00000002, // SE_PRIVILEGE_ENABLED
            }],
        };

        SetLastError(0);
        let adjusted = AdjustTokenPrivileges(
            token.handle(),
            FALSE,
            &mut tp,
            size_of::<TOKEN_PRIVILEGES>() as u32,
            ptr::null_mut(),
            ptr::null_mut(),
        );

        let last_err = GetLastError();
        adjusted != FALSE && last_err == 0
    }

    /// Flushes Windows system file cache, modified page list, and standby lists
    /// (succeeds when elevated with SeProfileSingleProcessPrivilege / SeIncreaseQuotaPrivilege).
    unsafe fn purge_kernel_memory_lists(flush_all_working_sets: bool) -> bool {
        let mut standby_ok = false;

        let kernel32: HMODULE = GetModuleHandleA(b"kernel32.dll\0".as_ptr());
        if !kernel32.is_null() {
            if let Some(func) = windows_sys::Win32::System::LibraryLoader::GetProcAddress(
                kernel32,
                b"SetSystemFileCacheSize\0".as_ptr(),
            ) {
                let set_cache: SetSystemFileCacheSizeFn = std::mem::transmute(func);
                let _ = set_cache(usize::MAX, usize::MAX, 0);
            }
        }

        let ntdll: HMODULE = GetModuleHandleA(b"ntdll.dll\0".as_ptr());
        if !ntdll.is_null() {
            if let Some(func) = windows_sys::Win32::System::LibraryLoader::GetProcAddress(
                ntdll,
                b"NtSetSystemInformation\0".as_ptr(),
            ) {
                let nt_set_system_info: NtSetSystemInformationFn = std::mem::transmute(func);
                // SystemMemoryListInformation = 80:
                //   2 = MemoryEmptyWorkingSets (only when no active game is running)
                //   3 = MemoryFlushModifiedList
                //   4 = MemoryPurgeStandbyList
                //   5 = MemoryPurgeLowPriorityStandbyList
                if flush_all_working_sets {
                    let cmd_empty_ws: i32 = 2;
                    let _ = nt_set_system_info(80, &cmd_empty_ws as *const _ as *const c_void, 4);
                }

                let cmd_flush_mod: i32 = 3;
                let _ = nt_set_system_info(80, &cmd_flush_mod as *const _ as *const c_void, 4);

                let cmd_purge_standby: i32 = 4;
                if nt_set_system_info(80, &cmd_purge_standby as *const _ as *const c_void, 4) >= 0 {
                    standby_ok = true;
                }

                let cmd_purge_low: i32 = 5;
                if nt_set_system_info(80, &cmd_purge_low as *const _ as *const c_void, 4) >= 0 {
                    standby_ok = true;
                }
            }
        }

        standby_ok
    }

    unsafe fn get_used_memory_bytes() -> u64 {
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
            status.ullTotalPhys.saturating_sub(status.ullAvailPhys)
        } else {
            0
        }
    }

    /// Trims Game Hub's Rust process AND all WebView2 child processes belonging to this instance.
    /// Does not require administrator privileges because all processes belong to the current user.
    pub unsafe fn trim_app_process_tree() -> usize {
        let mut trimmed = 0usize;

        // 1. Trim our own Rust host process
        if EmptyWorkingSet(GetCurrentProcess()) != FALSE {
            trimmed += 1;
        }

        // 2. Trim our WebView2 browser process + all its renderer/gpu/utility/network children
        let self_pid = std::process::id();
        let wv_pid = WEBVIEW_BROWSER_PID.load(Ordering::Relaxed);
        let mut roots = Vec::with_capacity(2);
        roots.push(self_pid);
        if wv_pid > 4 && wv_pid != self_pid {
            roots.push(wv_pid);
        }

        let tree_pids = get_process_tree_pids(&roots);
        for pid in tree_pids {
            if pid == self_pid || pid <= 4 {
                continue;
            }
            let h_proc = OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SET_QUOTA,
                FALSE,
                pid,
            );
            let auto_proc = AutoHandle::new(h_proc);
            if auto_proc.is_valid() && EmptyWorkingSet(auto_proc.handle()) != FALSE {
                trimmed += 1;
            }
        }

        trimmed
    }

    pub fn trim_working_set() -> TrimMemoryResult {
        unsafe {
            let trimmed = trim_app_process_tree();
            if trimmed > 0 {
                TrimMemoryResult {
                    success: true,
                    message: format!(
                        "Game Hub bellek kullanımı optimize edildi ({} işlem sıkıştırıldı).",
                        trimmed
                    ),
                }
            } else {
                TrimMemoryResult {
                    success: false,
                    message: "Bellek optimizasyonu yapılamadı.".to_string(),
                }
            }
        }
    }

    pub fn clean_ram_complete(exclude_pids: &[u32]) -> CleanRamResult {
        unsafe {
            let mem_before = get_used_memory_bytes();

            // Enable elevated privileges if available (non-admin still trims all user-session apps!)
            let _ = enable_privilege("SeDebugPrivilege");
            let _ = enable_privilege("SeIncreaseQuotaPrivilege");
            let _ = enable_privilege("SeProfileSingleProcessPrivilege");

            // Protect active running games AND all of their child processes from working-set trim
            let excluded_tree = get_process_tree_pids(exclude_pids);
            let self_pid = std::process::id();

            // 1. Trim ALL accessible user & background processes FIRST (works WITHOUT Admin too!)
            let mut trimmed_count = 0usize;
            if EmptyWorkingSet(GetCurrentProcess()) != FALSE {
                trimmed_count += 1;
            }

            let pids = get_all_pids_dynamic();
            for &pid in &pids {
                // Skip System Idle (0), System (4), self (already trimmed), and running game trees
                if pid <= 4 || pid == self_pid || excluded_tree.contains(&pid) {
                    continue;
                }

                let h_proc = OpenProcess(
                    PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SET_QUOTA,
                    FALSE,
                    pid,
                );
                let auto_proc = AutoHandle::new(h_proc);
                if auto_proc.is_valid() && EmptyWorkingSet(auto_proc.handle()) != FALSE {
                    trimmed_count += 1;
                }
            }

            // 2. Give Windows Memory Manager a moment to move trimmed pages to Standby/Modified lists
            std::thread::sleep(std::time::Duration::from_millis(150));

            // 3. Flush System File Cache, Modified List & Standby Lists AFTER trimming working sets
            // (Skip kernel-wide MemoryEmptyWorkingSets when a game is running so the game never stutters)
            let standby_purged = purge_kernel_memory_lists(excluded_tree.is_empty());

            // 4. Wait briefly for GlobalMemoryStatusEx counters to reflect reclaimed pages
            std::thread::sleep(std::time::Duration::from_millis(150));

            let mem_after = get_used_memory_bytes();
            let freed_bytes = mem_before.saturating_sub(mem_after);
            let freed_mb = (freed_bytes as f64) / (1024.0 * 1024.0);

            if !standby_purged && trimmed_count == 0 {
                return CleanRamResult {
                    success: false,
                    freed_bytes: 0,
                    message: "Yetersiz izinler nedeniyle RAM temizleme tamamlanamadı (Yönetici olarak çalıştırmayı deneyin).".to_string(),
                };
            }

            let message = if freed_mb >= 1024.0 {
                let freed_gb = freed_mb / 1024.0;
                if standby_purged {
                    format!(
                        "{:.2} GB RAM ve Standby önbelleği temizlendi ({} işlem).",
                        freed_gb, trimmed_count
                    )
                } else {
                    format!(
                        "{:.2} GB RAM temizlendi ({} işlem optimize edildi).",
                        freed_gb, trimmed_count
                    )
                }
            } else if freed_mb >= 1.0 {
                if standby_purged {
                    format!(
                        "{:.0} MB RAM ve Standby önbelleği temizlendi ({} işlem).",
                        freed_mb, trimmed_count
                    )
                } else {
                    format!(
                        "{:.0} MB RAM temizlendi ({} işlem optimize edildi).",
                        freed_mb, trimmed_count
                    )
                }
            } else if standby_purged {
                format!(
                    "Standby önbelleği ve {} işlemin çalışma kümesi optimize edildi.",
                    trimmed_count
                )
            } else {
                format!(
                    "{} işlemin çalışma kümesi optimize edildi (bellek zaten düşük seviyede).",
                    trimmed_count
                )
            };

            CleanRamResult {
                success: true,
                freed_bytes,
                message,
            }
        }
    }

    /// Configures WebView2 to run permanently in LOW memory usage target mode and captures
    /// the WebView2 BrowserProcessId so working-set trims cover all WebView2 child processes.
    pub fn configure_webview_low_memory(window: &tauri::WebviewWindow) {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
        };
        use windows_core::Interface;

        let _ = window.with_webview(|platform_webview| unsafe {
            let controller = platform_webview.controller();
            if let Ok(core) = controller.CoreWebView2() {
                let mut browser_pid: u32 = 0;
                if core.BrowserProcessId(&mut browser_pid).is_ok() {
                    register_webview_browser_pid(browser_pid);
                }

                if let Ok(wv19) = core.cast::<ICoreWebView2_19>() {
                    let _ = wv19.SetMemoryUsageTargetLevel(
                        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
                    );
                }
            }
        });
    }

    /// Suspends the WebView2 renderer when hidden/minimized (drops CPU to 0% & flushes JS/image caches),
    /// then trims the entire Game Hub + WebView2 process tree working sets.
    pub fn suspend_webview(window: &tauri::WebviewWindow) {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_19, ICoreWebView2_3, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
        };
        use webview2_com::TrySuspendCompletedHandler;
        use windows_core::Interface;

        if WEBVIEW_SUSPENDED.swap(true, Ordering::SeqCst) {
            // Already suspended; still trim working set
            unsafe {
                let _ = trim_app_process_tree();
            }
            return;
        }

        let _ = window.with_webview(|platform_webview| unsafe {
            let controller = platform_webview.controller();
            // WebView2 requires IsVisible = false before TrySuspend succeeds
            let _ = controller.SetIsVisible(false);

            if let Ok(core) = controller.CoreWebView2() {
                if let Ok(wv19) = core.cast::<ICoreWebView2_19>() {
                    let _ = wv19.SetMemoryUsageTargetLevel(
                        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
                    );
                }

                if let Ok(wv3) = core.cast::<ICoreWebView2_3>() {
                    let handler = TrySuspendCompletedHandler::create(Box::new(|_res, _ok| {
                        let _ = trim_app_process_tree();
                        Ok(())
                    }));
                    let _ = wv3.TrySuspend(&handler);
                }
            }

            let _ = trim_app_process_tree();
        });

        // Follow-up trim once Windows minimize / WebView2 TrySuspend transitions settle
        let _ = std::thread::Builder::new()
            .name("suspend-trim".into())
            .stack_size(64 * 1024)
            .spawn(|| {
                std::thread::sleep(std::time::Duration::from_millis(1500));
                if WEBVIEW_SUSPENDED.load(Ordering::Relaxed) {
                    unsafe {
                        let _ = trim_app_process_tree();
                    }
                }
            });
    }

    /// Instantly wakes up a suspended WebView2 when the window is restored/shown.
    pub fn resume_webview(window: &tauri::WebviewWindow) {
        use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_3;
        use windows_core::Interface;

        if !WEBVIEW_SUSPENDED.swap(false, Ordering::SeqCst) {
            return;
        }

        let _ = window.with_webview(|platform_webview| unsafe {
            let controller = platform_webview.controller();
            let _ = controller.SetIsVisible(true);
            if let Ok(core) = controller.CoreWebView2() {
                if let Ok(wv3) = core.cast::<ICoreWebView2_3>() {
                    let _ = wv3.Resume();
                }
            }
        });
    }
}

pub fn trim_working_set() -> TrimMemoryResult {
    #[cfg(windows)]
    {
        win_impl::trim_working_set()
    }
    #[cfg(not(windows))]
    {
        TrimMemoryResult {
            success: false,
            message: "RAM optimizasyonu yalnızca Windows sistemlerde desteklenir.".to_string(),
        }
    }
}

pub fn clean_ram_complete(exclude_pids: &[u32]) -> CleanRamResult {
    #[cfg(windows)]
    {
        win_impl::clean_ram_complete(exclude_pids)
    }
    #[cfg(not(windows))]
    {
        CleanRamResult {
            success: false,
            freed_bytes: 0,
            message: "RAM temizleme yalnızca Windows sistemlerde desteklenir.".to_string(),
        }
    }
}

#[cfg(windows)]
pub fn configure_webview_low_memory(window: &tauri::WebviewWindow) {
    win_impl::configure_webview_low_memory(window);
}

#[cfg(not(windows))]
pub fn configure_webview_low_memory(_window: &tauri::WebviewWindow) {}

#[cfg(windows)]
pub fn suspend_webview(window: &tauri::WebviewWindow) {
    win_impl::suspend_webview(window);
}

#[cfg(not(windows))]
pub fn suspend_webview(_window: &tauri::WebviewWindow) {}

#[cfg(windows)]
pub fn resume_webview(window: &tauri::WebviewWindow) {
    win_impl::resume_webview(window);
}

#[cfg(not(windows))]
pub fn resume_webview(_window: &tauri::WebviewWindow) {}

#[cfg(windows)]
pub fn is_webview_suspended() -> bool {
    win_impl::is_webview_suspended()
}

#[cfg(not(windows))]
pub fn is_webview_suspended() -> bool {
    false
}
