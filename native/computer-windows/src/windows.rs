//! Target identity/UIA patterns adapted from Freefall win/probe.rs and win/ax.rs.
use crate::protocol::{Command, Request, Target, check, now_ms};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use std::ffi::c_void;
use std::sync::atomic::AtomicU64;
use std::time::Duration;
use windows::Win32::Foundation::{CloseHandle, FILETIME, HWND, LPARAM, RECT, WAIT_TIMEOUT};
use windows::Win32::Graphics::Dwm::{
    DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute,
};
use windows::Win32::Security::{
    GetSidSubAuthority, GetSidSubAuthorityCount, GetTokenInformation, TOKEN_MANDATORY_LABEL,
    TOKEN_QUERY, TokenIntegrityLevel,
};
use windows::Win32::System::Com::{
    CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx,
};
use windows::Win32::System::Threading::*;
use windows::Win32::UI::Accessibility::*;
use windows::Win32::UI::HiDpi::{
    DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, GetDpiForWindow, SetProcessDpiAwarenessContext,
};
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::{BOOL, Interface, PWSTR};

pub(crate) fn err(_: windows::core::Error) -> String {
    "windows_unavailable".into()
}
pub fn init() -> Result<(), String> {
    // SAFETY: this worker owns its COM apartment; all coordinates use physical pixels.
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        CoInitializeEx(None, COINIT_MULTITHREADED).ok().map_err(err)
    }
}

pub fn hwnd(value: &str) -> Result<HWND, String> {
    let raw: isize = value.parse().map_err(|_| "invalid_target")?;
    if raw == 0 {
        return Err("invalid_target".into());
    }
    Ok(HWND(raw as *mut c_void))
}

fn pid_of(h: HWND) -> u32 {
    let mut pid = 0;
    unsafe {
        GetWindowThreadProcessId(h, Some(&mut pid));
    }
    pid
}

fn created(pid: u32) -> Option<String> {
    // SAFETY: query-only access; the acquired handle is closed on every path.
    unsafe {
        let process = OpenProcess(
            PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
            false,
            pid,
        )
        .ok()?;
        let (mut c, mut e, mut k, mut u) = (
            FILETIME::default(),
            FILETIME::default(),
            FILETIME::default(),
            FILETIME::default(),
        );
        let live = WaitForSingleObject(process, 0) == WAIT_TIMEOUT;
        let read = GetProcessTimes(process, &mut c, &mut e, &mut k, &mut u).is_ok();
        let _ = CloseHandle(process);
        (live && read)
            .then(|| (((c.dwHighDateTime as u64) << 32) | c.dwLowDateTime as u64).to_string())
    }
}

fn class(h: HWND) -> String {
    let mut buf = [0u16; 256];
    let len = unsafe { GetClassNameW(h, &mut buf) };
    String::from_utf16_lossy(&buf[..len.max(0) as usize])
}

pub(crate) fn rect(h: HWND) -> Result<[i32; 4], String> {
    let mut r = RECT::default();
    // SAFETY: a fixed-size out buffer. No fallback to monitor coordinates.
    unsafe {
        DwmGetWindowAttribute(
            h,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            &mut r as *mut _ as *mut c_void,
            size_of::<RECT>() as u32,
        )
    }
    .map_err(err)?;
    let width = r.right.checked_sub(r.left).ok_or("invalid_geometry")?;
    let height = r.bottom.checked_sub(r.top).ok_or("invalid_geometry")?;
    if width <= 0 || height <= 0 {
        return Err("invalid_geometry".into());
    }
    Ok([r.left, r.top, width, height])
}

