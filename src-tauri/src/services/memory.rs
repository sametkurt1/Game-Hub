use crate::models::{CleanRamResult, TrimMemoryResult};

#[cfg(windows)]
mod win_impl {
    use super::*;
    use crate::services::win_util::win_impl::{get_all_pids_dynamic, AutoHandle};
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::ptr;
    use windows_sys::Win32::Foundation::{BOOL, FALSE, HANDLE, HMODULE, LUID, SetLastError, GetLastError};
    use windows_sys::Win32::Security::{
        AdjustTokenPrivileges, LookupPrivilegeValueW, LUID_AND_ATTRIBUTES, TOKEN_ADJUST_PRIVILEGES,
        TOKEN_PRIVILEGES, TOKEN_QUERY,
    };
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleA;
    use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    use windows_sys::Win32::System::ProcessStatus::EmptyWorkingSet;
    use windows_sys::Win32::System::Threading::{
        GetCurrentProcess, OpenProcess, OpenProcessToken, PROCESS_QUERY_INFORMATION,
        PROCESS_SET_QUOTA,
    };

    const ERROR_NOT_ALL_ASSIGNED: u32 = 1300;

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

    unsafe fn purge_standby_list() -> bool {
        let mut standby_ok = false;
        let ntdll: HMODULE = GetModuleHandleA(b"ntdll.dll\0".as_ptr());
        if !ntdll.is_null() {
            let proc = windows_sys::Win32::System::LibraryLoader::GetProcAddress(
                ntdll,
                b"NtSetSystemInformation\0".as_ptr(),
            );
            if let Some(func) = proc {
                let nt_set_system_info: NtSetSystemInformationFn = std::mem::transmute(func);
                // SystemMemoryListInformation = 80, MemoryPurgeStandbyList = 4
                let command: i32 = 4;
                let status = nt_set_system_info(80, &command as *const _ as *const c_void, 4);
                if status >= 0 {
                    standby_ok = true;
                }
            }
        }

        let kernel32: HMODULE = GetModuleHandleA(b"kernel32.dll\0".as_ptr());
        if !kernel32.is_null() {
            let proc = windows_sys::Win32::System::LibraryLoader::GetProcAddress(
                kernel32,
                b"SetSystemFileCacheSize\0".as_ptr(),
            );
            if let Some(func) = proc {
                let set_cache: SetSystemFileCacheSizeFn = std::mem::transmute(func);
                let _ = set_cache(usize::MAX, usize::MAX, 0);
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

    pub fn trim_working_set() -> TrimMemoryResult {
        unsafe {
            let current = GetCurrentProcess();
            let ok = EmptyWorkingSet(current);
            if ok != FALSE {
                TrimMemoryResult {
                    success: true,
                    message: "Game Hub bellek kullanımı optimize edildi.".to_string(),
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

            let has_quota_priv = enable_privilege("SeIncreaseQuotaPrivilege");
            let _has_profile_priv = enable_privilege("SeProfileSingleProcessPrivilege");

            // 1. Purge Standby List and flush system file cache
            let standby_purged = purge_standby_list();

            // 2. Trim Game Hub's own working set
            let current = GetCurrentProcess();
            let hub_trimmed = EmptyWorkingSet(current) != FALSE;

            // 3. Selectively trim background processes if quota privilege was acquired
            let mut trimmed_count = 0usize;
            if has_quota_priv {
                let pids = get_all_pids_dynamic();
                for &pid in &pids {
                    // Skip System Idle (0), System (4), and active excluded games
                    if pid <= 4 || exclude_pids.contains(&pid) {
                        continue;
                    }

                    let h_proc = OpenProcess(
                        PROCESS_QUERY_INFORMATION | PROCESS_SET_QUOTA,
                        FALSE,
                        pid,
                    );
                    let auto_proc = AutoHandle::new(h_proc);
                    if auto_proc.is_valid() {
                        if EmptyWorkingSet(auto_proc.handle()) != FALSE {
                            trimmed_count += 1;
                        }
                    }
                }
            }

            let mem_after = get_used_memory_bytes();
            let freed_bytes = mem_before.saturating_sub(mem_after);
            let freed_mb = (freed_bytes as f64) / (1024.0 * 1024.0);

            if !standby_purged && !hub_trimmed && trimmed_count == 0 {
                return CleanRamResult {
                    success: false,
                    freed_bytes: 0,
                    message: "Yetersiz izinler nedeniyle RAM temizleme tamamlanamadı (Yönetici olarak çalıştırmayı deneyin).".to_string(),
                };
            }

            let message = if freed_bytes > 0 {
                format!("{:.0} MB RAM ve önbellek başarıyla temizlendi.", freed_mb)
            } else if standby_purged {
                "Standby önbellek listesi ve çalışma kümeleri optimize edildi.".to_string()
            } else {
                "Game Hub bellek kullanımı optimize edildi.".to_string()
            };

            CleanRamResult {
                success: true,
                freed_bytes,
                message,
            }
        }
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
