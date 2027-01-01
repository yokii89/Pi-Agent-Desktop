//! Narrow UIA-only observation and effects adapted from Freefall win/ax.rs.
use crate::actions::{physical_held, revalidate};
use crate::input::InputSafety;
use crate::protocol::{Action, Request, Target, check, now_ms};
use crate::windows::{
    Desktop, ObservationCache, background_automation, elements, err, rect, validate,
};
use serde_json::{Value, json};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use windows::Win32::UI::Accessibility::*;
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
use windows::core::BSTR;

pub fn observe(
    target: &Target,
    request: &Request,
    epoch: &AtomicU64,
    desktop: &mut Desktop,
) -> Result<Value, String> {
    desktop.observed = None;
    while now_ms() <= desktop.last_finish {
        check(epoch, request)?;
        std::thread::sleep(Duration::from_millis(1));
    }
    let h = validate(target)?;
    let bounds = rect(h)?;
    let dpi = unsafe { GetDpiForWindow(h) };
    let started = now_ms();
    let uia = background_automation()?;
    let tree = elements(target, request, epoch, &uia)?;
    check(epoch, request)?;
    if validate(target)? != h || rect(h)? != bounds || unsafe { GetDpiForWindow(h) } != dpi {
        return Err("geometry_changed".into());
    }
    // Geometry is retained for identity checks only, never as background input coordinates.
    let edge = bounds[2].max(bounds[3]).max(1280) as u64;
    let width = (bounds[2] as u64 * 1280 / edge).max(1) as u32;
    let height = (bounds[3] as u64 * 1280 / edge).max(1) as u32;
    let serialized: Vec<_> = tree.iter().map(|e| &e.data).collect();
    let result = json!({"source":"uia","observationId":request.id,"target":target,
        "captureStartedAtMs":started,"capturedAtMs":now_ms(),
        "geometry":{"bounds":bounds,"dpi":dpi,"width":width,"height":height},
        "elements":serialized});
    desktop.observed = Some(ObservationCache {
        guide_pixels: None,
        guide_revision: crate::guide::input_revision(),
        _automation: uia,
        background: true,
        epoch: request.epoch,
        id: request.id.clone(),
        target: target.clone(),
        bounds,
        dpi,
        width,
        height,
        at_ms: now_ms(),
        elements: tree,
    });
    Ok(result)
}

fn guard(cache: &ObservationCache, request: &Request, epoch: &AtomicU64) -> Result<(), String> {
    check(epoch, request)?;
    let h = validate(&cache.target)?;
    if rect(h)? != cache.bounds
        || unsafe { GetDpiForWindow(h) } != cache.dpi
        || now_ms().saturating_sub(cache.at_ms) > 30_000
    {
        return Err("stale_observation".into());
    }
    check(epoch, request)
}

pub fn apply(
    action: &Action,
    cache: &ObservationCache,
    request: &Request,
    epoch: &AtomicU64,
    safety: &InputSafety,
    attempted: &mut bool,
    method: &mut &'static str,
) -> Result<&'static str, String> {
    let id = action.background_element()?;
    let element = cache
        .elements
        .iter()
        .find(|e| e.data["id"].as_str() == Some(id))
        .ok_or("stale_element")?;
    let wait = Instant::now();
    while physical_held() && wait.elapsed() < Duration::from_millis(500) {
        check(epoch, request)?;
        std::thread::sleep(Duration::from_millis(10));
    }
    if physical_held() {
        return Err("user_modifier".into());
    }
    guard(cache, request, epoch)?;
    revalidate(element, &cache.target)?;
    let foreground = unsafe { GetForegroundWindow() };
    // Zero disables only foreground-loss cancellation; physical takeover and stop stay active.
    safety.foreground.store(0, Ordering::SeqCst);
    safety.watch.store(true, Ordering::SeqCst);
    let verification = match action {
        Action::Click { .. } => {
            if element.data["patterns"]["invoke"] != true {
                return Err("unsupported_background_action".into());
            }
            let pattern = unsafe {
                element
                    .element
                    .GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId)
            }
            .map_err(|_| "unsupported_background_action".to_string())?;
            guard(cache, request, epoch)?;
            revalidate(element, &cache.target)?;
            check(epoch, request)?;
            *attempted = true;
            *method = "uia";
            unsafe { pattern.Invoke() }.map_err(err)?;
            "unknown"
        }
        Action::Type { text, .. } => {
            if text.is_empty()
                || text.encode_utf16().count() > 1024
                || text
                    .chars()
                    .any(|c| c.is_control() && c != '\n' && c != '\t')
            {
                return Err("invalid_text".into());
            }
            if element.data["patterns"]["setValue"] != true {
                return Err("unsupported_background_action".into());
            }
            let pattern = unsafe {
                element
                    .element
                    .GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
            }
            .map_err(|_| "unsupported_background_action".to_string())?;
            if unsafe { pattern.CurrentIsReadOnly() }
                .map_err(err)?
                .as_bool()
            {
                return Err("read_only".into());
            }
            guard(cache, request, epoch)?;
            revalidate(element, &cache.target)?;
            check(epoch, request)?;
            *attempted = true;
            *method = "uia";
            unsafe { pattern.SetValue(&BSTR::from(text)) }.map_err(err)?;
            check(epoch, request)?;
            // Recheck ancestry/password state before reading back a provider-controlled value.
            crate::actions::owned(&element.element, &cache.target)?;
            if unsafe { pattern.CurrentValue() }
                .map_err(err)?
                .iter()
                .copied()
                .eq(text.encode_utf16())
            {
                "passed"
            } else {
                "failed"
            }
        }
        _ => return Err("unsupported_background_action".into()),
    };
    // Invoke providers may post their effect and return before the target processes it.
    // Observe a bounded settling interval without replaying or restoring focus.
    let settle = Instant::now();
    loop {
        check(epoch, request)?;
        if unsafe { GetForegroundWindow() } != foreground {
            return Err("focus_changed".into());
        }
        if !matches!(action, Action::Click { .. }) || settle.elapsed() >= Duration::from_millis(100)
        {
            break;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    Ok(verification)
}
