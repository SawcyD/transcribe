//! The execution boundary for learner code (and Flow's lab code): a Windows
//! AppContainer inside a Job object. The container has no capabilities, so
//! no network, and can open only what is granted to it: the app's own copy
//! of Python (`<root>/runtime`) and the run folders (`<root>/scratch`), read
//! and execute only. The job allows one process, caps memory, and is killed
//! at the time limit. Nothing here touches the user's Python or system.

use std::path::{Path, PathBuf};

/// Output kept from each stream (the end, where the summary is).
const OUTPUT_TAIL: u64 = 64 * 1024;
/// A run printing more than this is stopped: a print loop can't fill the disk.
const OUTPUT_CAP: u64 = 8 * 1024 * 1024;
/// Memory one run may commit.
const MEMORY_LIMIT: usize = 512 * 1024 * 1024;
/// The script each run starts, named so it can never be a lab module.
pub const ENTRY: &str = "flow-run.py";
/// Library folders a lab never needs, left out of the runtime copy.
const SKIPPED_LIB: [&str; 8] = ["site-packages", "test", "idlelib", "tkinter", "turtledemo", "ensurepip", "lib2to3", "__pycache__"];

/// What a run printed and how it ended.
#[derive(Debug, Default)]
pub struct Ran {
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
}

pub struct Sandbox {
    runtime: PathBuf,
    scratch: PathBuf,
}

