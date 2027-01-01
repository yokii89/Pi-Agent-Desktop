//! Development-only real hardware/display acceptance window. No model credentials or network.
use super::app::child;
use serde_json::{Value, json};
use std::io::{BufRead, Write};
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, Ordering};
use std::sync::{Mutex, OnceLock, mpsc};
use std::time::{SystemTime, UNIX_EPOCH};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::Graphics::Gdi::{
    COLOR_WINDOW, EnumDisplayMonitors, GetMonitorInfoW, HBRUSH, HDC, HMONITOR, MONITORINFO,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Shutdown::LockWorkStation;
use windows::Win32::UI::HiDpi::{
    DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, GetDpiForWindow, SetProcessDpiAwarenessContext,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    EnableWindow, GetAsyncKeyState, SetFocus, VK_LSHIFT,
};
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::{BOOL, PCWSTR, w};

static COMMANDS: OnceLock<Mutex<mpsc::Receiver<Value>>> = OnceLock::new();
static WINDOW: AtomicIsize = AtomicIsize::new(0);
static STAGE: AtomicU32 = AtomicU32::new(0);
static ARMED: AtomicBool = AtomicBool::new(false);
static STARTED: AtomicBool = AtomicBool::new(false);
static ESC_DOWN: AtomicBool = AtomicBool::new(false);
static LOCKED_ONCE: AtomicBool = AtomicBool::new(false);
static POINTER_COUNT: AtomicU32 = AtomicU32::new(0);
static BUTTON_COUNT: AtomicU32 = AtomicU32::new(0);
static SHIFT_DOWN: AtomicBool = AtomicBool::new(false);

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
fn emit(value: Value) {
    println!("matrix={value}");
    let _ = std::io::stdout().flush();
}
fn rect(r: RECT) -> [i32; 4] {
    [r.left, r.top, r.right - r.left, r.bottom - r.top]
}
unsafe extern "system" fn monitor(h: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> BOOL {
    let mut info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if unsafe { GetMonitorInfoW(h, &mut info) }.as_bool() {
        let out = unsafe { &mut *(data.0 as *mut Vec<Value>) };
        out.push(json!({"bounds":rect(info.rcMonitor),"work":rect(info.rcWork),"primary":info.dwFlags & 1 != 0}));
    }
    BOOL(1)
}
fn displays() -> Vec<Value> {
    let mut out = Vec::new();
    unsafe {
        let _ = EnumDisplayMonitors(
            None,
            None,
            Some(monitor),
            LPARAM(&mut out as *mut _ as isize),
        );
    }
    out
}
fn label(hwnd: HWND, id: i32, value: &str) {
    let value: Vec<u16> = value.encode_utf16().chain(Some(0)).collect();
    unsafe {
        if let Ok(control) = GetDlgItem(Some(hwnd), id) {
            let _ = SetWindowTextW(control, PCWSTR(value.as_ptr()));
        }
    }
}
fn physical(kind: &str) {
    emit(
        json!({"event":"physical","kind":kind,"injected":false,"stage":STAGE.load(Ordering::SeqCst),"atMs":now_ms()}),
    );
}
fn foreground() -> bool {
    unsafe { GetForegroundWindow().0 as isize == WINDOW.load(Ordering::SeqCst) }
}
unsafe extern "system" fn keyboard(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 && ARMED.load(Ordering::SeqCst) && foreground() {
        let key = unsafe { &*(lparam.0 as *const KBDLLHOOKSTRUCT) };
        let down = wparam.0 as u32 == WM_KEYDOWN || wparam.0 as u32 == WM_SYSKEYDOWN;
        // Record only the requested F8 or Escape, and only events without injected flags.
        if key.flags.0 & 0x12 == 0 {
            match (STAGE.load(Ordering::SeqCst), key.vkCode) {
                (2, 0x77) if down && ARMED.swap(false, Ordering::SeqCst) => physical("key"),
                (3, 0x1b) => {
                    if down && !ESC_DOWN.swap(true, Ordering::SeqCst) {
                        physical("escape");
                    }
                    if !down {
                        ESC_DOWN.store(false, Ordering::SeqCst);
                    }
                }
                _ => {}
            }
        }
    }
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}
unsafe extern "system" fn mouse(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32
        && wparam.0 as u32 == WM_MOUSEMOVE
        && STAGE.load(Ordering::SeqCst) == 1
        && ARMED.load(Ordering::SeqCst)
        && foreground()
    {
        let mouse = unsafe { &*(lparam.0 as *const MSLLHOOKSTRUCT) };
        if mouse.flags & 3 == 0 && ARMED.swap(false, Ordering::SeqCst) {
            physical("mouse");
        }
    }
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}
fn command(hwnd: HWND, value: Value) -> windows::core::Result<()> {
    let op = value["op"].as_str().unwrap_or("");
    match op {
        "place" => {
            let b: [i32; 4] = serde_json::from_value(value["bounds"].clone())
                .map_err(|_| windows::core::Error::from_thread())?;
            let contained = displays().iter().any(|d| {
                let Ok(w) = serde_json::from_value::<[i32; 4]>(d["work"].clone()) else {
                    return false;
                };
                b[0] >= w[0]
                    && b[1] >= w[1]
                    && b[0] as i64 + b[2] as i64 <= w[0] as i64 + w[2] as i64
                    && b[1] as i64 + b[3] as i64 <= w[1] as i64 + w[3] as i64
            });
            if !contained || !(480..=1200).contains(&b[2]) || !(320..=800).contains(&b[3]) {
                return Err(windows::core::Error::from_thread());
            }
            unsafe {
                SetWindowPos(
                    hwnd,
                    None,
                    b[0],
                    b[1],
                    b[2],
                    b[3],
                    SWP_NOZORDER | SWP_NOACTIVATE,
                )?;
            }
        }
        "stage" => {
            let (stage, hint) = match value["stage"].as_str().unwrap_or("") {
                "mouse" => (
                    1,
                    "物理鼠标：单击开始，看到 ARMED 后移动鼠标。\nPhysical mouse: click Start; move only after ARMED.",
                ),
                "key" => (
                    2,
                    "物理键盘：单击开始，看到 ARMED 后按一次 F8。\nPhysical keyboard: click Start; press F8 after ARMED.",
                ),
                "escape" => (
                    3,
                    "双 Esc：单击开始，看到 ARMED 后在半秒内按两次 Esc。\nDouble Escape: click Start; press Esc twice within 500 ms after ARMED.",
                ),
                "lock" => (
                    4,
                    "锁屏：单击开始后将自动锁屏一次，请手动解锁。\nLock: Start triggers ONE lock; unlock Windows manually.\nRelease-only Shift probe is confined to this test window.",
                ),
                "complete" => (0, "测试已结束，结果已保存。/ Completed; results saved."),
                _ => (
                    0,
                    "自动显示布局验证中，请暂勿操作测试窗口。\nAutomatic display checks; please leave this window alone.",
                ),
            };
            ARMED.store(false, Ordering::SeqCst);
            STARTED.store(false, Ordering::SeqCst);
            STAGE.store(stage, Ordering::SeqCst);
            ESC_DOWN.store(false, Ordering::SeqCst);
            label(hwnd, 100, hint);
            label(hwnd, 101, "WAIT / 等待开始");
            unsafe {
                let _ = EnableWindow(GetDlgItem(Some(hwnd), 10)?, stage != 0);
                if stage != 0 {
                    let _ = SetForegroundWindow(hwnd);
                    let _ = SetFocus(Some(GetDlgItem(Some(hwnd), 10)?));
                }
            }
        }
        "arm" => {
            if !STARTED.load(Ordering::SeqCst) {
                return Err(windows::core::Error::from_thread());
            }
            ARMED.store(true, Ordering::SeqCst);
            label(hwnd, 101, "ARMED / 现在按提示操作");
            unsafe {
                let _ = SetForegroundWindow(hwnd);
            }
        }
        "minimize" => unsafe {
            let _ = ShowWindow(hwnd, SW_MINIMIZE);
        },
        "restore" => unsafe {
            let _ = ShowWindow(hwnd, SW_RESTORE);
            let _ = SetForegroundWindow(hwnd);
        },
        "lock" => {
            if STAGE.load(Ordering::SeqCst) != 4
                || !STARTED.load(Ordering::SeqCst)
                || !std::env::args().any(|a| a == "--allow-lock")
                || LOCKED_ONCE.swap(true, Ordering::SeqCst)
            {
                return Err(windows::core::Error::from_thread());
            }
            unsafe {
                LockWorkStation()?;
            }
        }
        "state" => {}
        "close" => unsafe {
            PostQuitMessage(0);
        },
        _ => return Err(windows::core::Error::from_thread()),
    }
    let mut bounds = RECT::default();
    unsafe {
        GetWindowRect(hwnd, &mut bounds)?;
    }
    emit(
        json!({"event":"ack","id":value["id"],"op":op,"bounds":rect(bounds),
        "dpi":unsafe { GetDpiForWindow(hwnd) },"shiftDown":unsafe { GetAsyncKeyState(VK_LSHIFT.0 as i32) } < 0,
        "pointerCount":POINTER_COUNT.load(Ordering::SeqCst),"buttonCount":BUTTON_COUNT.load(Ordering::SeqCst),"atMs":now_ms()}),
    );
    Ok(())
}
extern "system" fn wndproc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match msg {
        WM_COMMAND => {
            let id = (wparam.0 & 0xffff) as i32;
            let notice = ((wparam.0 >> 16) & 0xffff) as u32;
            if id == 10 && notice == BN_CLICKED {
                STARTED.store(true, Ordering::SeqCst);
                unsafe {
                    if let Ok(control) = GetDlgItem(Some(hwnd), 10) {
                        let _ = EnableWindow(control, false);
                    }
                }
                label(hwnd, 101, "PREPARING / 正在准备，请稍候");
                emit(json!({"event":"start","stage":STAGE.load(Ordering::SeqCst),"atMs":now_ms()}));
            } else if id == 20 {
                let count = POINTER_COUNT.fetch_add(1, Ordering::SeqCst) + 1;
                label(hwnd, 102, &format!("Pointer receipts: {count}"));
                emit(json!({"event":"pointer","count":count,"atMs":now_ms()}));
            } else if id == 3 && notice == BN_CLICKED {
                let count = BUTTON_COUNT.fetch_add(1, Ordering::SeqCst) + 1;
                emit(json!({"event":"button","count":count,"atMs":now_ms()}));
            }
            LRESULT(0)
        }
        WM_TIMER if wparam.0 == 1 => {
            unsafe {
                PostQuitMessage(0);
            }
            LRESULT(0)
        }
        WM_TIMER => {
            let down = unsafe { GetAsyncKeyState(VK_LSHIFT.0 as i32) } < 0;
            if SHIFT_DOWN.swap(down, Ordering::SeqCst) != down {
                emit(json!({"event":"shift","down":down,"atMs":now_ms()}));
            }
            if let Some(commands) = COMMANDS.get()
                && let Ok(commands) = commands.try_lock()
            {
                while let Ok(value) = commands.try_recv() {
                    let id = value["id"].clone();
                    if command(hwnd, value).is_err() {
                        emit(json!({"event":"error","id":id}));
                    }
                }
            }
            LRESULT(0)
        }
        WM_DESTROY => {
            unsafe {
                PostQuitMessage(0);
            }
            LRESULT(0)
        }
        _ => unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) },
    }
}
pub fn run() -> windows::core::Result<()> {
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let instance = GetModuleHandleW(None)?;
        let class = w!("PiDeskComputerFixture");
        RegisterClassW(&WNDCLASSW {
            lpfnWndProc: Some(wndproc),
            hInstance: instance.into(),
            lpszClassName: class,
            hCursor: LoadCursorW(None, IDC_ARROW)?,
            hbrBackground: HBRUSH((COLOR_WINDOW.0 + 1) as isize as *mut _),
            ..Default::default()
        });
        let screens = displays();
        let first = screens
            .iter()
            .find(|d| d["primary"] == true)
            .or(screens.first())
            .ok_or_else(windows::core::Error::from_thread)?;
        let work: [i32; 4] = serde_json::from_value(first["work"].clone())
            .map_err(|_| windows::core::Error::from_thread())?;
        let hwnd = CreateWindowExW(
            WINDOW_EX_STYLE(0),
            class,
            w!("PiDesk Hardware Matrix"),
            WS_POPUP | WS_BORDER | WS_VISIBLE,
            work[0] + 20,
            work[1] + 20,
            680,
            370,
            None,
            None,
            Some(instance.into()),
            None,
        )?;
        WINDOW.store(hwnd.0 as isize, Ordering::SeqCst);
        child(
            hwnd,
            w!("STATIC"),
            w!("PiDesk hardware / display acceptance"),
            0,
            99,
            [12, 12, 640, 24],
        )?;
        child(
            hwnd,
            w!("EDIT"),
            w!(""),
            (WS_BORDER | WS_TABSTOP).0 | ES_AUTOHSCROLL as u32,
            1,
            [12, 48, 380, 28],
        )?;
        child(
            hwnd,
            w!("BUTTON"),
            w!("Action target (must remain unchanged during stop/lock)"),
            BS_PUSHBUTTON as u32,
            3,
            [12, 86, 380, 34],
        )?;
        child(
            hwnd,
            w!("STATIC"),
            w!("Pointer target"),
            WS_BORDER.0 | 0x0101, // SS_NOTIFY | SS_CENTER (classic STATIC styles)
            20,
            [430, 48, 200, 52],
        )?;
        child(
            hwnd,
            w!("STATIC"),
            w!("Pointer receipts: 0"),
            0,
            102,
            [430, 110, 210, 24],
        )?;
        child(
            hwnd,
            w!("STATIC"),
            w!("Automatic checks / 自动验证中"),
            0,
            100,
            [12, 146, 640, 104],
        )?;
        child(
            hwnd,
            w!("BUTTON"),
            w!("开始当前项 / Start"),
            WS_TABSTOP.0 | BS_PUSHBUTTON as u32,
            10,
            [12, 278, 240, 36],
        )?;
        child(hwnd, w!("STATIC"), w!("WAIT"), 0, 101, [274, 286, 350, 26])?;
        let kb = SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard), Some(instance.into()), 0)?;
        let mouse = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse), Some(instance.into()), 0)?;
        let (tx, rx) = mpsc::sync_channel(16);
        let _ = COMMANDS.set(Mutex::new(rx));
        std::thread::spawn(move || {
            for line in std::io::stdin().lock().lines().take(200) {
                let Ok(line) = line else { break };
                if line.len() > 4096 {
                    break;
                }
                let Ok(value) = serde_json::from_str::<Value>(&line) else {
                    break;
                };
                if tx.send(value).is_err() {
                    break;
                }
            }
        });
        let _ = SetForegroundWindow(hwnd);
        let _ = SetFocus(Some(GetDlgItem(Some(hwnd), 1)?));
        let _ = EnableWindow(GetDlgItem(Some(hwnd), 10)?, false);
        SetTimer(Some(hwnd), 1, 900_000, None);
        SetTimer(Some(hwnd), 2, 20, None);
        emit(json!({"event":"ready","pid":std::process::id(),"displays":screens,"atMs":now_ms()}));
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        let _ = UnhookWindowsHookEx(kb);
        let _ = UnhookWindowsHookEx(mouse);
    }
    Ok(())
}
