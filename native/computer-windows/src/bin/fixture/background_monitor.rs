//! Development-only ordinary-app launcher and independent focus/occlusion receipts.
use serde_json::json;
use std::io::{BufRead, Write};
use std::os::windows::io::AsRawHandle;
use std::process::{Child, Command, Stdio};
use std::sync::{Mutex, OnceLock, mpsc};
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{
    HANDLE, HWND, LPARAM, LRESULT, POINT, RECT, WAIT_TIMEOUT, WPARAM,
};
use windows::Win32::Graphics::Gdi::{COLOR_WINDOW, HBRUSH};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::WaitForSingleObject;
use windows::Win32::UI::HiDpi::{
    DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext,
};
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::{BOOL, w};

struct Monitor {
    target: isize,
    pid: u32,
    process: isize,
    inputs: u32,
    covered: bool,
    commands: mpsc::Receiver<String>,
}
static STATE: OnceLock<Mutex<Monitor>> = OnceLock::new();

fn valid(state: &Monitor) -> bool {
    let mut pid = 0;
    unsafe {
        GetWindowThreadProcessId(HWND(state.target as *mut _), Some(&mut pid));
        pid == state.pid && WaitForSingleObject(HANDLE(state.process as *mut _), 0) == WAIT_TIMEOUT
    }
}

