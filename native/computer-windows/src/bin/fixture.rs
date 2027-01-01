//! FixtureApp for Windows: the end-to-end test's target. A borderless window
//! (no title bar, so its accessibility tree holds only these controls) with
//! a Name field, a Password field holding a known secret, and a button.
//! It prints `ready pid=N` once shown, `pressed name=TEXT` on every press of
//! the button, and exits by itself after two minutes.

#[cfg(windows)]
#[path = "fixture/reconciliation.rs"]
mod reconciliation;

#[cfg(windows)]
#[path = "fixture/matrix.rs"]
mod matrix;

#[cfg(windows)]
#[path = "fixture/background.rs"]
mod background;

#[cfg(windows)]
#[path = "fixture/background_monitor.rs"]
mod background_monitor;
#[cfg(windows)]
#[path = "fixture/guide_probe.rs"]
mod guide_probe;

#[cfg(windows)]
#[path = "fixture/guide_browser.rs"]
mod guide_browser;

#[cfg(not(windows))]
fn main() {
    eprintln!("pidesk-computer-fixture is a Win32 app; it runs on Windows only");
    std::process::exit(2);
}

#[cfg(windows)]
fn main() {
    if std::env::args().any(|a| a == "--guide-browser-launch") {
        if let Err(e) = guide_browser::run() {
            eprintln!("fixture browser: {e}");
            std::process::exit(1);
        }
        return;
    }
    if let Some(probe) = std::env::args().nth(1).filter(|s| {
        matches!(
            s.as_str(),
            "--pointer-probe"
                | "--escape-probe"
                | "--guide-snapshot"
                | "--guide-click-probe"
                | "--guide-key-probe"
        )
    }) {
        if let Err(e) = app::probe(&probe) {
            eprintln!("fixture probe: {e}");
            std::process::exit(1);
        }
        return;
    }
    match app::launch_medium() {
        Ok(true) => return,
        Ok(false) => {}
        Err(e) => {
            eprintln!("fixture medium launch: {e}");
            std::process::exit(1);
        }
    }
    let result = if std::env::args().any(|a| a == "--background-app") {
        background_monitor::run()
    } else if std::env::args().any(|a| a == "--background") {
        background::run()
    } else if std::env::args().any(|a| a == "--matrix") {
        matrix::run()
    } else if std::env::args().any(|a| a == "--reconciliation") {
        reconciliation::run()
    } else {
        app::run()
    };
    if let Err(e) = result {
        eprintln!("fixture: {e}");
        std::process::exit(1);
    }
}

#[cfg(windows)]
mod app {
    use std::io::Write;
    use std::os::windows::io::AsRawHandle;
    use std::sync::atomic::{AtomicBool, Ordering};
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::Security::*;
    use windows::Win32::System::Threading::*;
    use windows::Win32::UI::Input::KeyboardAndMouse::*;

    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::Graphics::Gdi::{COLOR_WINDOW, HBRUSH};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::WindowsAndMessaging::{
        BN_CLICKED, BS_PUSHBUTTON, CreateWindowExW, DefWindowProcW, DispatchMessageW,
        ES_AUTOHSCROLL, ES_PASSWORD, GetDlgItem, GetMessageW, GetWindowTextW, HMENU, IDC_ARROW,
        KillTimer, LoadCursorW, MSG, PostQuitMessage, RegisterClassW, SW_SHOW, SetForegroundWindow,
        SetTimer, ShowWindow, TranslateMessage, WINDOW_EX_STYLE, WINDOW_STYLE, WM_COMMAND,
        WM_DESTROY, WM_TIMER, WNDCLASSW, WS_BORDER, WS_CHILD, WS_POPUP, WS_TABSTOP, WS_VISIBLE,
    };
    use windows::core::{PCWSTR, PWSTR, w};

