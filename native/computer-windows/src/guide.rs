//! PiDesk's single-window Guide; upstream has no Windows drawing layer to transplant.
mod overlay;

use crate::frame::Bgra;
use crate::protocol::{GuideRequest, Request, VERSION, check, now_ms};
use crate::windows::{Desktop, rect, validate};
use serde_json::{Value, json};
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicIsize, AtomicU64, Ordering},
    mpsc::{self, SyncSender},
};
use std::time::{Duration, Instant};
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::WindowsAndMessaging::{SW_HIDE, ShowWindowAsync};

static CURRENT: Mutex<Option<Arc<State>>> = Mutex::new(None);
static INPUT_REVISION: AtomicU64 = AtomicU64::new(0);

struct State {
    request: GuideRequest,
    epoch: Arc<AtomicU64>,
    expected_epoch: u64,
    cancelled: AtomicBool,
    hwnd: AtomicIsize,
    tx: SyncSender<Value>,
}

struct WindowRegistration<'a>(&'a AtomicIsize);
impl Drop for WindowRegistration<'_> {
    fn drop(&mut self) {
        // Clear before DestroyWindow so startup failure cannot hide a recycled HWND.
        self.0.store(0, Ordering::SeqCst);
    }
}

impl State {
    fn cancel(&self, reason: &str) {
        if self.cancelled.swap(true, Ordering::SeqCst) {
            return;
        }
        let h = self.hwnd.load(Ordering::SeqCst);
        if h != 0 {
            // This does not wait for the UIA worker or the layer's capture/readback thread.
            unsafe {
                let _ = ShowWindowAsync(HWND(h as *mut _), SW_HIDE);
            }
        }
        if self
            .tx
            .try_send(json!({"v":VERSION, "event":"guideInvalidated",
            "epoch":self.epoch.load(Ordering::SeqCst), "atMs":now_ms(),
            "guideId":self.request.guide_id, "observationId":self.request.observation_id,
            "reason":reason}))
            .is_err()
        {
            std::process::exit(1);
        }
    }
}

pub fn input_revision() -> u64 {
    INPUT_REVISION.load(Ordering::SeqCst)
}

/// Only an edge leaves the hook. Ordinary input data is never recorded or transmitted.
pub fn user_input() {
    INPUT_REVISION.fetch_add(1, Ordering::SeqCst);
    clear(None, "input");
}

pub fn clear(id: Option<&str>, reason: &str) {
    if let Ok(mut slot) = CURRENT.lock()
        && slot
            .as_ref()
            .is_some_and(|s| id.is_none_or(|id| id == s.request.guide_id))
        && let Some(state) = slot.take()
    {
        state.cancel(reason);
    }
}

fn changed(a: &Bgra, b: &Bgra) -> bool {
    if a.width != b.width || a.height != b.height {
        return true;
    }
    // A blinking one/two-pixel caret must not advance an instructional step.
    let (mut count, mut left, mut top, mut right, mut bottom) = (0, a.width, a.height, 0, 0);
    for (i, (a_pixel, b_pixel)) in a
        .data
        .chunks_exact(4)
        .zip(b.data.chunks_exact(4))
        .enumerate()
    {
        if (0..3)
            .map(|j| a_pixel[j].abs_diff(b_pixel[j]) as u32)
            .sum::<u32>()
            <= 48
        {
            continue;
        }
        count += 1;
        let (x, y) = (i as u32 % a.width, i as u32 / a.width);
        left = left.min(x);
        top = top.min(y);
        right = right.max(x);
        bottom = bottom.max(y);
        if count >= 4 && right - left >= 2 && bottom - top >= 2 {
            return true;
        }
    }
    false
}

