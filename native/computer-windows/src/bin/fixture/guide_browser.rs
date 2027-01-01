//! Development-only, medium-integrity launcher for a fresh isolated browser profile.
use std::io::{BufRead, Write};
use std::os::windows::ffi::OsStrExt;
use std::path::PathBuf;
use windows::Win32::Foundation::{CloseHandle, HANDLE, HWND, WAIT_TIMEOUT};
use windows::Win32::Security::*;
use windows::Win32::System::Threading::*;
use windows::Win32::UI::WindowsAndMessaging::{GetShellWindow, GetWindowThreadProcessId};
use windows::core::{PCWSTR, PWSTR};

struct BrowserProcess {
    handle: HANDLE,
    pid: u32,
}
impl BrowserProcess {
    fn running(&self) -> bool {
        unsafe { WaitForSingleObject(self.handle, 0) == WAIT_TIMEOUT }
    }
}
impl Drop for BrowserProcess {
    fn drop(&mut self) {
        unsafe {
            if self.running() {
                let _ = TerminateProcess(self.handle, 0);
                WaitForSingleObject(self.handle, 5000);
            }
            let _ = CloseHandle(self.handle);
        }
    }
}

fn launch(exe: &std::path::Path, args: &[String]) -> windows::core::Result<BrowserProcess> {
    unsafe {
        let mut current = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut current)?;
        let result = (|| {
            let mut label = [0u64; 64];
            let mut bytes = 0;
            GetTokenInformation(
                current,
                TokenIntegrityLevel,
                Some(label.as_mut_ptr().cast()),
                size_of_val(&label) as u32,
                &mut bytes,
            )?;
            let label = &*(label.as_ptr() as *const TOKEN_MANDATORY_LABEL);
            let count = *GetSidSubAuthorityCount(label.Label.Sid);
            let elevated =
                count > 0 && *GetSidSubAuthority(label.Label.Sid, count as u32 - 1) > 0x2000;
            let mut command = format!("\"{}\"", exe.display());
            for arg in args {
                if arg.contains(['\"', '\0']) {
                    return Err(windows::core::Error::from_thread());
                }
                command.push_str(&format!(" \"{arg}\""));
            }
            let exe: Vec<u16> = exe.as_os_str().encode_wide().chain(Some(0)).collect();
            let mut command: Vec<u16> = command.encode_utf16().chain(Some(0)).collect();
            let environment = environment();
            let startup = STARTUPINFOW {
                cb: size_of::<STARTUPINFOW>() as u32,
                dwFlags: STARTF_USESTDHANDLES,
                ..Default::default()
            };
            let mut info = PROCESS_INFORMATION::default();
            if elevated {
                let token = medium_token(current)?;
                let created = CreateProcessWithTokenW(
                    token,
                    CREATE_PROCESS_LOGON_FLAGS(0),
                    PCWSTR(exe.as_ptr()),
                    Some(PWSTR(command.as_mut_ptr())),
                    CREATE_UNICODE_ENVIRONMENT,
                    Some(environment.as_ptr().cast()),
                    PCWSTR::null(),
                    &startup,
                    &mut info,
                );
                let _ = CloseHandle(token);
                created?;
            } else {
                CreateProcessW(
                    PCWSTR(exe.as_ptr()),
                    Some(PWSTR(command.as_mut_ptr())),
                    None,
                    None,
                    false,
                    CREATE_UNICODE_ENVIRONMENT,
                    Some(environment.as_ptr().cast()),
                    PCWSTR::null(),
                    &startup,
                    &mut info,
                )?;
            }
            let _ = CloseHandle(info.hThread);
            Ok(BrowserProcess {
                handle: info.hProcess,
                pid: info.dwProcessId,
            })
        })();
        let _ = CloseHandle(current);
        result
    }
}

pub fn environment() -> Vec<u16> {
    let mut values: Vec<_> = [
        "SystemRoot",
        "WINDIR",
        "PATH",
        "TEMP",
        "TMP",
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "ProgramFiles",
        "ProgramFiles(x86)",
        "PIDESK_GUIDE_BROWSER_APP",
        "PIDESK_GUIDE_BROWSER_URL",
        "PIDESK_GUIDE_BROWSER_PROFILE",
        "PIDESK_GUIDE_ARTIFACT",
    ]
    .into_iter()
    .filter_map(|key| std::env::var_os(key).map(|value| (key, value)))
    .collect();
    values.sort_by_key(|(key, _)| key.to_ascii_lowercase());
    let mut block = Vec::new();
    for (key, value) in values {
        block.extend(key.encode_utf16());
        block.push('=' as u16);
        block.extend(value.encode_wide());
        block.push(0);
    }
    block.push(0);
    block
}

