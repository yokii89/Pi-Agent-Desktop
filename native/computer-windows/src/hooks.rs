//! Low-level hook/message-loop pattern adapted from Freefall win/monitor.rs.
//! Only chord edges and stop events leave this module; ordinary keys are not sent.
use crate::input::{InputSafety, tag};
use crate::protocol::{VERSION, VoiceShortcut, now_ms};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::sync::{
    Arc, Mutex, OnceLock,
    atomic::{AtomicBool, AtomicU64, Ordering},
    mpsc::{self, SyncSender},
};
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{HINSTANCE, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::*;

#[derive(Default)]
struct Chord {
    shortcut: Option<VoiceShortcut>,
    gesture_id: u64,
    held: HashSet<u32>,
    recording: bool,
    last_escape: Option<Instant>,
}

impl Chord {
    fn key(&mut self, vk: u32, down: bool, injected: bool, now: Instant) -> Vec<&'static str> {
        if injected {
            return Vec::new();
        }
        let changed = if down {
            self.held.insert(vk)
        } else {
            self.held.remove(&vk)
        };
        if !changed {
            return Vec::new();
        }
        let control = [0x11, 0xa2, 0xa3].iter().any(|k| self.held.contains(k));
        let shift = [0x10, 0xa0, 0xa1].iter().any(|k| self.held.contains(k));
        let alt = [0x12, 0xa4, 0xa5].iter().any(|k| self.held.contains(k));
        let win = [0x5b, 0x5c].iter().any(|k| self.held.contains(k));
        let key = match self.shortcut {
            Some(VoiceShortcut::ControlShiftSpace) => 0x20,
            _ => 0x78,
        };
        let modifiers = match self.shortcut {
            Some(VoiceShortcut::ControlShiftSpace | VoiceShortcut::ControlShiftF9) => {
                control && shift && !alt
            }
            Some(VoiceShortcut::AltShiftF9) => alt && shift && !control,
            None => false,
        };
        let chord = modifiers && !win && self.held.contains(&key);
        let mut events = Vec::new();
        if vk == 0x1b && down && self.recording {
            self.recording = false;
            events.push("voiceCancelled");
        } else if chord && !self.recording && vk == key && down {
            self.recording = true;
            self.gesture_id += 1;
            events.push("voicePressed");
        } else if self.recording && !chord {
            self.recording = false;
            events.push("voiceReleased");
        }
        if vk == 0x1b && down {
            if self
                .last_escape
                .take()
                .is_some_and(|t| now.duration_since(t) <= Duration::from_millis(500))
            {
                self.recording = false;
                events.push("stopped");
            } else {
                self.last_escape = Some(now);
            }
        }
        events
    }
}

struct Sink {
    chord: Chord,
    epoch: Arc<AtomicU64>,
    tx: SyncSender<Value>,
    safety: Arc<InputSafety>,
}
fn emit(sink: &mut Sink, event: &str) {
    if event != "voiceReleased" {
        crate::guide::clear(None, "stopped");
        sink.epoch.fetch_add(1, Ordering::SeqCst);
        sink.safety.cancel();
    }
    let mut value = json!({"v":VERSION,"event":event,"epoch":sink.epoch.load(Ordering::SeqCst),"atMs":now_ms()});
    if event.starts_with("voice") {
        value["gestureId"] = json!(sink.chord.gesture_id);
    }
    if sink.tx.try_send(value).is_err() {
        sink.epoch.fetch_add(1, Ordering::SeqCst);
        sink.safety.cancel();
        std::process::exit(1);
    }
}
static SINK: OnceLock<Mutex<Option<Sink>>> = OnceLock::new();