pub fn show(
    guide: &GuideRequest,
    request: &Request,
    epoch: &Arc<AtomicU64>,
    desktop: &Desktop,
    tx: &SyncSender<Value>,
) -> Result<Value, String> {
    clear(None, "cleared");
    check(epoch, request)?;
    let observed = desktop.observed.as_ref().ok_or("stale_guide")?;
    if observed.background
        || observed.id != guide.observation_id
        || observed.target != guide.target
        || observed.epoch != request.epoch
        || now_ms().saturating_sub(observed.at_ms) > 30_000
        || observed.guide_revision != input_revision()
    {
        return Err("stale_guide".into());
    }
    if !guide.valid(observed.bounds[2], observed.bounds[3]) {
        return Err("invalid_guide".into());
    }
    let bounds = observed.bounds;
    let dpi = observed.dpi;
    let baseline = observed.guide_pixels.clone().ok_or("stale_guide")?;
    let revision = input_revision();
    let state = Arc::new(State {
        request: guide.clone(),
        epoch: epoch.clone(),
        expected_epoch: request.epoch,
        cancelled: AtomicBool::new(false),
        hwnd: AtomicIsize::new(0),
        tx: tx.clone(),
    });
    *CURRENT.lock().map_err(|_| "guide_unavailable")? = Some(state.clone());
    let thread_state = state.clone();
    let (ready_tx, ready_rx) = mpsc::sync_channel(1);
    std::thread::spawn(move || {
        let state = thread_state;
        let run = || -> Result<(), String> {
            crate::windows::init()?;
            let valid = || -> Result<(), String> {
                if state.cancelled.load(Ordering::SeqCst)
                    || state.epoch.load(Ordering::SeqCst) != state.expected_epoch
                    || revision != input_revision()
                {
                    return Err("stale_guide".into());
                }
                let h = validate(&state.request.target).map_err(|_| "target")?;
                if rect(h)? != bounds || unsafe { GetDpiForWindow(h) } != dpi {
                    return Err("geometry".into());
                }
                Ok(())
            };
            valid()?;
            let watch = crate::capture::Watch::new(&state.request.target.hwnd)?;
            let until = Instant::now() + Duration::from_secs(2);
            loop {
                valid()?;
                if let Some(frame) = watch.next()? {
                    if changed(&baseline, &frame.fit(512)) {
                        return Err("stale_guide".into());
                    }
                    break;
                }
                if Instant::now() >= until {
                    return Err("guide_unavailable".into());
                }
                std::thread::sleep(Duration::from_millis(5));
            }
            valid()?;
            let layer = overlay::Layer::new(&state.request, bounds, dpi)?;
            state.hwnd.store(layer.raw(), Ordering::SeqCst);
            let _registration = WindowRegistration(&state.hwnd);
            valid()?;
            layer.show()?;
            valid()?;
            let _ = ready_tx.send(Ok(()));
            loop {
                layer.pump();
                if state.cancelled.load(Ordering::SeqCst) {
                    break;
                }
                if now_ms() >= state.request.expires_at_ms {
                    state.cancel("expired");
                    break;
                }
                if let Err(reason) = valid() {
                    state.cancel(if reason == "geometry" || reason == "target" {
                        &reason
                    } else {
                        "cleared"
                    });
                    break;
                }
                match watch.next() {
                    Ok(Some(frame)) => {
                        if changed(&baseline, &frame.fit(512)) {
                            state.cancel("content");
                            break;
                        }
                    }
                    Err(_) => {
                        state.cancel("unavailable");
                        break;
                    }
                    _ => {}
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            Ok(())
        };
        if let Err(reason) = run() {
            let _ = ready_tx.send(Err(
                if reason == "stale_guide" || reason == "geometry" || reason == "target" {
                    "stale_guide".to_string()
                } else {
                    "guide_unavailable".to_string()
                },
            ));
            state.cancel("unavailable");
        }
    });
    match ready_rx.recv_timeout(Duration::from_millis(3000)) {
        Ok(Ok(())) => {
            check(epoch, request)?;
            Ok(json!({"guideId":guide.guide_id,"observationId":guide.observation_id}))
        }
        Ok(Err(error)) => {
            clear(Some(&guide.guide_id), "cleared");
            Err(error)
        }
        Err(_) => {
            clear(Some(&guide.guide_id), "unavailable");
            Err("guide_unavailable".into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn change_filter_ignores_alpha_and_tiny_rounding_but_not_controls() {
        let a = Bgra {
            width: 4,
            height: 4,
            data: vec![0; 64],
        };
        let mut b = a.clone();
        for pixel in b.data.chunks_exact_mut(4) {
            pixel[3] = 255;
            pixel[0] = 1;
        }
        assert!(!changed(&a, &b));
        for y in 0..4 {
            b.data[y * 16..y * 16 + 4].fill(255);
        }
        assert!(!changed(&a, &b));
        b.data.fill(255);
        assert!(changed(&a, &b));
    }
}