    /// External events exercise the native takeover/stop hooks; the only target is our own fixture.
    pub fn probe(kind: &str) -> windows::core::Result<()> {
        use windows::Win32::UI::WindowsAndMessaging::{
            GetClassNameW, GetForegroundWindow, GetWindowThreadProcessId,
        };
        unsafe {
            let _ = windows::Win32::UI::HiDpi::SetProcessDpiAwarenessContext(
                windows::Win32::UI::HiDpi::DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
            );
            let guide = kind.starts_with("--guide-");
            let h = if guide {
                let raw: isize = std::env::args()
                    .nth(2)
                    .and_then(|s| s.parse().ok())
                    .ok_or_else(windows::core::Error::from_thread)?;
                HWND(raw as *mut _)
            } else {
                GetForegroundWindow()
            };
            let mut name = [0u16; 128];
            let count = GetClassNameW(h, &mut name);
            let class = String::from_utf16_lossy(&name[..count.max(0) as usize]);
            if class != "PiDeskComputerFixture" && !(guide && class == "PiDeskBackgroundUiaFixture")
            {
                return Err(windows::core::Error::from_thread());
            }
            let mut pid = 0;
            GetWindowThreadProcessId(h, Some(&mut pid));
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid)?;
            if guide && std::env::args().nth(3).and_then(|s| s.parse::<u32>().ok()) != Some(pid) {
                let _ = CloseHandle(process);
                return Err(windows::core::Error::from_thread());
            }
            let mut path = [0u16; 4096];
            let mut count = path.len() as u32;
            let read = QueryFullProcessImageNameW(
                process,
                PROCESS_NAME_WIN32,
                PWSTR(path.as_mut_ptr()),
                &mut count,
            );
            let _ = CloseHandle(process);
            read?;
            let image = std::path::PathBuf::from(String::from_utf16_lossy(&path[..count as usize]))
                .canonicalize()
                .map_err(|_| windows::core::Error::from_thread())?;
            if image
                != std::env::current_exe()
                    .and_then(|p| p.canonicalize())
                    .map_err(|_| windows::core::Error::from_thread())?
            {
                return Err(windows::core::Error::from_thread());
            }
            if guide {
                if kind == "--guide-snapshot" {
                    println!("guide-probe={}", super::guide_probe::snapshot(h));
                } else {
                    let activated = SetForegroundWindow(h).as_bool();
                    if activated {
                        // Activation across input queues completes asynchronously. Wait for
                        // that single request before injecting once into this exact fixture.
                        let deadline =
                            std::time::Instant::now() + std::time::Duration::from_secs(1);
                        while GetForegroundWindow() != h && std::time::Instant::now() < deadline {
                            std::thread::sleep(std::time::Duration::from_millis(10));
                        }
                    }
                    let sent = super::guide_probe::input(h, kind == "--guide-click-probe");
                    println!("guide-probe={{\"sent\":{sent}}}");
                    if sent != 2 {
                        eprintln!(
                            "guide input refused: activated={activated} foreground={} target={} button={}",
                            GetForegroundWindow().0 as isize,
                            h.0 as isize,
                            GetDlgItem(Some(h), 3).is_ok(),
                        );
                        return Err(windows::core::Error::from_thread());
                    }
                }
                return Ok(());
            }
            let records = if kind == "--pointer-probe" {
                vec![INPUT {
                    r#type: INPUT_MOUSE,
                    Anonymous: INPUT_0 {
                        mi: MOUSEINPUT {
                            dx: 1,
                            dwFlags: MOUSEEVENTF_MOVE,
                            ..Default::default()
                        },
                    },
                }]
            } else {
                [
                    KEYBD_EVENT_FLAGS(0),
                    KEYEVENTF_KEYUP,
                    KEYBD_EVENT_FLAGS(0),
                    KEYEVENTF_KEYUP,
                ]
                .into_iter()
                .map(|flags| INPUT {
                    r#type: INPUT_KEYBOARD,
                    Anonymous: INPUT_0 {
                        ki: KEYBDINPUT {
                            wVk: VK_ESCAPE,
                            dwFlags: flags,
                            ..Default::default()
                        },
                    },
                })
                .collect()
            };
            if SendInput(&records, size_of::<INPUT>() as i32) as usize != records.len() {
                return Err(windows::core::Error::from_thread());
            }
        }
        Ok(())
    }

    /// Verification shells may be elevated. The fixture deliberately drops admin groups and IL.
    pub fn launch_medium() -> windows::core::Result<bool> {
        unsafe {
            let mut token = HANDLE::default();
            OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token)?;
            let mut label = [0u64; 64];
            let mut bytes = 0;
            let read = GetTokenInformation(
                token,
                TokenIntegrityLevel,
                Some(label.as_mut_ptr() as *mut _),
                size_of_val(&label) as u32,
                &mut bytes,
            );
            if read.is_err() {
                let _ = CloseHandle(token);
                read?;
            }
            let label = &*(label.as_ptr() as *const TOKEN_MANDATORY_LABEL);
            let count = *GetSidSubAuthorityCount(label.Label.Sid);
            if count > 0 && *GetSidSubAuthority(label.Label.Sid, count as u32 - 1) <= 0x2000 {
                let _ = CloseHandle(token);
                return Ok(false);
            }
            if std::env::args().any(|a| a == "--medium-child") {
                let _ = CloseHandle(token);
                return Err(windows::core::Error::from_thread());
            }
            let _ = CloseHandle(token);
            OpenProcessToken(GetCurrentProcess(), TOKEN_ALL_ACCESS, &mut token)?;
            let mut admin = [0u64; 9];
            let mut admin_size = size_of_val(&admin) as u32;
            CreateWellKnownSid(
                WinBuiltinAdministratorsSid,
                None,
                Some(PSID(admin.as_mut_ptr() as *mut _)),
                &mut admin_size,
            )?;
            let disable = SID_AND_ATTRIBUTES {
                Sid: PSID(admin.as_mut_ptr() as *mut _),
                Attributes: 0x10,
            };
            let mut restricted = HANDLE::default();
            let result = CreateRestrictedToken(
                token,
                DISABLE_MAX_PRIVILEGE,
                Some(&[disable]),
                None,
                None,
                &mut restricted,
            );
            let _ = CloseHandle(token);
            result?;
            let mut sid = [0u64; 9];
            let mut sid_size = size_of_val(&sid) as u32;
            CreateWellKnownSid(
                WinMediumLabelSid,
                None,
                Some(PSID(sid.as_mut_ptr() as *mut _)),
                &mut sid_size,
            )?;
            let label = TOKEN_MANDATORY_LABEL {
                Label: SID_AND_ATTRIBUTES {
                    Sid: PSID(sid.as_mut_ptr() as *mut _),
                    Attributes: 0x20,
                },
            };
            let set = SetTokenInformation(
                restricted,
                TokenIntegrityLevel,
                &label as *const _ as *const _,
                size_of::<TOKEN_MANDATORY_LABEL>() as u32 + sid_size,
            );
            if let Err(e) = set {
                let _ = CloseHandle(restricted);
                return Err(e);
            }
            let exe = std::env::current_exe().map_err(|_| windows::core::Error::from_thread())?;
            let exe: Vec<u16> = exe
                .as_os_str()
                .to_string_lossy()
                .encode_utf16()
                .chain(Some(0))
                .collect();
            let command = if std::env::args().any(|a| a == "--background-app") {
                "fixture --medium-child --background-app"
            } else if std::env::args().any(|a| a == "--background") {
                "fixture --medium-child --background"
            } else if std::env::args().any(|a| a == "--reconciliation") {
                "fixture --medium-child --reconciliation"
            } else if std::env::args().any(|a| a == "--matrix") {
                if std::env::args().any(|a| a == "--allow-lock") {
                    "fixture --medium-child --matrix --allow-lock"
                } else {
                    "fixture --medium-child --matrix"
                }
            } else {
                "fixture --medium-child"
            };
            let mut command: Vec<u16> = command.encode_utf16().chain(Some(0)).collect();
            let startup = STARTUPINFOW {
                cb: size_of::<STARTUPINFOW>() as u32,
                dwFlags: STARTF_USESTDHANDLES,
                hStdInput: HANDLE(std::io::stdin().as_raw_handle()),
                hStdOutput: HANDLE(std::io::stdout().as_raw_handle()),
                hStdError: HANDLE(std::io::stderr().as_raw_handle()),
                ..Default::default()
            };
            let mut info = PROCESS_INFORMATION::default();
            let created = CreateProcessAsUserW(
                Some(restricted),
                PCWSTR(exe.as_ptr()),
                Some(PWSTR(command.as_mut_ptr())),
                None,
                None,
                true,
                PROCESS_CREATION_FLAGS(0),
                None,
                PCWSTR::null(),
                &startup,
                &mut info,
            );
            let _ = CloseHandle(restricted);
            created?;
            let _ = CloseHandle(info.hThread);
            WaitForSingleObject(info.hProcess, u32::MAX);
            let mut exit_code = 1;
            let exited = GetExitCodeProcess(info.hProcess, &mut exit_code);
            let _ = CloseHandle(info.hProcess);
            exited?;
            if exit_code != 0 {
                std::process::exit(exit_code as i32);
            }
            Ok(true)
        }
    }

    pub const NAME_ID: i32 = 1;
    pub const PASSWORD_ID: i32 = 2;
    pub const BUTTON_ID: i32 = 3;
    /// The fixture's secret: the test checks it never leaves the client.
    pub const SECRET: &str = "fixture-secret-7f3a";
    const LIFETIME_MS: u32 = 120_000;
    static SHIFT_DOWN: AtomicBool = AtomicBool::new(false);

    pub(super) fn text(hwnd: HWND, id: i32) -> String {
        // SAFETY: a child of our own window; the buffer outlives the call.
        unsafe {
            let Ok(child) = GetDlgItem(Some(hwnd), id) else {
                return String::new();
            };
            let mut buf = [0u16; 512];
            let n = GetWindowTextW(child, &mut buf);
            String::from_utf16_lossy(&buf[..n.max(0) as usize])
        }
    }

    extern "system" fn wndproc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        match msg {
            WM_COMMAND
                if (wparam.0 & 0xFFFF) as i32 == BUTTON_ID
                    && ((wparam.0 >> 16) & 0xFFFF) as u32 == BN_CLICKED =>
            {
                println!("pressed name={}", text(hwnd, NAME_ID));
                let _ = std::io::stdout().flush();
                LRESULT(0)
            }
            WM_TIMER if wparam.0 == 2 => {
                let down = unsafe { GetAsyncKeyState(VK_LSHIFT.0 as i32) } < 0;
                if SHIFT_DOWN.swap(down, Ordering::SeqCst) != down {
                    println!("shift={}", if down { "down" } else { "up" });
                    let _ = std::io::stdout().flush();
                }
                LRESULT(0)
            }
            WM_TIMER => {
                // SAFETY: our own window and timer.
                unsafe {
                    let _ = KillTimer(Some(hwnd), 1);
                    PostQuitMessage(0);
                }
                LRESULT(0)
            }
            WM_DESTROY => {
                // SAFETY: ends this thread's message loop.
                unsafe { PostQuitMessage(0) };
                LRESULT(0)
            }
            // SAFETY: default handling for everything else.
            _ => unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) },
        }
    }

    pub(super) fn child(
        parent: HWND,
        class: PCWSTR,
        title: PCWSTR,
        style: u32,
        id: i32,
        rect: [i32; 4],
    ) -> windows::core::Result<HWND> {
        // SAFETY: a child window of our own top-level window.
        unsafe {
            CreateWindowExW(
                WINDOW_EX_STYLE(0),
                class,
                title,
                WS_CHILD | WS_VISIBLE | WINDOW_STYLE(style),
                rect[0],
                rect[1],
                rect[2],
                rect[3],
                Some(parent),
                Some(HMENU(id as isize as *mut _)),
                None,
                None,
            )
        }
    }

    pub fn run() -> windows::core::Result<()> {
        // SAFETY: a plain Win32 window on this thread with its message loop.
        unsafe {
            let instance = GetModuleHandleW(None)?;
            let class = w!("PiDeskComputerFixture");
            let wc = WNDCLASSW {
                lpfnWndProc: Some(wndproc),
                hInstance: instance.into(),
                lpszClassName: class,
                hCursor: LoadCursorW(None, IDC_ARROW)?,
                hbrBackground: HBRUSH((COLOR_WINDOW.0 + 1) as isize as *mut _),
                ..Default::default()
            };
            RegisterClassW(&wc);
            let hwnd = CreateWindowExW(
                WINDOW_EX_STYLE(0),
                class,
                w!("PiDesk Computer Fixture"),
                WS_POPUP | WS_BORDER | WS_VISIBLE,
                120,
                120,
                440,
                200,
                None,
                None,
                Some(instance.into()),
                None,
            )?;
            child(hwnd, w!("STATIC"), w!("Name"), 0, 100, [12, 16, 80, 20])?;
            child(
                hwnd,
                w!("EDIT"),
                w!(""),
                (WS_BORDER | WS_TABSTOP).0 | ES_AUTOHSCROLL as u32,
                NAME_ID,
                [100, 12, 300, 26],
            )?;
            child(hwnd, w!("STATIC"), w!("Password"), 0, 101, [12, 56, 80, 20])?;
            let secret: Vec<u16> = SECRET.encode_utf16().chain(Some(0)).collect();
            child(
                hwnd,
                w!("EDIT"),
                PCWSTR(secret.as_ptr()),
                (WS_BORDER | WS_TABSTOP).0 | (ES_PASSWORD | ES_AUTOHSCROLL) as u32,
                PASSWORD_ID,
                [100, 52, 300, 26],
            )?;
            child(
                hwnd,
                w!("BUTTON"),
                w!("Press me"),
                WS_TABSTOP.0 | BS_PUSHBUTTON as u32,
                BUTTON_ID,
                [100, 110, 140, 34],
            )?;
            let _ = ShowWindow(hwnd, SW_SHOW);
            // Ask once while creating our own test window. Never override a later focus change.
            let _ = SetForegroundWindow(hwnd);
            let _ = SetFocus(Some(GetDlgItem(Some(hwnd), NAME_ID)?));
            SetTimer(Some(hwnd), 1, LIFETIME_MS, None);
            SetTimer(Some(hwnd), 2, 10, None);
            println!("ready pid={} hwnd={}", std::process::id(), hwnd.0 as isize);
            let _ = std::io::stdout().flush();
            let mut msg = MSG::default();
            // 0 is WM_QUIT and -1 an error: both end the loop (never spin on -1).
            while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
        Ok(())
    }
}
