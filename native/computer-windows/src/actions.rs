//! Single-window foreground operations and read-back; no planner or model lives here.
use crate::input::{self, InputSafety, Release};
use crate::protocol::{
    Action, ActionMode, ActionRequest, ActionTarget, Request, Target, check, now_ms,
};
use crate::windows::{Desktop, NativeElement, ObservationCache, automation, err, rect, validate};
use serde_json::{Value, json};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{HWND, POINT};
use windows::Win32::UI::Accessibility::*;
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::BSTR;

fn bounds(e: &IUIAutomationElement) -> Result<[i32; 4], String> {
    let r = unsafe { e.CurrentBoundingRectangle() }.map_err(err)?;
    Ok([r.left, r.top, r.right - r.left, r.bottom - r.top])
}
pub(crate) fn owned(e: &IUIAutomationElement, target: &Target) -> Result<(), String> {
    let uia = automation()?;
    let root = unsafe { uia.ElementFromHandle(validate(target)?) }.map_err(err)?;
    let walker = unsafe { uia.RawViewWalker() }.map_err(err)?;
    let mut current = e.clone();
    for _ in 0..40 {
        unsafe {
            if current.CurrentIsPassword().map_err(err)?.as_bool() {
                return Err("protected_control".into());
            }
            if uia.CompareElements(&current, &root).map_err(err)?.as_bool() {
                return Ok(());
            }
            current = walker.GetParentElement(&current).map_err(err)?;
        }
    }
    Err("element_scope".into())
}
pub(crate) fn revalidate(e: &NativeElement, target: &Target) -> Result<(), String> {
    owned(&e.element, target)?;
    unsafe {
        if !e.element.CurrentIsEnabled().map_err(err)?.as_bool()
            || e.element.CurrentIsOffscreen().map_err(err)?.as_bool()
            || json!(e.element.CurrentControlType().map_err(err)?.0) != e.data["role"]
            || json!(
                e.element
                    .CurrentName()
                    .map_err(err)?
                    .to_string()
                    .chars()
                    .take(256)
                    .collect::<String>()
            ) != e.data["name"]
            || json!(
                e.element
                    .CurrentAutomationId()
                    .map_err(err)?
                    .to_string()
                    .chars()
                    .take(128)
                    .collect::<String>()
            ) != e.data["automationId"]
            || json!(bounds(&e.element)?) != e.data["bounds"]
        {
            return Err("stale_element".into());
        }
        if let Some(previous) = e.data["value"].as_str() {
            let pattern = e
                .element
                .GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
                .map_err(err)?;
            if !pattern
                .CurrentValue()
                .map_err(err)?
                .iter()
                .copied()
                .eq(previous.encode_utf16())
            {
                return Err("stale_element".into());
            }
        }
    }
    Ok(())
}
pub(crate) fn physical_held() -> bool {
    [
        VK_CONTROL, VK_SHIFT, VK_MENU, VK_LWIN, VK_RWIN, VK_LBUTTON, VK_RBUTTON, VK_MBUTTON,
    ]
    .iter()
    .any(|k| unsafe { GetAsyncKeyState(k.0 as i32) } < 0)
}
fn guard(
    cache: &ObservationCache,
    request: &Request,
    epoch: &AtomicU64,
    h: HWND,
) -> Result<(), String> {
    check(epoch, request)?;
    if validate(&cache.target)? != h
        || rect(h)? != cache.bounds
        || unsafe { GetDpiForWindow(h) } != cache.dpi
    {
        return Err("geometry_changed".into());
    }
    if unsafe { GetForegroundWindow() } != h {
        return Err("focus_changed".into());
    }
    if physical_held() {
        return Err("user_modifier".into());
    }
    check(epoch, request)
}
fn focus(
    e: &IUIAutomationElement,
    cache: &ObservationCache,
    request: &Request,
    epoch: &AtomicU64,
    h: HWND,
) -> Result<(), String> {
    owned(e, &cache.target)?;
    guard(cache, request, epoch, h)?;
    let uia = automation()?;
    let already_focused = unsafe { uia.GetFocusedElement() }
        .ok()
        .and_then(|current| unsafe { uia.CompareElements(&current, e) }.ok())
        .is_some_and(|b| b.as_bool());
    if !already_focused {
        unsafe { e.SetFocus() }.map_err(err)?;
    }
    check(epoch, request)?;
    if !unsafe { uia.CompareElements(&uia.GetFocusedElement().map_err(err)?, e) }
        .map_err(err)?
        .as_bool()
    {
        return Err("focus_changed".into());
    }
    guard(cache, request, epoch, h)
}
fn hit(point: POINT, target: &Target, h: HWND) -> Result<IUIAutomationElement, String> {
    if unsafe { GetAncestor(WindowFromPoint(point), GA_ROOT) } != h {
        return Err("occluded_target".into());
    }
    let e = unsafe { automation()?.ElementFromPoint(point) }.map_err(err)?;
    owned(&e, target)?;
    Ok(e)
}
fn point(
    cache: &ObservationCache,
    at: &ActionTarget,
    h: HWND,
) -> Result<(POINT, IUIAutomationElement), String> {
    match at {
        ActionTarget::Element { element_id } => {
            let record = cache
                .elements
                .iter()
                .find(|e| e.data["id"].as_str() == Some(element_id))
                .ok_or("stale_element")?;
            revalidate(record, &cache.target)?;
            let b = bounds(&record.element)?;
            if b[2] <= 0 || b[3] <= 0 {
                return Err("invalid_point".into());
            }
            let p = POINT {
                x: b[0] + b[2] / 2,
                y: b[1] + b[3] / 2,
            };
            let _ = hit(p, &cache.target, h)?;
            Ok((p, record.element.clone()))
        }
        ActionTarget::Point { x, y } => {
            if !x.is_finite()
                || !y.is_finite()
                || *x < 0.0
                || *y < 0.0
                || *x >= cache.width as f64
                || *y >= cache.height as f64
            {
                return Err("invalid_point".into());
            }
            let p = POINT {
                x: cache.bounds[0]
                    + (x * cache.bounds[2] as f64 / cache.width as f64).floor() as i32,
                y: cache.bounds[1]
                    + (y * cache.bounds[3] as f64 / cache.height as f64).floor() as i32,
            };
            Ok((p, hit(p, &cache.target, h)?))
        }
    }
}
fn move_record(point: POINT) -> Result<INPUT, String> {
    let x = unsafe { GetSystemMetrics(SM_XVIRTUALSCREEN) };
    let y = unsafe { GetSystemMetrics(SM_YVIRTUALSCREEN) };
    let width = unsafe { GetSystemMetrics(SM_CXVIRTUALSCREEN) };
    let height = unsafe { GetSystemMetrics(SM_CYVIRTUALSCREEN) };
    if width <= 1
        || height <= 1
        || point.x < x
        || point.y < y
        || point.x >= x + width
        || point.y >= y + height
    {
        return Err("invalid_point".into());
    }
    Ok(input::mouse(
        ((point.x - x) as i64 * 65535 / (width - 1) as i64) as i32,
        ((point.y - y) as i64 * 65535 / (height - 1) as i64) as i32,
        0,
        MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
    ))
}
fn shortcut(value: &str) -> Option<Vec<u16>> {
    let keys = match value {
        "Enter" => vec![0x0d],
        "Escape" => vec![0x1b],
        "Tab" => vec![0x09],
        "Shift+Tab" => vec![0x10, 0x09],
        "Backspace" => vec![0x08],
        "Delete" => vec![0x2e],
        "Home" => vec![0x24],
        "End" => vec![0x23],
        "ArrowLeft" => vec![0x25],
        "ArrowUp" => vec![0x26],
        "ArrowRight" => vec![0x27],
        "ArrowDown" => vec![0x28],
        "PageUp" => vec![0x21],
        "PageDown" => vec![0x22],
        "Ctrl+A" => vec![0x11, 0x41],
        "Ctrl+Z" => vec![0x11, 0x5a],
        "Ctrl+Y" => vec![0x11, 0x59],
        "Ctrl+F" => vec![0x11, 0x46],
        "Ctrl+S" => vec![0x11, 0x53],
        "Ctrl+Home" => vec![0x11, 0x24],
        "Ctrl+End" => vec![0x11, 0x23],
        "Shift+Home" => vec![0x10, 0x24],
        "Shift+End" => vec![0x10, 0x23],
        _ => return None,
    };
    Some(keys)
}