/// Where the user's Python keeps its interpreter and its standard library.
/// On some installs (this one) they're in different folders.
fn locate(python: &[String]) -> Result<(PathBuf, PathBuf), String> {
    // An empty folder to start in, so nothing local shadows the library.
    let empty = std::env::temp_dir().join(format!("voiceflow-locate-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&empty).map_err(|error| error.to_string())?;
    let mut command = std::process::Command::new(&python[0]);
    command
        .args(&python[1..])
        // `os` is frozen into 3.13 and reports a guessed path, so the library
        // folder comes from `unittest`, which is really loaded from disk.
        .args(["-s", "-c", "import os, sys, unittest\nprint(getattr(sys, '_base_executable', None) or sys.executable)\nprint(os.path.dirname(os.path.dirname(unittest.__file__)))"])
        .current_dir(&empty)
        .stdin(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    let output = command.output();
    let _ = std::fs::remove_dir_all(&empty);
    let output = output.map_err(|error| format!("couldn't start Python: {error}"))?;
    let text = String::from_utf8_lossy(&output.stdout);
    let mut lines = text.lines().map(str::trim).filter(|line| !line.is_empty());
    let (Some(exe), Some(stdlib)) = (lines.next(), lines.next()) else {
        return Err("Python didn't say where it lives".into());
    };
    let (exe, stdlib) = (PathBuf::from(exe), PathBuf::from(stdlib));
    if !exe.is_file() || !stdlib.join("os.py").is_file() {
        return Err(format!("this Python is incomplete ({} has no standard library)", exe.display()));
    }
    if exe.components().any(|part| part.as_os_str().eq_ignore_ascii_case("WindowsApps")) {
        return Err("the Microsoft Store Python can't run in the sandbox; install Python from python.org".into());
    }
    Ok((exe, stdlib))
}

fn copy_tree(from: &Path, to: &Path, top: bool) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let name = entry.file_name();
        let name_text = name.to_string_lossy();
        if name_text == "__pycache__" || (top && SKIPPED_LIB.contains(&name_text.as_ref())) {
            continue;
        }
        if entry.file_type()?.is_dir() {
            copy_tree(&entry.path(), &to.join(&name), false)?;
        } else {
            std::fs::copy(entry.path(), to.join(&name))?;
        }
    }
    Ok(())
}

/// Copies the interpreter, its DLLs and its library into `runtime` (only
/// when the user's Python changed since the last copy).
fn copy_runtime(exe: &Path, stdlib: &Path, runtime: &Path, sid: &Sid) -> Result<(), String> {
    // ponytail: stamp is path+size+mtime, not sys.version; a same-size
    // in-place upgrade with an old mtime would be missed.
    let meta = std::fs::metadata(exe).map_err(|error| error.to_string())?;
    let stamp = format!("{}|{}|{:?}|{}", exe.display(), meta.len(), meta.modified().ok(), stdlib.display());
    let marker = runtime.join("version.txt");
    if std::fs::read_to_string(&marker).is_ok_and(|kept| kept == stamp) {
        return Ok(());
    }
    if runtime.exists() {
        std::fs::remove_dir_all(runtime).map_err(|error| format!("couldn't refresh the lab runtime: {error}"))?;
    }
    std::fs::create_dir_all(runtime).map_err(|error| error.to_string())?;
    // Granted while empty, so every copied file inherits the grant.
    grant(runtime, sid)?;
    let copy = || -> std::io::Result<()> {
        let exe_dir = exe.parent().unwrap_or(Path::new("."));
        for entry in std::fs::read_dir(exe_dir)?.flatten() {
            let name = entry.file_name().to_string_lossy().to_lowercase();
            let wanted = name == "python.exe" || (name.starts_with("python3") && name.ends_with(".dll")) || (name.starts_with("vcruntime") && name.ends_with(".dll"));
            if wanted && entry.path().is_file() {
                std::fs::copy(entry.path(), runtime.join(entry.file_name()))?;
            }
        }
        let home = stdlib.parent().unwrap_or(stdlib);
        let dlls = runtime.join("DLLs");
        std::fs::create_dir_all(&dlls)?;
        for folder in [exe_dir.join("DLLs"), home.join("DLLs")] {
            for entry in std::fs::read_dir(&folder).into_iter().flatten().flatten() {
                let name = entry.file_name().to_string_lossy().to_lowercase();
                if name.ends_with(".pyd") || name.ends_with(".dll") {
                    std::fs::copy(entry.path(), dlls.join(entry.file_name()))?;
                }
            }
        }
        copy_tree(stdlib, &runtime.join("Lib"), true)
    };
    copy().map_err(|error| format!("couldn't copy Python for the lab sandbox: {error}"))?;
    std::fs::write(&marker, stamp).map_err(|error| error.to_string())
}

/// Sets up the sandbox under `root`: the runtime copy, readable by any
/// AppContainer (it's just public Python), and an ungranted scratch folder.
/// Each run gets its own container, allowed into its own run folder only.
pub fn prepare(root: &Path, python: &[String]) -> Result<Sandbox, String> {
    let (exe, stdlib) = locate(python)?;
    let runtime = root.join("runtime");
    let scratch = root.join("scratch");
    std::fs::create_dir_all(&scratch).map_err(|error| error.to_string())?;
    copy_runtime(&exe, &stdlib, &runtime, &Sid::all_app_packages()?)?;
    Ok(Sandbox { runtime, scratch })
}

/// The app's sandbox, set up once under the app's labs folder. A failure
/// isn't kept, so labs work again once Python is fixed, without a restart.
pub fn shared(labs: &Path) -> Result<&'static Sandbox, String> {
    static SHARED: std::sync::OnceLock<Sandbox> = std::sync::OnceLock::new();
    if let Some(sandbox) = SHARED.get() {
        return Ok(sandbox);
    }
    let python = crate::labs::find_python().ok_or_else(|| "The lab sandbox isn't available, so lab code won't run: Python isn't installed or isn't on PATH.".to_owned())?;
    let sandbox = prepare(labs, &python).map_err(|problem| format!("The lab sandbox isn't available, so lab code won't run: {problem}."))?;
    Ok(SHARED.get_or_init(|| sandbox))
}

impl Sandbox {
    /// Writes `files` and the `entry` script into a fresh run folder and runs
    /// the entry in the container, killed at `limit`. The folder is deleted.
    pub fn run_python(&self, files: &[(String, Vec<u8>)], entry: &str, limit: std::time::Duration) -> Result<Ran, String> {
        let id = uuid::Uuid::new_v4().simple().to_string();
        let dir = self.scratch.join(format!("run-{id}"));
        // A container of its own: it can open this run's folder and nothing
        // of any other run, and its profile space is deleted afterwards.
        let name = format!("VoiceFlow.Labs.Run.{id}");
        let sid = Sid::container(&name)?;
        let ran = (|| {
            std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
            grant(&dir, &sid)?;
            for (file, content) in files {
                std::fs::write(dir.join(file), content).map_err(|error| error.to_string())?;
            }
            std::fs::write(dir.join(ENTRY), entry).map_err(|error| error.to_string())?;
            launch(&self.runtime, &dir, &sid, limit)
        })();
        let _ = std::fs::remove_dir_all(&dir);
        drop(sid);
        Sid::delete_container(&name);
        ran
    }
}

