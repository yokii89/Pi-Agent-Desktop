//! Disposable, covered controls with independent focus/cursor/button receipts.
use super::app::{child, text};
use serde_json::json;
use std::io::{BufRead, Write};
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, Ordering};
use std::sync::{Mutex, OnceLock, mpsc};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM};
use windows::Win32::Graphics::Gdi::{COLOR_WINDOW, HBRUSH};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Controls::EM_SETREADONLY;
use windows::Win32::UI::HiDpi::{
    DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext,
};
use windows::Win32::UI::Input::KeyboardAndMouse::EnableWindow;
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::w;

static TARGET: AtomicIsize = AtomicIsize::new(0);
static DIALOG: AtomicIsize = AtomicIsize::new(0);
static COVER: AtomicIsize = AtomicIsize::new(0);
static PRESSED: AtomicU32 = AtomicU32::new(0);
static COVER_INPUT: AtomicU32 = AtomicU32::new(0);
static ACTIVATE_ON_INVOKE: AtomicBool = AtomicBool::new(false);
static HANG_UIA: AtomicBool = AtomicBool::new(false);
static HANG_INVOKE: AtomicBool = AtomicBool::new(false);
static REVISION: AtomicU32 = AtomicU32::new(0);
static COMMANDS: OnceLock<Mutex<mpsc::Receiver<String>>> = OnceLock::new();

fn snapshot(h: HWND, op: &str) {
    let mut p = POINT::default();
    unsafe {
        let _ = GetCursorPos(&mut p);
    }
    let foreground = unsafe { GetForegroundWindow() }.0 as isize;
    let foreground = if foreground == COVER.load(Ordering::SeqCst) {
        "cover"
    } else if foreground == TARGET.load(Ordering::SeqCst) {
        "target"
    } else {
        "other"
    };
    println!(
        "background={}",
        json!({"op":op,"pid":std::process::id(),"foreground":foreground,
        "cursor":[p.x,p.y],"pressed":PRESSED.load(Ordering::SeqCst),"coverInput":COVER_INPUT.load(Ordering::SeqCst),
        "value":text(h,1),"revision":REVISION.load(Ordering::SeqCst),
        "dialogValue":text(HWND(DIALOG.load(Ordering::SeqCst) as *mut _),1),
        "focus":unsafe { windows::Win32::UI::Input::KeyboardAndMouse::GetFocus() }.0 as isize})
    );
    let _ = std::io::stdout().flush();
}

