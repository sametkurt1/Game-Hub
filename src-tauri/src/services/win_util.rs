#[cfg(windows)]
pub mod win_impl {
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::path::Path;
    use std::ptr;
    use windows_sys::Win32::Foundation::{
        CloseHandle, FALSE, HANDLE, INVALID_HANDLE_VALUE,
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

    /// Collects all PIDs in the process subtrees rooted at `root_pids` (including the roots themselves).
    /// Used to accurately locate and trim only this Game Hub instance's WebView2 child processes.
    pub unsafe fn get_process_tree_pids(root_pids: &[u32]) -> Vec<u32> {
        use windows_sys::Win32::System::Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
            TH32CS_SNAPPROCESS,
        };

        let mut tree: Vec<u32> = root_pids.iter().copied().filter(|&p| p > 4).collect();
        if tree.is_empty() {
            return tree;
        }

        let snap_raw = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        let snap = AutoHandle::new(snap_raw);
        if !snap.is_valid() {
            return tree;
        }

        let mut edges: Vec<(u32, u32)> = Vec::with_capacity(256);
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;

        if Process32FirstW(snap.handle(), &mut entry) != FALSE {
            loop {
                edges.push((entry.th32ParentProcessID, entry.th32ProcessID));
                if Process32NextW(snap.handle(), &mut entry) == FALSE {
                    break;
                }
            }
        }

        // BFS from root_pids down through all descendants
        let mut idx = 0;
        while idx < tree.len() {
            let parent = tree[idx];
            idx += 1;
            for &(ppid, pid) in &edges {
                if ppid == parent && pid > 4 && !tree.contains(&pid) {
                    tree.push(pid);
                }
            }
        }

        tree
    }

    /// Zero-dependency native Windows single-instance guard backed by a `Local\` named Mutex
    /// and auto-reset Event. Keeps 0% CPU (blocked in `WaitForSingleObject`) and allows a
    /// non-elevated 2nd launch to wake & focus an already running (even elevated or tray-hidden) instance.
    pub struct SingleInstanceGuard {
        _mutex: AutoHandle,
        show_event: Option<AutoHandle>,
    }

    impl SingleInstanceGuard {
        const MUTEX_NAME: &'static str = "Local\\GameHub_SingleInstance_Mutex_v1";
        const SHOW_EVENT_NAME: &'static str = "Local\\GameHub_ShowWindow_Event_v1";

        /// Attempts to become the single running instance.
        /// Returns `Some(guard)` for the primary instance, or `None` after signaling the
        /// already-running instance to restore and focus its window.
        pub fn acquire_or_notify() -> Option<Self> {
            use windows_sys::Win32::Foundation::{
                GetLastError, ERROR_ACCESS_DENIED, ERROR_ALREADY_EXISTS, TRUE,
            };
            use windows_sys::Win32::Security::{
                InitializeSecurityDescriptor, SetSecurityDescriptorDacl, SECURITY_ATTRIBUTES,
                SECURITY_DESCRIPTOR,
            };
            use windows_sys::Win32::System::Threading::{
                CreateEventW, CreateMutexW, OpenEventW, SetEvent, EVENT_MODIFY_STATE,
            };
            use windows_sys::Win32::UI::WindowsAndMessaging::{
                AllowSetForegroundWindow, ASFW_ANY,
            };

            let mutex_wide: Vec<u16> = Self::MUTEX_NAME
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();
            let event_wide: Vec<u16> = Self::SHOW_EVENT_NAME
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();

            unsafe {
                // Scoped to the current user's `Local\` session; NULL DACL allows a standard-user
                // second launch to signal an elevated (Administrator) primary instance in the same session.
                let mut sd: SECURITY_DESCRIPTOR = std::mem::zeroed();
                let sd_ok = InitializeSecurityDescriptor(&mut sd as *mut _ as *mut c_void, 1) != FALSE
                    && SetSecurityDescriptorDacl(
                        &mut sd as *mut _ as *mut c_void,
                        TRUE,
                        ptr::null(),
                        FALSE,
                    ) != FALSE;

                let sa = SECURITY_ATTRIBUTES {
                    nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
                    lpSecurityDescriptor: if sd_ok {
                        &mut sd as *mut _ as *mut c_void
                    } else {
                        ptr::null_mut()
                    },
                    bInheritHandle: FALSE,
                };
                let sa_ptr = if sd_ok { &sa as *const _ } else { ptr::null() };

                let h_mutex = CreateMutexW(sa_ptr, FALSE, mutex_wide.as_ptr());
                let err = GetLastError();

                if err == ERROR_ALREADY_EXISTS || (h_mutex.is_null() && err == ERROR_ACCESS_DENIED) {
                    if !h_mutex.is_null() {
                        CloseHandle(h_mutex);
                    }
                    // Grant foreground permission from this newly launched process to the existing one
                    let _ = AllowSetForegroundWindow(ASFW_ANY);
                    let h_ev = OpenEventW(EVENT_MODIFY_STATE, FALSE, event_wide.as_ptr());
                    let auto_ev = AutoHandle::new(h_ev);
                    if auto_ev.is_valid() {
                        let _ = SetEvent(auto_ev.handle());
                    }
                    return None;
                }

                let mutex_guard = AutoHandle::new(h_mutex);
                let h_event = CreateEventW(sa_ptr, FALSE, FALSE, event_wide.as_ptr());
                let show_event = AutoHandle::new(h_event);

                Some(Self {
                    _mutex: mutex_guard,
                    show_event: if show_event.is_valid() {
                        Some(show_event)
                    } else {
                        None
                    },
                })
            }
        }

        /// Takes the wake event handle so it can be moved into the listener thread while
        /// `SingleInstanceGuard` remains alive for the full lifetime of the process.
        pub fn take_show_event(&mut self) -> Option<AutoHandle> {
            self.show_event.take()
        }

        /// Spawns a 64 KB stack kernel-blocked listener (0% CPU idle) that invokes `on_show`
        /// whenever a second launch attempts to open the executable.
        pub fn spawn_show_listener<F>(show_event: Option<AutoHandle>, on_show: F)
        where
            F: Fn() + Send + 'static,
        {
            if let Some(ev) = show_event {
                let _ = std::thread::Builder::new()
                    .name("single-instance".into())
                    .stack_size(64 * 1024)
                    .spawn(move || {
                        use windows_sys::Win32::System::Threading::{
                            WaitForSingleObject, INFINITE,
                        };
                        const WAIT_OBJECT_0: u32 = 0;
                        loop {
                            let res = unsafe { WaitForSingleObject(ev.handle(), INFINITE) };
                            if res == WAIT_OBJECT_0 {
                                on_show();
                            } else {
                                break;
                            }
                        }
                    });
            }
        }
    }
}