/// A SID and how to free it.
struct Sid(windows::Win32::Security::PSID, bool);

// The SID is read-only after creation.
unsafe impl Send for Sid {}
unsafe impl Sync for Sid {}

impl Sid {
    /// Creates a fresh AppContainer profile and returns its SID.
    fn container(name: &str) -> Result<Self, String> {
        use windows::core::{w, PCWSTR};
        use windows::Win32::Security::Isolation::{CreateAppContainerProfile, DeriveAppContainerSidFromAppContainerName};
        let wide_name = wide(std::ffi::OsStr::new(name));
        // SAFETY: NUL-terminated strings; the SID is owned and freed in Drop.
        unsafe {
            CreateAppContainerProfile(PCWSTR(wide_name.as_ptr()), w!("VoiceFlow Labs"), w!("Runs one Python code lab with no network and no access to your files."), None)
                .or_else(|_| DeriveAppContainerSidFromAppContainerName(PCWSTR(wide_name.as_ptr())))
                .map(|sid| Sid(sid, true))
                .map_err(|error| format!("couldn't create the sandbox profile: {error}"))
        }
    }

    /// Deletes a run's profile, with its folder and registry space.
    fn delete_container(name: &str) {
        let wide_name = wide(std::ffi::OsStr::new(name));
        // SAFETY: NUL-terminated name.
        unsafe {
            let _ = windows::Win32::Security::Isolation::DeleteAppContainerProfile(windows::core::PCWSTR(wide_name.as_ptr()));
        }
    }

    /// ALL APPLICATION PACKAGES: every AppContainer, for the public runtime.
    fn all_app_packages() -> Result<Self, String> {
        let mut sid = windows::Win32::Security::PSID::default();
        // SAFETY: constant SID string; the result is freed with LocalFree in Drop.
        unsafe { windows::Win32::Security::Authorization::ConvertStringSidToSidW(windows::core::w!("S-1-15-2-1"), &mut sid) }.map_err(|error| error.to_string())?;
        Ok(Sid(sid, false))
    }
}

impl Drop for Sid {
    fn drop(&mut self) {
        // SAFETY: container SIDs are freed with FreeSid, converted ones with LocalFree.
        unsafe {
            if self.1 {
                windows::Win32::Security::FreeSid(self.0);
            } else {
                windows::Win32::Foundation::LocalFree(Some(windows::Win32::Foundation::HLOCAL(self.0 .0)));
            }
        }
    }
}

fn wide(text: &std::ffi::OsStr) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    text.encode_wide().chain(std::iter::once(0)).collect()
}

/// Gives the container read+execute on a folder, inherited by what's inside.
fn grant(folder: &Path, sid: &Sid) -> Result<(), String> {
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::{LocalFree, ERROR_SUCCESS, HLOCAL};
    use windows::Win32::Security::Authorization::{
        GetNamedSecurityInfoW, SetEntriesInAclW, SetNamedSecurityInfoW, EXPLICIT_ACCESS_W, GRANT_ACCESS, NO_MULTIPLE_TRUSTEE, SE_FILE_OBJECT, TRUSTEE_IS_SID, TRUSTEE_IS_WELL_KNOWN_GROUP, TRUSTEE_W,
    };
    use windows::Win32::Security::{ACL, DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, SUB_CONTAINERS_AND_OBJECTS_INHERIT};
    use windows::Win32::Storage::FileSystem::{FILE_GENERIC_EXECUTE, FILE_GENERIC_READ};
    let path = wide(folder.as_os_str());
    // SAFETY: path is NUL-terminated; out-pointers are valid; buffers the API
    // allocates are released with LocalFree.
    unsafe {
        let mut old: *mut ACL = std::ptr::null_mut();
        let mut descriptor = PSECURITY_DESCRIPTOR::default();
        let status = GetNamedSecurityInfoW(PCWSTR(path.as_ptr()), SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, None, None, Some(&mut old), None, &mut descriptor);
        if status != ERROR_SUCCESS {
            return Err(format!("couldn't read permissions on {}: {status:?}", folder.display()));
        }
        let access = EXPLICIT_ACCESS_W {
            grfAccessPermissions: FILE_GENERIC_READ.0 | FILE_GENERIC_EXECUTE.0,
            grfAccessMode: GRANT_ACCESS,
            grfInheritance: SUB_CONTAINERS_AND_OBJECTS_INHERIT,
            Trustee: TRUSTEE_W {
                pMultipleTrustee: std::ptr::null_mut(),
                MultipleTrusteeOperation: NO_MULTIPLE_TRUSTEE,
                TrusteeForm: TRUSTEE_IS_SID,
                TrusteeType: TRUSTEE_IS_WELL_KNOWN_GROUP,
                ptstrName: PWSTR(sid.0 .0.cast()),
            },
        };
        let mut new: *mut ACL = std::ptr::null_mut();
        let status = SetEntriesInAclW(Some(&[access]), Some(old), &mut new);
        let result = if status == ERROR_SUCCESS {
            let status = SetNamedSecurityInfoW(PCWSTR(path.as_ptr()), SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, None, None, Some(new), None);
            if status == ERROR_SUCCESS { Ok(()) } else { Err(format!("couldn't grant the sandbox access to {}: {status:?}", folder.display())) }
        } else {
            Err(format!("couldn't build permissions for {}: {status:?}", folder.display()))
        };
        if !new.is_null() {
            LocalFree(Some(HLOCAL(new.cast())));
        }
        LocalFree(Some(HLOCAL(descriptor.0)));
        result
    }
}