fn snapshot(cover: HWND, state: &Monitor, op: &str) {
    unsafe {
        let foreground = GetForegroundWindow();
        let mut cursor = POINT::default();
        let _ = GetCursorPos(&mut cursor);
        let mut info = GUITHREADINFO {
            cbSize: size_of::<GUITHREADINFO>() as u32,
            ..Default::default()
        };
        let thread = GetWindowThreadProcessId(foreground, None);
        let focus_known = GetGUIThreadInfo(thread, &mut info).is_ok();
        let mut target_bounds = RECT::default();
        let target = HWND(state.target as *mut _);
        let valid = valid(state) && GetWindowRect(target, &mut target_bounds).is_ok();
        let mut cover_bounds = RECT::default();
        let _ = GetWindowRect(cover, &mut cover_bounds);
        println!(
            "monitor={}",
            json!({"op":op,"pid":std::process::id(),
            "targetPid":state.pid,"targetHwnd":state.target.to_string(),
            "coverHwnd":(cover.0 as isize).to_string(),
            "foreground":(foreground.0 as isize).to_string(),
            "focus":(info.hwndFocus.0 as isize).to_string(),"focusKnown":focus_known,
            "cursor":[cursor.x,cursor.y],"coverInput":state.inputs,"covered":state.covered,
            "targetValid":valid,"targetBounds":[target_bounds.left,target_bounds.top,target_bounds.right,target_bounds.bottom],
            "coverBounds":[cover_bounds.left,cover_bounds.top,cover_bounds.right,cover_bounds.bottom]})
        );
        let _ = std::io::stdout().flush();
    }
}
fn position(cover: HWND, state: &Monitor) -> windows::core::Result<()> {
    if !valid(state) {
        return Err(windows::core::Error::from_thread());
    }
    unsafe {
        let mut r = RECT::default();
        GetWindowRect(HWND(state.target as *mut _), &mut r)?;
        let (x, y, width, height) = if state.covered {
            (
                r.left - 8,
                r.top - 8,
                r.right - r.left + 16,
                r.bottom - r.top + 16,
            )
        } else {
            // A tiny visible cover in the opposite corner leaves the target unobscured.
            let x = if r.left > 80 {
                0
            } else {
                GetSystemMetrics(SM_CXSCREEN) - 64
            };
            (x, 0, 48, 48)
        };
        SetWindowPos(cover, Some(HWND_TOP), x, y, width, height, SWP_SHOWWINDOW)?;
        let _ = SetForegroundWindow(cover);
        Ok(())
    }
}
extern "system" fn wndproc(h: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    // Positioning/focus APIs synchronously reenter the window procedure.
    if !matches!(
        msg,
        WM_KEYDOWN
            | WM_CHAR
            | WM_LBUTTONDOWN
            | WM_RBUTTONDOWN
            | WM_MOUSEWHEEL
            | WM_TIMER
            | WM_DESTROY
    ) {
        return unsafe { DefWindowProcW(h, msg, w, l) };
    }
    if let Some(mut state) = STATE.get().and_then(|s| s.lock().ok()) {
        match msg {
            WM_KEYDOWN | WM_CHAR | WM_LBUTTONDOWN | WM_RBUTTONDOWN | WM_MOUSEWHEEL => {
                state.inputs += 1;
            }
            WM_TIMER if w.0 == 1 => {
                let commands: Vec<_> = state.commands.try_iter().collect();
                for op in commands {
                    match op.as_str() {
                        "cover" | "uncover" => {
                            state.covered = op == "cover";
                            if position(h, &state).is_err() {
                                unsafe { PostQuitMessage(1) };
                            }
                        }
                        "snapshot" => {}
                        "exit" => unsafe { PostQuitMessage(0) },
                        _ => continue,
                    }
                    snapshot(h, &state, &op);
                }
                return LRESULT(0);
            }
            WM_TIMER | WM_DESTROY => {
                unsafe { PostQuitMessage(0) };
                return LRESULT(0);
            }
            _ => {}
        }
    }
    unsafe { DefWindowProcW(h, msg, w, l) }
}
unsafe extern "system" fn find_window(h: HWND, arg: LPARAM) -> BOOL {
    let data = unsafe { &mut *(arg.0 as *mut (u32, isize)) };
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(h, Some(&mut pid)) };
    if pid == data.0
        && unsafe { IsWindowVisible(h) }.as_bool()
        && unsafe { GetAncestor(h, GA_ROOT) } == h
    {
        data.1 = h.0 as isize;
    }
    BOOL(1)
}
fn launch() -> windows::core::Result<Child> {
    let app = std::env::var("PIDESK_BACKGROUND_APP").unwrap_or_default();
    let mut command = if app == "charmap" {
        Command::new(
            std::path::PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_default())
                .join("System32/charmap.exe"),
        )
    } else if app == "edge" || app == "chrome" {
        let url = std::env::var("PIDESK_BACKGROUND_URL").unwrap_or_default();
        let profile = std::env::var("PIDESK_BACKGROUND_PROFILE").unwrap_or_default();
        if !url.starts_with("http://127.0.0.1:") || !std::path::Path::new(&profile).is_absolute() {
            return Err(windows::core::Error::from_thread());
        }
        let exe = if app == "edge" {
            std::path::PathBuf::from(std::env::var_os("ProgramFiles(x86)").unwrap_or_default())
                .join("Microsoft/Edge/Application/msedge.exe")
        } else {
            std::path::PathBuf::from(std::env::var_os("ProgramFiles").unwrap_or_default())
                .join("Google/Chrome/Application/chrome.exe")
        };
        let mut command = Command::new(exe);
        command.args([
            format!("--app={url}"),
            format!("--user-data-dir={profile}"),
            "--no-first-run".into(),
            "--no-default-browser-check".into(),
            "--disable-background-networking".into(),
            "--disable-component-update".into(),
            "--force-renderer-accessibility".into(),
            "--window-size=720,600".into(),
        ]);
        command
    } else {
        return Err(windows::core::Error::from_thread());
    };
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| windows::core::Error::from_thread())
}
pub fn run() -> windows::core::Result<()> {
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
    let mut child = launch()?;
    let result = (|| -> windows::core::Result<()> {
        let mut target = (child.id(), 0isize);
        let started = Instant::now();
        while target.1 == 0 && started.elapsed() < Duration::from_secs(12) {
            if child.try_wait().ok().flatten().is_some() {
                break;
            }
            unsafe {
                EnumWindows(Some(find_window), LPARAM(&mut target as *mut _ as isize))?;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        if target.1 == 0 {
            println!(
                "monitor={}",
                json!({"op":"launch-failed","appExited":child.try_wait().ok().flatten().map(|s|s.code())})
            );
            let _ = std::io::stdout().flush();
            return Err(windows::core::Error::from_thread());
        }
        let (tx, rx) = mpsc::channel();
        let _ = STATE.set(Mutex::new(Monitor {
            target: target.1,
            pid: target.0,
            process: child.as_raw_handle() as isize,
            inputs: 0,
            covered: false,
            commands: rx,
        }));
        std::thread::spawn(move || {
            for line in std::io::stdin().lock().lines().map_while(Result::ok) {
                if line.len() > 32 || tx.send(line).is_err() {
                    break;
                }
            }
            let _ = tx.send("exit".into());
        });
        unsafe {
            let class = w!("PiDeskBackgroundApplicationMonitor");
            let instance = GetModuleHandleW(None)?;
            RegisterClassW(&WNDCLASSW {
                lpfnWndProc: Some(wndproc),
                hInstance: instance.into(),
                lpszClassName: class,
                hCursor: LoadCursorW(None, IDC_ARROW)?,
                hbrBackground: HBRUSH((COLOR_WINDOW.0 + 1) as isize as *mut _),
                ..Default::default()
            });
            let cover = CreateWindowExW(
                WINDOW_EX_STYLE(0),
                class,
                w!("PiDesk Background Acceptance Cover"),
                WS_POPUP | WS_BORDER,
                0,
                0,
                48,
                48,
                None,
                None,
                Some(instance.into()),
                None,
            )?;
            if let Some(state) = STATE.get().and_then(|s| s.lock().ok()) {
                position(cover, &state)?;
                snapshot(cover, &state, "ready");
            }
            SetTimer(Some(cover), 1, 20, None);
            SetTimer(Some(cover), 2, 180_000, None);
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            // Only this launcher-created disposable app is closed; no existing window is selected.
            if STATE
                .get()
                .and_then(|s| s.lock().ok())
                .is_some_and(|s| valid(&s))
            {
                let _ = PostMessageW(
                    Some(HWND(target.1 as *mut _)),
                    WM_CLOSE,
                    WPARAM(0),
                    LPARAM(0),
                );
            }
        }
        Ok(())
    })();
    let until = Instant::now();
    while child.try_wait().ok().flatten().is_none() && until.elapsed() < Duration::from_secs(2) {
        std::thread::sleep(Duration::from_millis(20));
    }
    let _ = child.kill();
    let _ = child.wait();
    result
}