fn apply(
    action: &Action,
    cache: &ObservationCache,
    request: &Request,
    epoch: &AtomicU64,
    safety: &InputSafety,
    attempted: &mut bool,
    method: &mut &'static str,
) -> Result<&'static str, String> {
    let h = validate(&cache.target)?;
    if rect(h)? != cache.bounds
        || unsafe { GetDpiForWindow(h) } != cache.dpi
        || now_ms().saturating_sub(cache.at_ms) > 30_000
    {
        return Err("stale_observation".into());
    }
    // The user's confirmation click must be released before monitoring/injecting. Never steal held modifiers.
    let start = Instant::now();
    while physical_held() && start.elapsed() < Duration::from_millis(500) {
        check(epoch, request)?;
        std::thread::sleep(Duration::from_millis(10));
    }
    if physical_held() {
        return Err("user_modifier".into());
    }
    check(epoch, request)?;
    if unsafe { GetForegroundWindow() } != h {
        if !unsafe { SetForegroundWindow(h) }.as_bool() {
            return Err("focus_changed".into());
        }
        std::thread::sleep(Duration::from_millis(30));
    }
    guard(cache, request, epoch, h)?;
    safety.foreground.store(h.0 as isize, Ordering::SeqCst);
    safety.watch.store(true, Ordering::SeqCst);
    match action {
        Action::Click { at } | Action::DoubleClick { at } => {
            let (p, e) = point(cache, at, h)?;
            if matches!(action, Action::Click { .. })
                && let Ok(invoke) = unsafe {
                    e.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId)
                }
            {
                guard(cache, request, epoch, h)?;
                owned(&e, &cache.target)?;
                check(epoch, request)?;
                *attempted = true;
                *method = "uia";
                unsafe { invoke.Invoke() }.map_err(err)?;
            } else {
                let count = if matches!(action, Action::DoubleClick { .. }) {
                    2
                } else {
                    1
                };
                let mut records = vec![move_record(p)?];
                for _ in 0..count {
                    records.push(input::mouse(0, 0, 0, MOUSEEVENTF_LEFTDOWN));
                    records.push(input::mouse(0, 0, 0, MOUSEEVENTF_LEFTUP));
                }
                guard(cache, request, epoch, h)?;
                let _ = hit(p, &cache.target, h)?;
                *attempted = true;
                *method = "input";
                safety.send(&records, &[Release::Mouse], request)?;
            }
            Ok("unknown")
        }
        Action::Scroll {
            at,
            direction,
            amount,
        } => {
            if !(1..=5).contains(amount)
                || !["up", "down", "left", "right"].contains(&direction.as_str())
            {
                return Err("invalid_scroll".into());
            }
            let (p, e) = point(cache, at, h)?;
            if let Ok(pattern) =
                unsafe { e.GetCurrentPatternAs::<IUIAutomationScrollPattern>(UIA_ScrollPatternId) }
            {
                let mut horizontal = ScrollAmount_NoAmount;
                let mut vertical = ScrollAmount_NoAmount;
                match direction.as_str() {
                    "up" => vertical = ScrollAmount_SmallDecrement,
                    "down" => vertical = ScrollAmount_SmallIncrement,
                    "left" => horizontal = ScrollAmount_SmallDecrement,
                    _ => horizontal = ScrollAmount_SmallIncrement,
                };
                for _ in 0..*amount {
                    guard(cache, request, epoch, h)?;
                    owned(&e, &cache.target)?;
                    check(epoch, request)?;
                    *attempted = true;
                    *method = "uia";
                    unsafe { pattern.Scroll(horizontal, vertical) }.map_err(err)?;
                }
            } else {
                let sign = if direction == "up" || direction == "right" {
                    1
                } else {
                    -1
                };
                let flag = if direction == "left" || direction == "right" {
                    MOUSEEVENTF_HWHEEL
                } else {
                    MOUSEEVENTF_WHEEL
                };
                let records = [
                    move_record(p)?,
                    input::mouse(0, 0, (sign * *amount as i32 * 120) as u32, flag),
                ];
                guard(cache, request, epoch, h)?;
                let _ = hit(p, &cache.target, h)?;
                *attempted = true;
                *method = "input";
                safety.send(&records, &[], request)?;
            }
            Ok("unknown")
        }
        Action::Type {
            element_id,
            text,
            mode,
        } => {
            if text.is_empty()
                || text.encode_utf16().count() > 1024
                || text
                    .chars()
                    .any(|c| c.is_control() && c != '\n' && c != '\t')
            {
                return Err("invalid_text".into());
            }
            let e = cache
                .elements
                .iter()
                .find(|e| e.data["id"].as_str() == Some(element_id))
                .ok_or("stale_element")?;
            revalidate(e, &cache.target)?;
            let value = unsafe {
                e.element
                    .GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
            }
            .ok();
            if mode == "replace" {
                let pattern = value.ok_or("unsupported_replace")?;
                if unsafe { pattern.CurrentIsReadOnly() }
                    .map_err(err)?
                    .as_bool()
                {
                    return Err("read_only".into());
                }
                guard(cache, request, epoch, h)?;
                revalidate(e, &cache.target)?;
                check(epoch, request)?;
                *attempted = true;
                *method = "uia";
                unsafe { pattern.SetValue(&BSTR::from(text)) }.map_err(err)?;
                check(epoch, request)?;
                Ok(
                    if unsafe { pattern.CurrentValue() }
                        .map_err(err)?
                        .iter()
                        .copied()
                        .eq(text.encode_utf16())
                    {
                        "passed"
                    } else {
                        "failed"
                    },
                )
            } else if mode == "insert" {
                if text.chars().any(|c| c.is_control()) {
                    return Err("unsupported_text".into());
                }
                if unsafe { e.element.CurrentControlType() }.map_err(err)? != UIA_EditControlTypeId
                    && value.is_none()
                {
                    return Err("not_editable".into());
                }
                if let Some(p) = &value
                    && unsafe { p.CurrentIsReadOnly() }.map_err(err)?.as_bool()
                {
                    return Err("read_only".into());
                }
                focus(&e.element, cache, request, epoch, h)?;
                for unit in text.encode_utf16() {
                    guard(cache, request, epoch, h)?;
                    owned(&e.element, &cache.target)?;
                    let uia = automation()?;
                    if !unsafe {
                        uia.CompareElements(&uia.GetFocusedElement().map_err(err)?, &e.element)
                    }
                    .map_err(err)?
                    .as_bool()
                    {
                        return Err("focus_changed".into());
                    }
                    *attempted = true;
                    *method = "input";
                    safety.send(
                        &[
                            input::key(0, unit, KEYEVENTF_UNICODE),
                            input::key(0, unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP),
                        ],
                        &[Release::Unicode(unit)],
                        request,
                    )?;
                }
                Ok("unknown")
            } else {
                Err("invalid_mode".into())
            }
        }
        Action::Shortcut {
            element_id,
            shortcut: value,
        } => {
            let keys = shortcut(value).ok_or("restricted_shortcut")?;
            let e = cache
                .elements
                .iter()
                .find(|e| e.data["id"].as_str() == Some(element_id))
                .ok_or("stale_element")?;
            revalidate(e, &cache.target)?;
            focus(&e.element, cache, request, epoch, h)?;
            if keys
                .iter()
                .any(|k| unsafe { GetAsyncKeyState(*k as i32) } < 0)
            {
                return Err("user_modifier".into());
            }
            let mut records: Vec<_> = keys
                .iter()
                .map(|k| input::key(*k, 0, input::extended(*k)))
                .collect();
            records.extend(
                keys.iter()
                    .rev()
                    .map(|k| input::key(*k, 0, KEYEVENTF_KEYUP | input::extended(*k))),
            );
            guard(cache, request, epoch, h)?;
            *attempted = true;
            *method = "input";
            safety.send(
                &records,
                &keys.iter().map(|k| Release::Key(*k)).collect::<Vec<_>>(),
                request,
            )?;
            Ok("unknown")
        }
    }
}

