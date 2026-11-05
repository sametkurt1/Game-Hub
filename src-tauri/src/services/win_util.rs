#[cfg(windows)]
pub mod win_impl {
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::path::Path;
    use std::ptr;
    use windows_sys::Win32::Foundation::{
        CloseHandle, BOOL, FALSE, HANDLE, INVALID_HANDLE_VALUE,
    };
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, QueryInformationJobObject,
        JobObjectBasicAccountingInformation, JOBOBJECT_BASIC_ACCOUNTING_INFORMATION,
    };
    use windows_sys::Win32::System::ProcessStatus::EnumProcesses;
    use windows_sys::Win32::UI::Shell::{
        ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    /// Safe RAII wrapper for Win32 HANDLE ensuring CloseHandle is called on drop.
    /// The inner HANDLE is kept private to guarantee single-ownership encapsulation.
    #[derive(Debug)]
    pub struct AutoHandle(HANDLE);

    /// SAFETY: A Win32 HANDLE is an opaque integer index into the kernel process handle table.
    /// In Windows, kernel handles are valid across all threads within the same process.
    /// Transferring ownership of an AutoHandle to another thread is completely safe because
    /// kernel handles do not retain any thread-affinity or thread-local storage.
    unsafe impl Send for AutoHandle {}

    // NOTE: `unsafe impl Sync for AutoHandle` is deliberately OMITTED.
    // Concurrent shared immutable access (&AutoHandle) across threads is not required
    // anywhere in the application. AutoHandle is held behind exclusive locks (Mutex)
    // or exclusively owned. Adhering to the principle of least privilege, Sync is omitted.

    impl AutoHandle {
        pub fn new(handle: HANDLE) -> Self {
            Self(handle)
        }

        pub fn is_valid(&self) -> bool {
            !self.0.is_null() && self.0 != INVALID_HANDLE_VALUE
        }

        pub fn handle(&self) -> HANDLE {
            self.0
        }

        /// Relinquishes ownership of the underlying HANDLE without closing it.
        pub fn into_raw(mut self) -> HANDLE {
            let h = self.0;
            self.0 = ptr::null_mut();
            std::mem::forget(self);
            h
        }

        /// Legacy alias for into_raw
        pub fn take(self) -> HANDLE {
            self.into_raw()
        }
    }

    impl Drop for AutoHandle {
        fn drop(&mut self) {
            if self.is_valid() {
                unsafe {
                    CloseHandle(self.0);
                }
                self.0 = ptr::null_mut();
            }
        }
    }

    /// Windows Job Object helper to monitor a game and all of its spawned child processes.
    pub struct GameJobTracker {
        job: AutoHandle,
    }

    impl GameJobTracker {
        pub fn create() -> Option<Self> {
            unsafe {
                let h_job = CreateJobObjectW(ptr::null(), ptr::null());
                let auto = AutoHandle::new(h_job);
                if auto.is_valid() {
                    Some(Self { job: auto })
                } else {
                    None
                }
            }
        }

        pub fn assign_process(&self, h_process: HANDLE) -> bool {
            if h_process.is_null() || h_process == INVALID_HANDLE_VALUE {
                return false;
            }
            unsafe {
                AssignProcessToJobObject(self.job.handle(), h_process) != FALSE
            }
        }

        /// Returns the number of currently active processes within this job tree.
        pub fn active_process_count(&self) -> u32 {
            unsafe {
                let mut info: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = std::mem::zeroed();
                let ok = QueryInformationJobObject(
                    self.job.handle(),
                    JobObjectBasicAccountingInformation,
                    &mut info as *mut _ as *mut c_void,
                    size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32,
                    ptr::null_mut(),
                );

                if ok != FALSE {
                    info.ActiveProcesses
                } else {
                    0
                }
            }
        }
    }

    /// Launches an executable requesting UAC elevation (Error 740) via ShellExecuteExW.
    pub unsafe fn launch_elevated(exe_path: &Path, working_dir: &Path) -> Result<AutoHandle, String> {
        use std::os::windows::ffi::OsStrExt;

        let wide_exe: Vec<u16> = exe_path.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
        let wide_dir: Vec<u16> = working_dir.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
        let wide_verb: Vec<u16> = "runas".encode_utf16().chain(std::iter::once(0)).collect();

        let mut info: SHELLEXECUTEINFOW = std::mem::zeroed();
        info.cbSize = size_of::<SHELLEXECUTEINFOW>() as u32;
        info.fMask = SEE_MASK_NOCLOSEPROCESS;
        info.lpVerb = wide_verb.as_ptr();
        info.lpFile = wide_exe.as_ptr();
        info.lpDirectory = wide_dir.as_ptr();
        info.nShow = SW_SHOWNORMAL;

        if ShellExecuteExW(&mut info) != 0 && !info.hProcess.is_null() {
            Ok(AutoHandle::new(info.hProcess))
        } else {
            let err = windows_sys::Win32::Foundation::GetLastError();
            if err == 1223 {
                Err("Kullanıcı yönetici izni isteğini (UAC) iptal etti.".to_string())
            } else {
                Err(format!("UAC başlatma hatası: Win32 error {}", err))
            }
        }
    }

    /// Dynamically expands buffer to enumerate all system process IDs safely without truncation.
    pub unsafe fn get_all_pids_dynamic() -> Vec<u32> {
        let mut capacity = 1024usize;

        loop {
            let mut pids = vec![0u32; capacity];
            let mut bytes_returned = 0u32;
            let buf_size = (pids.len() * size_of::<u32>()) as u32;

            if EnumProcesses(pids.as_mut_ptr(), buf_size, &mut bytes_returned) == FALSE {
                return Vec::new();
            }

            // If the buffer was large enough, bytes_returned is strictly less than buffer capacity
            if bytes_returned < buf_size {
                let count = (bytes_returned as usize) / size_of::<u32>();
                pids.truncate(count);
                return pids;
            }

            // Buffer was saturated; double capacity and retry
            capacity *= 2;
            if capacity > 65536 {
                let count = (bytes_returned as usize) / size_of::<u32>();
                pids.truncate(count);
                return pids;
            }
        }
    }
}