pub(crate) fn validate(target: &Target) -> Result<HWND, String> {
    let h = hwnd(&target.hwnd)?;
    // SAFETY: these are read-only Win32 queries; any missing property rejects the target.
    unsafe {
        let mut cloaked = 0u32;
        let mut affinity = 0u32;
        if !IsWindow(Some(h)).as_bool()
            || !IsWindowVisible(h).as_bool()
            || IsIconic(h).as_bool()
            || pid_of(h) != target.pid
            || created(target.pid).as_deref() != Some(target.created.as_str())
            || GetAncestor(h, GA_ROOT) != h
            || DwmGetWindowAttribute(h, DWMWA_CLOAKED, &mut cloaked as *mut _ as *mut c_void, 4)
                .is_err()
            || cloaked != 0
            || GetWindowDisplayAffinity(h, &mut affinity).is_err()
            || affinity != 0
        {
            return Err("stale_target".into());
        }
    }
    unsafe {
        let process =
            OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, target.pid).map_err(err)?;
        let mut token = Default::default();
        let opened = OpenProcessToken(process, TOKEN_QUERY, &mut token);
        let _ = CloseHandle(process);
        opened.map_err(err)?;
        let mut label = [0u64; 64];
        let mut bytes = 0;
        let read = GetTokenInformation(
            token,
            TokenIntegrityLevel,
            Some(label.as_mut_ptr() as *mut c_void),
            size_of_val(&label) as u32,
            &mut bytes,
        );
        let _ = CloseHandle(token);
        read.map_err(err)?;
        let label = &*(label.as_ptr() as *const TOKEN_MANDATORY_LABEL);
        let count = *GetSidSubAuthorityCount(label.Label.Sid);
        if count == 0 || *GetSidSubAuthority(label.Label.Sid, count as u32 - 1) > 0x2000 {
            return Err("elevated_target".into());
        }
    }
    Ok(h)
}

unsafe extern "system" fn collect(h: HWND, l: LPARAM) -> BOOL {
    let out = unsafe { &mut *(l.0 as *mut Vec<HWND>) };
    out.push(h);
    BOOL(1)
}

fn application(pid: u32) -> Option<Value> {
    // Query the image locally; only its basename crosses the private transport.
    let image = unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut path = [0u16; 4096];
        let mut n = path.len() as u32;
        let read = QueryFullProcessImageNameW(
            process,
            PROCESS_NAME_WIN32,
            PWSTR(path.as_mut_ptr()),
            &mut n,
        );
        let _ = CloseHandle(process);
        read.ok()?;
        String::from_utf16_lossy(&path[..n as usize])
    };
    let executable = image.rsplit(['\\', '/']).next()?;
    if executable.is_empty()
        || executable.encode_utf16().count() > 128
        || executable.chars().any(char::is_control)
    {
        return None;
    }
    Some(json!({"executable":executable}))
}

fn list_windows() -> Result<Value, String> {
    let mut handles = Vec::<HWND>::new();
    unsafe { EnumWindows(Some(collect), LPARAM(&mut handles as *mut _ as isize)) }.map_err(err)?;
    let mut windows = Vec::new();
    for h in handles {
        let pid = pid_of(h);
        let Some(created) = created(pid) else {
            continue;
        };
        let target = Target {
            pid,
            created,
            hwnd: (h.0 as isize).to_string(),
        };
        if validate(&target).is_err() {
            continue;
        }
        let Ok(bounds) = rect(h) else {
            continue;
        };
        let mut title = [0u16; 256];
        let n = unsafe { GetWindowTextW(h, &mut title) }.max(0) as usize;
        if n == 0 {
            continue;
        }
        let app = application(pid);
        let mut window = json!({"target":target,"title":String::from_utf16_lossy(&title[..n]),"bounds":bounds,"dpi":unsafe{GetDpiForWindow(h)}});
        if let Some(app) = app {
            window["application"] = app;
        }
        windows.push(window);
        if windows.len() == 128 {
            break;
        }
    }
    Ok(json!(windows))
}

fn desktop_window(target: &Target) -> Result<Value, String> {
    let h = validate(target)?;
    let bounds = rect(h)?;
    let mut title = [0u16; 256];
    let n = unsafe { GetWindowTextW(h, &mut title) }.max(0) as usize;
    if n == 0 {
        return Err("stale_target".into());
    }
    let mut value = json!({"target":target,"title":String::from_utf16_lossy(&title[..n]),"bounds":bounds,"dpi":unsafe{GetDpiForWindow(h)}});
    if let Some(app) = application(target.pid) {
        value["application"] = app;
    }
    Ok(value)
}