extern "system" fn wndproc(h: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    if h.0 as isize == COVER.load(Ordering::SeqCst)
        && matches!(msg, WM_KEYDOWN | WM_CHAR | WM_LBUTTONDOWN)
    {
        COVER_INPUT.fetch_add(1, Ordering::SeqCst);
    }
    match msg {
        WM_GETOBJECT
            if h.0 as isize == TARGET.load(Ordering::SeqCst) && HANG_UIA.load(Ordering::SeqCst) =>
        {
            // Block a real UIA provider discovery call, not the helper work queue.
            // The stdin reader can release it even while this UI thread is stuck.
            snapshot(h, "uia-blocked");
            let started = std::time::Instant::now();
            while HANG_UIA.load(Ordering::SeqCst)
                && started.elapsed() < std::time::Duration::from_secs(30)
            {
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            unsafe { DefWindowProcW(h, msg, w, l) }
        }
        WM_COMMAND
            if h.0 as isize == TARGET.load(Ordering::SeqCst)
                && (w.0 & 0xffff) == 3
                && ((w.0 >> 16) & 0xffff) as u32 == BN_CLICKED =>
        {
            PRESSED.fetch_add(1, Ordering::SeqCst);
            if HANG_INVOKE.load(Ordering::SeqCst) {
                snapshot(h, "invoke-blocked");
                let started = std::time::Instant::now();
                while HANG_INVOKE.load(Ordering::SeqCst)
                    && started.elapsed() < std::time::Duration::from_secs(30)
                {
                    std::thread::sleep(std::time::Duration::from_millis(10));
                }
            }
            if ACTIVATE_ON_INVOKE.load(Ordering::SeqCst) {
                unsafe {
                    let _ = SetForegroundWindow(h);
                }
            }
            snapshot(h, "pressed");
            LRESULT(0)
        }
        WM_TIMER if h.0 as isize == TARGET.load(Ordering::SeqCst) && w.0 == 1 => {
            let commands: Vec<_> = COMMANDS
                .get()
                .and_then(|rx| rx.lock().ok())
                .map(|rx| rx.try_iter().collect())
                .unwrap_or_default();
            for op in commands {
                unsafe {
                    match op.as_str() {
                        "disable" => {
                            if let Ok(e) = GetDlgItem(Some(h), 1) {
                                let _ = EnableWindow(e, false);
                            }
                        }
                        "readonly" => {
                            if let Ok(e) = GetDlgItem(Some(h), 1) {
                                SendMessageW(e, EM_SETREADONLY, Some(WPARAM(1)), Some(LPARAM(0)));
                            }
                        }
                        "change" => {
                            if let Ok(e) = GetDlgItem(Some(h), 1) {
                                let _ = SetWindowTextW(e, w!("changed outside automation"));
                            }
                        }
                        "rebuild" => {
                            let value: Vec<u16> =
                                text(h, 1).encode_utf16().chain(Some(0)).collect();
                            for id in [1, 3] {
                                if let Ok(e) = GetDlgItem(Some(h), id) {
                                    let _ = DestroyWindow(e);
                                }
                            }
                            let _ = child(
                                h,
                                w!("EDIT"),
                                windows::core::PCWSTR(value.as_ptr()),
                                WS_BORDER.0 | ES_AUTOHSCROLL as u32,
                                1,
                                [100, 12, 300, 28],
                            );
                            let _ = child(
                                h,
                                w!("BUTTON"),
                                w!("Apply"),
                                BS_PUSHBUTTON as u32,
                                3,
                                [100, 92, 140, 32],
                            );
                            REVISION.fetch_add(1, Ordering::SeqCst);
                        }
                        "hang-uia" => HANG_UIA.store(true, Ordering::SeqCst),
                        "hang-invoke" => HANG_INVOKE.store(true, Ordering::SeqCst),
                        "release-uia" => {}
                        "move" => {
                            let _ = SetWindowPos(
                                h,
                                None,
                                150,
                                160,
                                0,
                                0,
                                SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOZORDER,
                            );
                        }
                        "minimize" => {
                            let _ = ShowWindow(h, SW_MINIMIZE);
                        }
                        "restore" => {
                            ACTIVATE_ON_INVOKE.store(false, Ordering::SeqCst);
                            let _ = ShowWindow(h, SW_SHOWNOACTIVATE);
                            if let Ok(e) = GetDlgItem(Some(h), 1) {
                                let _ = EnableWindow(e, true);
                                SendMessageW(e, EM_SETREADONLY, Some(WPARAM(0)), Some(LPARAM(0)));
                            }
                            let cover = HWND(COVER.load(Ordering::SeqCst) as *mut _);
                            let _ = SetWindowPos(
                                cover,
                                Some(HWND_TOP),
                                0,
                                0,
                                0,
                                0,
                                SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
                            );
                            let _ = SetForegroundWindow(cover);
                        }
                        "snapshot" => {}
                        "open-dialog" if DIALOG.load(Ordering::SeqCst) == 0 => {
                            let dialog = CreateWindowExW(
                                WINDOW_EX_STYLE(0),
                                w!("PiDeskBackgroundUiaFixture"),
                                w!("PiDesk Background UIA Dialog"),
                                WS_POPUP | WS_CAPTION | WS_SYSMENU | WS_VISIBLE,
                                180,
                                180,
                                460,
                                180,
                                Some(h),
                                None,
                                GetModuleHandleW(None).ok().map(Into::into),
                                None,
                            );
                            if let Ok(dialog) = dialog {
                                DIALOG.store(dialog.0 as isize, Ordering::SeqCst);
                                let _ = child(
                                    dialog,
                                    w!("EDIT"),
                                    w!("dialog initial"),
                                    WS_BORDER.0 | ES_AUTOHSCROLL as u32,
                                    1,
                                    [20, 20, 360, 28],
                                );
                                let _ = EnableWindow(h, false);
                            }
                        }
                        "close-dialog" => {
                            let dialog = HWND(DIALOG.swap(0, Ordering::SeqCst) as *mut _);
                            if !dialog.0.is_null() {
                                let _ = DestroyWindow(dialog);
                            }
                            let _ = EnableWindow(h, true);
                        }
                        "uncover" => {
                            let _ =
                                ShowWindow(HWND(COVER.load(Ordering::SeqCst) as *mut _), SW_HIDE);
                            let _ = SetForegroundWindow(h);
                            if let Ok(button) = GetDlgItem(Some(h), 3) {
                                let _ = windows::Win32::UI::Input::KeyboardAndMouse::SetFocus(
                                    Some(button),
                                );
                            }
                        }
                        "activate-on-invoke" => ACTIVATE_ON_INVOKE.store(true, Ordering::SeqCst),
                        "exit" => PostQuitMessage(0),
                        _ => continue,
                    }
                }
                snapshot(h, &op);
            }
            LRESULT(0)
        }
        WM_TIMER => {
            unsafe {
                PostQuitMessage(0);
            }
            LRESULT(0)
        }
        WM_DESTROY => {
            unsafe {
                if h.0 as isize == TARGET.load(Ordering::SeqCst) {
                    PostQuitMessage(0);
                } else if h.0 as isize == DIALOG.load(Ordering::SeqCst) {
                    DIALOG.store(0, Ordering::SeqCst);
                    let _ = EnableWindow(HWND(TARGET.load(Ordering::SeqCst) as *mut _), true);
                }
            }
            LRESULT(0)
        }
        _ => unsafe { DefWindowProcW(h, msg, w, l) },
    }
}

pub fn run() -> windows::core::Result<()> {
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let instance = GetModuleHandleW(None)?;
        let class = w!("PiDeskBackgroundUiaFixture");
        RegisterClassW(&WNDCLASSW {
            lpfnWndProc: Some(wndproc),
            hInstance: instance.into(),
            lpszClassName: class,
            hCursor: LoadCursorW(None, IDC_ARROW)?,
            hbrBackground: HBRUSH((COLOR_WINDOW.0 + 1) as isize as *mut _),
            ..Default::default()
        });
        let target = CreateWindowExW(
            WINDOW_EX_STYLE(0),
            class,
            w!("PiDesk Background UIA Target"),
            WS_POPUP | WS_BORDER | WS_VISIBLE,
            120,
            120,
            500,
            350,
            None,
            None,
            Some(instance.into()),
            None,
        )?;
        TARGET.store(target.0 as isize, Ordering::SeqCst);
        child(target, w!("STATIC"), w!("Name"), 0, 100, [10, 12, 80, 24])?;
        child(
            target,
            w!("EDIT"),
            w!("initial"),
            WS_BORDER.0 | ES_AUTOHSCROLL as u32,
            1,
            [100, 12, 300, 28],
        )?;
        child(
            target,
            w!("EDIT"),
            w!("fixture-secret-background"),
            WS_BORDER.0 | ES_PASSWORD as u32,
            2,
            [100, 52, 300, 28],
        )?;
        child(
            target,
            w!("BUTTON"),
            w!("Apply"),
            BS_PUSHBUTTON as u32,
            3,
            [100, 92, 140, 32],
        )?;
        child(
            target,
            w!("EDIT"),
            w!("read only"),
            WS_BORDER.0 | ES_READONLY as u32,
            4,
            [100, 136, 300, 28],
        )?;
        let disabled = child(
            target,
            w!("BUTTON"),
            w!("Disabled"),
            BS_PUSHBUTTON as u32,
            5,
            [100, 176, 140, 32],
        )?;
        let _ = EnableWindow(disabled, false);
        child(
            target,
            w!("STATIC"),
            w!("Duplicate"),
            0,
            7,
            [20, 230, 140, 24],
        )?;
        child(
            target,
            w!("STATIC"),
            w!("Duplicate"),
            0,
            8,
            [200, 230, 140, 24],
        )?;
        // An unrelated foreground app has its own input queue. A second window on
        // the target's UI thread would couple activation to that thread's SetFocus.
        let (ready_tx, ready_rx) = mpsc::sync_channel(1);
        std::thread::spawn(move || {
            let result = (|| -> windows::core::Result<()> {
                let cover = CreateWindowExW(
                    WINDOW_EX_STYLE(0),
                    w!("PiDeskBackgroundUiaFixture"),
                    w!("PiDesk Background UIA Cover"),
                    WS_POPUP | WS_BORDER | WS_VISIBLE,
                    110,
                    110,
                    540,
                    390,
                    None,
                    None,
                    Some(GetModuleHandleW(None)?.into()),
                    None,
                )?;
                COVER.store(cover.0 as isize, Ordering::SeqCst);
                child(
                    cover,
                    w!("STATIC"),
                    w!("outside-window-sentinel"),
                    0,
                    10,
                    [20, 20, 400, 40],
                )?;
                let _ = ShowWindow(cover, SW_SHOW);
                let _ = SetForegroundWindow(cover);
                let _ = ready_tx.send(true);
                let mut message = MSG::default();
                while GetMessageW(&mut message, None, 0, 0).0 > 0 {
                    let _ = TranslateMessage(&message);
                    DispatchMessageW(&message);
                }
                Ok(())
            })();
            if result.is_err() {
                let _ = ready_tx.send(false);
            }
        });
        if ready_rx.recv() != Ok(true) {
            return Err(windows::core::Error::from_thread());
        }
        let (tx, rx) = mpsc::channel();
        let _ = COMMANDS.set(Mutex::new(rx));
        std::thread::spawn(move || {
            for line in std::io::stdin().lock().lines().map_while(Result::ok) {
                if line == "release-uia" || line == "exit" {
                    HANG_UIA.store(false, Ordering::SeqCst);
                    HANG_INVOKE.store(false, Ordering::SeqCst);
                }
                if line.len() > 32 || tx.send(line).is_err() {
                    break;
                }
            }
        });
        SetTimer(Some(target), 1, 20, None);
        SetTimer(
            Some(target),
            2,
            if std::env::args().any(|arg| arg == "--long-task") {
                900_000
            } else {
                120_000
            },
            None,
        );
        snapshot(target, "ready");
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
    Ok(())
}
