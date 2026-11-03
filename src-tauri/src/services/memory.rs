use crate::models::{CleanRamResult, TrimMemoryResult};

#[cfg(windows)]
mod win_impl {
    use super::*;
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::ptr;
    use windows_sys::Win32::Foundation::{CloseHandle, BOOL, FALSE, HANDLE, HMODULE, LUID};
    use windows_sys::Win32::Security::{
        AdjustTokenPrivileges, LookupPrivilegeValueW, LUID_AND_ATTRIBUTES, TOKEN_ADJUST_PRIVILEGES,
        TOKEN_PRIVILEGES, TOKEN_QUERY,
    };
    use windows_sys::Win32::System::Memory::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    use windows_sys::Win32::System::ProcessStatus::{EmptyWorkingSet, EnumProcesses};
    use windows_sys::Win32::System::SystemInformation::GetModuleHandleA;
    use windows_sys::Win32::System::Threading::{
        GetCurrentProcess, OpenProcess, OpenProcessToken, PROCESS_QUERY_INFORMATION,
        PROCESS_SET_QUOTA,
    };

    // NtSetSystemInformation signature for flushing memory lists
    type NtSetSystemInformationFn = unsafe extern "system" fn(
        system_information_class: i32,
        system_information: *const c_void,
        system_information_length: u32,
    ) -> i32;

    // SetSystemFileCacheSize signature
    type SetSystemFileCacheSizeFn = unsafe extern "system" fn(
        minimum_file_cache_size: usize,
        maximum_file_cache_size: usize,
        flags: u32,
    ) -> BOOL;

    unsafe fn enable_privilege(priv_name: &str) -> bool {
        let mut token: HANDLE = ptr::null_mut();
        if OpenProcessToken(
            GetCurrentProcess(),
            TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY,
            &mut token,
        ) == FALSE
        {
            return false;
        }

        let wide_name: Vec<u16> = priv_name.encode_utf16().chain(std::iter::once(0)).collect();
        let mut luid = LUID {
            LowPart: 0,
            HighPart: 0,
        };

        let ok = LookupPrivilegeValueW(ptr::null(), wide_name.as_ptr(), &mut luid);
        if ok == FALSE {
            CloseHandle(token);
            return false;
        }

        let mut tp = TOKEN_PRIVILEGES {
            PrivilegeCount: 1,
            Privileges: [LUID_AND_ATTRIBUTES {
                Luid: luid,
                Attributes: 0x00000002, // SE_PRIVILEGE_ENABLED
            }],
        };

        let adjusted = AdjustTokenPrivileges(
            token,
            FALSE,
            &mut tp,
            size_of::<TOKEN_PRIVILEGES>() as u32,
            ptr::null_mut(),
            ptr::null_mut(),
        );

        CloseHandle(token);
        adjusted != FALSE
    }

    unsafe fn purge_standby_list() {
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
                let _ = nt_set_system_info(80, &command as *const _ as *const c_void, 4);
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

            // Try acquiring elevation privileges to trim across system apps and standby lists
            enable_privilege("SeIncreaseQuotaPrivilege");
            enable_privilege("SeProfileSingleProcessPrivilege");

            // 1. Purge Standby List and clear system file cache
            purge_standby_list();

            // 2. Trim Game Hub's own working set
            let current = GetCurrentProcess();
            EmptyWorkingSet(current);

            // 3. Enumerate and trim all accessible user-mode processes
            let mut pids = vec![0u32; 2048];
            let mut bytes_returned: u32 = 0;

            if EnumProcesses(
                pids.as_mut_ptr(),
                (pids.len() * size_of::<u32>()) as u32,
                &mut bytes_returned,
            ) != FALSE
            {
                let count = (bytes_returned as usize) / size_of::<u32>();
                for &pid in &pids[..count] {
                    // Skip System Idle (0), System (4), and active excluded games
                    if pid <= 4 || exclude_pids.contains(&pid) {
                        continue;
                    }

                    let h_proc = OpenProcess(
                        PROCESS_QUERY_INFORMATION | PROCESS_SET_QUOTA,
                        FALSE,
                        pid,
                    );
                    if !h_proc.is_null() {
                        EmptyWorkingSet(h_proc);
                        CloseHandle(h_proc);
                    }
                }
            }

            let mem_after = get_used_memory_bytes();
            let freed_bytes = mem_before.saturating_sub(mem_after);
            let freed_mb = (freed_bytes as f64) / (1024.0 * 1024.0);

            let message = if freed_bytes > 0 {
                format!("{:.0} MB RAM ve Standby önbelleği başarıyla temizlendi.", freed_mb)
            } else {
                "Sistem belleği ve çalışma kümeleri optimize edildi.".to_string()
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