fn desktop_windows(query: &Option<String>, offset: usize) -> Result<Value, String> {
    if query
        .as_ref()
        .is_some_and(|q| q.encode_utf16().count() > 128 || q.chars().any(char::is_control))
    {
        return Err("invalid_query".into());
    }
    let query = query.as_deref().unwrap_or("").to_lowercase();
    let mut handles = Vec::<HWND>::new();
    unsafe { EnumWindows(Some(collect), LPARAM(&mut handles as *mut _ as isize)) }.map_err(err)?;
    let mut output = Vec::new();
    let mut next = None;
    for (index, h) in handles.into_iter().enumerate().skip(offset) {
        let pid = pid_of(h);
        let Some(created) = created(pid) else {
            continue;
        };
        let target = Target {
            pid,
            created,
            hwnd: (h.0 as isize).to_string(),
        };
        let Ok(value) = desktop_window(&target) else {
            continue;
        };
        let haystack = format!(
            "{} {}",
            value["title"].as_str().unwrap_or(""),
            value["application"]["executable"].as_str().unwrap_or("")
        )
        .to_lowercase();
        if !haystack.contains(&query) {
            continue;
        }
        output.push(value);
        if output.len() == 64 {
            next = Some(index + 1);
            break;
        }
    }
    let mut value = json!({"windows":output});
    if let Some(offset) = next {
        value["nextOffset"] = json!(offset);
    }
    Ok(value)
}

pub(crate) fn automation() -> Result<IUIAutomation, String> {
    unsafe { CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER) }.map_err(err)
}

pub(crate) fn background_automation() -> Result<IUIAutomation, String> {
    // UIA itself otherwise focuses controls before pattern effects, even without SetFocus calls.
    unsafe {
        let uia: IUIAutomation2 =
            CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER).map_err(err)?;
        uia.SetAutoSetFocus(false).map_err(err)?;
        if uia.AutoSetFocus().map_err(err)?.as_bool() {
            return Err("background_focus_unavailable".into());
        }
        uia.cast().map_err(err)
    }
}

pub(crate) struct NativeElement {
    pub element: IUIAutomationElement,
    pub data: Value,
}
pub(crate) struct ObservationCache {
    pub _automation: IUIAutomation,
    pub background: bool,
    pub epoch: u64,
    pub id: String,
    pub target: Target,
    pub bounds: [i32; 4],
    pub dpi: u32,
    pub width: u32,
    pub height: u32,
    pub at_ms: u64,
    pub elements: Vec<NativeElement>,
}
#[derive(Default)]
pub struct Desktop {
    pub(crate) observed: Option<ObservationCache>,
    pub(crate) receipt: Option<ActionReceipt>,
    pub(crate) last_finish: u64,
}
pub(crate) struct ActionReceipt {
    pub epoch: u64,
    pub task: String,
    pub generation: String,
    pub sequence: u64,
    pub signature: String,
    pub value: Value,
}
pub(crate) fn elements(
    target: &Target,
    request: &Request,
    epoch: &AtomicU64,
    uia: &IUIAutomation,
) -> Result<Vec<NativeElement>, String> {
    let h = validate(target)?;
    let root = unsafe { uia.ElementFromHandle(h) }.map_err(err)?;
    let walker = unsafe { uia.ControlViewWalker() }.map_err(err)?;
    let mut stack = vec![(root, 0)];
    let mut output = Vec::new();
    while let Some((element, depth)) = stack.pop() {
        check(epoch, request)?;
        // SAFETY: traverse only descendants of the verified window root. Embedded providers
        // (for example Calculator inside ApplicationFrameHost) can have a different PID.
        // Unknown/password subtrees are skipped
        // before names or values are requested, not redacted after reading the secret.
        unsafe {
            let secret = element
                .CurrentIsPassword()
                .map(|b| b.as_bool())
                .unwrap_or(true);
            if secret {
                continue;
            }
            let role = element.CurrentControlType().map_err(err)?.0;
            let name = element
                .CurrentName()
                .map(|s| s.to_string())
                .unwrap_or_default();
            let id = element
                .CurrentAutomationId()
                .map(|s| s.to_string())
                .unwrap_or_default();
            let bounds = element.CurrentBoundingRectangle().map_err(err)?;
            let mut data = json!({"id":format!("{}-{}",request.id,output.len()),"role":role,
                "name":name.chars().take(256).collect::<String>(),"automationId":id.chars().take(128).collect::<String>(),
                "bounds":[bounds.left,bounds.top,bounds.right-bounds.left,bounds.bottom-bounds.top],
                "enabled":element.CurrentIsEnabled().map(|b| b.as_bool()).unwrap_or(false),
                "offscreen":element.CurrentIsOffscreen().map(|b| b.as_bool()).unwrap_or(true),
                "patterns": {"invoke": element.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId).is_ok(), "setValue":false}});
            if let Ok(pattern) =
                element.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
                && let Ok(value) = pattern.CurrentValue()
            {
                let value = value.to_string();
                if value.encode_utf16().count() <= 1024 {
                    data["value"] = json!(value);
                    data["patterns"]["setValue"] = json!(
                        pattern
                            .CurrentIsReadOnly()
                            .map(|b| !b.as_bool())
                            .unwrap_or(false)
                    );
                }
            }
            output.push(NativeElement {
                element: element.clone(),
                data,
            });
            if output.len() >= 128 {
                break;
            }
            if depth < 12 {
                let mut child = walker.GetFirstChildElement(&element).ok();
                let mut siblings = Vec::new();
                while let Some(c) = child {
                    if siblings.len() + stack.len() + output.len() >= 256 {
                        break;
                    }
                    child = walker.GetNextSiblingElement(&c).ok();
                    siblings.push((c, depth + 1));
                }
                stack.extend(siblings.into_iter().rev());
            }
        }
    }
    validate(target)?;
    Ok(output)
}