unsafe extern "system" fn keyboard(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        // SAFETY: HC_ACTION supplies a KBDLLHOOKSTRUCT valid during this callback.
        let k = unsafe { &*(l.0 as *const KBDLLHOOKSTRUCT) };
        if let Some(lock) = SINK.get()
            && let Ok(mut sink) = lock.try_lock()
            && let Some(sink) = sink.as_mut()
        {
            let down = w.0 as u32 == WM_KEYDOWN || w.0 as u32 == WM_SYSKEYDOWN;
            if down && k.dwExtraInfo != tag() {
                crate::guide::user_input();
            }
            if k.dwExtraInfo == tag() {
                if down && !sink.safety.injected_allowed() {
                    return LRESULT(1);
                }
                return unsafe { CallNextHookEx(None, code, w, l) };
            }
            for event in sink
                .chord
                .key(k.vkCode, down, k.flags.0 & 0x12 != 0, Instant::now())
            {
                emit(sink, event);
            }
            if down && sink.safety.watch.swap(false, Ordering::SeqCst) {
                emit(sink, "takeover");
            }
        }
    }
    // SAFETY: these hooks never suppress physical input.
    unsafe { CallNextHookEx(None, code, w, l) }
}

unsafe extern "system" fn mouse(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        let m = unsafe { &*(l.0 as *const MSLLHOOKSTRUCT) };
        if m.dwExtraInfo != tag()
            && matches!(
                w.0 as u32,
                WM_LBUTTONDOWN
                    | WM_RBUTTONDOWN
                    | WM_MBUTTONDOWN
                    | WM_XBUTTONDOWN
                    | WM_MOUSEWHEEL
                    | WM_MOUSEHWHEEL
            )
        {
            crate::guide::user_input();
        }
        if let Some(lock) = SINK.get()
            && let Ok(mut guard) = lock.try_lock()
            && let Some(sink) = guard.as_mut()
        {
            if m.dwExtraInfo == tag() {
                if w.0 as u32 != WM_LBUTTONUP && !sink.safety.injected_allowed() {
                    return LRESULT(1);
                }
            } else if sink.safety.watch.swap(false, Ordering::SeqCst) {
                emit(sink, "takeover");
            }
        }
    }
    unsafe { CallNextHookEx(None, code, w, l) }
}

pub struct Monitor {
    stop: Arc<AtomicBool>,
    handle: Option<std::thread::JoinHandle<()>>,
}

pub fn start(
    epoch: Arc<AtomicU64>,
    tx: SyncSender<Value>,
    safety: Arc<InputSafety>,
) -> Result<Monitor, String> {
    let stop = Arc::new(AtomicBool::new(false));
    let thread_stop = stop.clone();
    *SINK
        .get_or_init(|| Mutex::new(None))
        .lock()
        .map_err(|_| "hook_state")? = Some(Sink {
        chord: Chord::default(),
        epoch: epoch.clone(),
        tx: tx.clone(),
        safety: safety.clone(),
    });
    let (ready_tx, ready_rx) = mpsc::sync_channel(1);
    let handle = std::thread::spawn(move || {
        // SAFETY: hook install, message loop and removal all run on this thread.
        unsafe {
            let module = GetModuleHandleW(None).ok().map(|h| HINSTANCE(h.0));
            let kb = match SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard), module, 0) {
                Ok(h) => h,
                Err(_) => {
                    let _ = ready_tx.send(false);
                    return;
                }
            };
            let timer = SetTimer(None, 0, 25, None);
            let mouse = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse), module, 0).ok();
            let _ = ready_tx.send(timer != 0 && mouse.is_some());
            let mut msg = MSG::default();
            while timer != 0
                && !thread_stop.load(Ordering::SeqCst)
                && GetMessageW(&mut msg, None, 0, 0).0 > 0
            {
                if safety.watch.load(Ordering::SeqCst)
                    && safety.foreground.load(Ordering::SeqCst) != 0
                    && GetForegroundWindow().0 as isize != safety.foreground.load(Ordering::SeqCst)
                    && let Some(lock) = SINK.get()
                    && let Ok(mut guard) = lock.try_lock()
                    && let Some(sink) = guard.as_mut()
                {
                    emit(sink, "takeover");
                }
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            let _ = UnhookWindowsHookEx(kb);
            if let Some(mouse) = mouse {
                let _ = UnhookWindowsHookEx(mouse);
            }
            let _ = KillTimer(None, timer);
        }
        if !thread_stop.load(Ordering::SeqCst) {
            safety.cancel();
            let next = epoch.fetch_add(1, Ordering::SeqCst) + 1;
            let _ =
                tx.try_send(json!({"v":VERSION,"event":"stopped","epoch":next,"atMs":now_ms()}));
        }
    });
    let monitor = Monitor {
        stop,
        handle: Some(handle),
    };
    if ready_rx.recv_timeout(Duration::from_secs(5)) != Ok(true) {
        return Err("hooks_unavailable".into());
    }
    Ok(monitor)
}