/// Use only the interactive shell belonging to this user and session. No shell command runs.
pub fn medium_token(current: HANDLE) -> windows::core::Result<HANDLE> {
    unsafe {
        let mut pid = 0;
        GetWindowThreadProcessId(GetShellWindow(), Some(&mut pid));
        if pid == 0 {
            return Err(windows::core::Error::from_thread());
        }
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid)?;
        let mut shell = HANDLE::default();
        let opened = OpenProcessToken(process, TOKEN_QUERY | TOKEN_DUPLICATE, &mut shell);
        let _ = CloseHandle(process);
        opened?;
        let result = (|| {
            let mut current_user = [0u64; 128];
            let mut shell_user = [0u64; 128];
            let mut bytes = 0;
            for (token, buffer) in [(current, &mut current_user), (shell, &mut shell_user)] {
                GetTokenInformation(
                    token,
                    TokenUser,
                    Some(buffer.as_mut_ptr() as *mut _),
                    size_of_val(buffer) as u32,
                    &mut bytes,
                )?;
            }
            let original = &*(current_user.as_ptr() as *const TOKEN_USER);
            let candidate = &*(shell_user.as_ptr() as *const TOKEN_USER);
            EqualSid(original.User.Sid, candidate.User.Sid)?;
            let mut sessions = [0u32; 2];
            for (token, session) in [current, shell].into_iter().zip(sessions.iter_mut()) {
                GetTokenInformation(
                    token,
                    TokenSessionId,
                    Some(session as *mut _ as *mut _),
                    size_of::<u32>() as u32,
                    &mut bytes,
                )?;
            }
            if sessions[0] != sessions[1] {
                return Err(windows::core::Error::from_thread());
            }
            let mut primary = HANDLE::default();
            DuplicateTokenEx(
                shell,
                TOKEN_ALL_ACCESS,
                None,
                SecurityImpersonation,
                TokenPrimary,
                &mut primary,
            )?;
            Ok(primary)
        })();
        let _ = CloseHandle(shell);
        result
    }
}

pub fn run() -> windows::core::Result<()> {
    unsafe {
        let _ = windows::Win32::UI::HiDpi::SetProcessDpiAwarenessContext(
            windows::Win32::UI::HiDpi::DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
        );
    }
    let fail = windows::core::Error::from_thread;
    let app = std::env::var("PIDESK_GUIDE_BROWSER_APP").unwrap_or_default();
    let url = std::env::var("PIDESK_GUIDE_BROWSER_URL").unwrap_or_default();
    let profile =
        PathBuf::from(std::env::var_os("PIDESK_GUIDE_BROWSER_PROFILE").unwrap_or_default());
    let artifact = PathBuf::from(std::env::var_os("PIDESK_GUIDE_ARTIFACT").unwrap_or_default());
    let port = url
        .strip_prefix("http://127.0.0.1:")
        .and_then(|s| s.strip_suffix('/'));
    if !port.is_some_and(|p| {
        p.bytes().all(|b| b.is_ascii_digit()) && p.parse::<u16>().is_ok_and(|n| n > 0)
    }) || !profile.is_absolute()
        || profile.exists()
        || profile.file_name().is_none_or(|n| n != "browser-profile")
        || !profile
            .parent()
            .and_then(|p| p.file_name())
            .is_some_and(|n| n.to_string_lossy().starts_with("PiDesk Guide live "))
        || profile.parent().map(|p| p.join("guide-layer.bmp")) != Some(artifact)
    {
        return Err(fail());
    }
    let exe = match app.as_str() {
        "chrome" => PathBuf::from(std::env::var_os("ProgramFiles").unwrap_or_default())
            .join("Google/Chrome/Application/chrome.exe"),
        "edge" => PathBuf::from(std::env::var_os("ProgramFiles(x86)").unwrap_or_default())
            .join("Microsoft/Edge/Application/msedge.exe"),
        _ => return Err(fail()),
    };
    let child = launch(
        &exe,
        &[
            format!("--user-data-dir={}", profile.display()),
            "--remote-debugging-port=0".into(),
            "--remote-debugging-address=127.0.0.1".into(),
            "--no-first-run".into(),
            "--no-default-browser-check".into(),
            "--disable-background-networking".into(),
            "--disable-component-update".into(),
            "--disable-extensions".into(),
            "--enable-automation".into(),
            "--force-renderer-accessibility".into(),
            "--window-size=1000,760".into(),
            "--window-position=40,40".into(),
            url,
        ],
    )?;
    println!("guide-browser-pid={}", child.pid);
    let _ = std::io::stdout().flush();
    for line in std::io::stdin().lock().lines().map_while(Result::ok) {
        if line == "exit" {
            break;
        }
        if let Some(raw) = line
            .strip_prefix("snapshot ")
            .and_then(|s| s.parse::<isize>().ok())
        {
            let target = HWND(raw as *mut _);
            let mut pid = 0;
            unsafe {
                GetWindowThreadProcessId(target, Some(&mut pid));
            }
            if pid == child.pid && child.running() {
                println!(
                    "guide-browser-layer={}",
                    super::guide_probe::snapshot(target)
                );
                let _ = std::io::stdout().flush();
            }
        }
    }
    Ok(())
}