fn fixture_only(target: &Target, enabled: bool) -> Result<HWND, String> {
    if !enabled {
        return Err("fixture_disabled".into());
    }
    let h = validate(target)?;
    if class(h) != "PiDeskComputerFixture" {
        return Err("fixture_only".into());
    }
    // Both the canonical image path and the native window class must match our sibling fixture.
    let image = unsafe {
        let p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, target.pid).map_err(err)?;
        let mut path = [0u16; 4096];
        let mut n = path.len() as u32;
        let read =
            QueryFullProcessImageNameW(p, PROCESS_NAME_WIN32, PWSTR(path.as_mut_ptr()), &mut n);
        let _ = CloseHandle(p);
        read.map_err(err)?;
        String::from_utf16_lossy(&path[..n as usize])
    };
    let expected = std::env::current_exe()
        .map_err(|_| "fixture_path")?
        .with_file_name("pidesk-computer-fixture.exe")
        .canonicalize()
        .map_err(|_| "fixture_path")?;
    if std::path::Path::new(&image)
        .canonicalize()
        .map_err(|_| "fixture_path")?
        != expected
    {
        return Err("fixture_only".into());
    }
    Ok(h)
}

fn fixture_input(
    input: &crate::protocol::FixtureInput,
    enabled: bool,
    request: &Request,
    epoch: &AtomicU64,
    safety: &crate::input::InputSafety,
) -> Result<Value, String> {
    let h = fixture_only(&input.target, enabled)?;
    if input.text.is_empty()
        || input.text.encode_utf16().count() > 1024
        || input.text.chars().any(|c| c.is_control())
    {
        return Err("invalid_text".into());
    }
    let uia = automation()?;
    // SAFETY: this is our dedicated test fixture, never an arbitrary application.
    unsafe {
        let edit = GetDlgItem(Some(h), 1).map_err(err)?;
        let element = uia.ElementFromHandle(edit).map_err(err)?;
        if element
            .CurrentIsPassword()
            .map(|b| b.as_bool())
            .unwrap_or(true)
        {
            return Err("protected_control".into());
        }
        if GetForegroundWindow() != h {
            if !SetForegroundWindow(h).as_bool() {
                return Err("focus_changed".into());
            }
            std::thread::sleep(Duration::from_millis(30));
        }
        let already_focused = uia
            .GetFocusedElement()
            .ok()
            .and_then(|current| uia.CompareElements(&current, &element).ok())
            .is_some_and(|b| b.as_bool());
        if !already_focused {
            element.SetFocus().map_err(err)?;
        }
        for unit in input.text.encode_utf16() {
            check(epoch, request)?;
            fixture_only(&input.target, enabled)?;
            if GetForegroundWindow() != h {
                return Err("fixture_foreground_changed".into());
            }
            if !element
                .CurrentHasKeyboardFocus()
                .map(|b| b.as_bool())
                .unwrap_or(false)
            {
                return Err("fixture_control_focus_changed".into());
            }
            if [VK_CONTROL, VK_SHIFT, VK_MENU, VK_LWIN, VK_RWIN]
                .iter()
                .any(|k| GetAsyncKeyState(k.0 as i32) < 0)
            {
                return Err("user_modifier".into());
            }
            let key = |flags| INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wScan: unit,
                        dwFlags: flags,
                        dwExtraInfo: crate::input::tag(),
                        ..Default::default()
                    },
                },
            };
            let records = [
                key(KEYEVENTF_UNICODE),
                key(KEYEVENTF_UNICODE | KEYEVENTF_KEYUP),
            ];
            check(epoch, request)?;
            safety.send(&records, &[crate::input::Release::Unicode(unit)], request)?;
            std::thread::sleep(Duration::from_millis(2));
        }
        check(epoch, request)?;
        // UIA invocation gives an independently observable fixture receipt on stdout.
        let button = uia
            .ElementFromHandle(GetDlgItem(Some(h), 3).map_err(err)?)
            .map_err(err)?;
        let invoke: IUIAutomationInvokePattern = button
            .GetCurrentPatternAs(UIA_InvokePatternId)
            .map_err(err)?;
        check(epoch, request)?;
        fixture_only(&input.target, enabled)?;
        check(epoch, request)?;
        invoke.Invoke().map_err(err)?;
    }
    Ok(json!({"status":"executed","finishedAtMs":now_ms()}))
}