impl Drop for Monitor {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
        if let Some(sink) = SINK.get()
            && let Ok(mut sink) = sink.lock()
        {
            *sink = None;
        }
    }
}

impl Monitor {
    pub fn configure_voice(&self, shortcut: Option<VoiceShortcut>) -> Result<(), String> {
        let mut guard = SINK
            .get()
            .ok_or("hook_state")?
            .lock()
            .map_err(|_| "hook_state")?;
        let sink = guard.as_mut().ok_or("hook_state")?;
        if sink.chord.recording {
            emit(sink, "voiceCancelled");
        }
        // A held key from the old binding must be released before a fresh gesture can start.
        sink.chord.shortcut = shortcut;
        sink.chord.recording = false;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn release_of_any_modifier_ends_recording_and_repeat_does_not_restart() {
        let mut s = Chord {
            shortcut: Some(VoiceShortcut::ControlShiftSpace),
            ..Chord::default()
        };
        let t = Instant::now();
        assert!(s.key(0xa2, true, false, t).is_empty());
        assert!(s.key(0xa0, true, false, t).is_empty());
        assert_eq!(s.key(0x20, true, false, t), vec!["voicePressed"]);
        assert!(s.key(0x20, true, false, t).is_empty());
        assert_eq!(s.key(0xa2, false, false, t), vec!["voiceReleased"]);
        assert!(s.key(0x20, false, false, t).is_empty());
    }
    #[test]
    fn injected_events_are_ignored_and_double_escape_is_bounded() {
        let mut s = Chord::default();
        let t = Instant::now();
        assert!(s.key(0x1b, true, true, t).is_empty());
        assert!(s.key(0x1b, true, false, t).is_empty());
        s.key(0x1b, false, false, t);
        assert_eq!(
            s.key(0x1b, true, false, t + Duration::from_millis(300)),
            vec!["stopped"]
        );
    }
    #[test]
    fn disabled_shortcuts_never_record_and_escape_cancels_once() {
        let mut s = Chord::default();
        let t = Instant::now();
        s.key(0xa2, true, false, t);
        s.key(0xa0, true, false, t);
        assert!(s.key(0x20, true, false, t).is_empty());
        s.key(0x20, false, false, t);
        s.shortcut = Some(VoiceShortcut::ControlShiftSpace);
        assert_eq!(s.key(0x20, true, false, t), vec!["voicePressed"]);
        assert_eq!(s.gesture_id, 1);
        assert_eq!(s.key(0x1b, true, false, t), vec!["voiceCancelled"]);
        assert!(s.key(0x20, true, false, t).is_empty());
        assert!(s.key(0x20, false, false, t).is_empty());
    }
    #[test]
    fn configurable_chords_ignore_injected_input_and_unexpected_modifiers() {
        let t = Instant::now();
        for shortcut in [VoiceShortcut::ControlShiftF9, VoiceShortcut::AltShiftF9] {
            let mut s = Chord {
                shortcut: Some(shortcut),
                ..Chord::default()
            };
            let modifier = if shortcut == VoiceShortcut::AltShiftF9 {
                0xa4
            } else {
                0xa2
            };
            s.key(modifier, true, false, t);
            s.key(0xa0, true, false, t);
            assert!(s.key(0x78, true, true, t).is_empty());
            assert_eq!(s.key(0x78, true, false, t), vec!["voicePressed"]);
            assert_eq!(s.key(0xa0, false, false, t), vec!["voiceReleased"]);
            assert_eq!(s.gesture_id, 1);
        }
    }
}