pub fn execute(
    action: &ActionRequest,
    request: &Request,
    epoch: &AtomicU64,
    desktop: &mut Desktop,
    safety: &InputSafety,
) -> Result<Value, String> {
    if action.task_id.is_empty()
        || action.task_id.len() > 64
        || action.generation.is_empty()
        || action.generation.len() > 64
        || action.sequence == 0
        || action.sequence > 9_007_199_254_740_991
    {
        return Err("invalid_action".into());
    }
    let signature = format!("{action:?}");
    if let Some(previous) = &desktop.receipt
        && previous.epoch == request.epoch
    {
        if previous.task != action.task_id || previous.generation != action.generation {
            return Err("stale_generation".into());
        }
        if action.sequence <= previous.sequence {
            return if action.sequence == previous.sequence && signature == previous.signature {
                Ok(previous.value.clone())
            } else {
                Err("stale_action".into())
            };
        }
    }
    let started = now_ms();
    let mut attempted = false;
    let mut method = "none";
    let result = desktop
        .observed
        .take()
        .ok_or_else(|| "stale_observation".to_string())
        .and_then(|cache| {
            if cache.id != action.observation_id
                || cache.target != action.target
                || cache.epoch != request.epoch
            {
                return Err("stale_observation".into());
            }
            if cache.background != (action.mode == ActionMode::Background) {
                return Err("observation_mode".into());
            }
            if action.mode == ActionMode::Background {
                return crate::background::apply(
                    &action.action,
                    &cache,
                    request,
                    epoch,
                    safety,
                    &mut attempted,
                    &mut method,
                );
            }
            apply(
                &action.action,
                &cache,
                request,
                epoch,
                safety,
                &mut attempted,
                &mut method,
            )
        });
    let (status, verification, reason) = match result {
        Ok(v) => ("executed", v, None),
        Err(ref e) => (
            if attempted {
                "uncertain"
            } else if e == "cancelled" {
                "cancelled"
            } else {
                "rejected"
            },
            "unknown",
            Some(e.as_str()),
        ),
    };
    desktop.last_finish = now_ms();
    let receipt = json!({"taskId":action.task_id,"generation":action.generation,"sequence":action.sequence,"status":status,"verification":verification,"reason":reason,"method":method,"startedAtMs":started,"finishedAtMs":desktop.last_finish});
    let mut receipt = receipt;
    if reason.is_none() {
        receipt.as_object_mut().unwrap().remove("reason");
    }
    desktop.receipt = Some(crate::windows::ActionReceipt {
        epoch: request.epoch,
        task: action.task_id.clone(),
        generation: action.generation.clone(),
        sequence: action.sequence,
        signature,
        value: receipt.clone(),
    });
    Ok(receipt)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn chords_cannot_escape_the_allowlist() {
        assert_eq!(shortcut("Ctrl+A"), Some(vec![0x11, 0x41]));
        for key in ["Ctrl+V", "Win+R", "Alt+Tab", "Ctrl+Alt+Delete", "Alt+F4"] {
            assert!(shortcut(key).is_none());
        }
    }
}