pub fn dispatch(
    request: &Request,
    epoch: &std::sync::Arc<AtomicU64>,
    fixture: bool,
    desktop: &mut Desktop,
    safety: &crate::input::InputSafety,
) -> Result<Value, String> {
    match &request.command {
        Command::Windows => list_windows(),
        Command::DesktopWindows { query, offset } => desktop_windows(query, offset.unwrap_or(0)),
        Command::DesktopWindow(target) => desktop_window(target),
        Command::ObserveControls(target) => {
            crate::background::observe(target, request, epoch, desktop)
        }
        Command::Observe(target) => {
            desktop.observed = None;
            while now_ms() <= desktop.last_finish {
                check(epoch, request)?;
                std::thread::sleep(Duration::from_millis(1));
            }
            let h = validate(target)?;
            let bounds = rect(h)?;
            let dpi = unsafe { GetDpiForWindow(h) };
            let capture_started_at_ms = now_ms();
            let pixels = crate::capture::capture(&target.hwnd, request, epoch)?;
            let captured_at_ms = now_ms();
            if pixels.width != bounds[2] as u32 || pixels.height != bounds[3] as u32 {
                return Err("unsupported_geometry".into());
            }
            let pixels = pixels.fit(1280);
            let jpeg = crate::jpeg::Jpeg::new()?.encode(&pixels)?;
            if jpeg.len() > 2 * 1024 * 1024 {
                return Err("image_budget".into());
            }
            let uia = automation()?;
            let tree = elements(target, request, epoch, &uia)?;
            if validate(target)? != h || rect(h)? != bounds || unsafe { GetDpiForWindow(h) } != dpi
            {
                return Err("geometry_changed".into());
            }
            let serialized: Vec<_> = tree.iter().map(|e| &e.data).collect();
            let value = json!({"observationId":request.id,"target":target,"captureStartedAtMs":capture_started_at_ms,"capturedAtMs":captured_at_ms,
                "geometry":{"bounds":bounds,"dpi":dpi,"width":pixels.width,"height":pixels.height},
                "image":{"mimeType":"image/jpeg","base64":STANDARD.encode(jpeg)},"elements":serialized});
            desktop.observed = Some(ObservationCache {
                _automation: uia,
                background: false,
                epoch: request.epoch,
                id: request.id.clone(),
                target: target.clone(),
                bounds,
                dpi,
                width: pixels.width,
                height: pixels.height,
                at_ms: now_ms(),
                elements: tree,
            });
            Ok(value)
        }
        Command::Act(action) => crate::actions::execute(action, request, epoch, desktop, safety),
        Command::FixtureInput(input) => fixture_input(input, fixture, request, epoch, safety),
        Command::FixtureHold(target) => {
            let h = fixture_only(target, fixture)?;
            if unsafe { GetForegroundWindow() } != h {
                return Err("focus_changed".into());
            }
            safety.fixture_hold(request)?;
            Ok(json!(null))
        }
        Command::FixtureDelay { milliseconds } if fixture && *milliseconds <= 2000 => {
            // Reproduce a blocked native call while keeping the independent stop path testable.
            std::thread::sleep(Duration::from_millis(*milliseconds));
            check(epoch, request)?;
            Ok(json!(null))
        }
        _ => Err("unsupported_method".into()),
    }
}