/// An owned Win32 handle, closed when dropped.
struct Owned(windows::Win32::Foundation::HANDLE);

impl Drop for Owned {
    fn drop(&mut self) {
        // SAFETY: the handle was returned open by a Win32 call and is closed once.
        unsafe {
            let _ = windows::Win32::Foundation::CloseHandle(self.0);
        }
    }
}

fn inheritable(file: &std::fs::File) -> Result<windows::Win32::Foundation::HANDLE, String> {
    use std::os::windows::io::AsRawHandle;
    use windows::Win32::Foundation::{SetHandleInformation, HANDLE, HANDLE_FLAG_INHERIT};
    let handle = HANDLE(file.as_raw_handle());
    // SAFETY: the handle belongs to an open File that outlives the child's start.
    unsafe { SetHandleInformation(handle, HANDLE_FLAG_INHERIT.0, HANDLE_FLAG_INHERIT) }.map_err(|error| error.to_string())?;
    Ok(handle)
}

/// Starts runtime\python.exe on the entry script inside the container and
/// a job, waits up to `limit`, and collects its output.
fn launch(runtime: &Path, dir: &Path, sid: &Sid, limit: std::time::Duration) -> Result<Ran, String> {
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::{WAIT_TIMEOUT};
    use windows::Win32::Security::SECURITY_CAPABILITIES;
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectBasicUIRestrictions, JobObjectExtendedLimitInformation, SetInformationJobObject, TerminateJobObject, JOBOBJECT_BASIC_UI_RESTRICTIONS,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_ACTIVE_PROCESS, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOB_OBJECT_LIMIT_PROCESS_MEMORY, JOB_OBJECT_UILIMIT_DESKTOP, JOB_OBJECT_UILIMIT_DISPLAYSETTINGS,
        JOB_OBJECT_UILIMIT_EXITWINDOWS, JOB_OBJECT_UILIMIT_GLOBALATOMS, JOB_OBJECT_UILIMIT_HANDLES, JOB_OBJECT_UILIMIT_READCLIPBOARD, JOB_OBJECT_UILIMIT_SYSTEMPARAMETERS, JOB_OBJECT_UILIMIT_WRITECLIPBOARD,
    };
    use windows::Win32::System::Threading::{
        CreateProcessW, DeleteProcThreadAttributeList, InitializeProcThreadAttributeList, ResumeThread, UpdateProcThreadAttribute, WaitForSingleObject, CREATE_NO_WINDOW, CREATE_SUSPENDED,
        CREATE_UNICODE_ENVIRONMENT, EXTENDED_STARTUPINFO_PRESENT, LPPROC_THREAD_ATTRIBUTE_LIST, PROCESS_INFORMATION, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES, STARTF_USESTDHANDLES,
        STARTUPINFOEXW,
    };

    // Output goes to files outside the run folder, opened here: the container
    // can write to these two handles and nothing else.
    let id = uuid::Uuid::new_v4().simple();
    let out_path = std::env::temp_dir().join(format!("voiceflow-sandbox-{id}.out"));
    let err_path = std::env::temp_dir().join(format!("voiceflow-sandbox-{id}.err"));
    let out = std::fs::File::create(&out_path).map_err(|error| error.to_string())?;
    let err = std::fs::File::create(&err_path).map_err(|error| error.to_string())?;
    let nul = std::fs::File::open("NUL").map_err(|error| error.to_string())?;
    let handles = [inheritable(&nul)?, inheritable(&out)?, inheritable(&err)?];

    let exe = runtime.join("python.exe");
    let mut command_line = wide(std::ffi::OsStr::new(&format!("\"{}\" -s -B {ENTRY}", exe.display())));
    let mut environment: Vec<(String, String)> = vec![
        ("PYTHONHOME".into(), runtime.display().to_string()),
        ("PYTHONDONTWRITEBYTECODE".into(), "1".into()),
        ("PYTHONIOENCODING".into(), "utf-8".into()),
        ("TEMP".into(), dir.display().to_string()),
        ("TMP".into(), dir.display().to_string()),
    ];
    // Windows needs these to start an AppContainer process (it maps the
    // container's own profile folders from them); they grant no access.
    for key in ["SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "USERPROFILE", "LOCALAPPDATA", "APPDATA"] {
        if let Ok(value) = std::env::var(key) {
            environment.push((key.into(), value));
        }
    }
    environment.sort_by_key(|(key, _)| key.to_uppercase());
    let mut block: Vec<u16> = environment.iter().flat_map(|(key, value)| format!("{key}={value}\0").encode_utf16().collect::<Vec<_>>()).collect();
    block.push(0);
    let exe_wide = wide(exe.as_os_str());
    let dir_wide = wide(dir.as_os_str());

    // SAFETY: every pointer passed below points at a local that lives until
    // after CreateProcessW returns; the attribute list is deleted after use;
    // process, thread and job handles are owned and closed by `Owned`.
    unsafe {
        let mut size = 0usize;
        let _ = InitializeProcThreadAttributeList(None, 2, None, &mut size);
        // usize-aligned, as the attribute list expects.
        let mut attributes = vec![0usize; size.div_ceil(std::mem::size_of::<usize>())];
        let list = LPPROC_THREAD_ATTRIBUTE_LIST(attributes.as_mut_ptr().cast());
        InitializeProcThreadAttributeList(Some(list), 2, None, &mut size).map_err(|error| error.to_string())?;
        let capabilities = SECURITY_CAPABILITIES { AppContainerSid: sid.0, Capabilities: std::ptr::null_mut(), CapabilityCount: 0, Reserved: 0 };
        let started = (|| -> Result<PROCESS_INFORMATION, String> {
            UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES as usize, Some((&raw const capabilities).cast()), std::mem::size_of::<SECURITY_CAPABILITIES>(), None, None)
                .map_err(|error| error.to_string())?;
            UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST as usize, Some(handles.as_ptr().cast()), std::mem::size_of_val(&handles), None, None).map_err(|error| error.to_string())?;
            let mut startup = STARTUPINFOEXW::default();
            startup.StartupInfo.cb = u32::try_from(std::mem::size_of::<STARTUPINFOEXW>()).unwrap_or_default();
            startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
            startup.StartupInfo.hStdInput = handles[0];
            startup.StartupInfo.hStdOutput = handles[1];
            startup.StartupInfo.hStdError = handles[2];
            startup.lpAttributeList = list;
            let mut process = PROCESS_INFORMATION::default();
            CreateProcessW(
                PCWSTR(exe_wide.as_ptr()),
                Some(PWSTR(command_line.as_mut_ptr())),
                None,
                None,
                true,
                EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED | CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT,
                Some(block.as_ptr().cast()),
                PCWSTR(dir_wide.as_ptr()),
                &raw const startup.StartupInfo,
                &mut process,
            )
            .map_err(|error| format!("couldn't start Python in the sandbox: {error}"))?;
            Ok(process)
        })();
        DeleteProcThreadAttributeList(list);
        let process = started?;
        let (process_handle, thread) = (Owned(process.hProcess), Owned(process.hThread));

        let job = Owned(CreateJobObjectW(None, PCWSTR::null()).map_err(|error| error.to_string())?);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_ACTIVE_PROCESS | JOB_OBJECT_LIMIT_PROCESS_MEMORY;
        limits.BasicLimitInformation.ActiveProcessLimit = 1;
        limits.ProcessMemoryLimit = MEMORY_LIMIT;
        // No clipboard, desktops, global atoms or other processes' UI handles.
        let ui = JOBOBJECT_BASIC_UI_RESTRICTIONS {
            UIRestrictionsClass: JOB_OBJECT_UILIMIT_DESKTOP
                | JOB_OBJECT_UILIMIT_DISPLAYSETTINGS
                | JOB_OBJECT_UILIMIT_EXITWINDOWS
                | JOB_OBJECT_UILIMIT_GLOBALATOMS
                | JOB_OBJECT_UILIMIT_HANDLES
                | JOB_OBJECT_UILIMIT_READCLIPBOARD
                | JOB_OBJECT_UILIMIT_SYSTEMPARAMETERS
                | JOB_OBJECT_UILIMIT_WRITECLIPBOARD,
        };
        let jailed = SetInformationJobObject(job.0, JobObjectExtendedLimitInformation, (&raw const limits).cast(), u32::try_from(std::mem::size_of_val(&limits)).unwrap_or_default())
            .and_then(|()| SetInformationJobObject(job.0, JobObjectBasicUIRestrictions, (&raw const ui).cast(), u32::try_from(std::mem::size_of_val(&ui)).unwrap_or_default()))
            .and_then(|()| AssignProcessToJobObject(job.0, process_handle.0));
        if let Err(error) = jailed {
            // Never let it run outside the job.
            let _ = windows::Win32::System::Threading::TerminateProcess(process_handle.0, 1);
            return Err(format!("couldn't limit the sandboxed process: {error}"));
        }
        if ResumeThread(thread.0) == u32::MAX {
            let _ = TerminateJobObject(job.0, 1);
            return Err("couldn't start the sandboxed process".into());
        }
        // Wait in slices, stopping early on the time limit or an output flood.
        let started = std::time::Instant::now();
        let flooded = || [&out_path, &err_path].iter().any(|path| std::fs::metadata(path).is_ok_and(|meta| meta.len() > OUTPUT_CAP));
        let timed_out = loop {
            if WaitForSingleObject(process_handle.0, 100) != WAIT_TIMEOUT {
                break false;
            }
            if started.elapsed() >= limit || flooded() {
                let _ = TerminateJobObject(job.0, 1);
                WaitForSingleObject(process_handle.0, 5_000);
                break true;
            }
        };
        drop((out, err, nul));
        let read = |path: &Path| tail_of(path);
        let ran = Ran { stdout: read(&out_path), stderr: read(&err_path), timed_out };
        let _ = std::fs::remove_file(&out_path);
        let _ = std::fs::remove_file(&err_path);
        Ok(ran)
    }
}

/// The last `OUTPUT_TAIL` bytes of a file, as text.
fn tail_of(path: &Path) -> String {
    use std::io::{Read, Seek, SeekFrom};
    let Ok(mut file) = std::fs::File::open(path) else {
        return String::new();
    };
    let length = file.metadata().map(|meta| meta.len()).unwrap_or_default();
    let _ = file.seek(SeekFrom::Start(length.saturating_sub(OUTPUT_TAIL)));
    let mut bytes = Vec::new();
    let _ = file.read_to_end(&mut bytes);
    String::from_utf8_lossy(&bytes).into_owned()
}

/// One sandbox for tests, in a temporary root (copying Python takes a moment).
#[cfg(all(test, windows))]
pub(crate) fn test_shared() -> Option<&'static Sandbox> {
    static SHARED: std::sync::OnceLock<Option<Sandbox>> = std::sync::OnceLock::new();
    SHARED
        .get_or_init(|| {
            let python = crate::labs::find_python()?;
            let root = std::env::temp_dir().join(format!("voiceflow sandbox shared {}", uuid::Uuid::new_v4()));
            Some(prepare(&root, &python).expect("the sandbox should prepare"))
        })
        .as_ref()
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::time::Duration;

    fn temp_root(label: &str) -> PathBuf {
        // A space in the path, as under "Documents" or a user name.
        std::env::temp_dir().join(format!("voiceflow sandbox {label} {}", uuid::Uuid::new_v4()))
    }

    fn shared() -> Option<&'static Sandbox> {
        test_shared()
    }

    fn run(entry: &str) -> Ran {
        shared().unwrap().run_python(&[], entry, Duration::from_secs(20)).unwrap()
    }

    macro_rules! needs_python {
        () => {
            if shared().is_none() {
                eprintln!("skipped: no Python");
                return;
            }
        };
    }

    #[test]
    fn plain_unittest_runs() {
        needs_python!();
        let files = vec![("test_a.py".to_owned(), b"import unittest\nclass T(unittest.TestCase):\n    def test_ok(self):\n        self.assertEqual(sorted([2, 1]), [1, 2])\n    def test_bad(self):\n        self.assertEqual(1, 2)\n".to_vec())];
        let ran = shared().unwrap().run_python(&files, "import unittest\nunittest.main(module=None, argv=['x', 'discover', '-s', '.', '-p', 'test_*.py', '-v'])\n", Duration::from_secs(20)).unwrap();
        assert!(ran.stderr.contains("Ran 2 tests"), "{ran:?}");
        assert!(ran.stderr.contains("FAILED (failures=1)"), "{ran:?}");
    }

    #[test]
    fn cannot_read_outside() {
        needs_python!();
        let secret = std::env::temp_dir().join(format!("voiceflow-secret-{}.txt", uuid::Uuid::new_v4()));
        std::fs::write(&secret, "secret").unwrap();
        let ran = run(&format!("try:\n    print(open(r'{}').read())\nexcept OSError as e:\n    print('DENIED', type(e).__name__)\n", secret.display()));
        std::fs::remove_file(&secret).unwrap();
        assert!(ran.stdout.contains("DENIED PermissionError") && !ran.stdout.contains("secret"), "{ran:?}");
    }

    #[test]
    fn cannot_list_profile() {
        needs_python!();
        let profile = std::env::var("USERPROFILE").unwrap();
        let ran = run(&format!("import os\ntry:\n    print(os.listdir(r'{profile}'))\nexcept OSError as e:\n    print('DENIED', type(e).__name__)\n"));
        assert!(ran.stdout.contains("DENIED PermissionError"), "{ran:?}");
    }

    #[test]
    fn private_sibling_folders_stay_private() {
        needs_python!();
        // Private lab files sit next to scratch and runtime, under the same root.
        let private = shared().unwrap().scratch.parent().unwrap().join("private-lab");
        std::fs::create_dir_all(&private).unwrap();
        std::fs::write(private.join("test_hidden.py"), "hidden").unwrap();
        let ran = run(&format!("try:\n    print(open(r'{}').read())\nexcept OSError as e:\n    print('DENIED', type(e).__name__)\n", private.join("test_hidden.py").display()));
        assert!(ran.stdout.contains("DENIED PermissionError") && !ran.stdout.contains("hidden"), "{ran:?}");
    }

    #[test]
    fn no_network() {
        needs_python!();
        let ran = run("import socket\ntry:\n    socket.create_connection(('1.1.1.1', 80), timeout=3)\n    print('CONNECTED')\nexcept OSError as e:\n    print('DENIED', type(e).__name__)\n");
        assert!(ran.stdout.contains("DENIED"), "{ran:?}");
    }

    #[test]
    fn cannot_start_programs() {
        needs_python!();
        let ran = run("import subprocess\ntry:\n    print(subprocess.run(['cmd', '/c', 'echo', 'escaped'], capture_output=True, text=True).stdout)\nexcept OSError as e:\n    print('DENIED', type(e).__name__)\n");
        assert!(ran.stdout.contains("DENIED") && !ran.stdout.contains("escaped"), "{ran:?}");
    }

    #[test]
    fn cannot_write_its_own_folder() {
        needs_python!();
        let ran = run("try:\n    open('made.txt', 'w').write('x')\n    print('WROTE')\nexcept OSError as e:\n    print('DENIED', type(e).__name__)\n");
        assert!(ran.stdout.contains("DENIED"), "{ran:?}");
    }

    #[test]
    fn memory_cap() {
        needs_python!();
        let ran = run("try:\n    block = bytearray(1024 * 1024 * 1024)\n    print('ALLOCATED')\nexcept MemoryError:\n    print('DENIED')\n");
        assert!(ran.stdout.contains("DENIED"), "{ran:?}");
    }

    #[test]
    fn timeout_kills_and_cleans() {
        needs_python!();
        let marker = format!("marker_{}.txt", uuid::Uuid::new_v4().simple());
        let sandbox = shared().unwrap();
        let started = std::time::Instant::now();
        let ran = sandbox.run_python(&[(marker.clone(), b"x".to_vec())], "while True:\n    pass\n", Duration::from_secs(2)).unwrap();
        assert!(ran.timed_out);
        assert!(started.elapsed() < Duration::from_secs(10));
        let left = std::fs::read_dir(&sandbox.scratch).unwrap().flatten().any(|entry| entry.path().join(&marker).exists());
        assert!(!left, "the run folder is deleted after a timeout");
    }

    #[test]
    fn concurrent_runs_cant_see_each_other() {
        needs_python!();
        let sandbox = shared().unwrap();
        // Run A holds a "hidden test" for a few seconds.
        let holder = std::thread::spawn(move || {
            sandbox.run_python(&[("test_hidden_secret.py".to_owned(), b"SECRET-HIDDEN".to_vec())], "import time\ntime.sleep(4)\n", Duration::from_secs(20)).unwrap()
        });
        std::thread::sleep(Duration::from_millis(1500));
        let scratch = sandbox.scratch.display().to_string();
        let probe = format!(
            "import os\nfound = []\ntry:\n    for name in os.listdir(r'{scratch}'):\n        try:\n            for f in os.listdir(os.path.join(r'{scratch}', name)):\n                found.append(open(os.path.join(r'{scratch}', name, f)).read())\n        except OSError:\n            pass\n    print('LISTED', found)\nexcept OSError as e:\n    print('DENIED', type(e).__name__)\n"
        );
        let ran = sandbox.run_python(&[], &probe, Duration::from_secs(20)).unwrap();
        holder.join().unwrap();
        assert!(!ran.stdout.contains("SECRET-HIDDEN"), "{ran:?}");
        assert!(ran.stdout.contains("DENIED"), "the scratch folder can't even be listed: {ran:?}");
    }

    #[test]
    fn no_profile_is_left_behind() {
        needs_python!();
        let packages = PathBuf::from(std::env::var("LOCALAPPDATA").unwrap()).join("Packages");
        let count = || std::fs::read_dir(&packages).map(|entries| entries.flatten().filter(|entry| entry.file_name().to_string_lossy().starts_with("voiceflow.labs.run.")).count()).unwrap_or(0);
        // A run can stash things in its own profile space; it must not outlive the run.
        let ran = run("import os\nprint(os.environ.get('LOCALAPPDATA'))\n");
        assert!(!ran.stdout.is_empty(), "{ran:?}");
        // Other tests' runs may be in flight; once they end, none may remain.
        let deadline = std::time::Instant::now() + Duration::from_secs(30);
        while count() > 0 && std::time::Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(250));
        }
        assert_eq!(count(), 0, "per-run profiles are deleted");
    }

    #[test]
    fn output_is_capped() {
        needs_python!();
        let started = std::time::Instant::now();
        let ran = shared().unwrap().run_python(&[], "import sys\nwhile True:\n    sys.stdout.write('x' * 1000000)\n", Duration::from_secs(20)).unwrap();
        assert!(started.elapsed() < Duration::from_secs(15), "stopped well before the limit");
        assert!(ran.stdout.len() <= 64 * 1024, "only the tail is read: {}", ran.stdout.len());
        assert!(ran.timed_out, "an output flood counts as a stopped run");
    }

    #[test]
    fn prepare_twice_reuses_profile_and_recopies_a_changed_runtime() {
        needs_python!();
        let python = crate::labs::find_python().unwrap();
        let root = temp_root("own");
        prepare(&root, &python).unwrap();
        let marker = root.join("runtime").join("version.txt");
        std::fs::write(&marker, "stale").unwrap();
        let again = prepare(&root, &python).unwrap();
        assert_ne!(std::fs::read_to_string(&marker).unwrap(), "stale", "a changed version is recopied");
        let ran = again.run_python(&[], "print('again')\n", Duration::from_secs(20)).unwrap();
        assert!(ran.stdout.contains("again"), "{ran:?}");
        let _ = std::fs::remove_dir_all(&root);
    }
}
