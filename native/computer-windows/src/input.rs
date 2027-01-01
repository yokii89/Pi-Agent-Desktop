//! Paired input and release ownership adapted from Freefall win/input.rs and keys.rs.
//! A separate release-only process survives an abrupt helper exit. It cannot press keys.
use crate::protocol::{Request, check};
use std::io::{Read, Write};
use std::os::windows::process::CommandExt;
use std::process::{ChildStdin, Stdio};
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicIsize, AtomicU64, Ordering},
    mpsc,
};
use windows::Win32::UI::Input::KeyboardAndMouse::*;

// Each helper recognizes only its own input. An idle development/installed instance
// must not suppress another instance's events merely because they share a product tag.
pub fn tag() -> usize {
    // Keep the marker in the low 32 bits: Windows may truncate mouse extra-info
    // on its way through input providers, even when the helper itself is x64.
    (std::process::id().rotate_left(13) ^ 0x50494453) as usize
}
#[derive(Clone, Copy)]
pub enum Release {
    Unicode(u16),
    Key(u16),
    Mouse,
}
impl Release {
    fn record(self) -> INPUT {
        match self {
            Self::Unicode(unit) => key(0, unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP),
            Self::Key(vk) => key(vk, 0, KEYEVENTF_KEYUP | extended(vk)),
            Self::Mouse => mouse(0, 0, 0, MOUSEEVENTF_LEFTUP),
        }
    }
}
pub fn extended(vk: u16) -> KEYBD_EVENT_FLAGS {
    if [0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2e].contains(&vk) {
        KEYEVENTF_EXTENDEDKEY
    } else {
        KEYBD_EVENT_FLAGS(0)
    }
}
pub fn key(vk: u16, scan: u16, flags: KEYBD_EVENT_FLAGS) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: VIRTUAL_KEY(vk),
                wScan: scan,
                dwFlags: flags,
                dwExtraInfo: tag(),
                ..Default::default()
            },
        },
    }
}
pub fn mouse(x: i32, y: i32, data: u32, flags: MOUSE_EVENT_FLAGS) -> INPUT {
    INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT {
                dx: x,
                dy: y,
                mouseData: data,
                dwFlags: flags,
                dwExtraInfo: tag(),
                ..Default::default()
            },
        },
    }
}
fn release(records: &[Release]) {
    let events: Vec<_> = records.iter().rev().map(|r| r.record()).collect();
    if !events.is_empty() {
        unsafe {
            SendInput(&events, size_of::<INPUT>() as i32);
        }
    }
}
fn packet(pipe: &mut ChildStdin, records: &[Release]) -> std::io::Result<()> {
    pipe.write_all(&(records.len() as u16).to_be_bytes())?;
    for r in records {
        let (kind, code) = match r {
            Release::Unicode(c) => (0, *c),
            Release::Key(c) => (1, *c),
            Release::Mouse => (2, 0),
        };
        pipe.write_all(&[kind])?;
        pipe.write_all(&code.to_be_bytes())?;
    }
    pipe.flush()
}
pub fn guardian(parent_tag: usize) -> Result<(), String> {
    let release = |records: &[Release]| {
        let events: Vec<_> = records
            .iter()
            .rev()
            .map(|r| {
                let mut event = r.record();
                match event.r#type {
                    INPUT_KEYBOARD => event.Anonymous.ki.dwExtraInfo = parent_tag,
                    INPUT_MOUSE => event.Anonymous.mi.dwExtraInfo = parent_tag,
                    _ => {}
                }
                event
            })
            .collect();
        if !events.is_empty() {
            unsafe {
                SendInput(&events, size_of::<INPUT>() as i32);
            }
        }
    };
    let mut input = std::io::stdin().lock();
    let mut held = Vec::new();
    loop {
        let mut prefix = [0; 2];
        if input.read_exact(&mut prefix).is_err() {
            break;
        }
        let n = u16::from_be_bytes(prefix) as usize;
        if n > 64 {
            break;
        }
        let mut next = Vec::new();
        for _ in 0..n {
            let mut record = [0; 3];
            if input.read_exact(&mut record).is_err() {
                release(&held);
                return Err("guardian_pipe".into());
            }
            let code = u16::from_be_bytes([record[1], record[2]]);
            next.push(match record[0] {
                0 => Release::Unicode(code),
                1 if (1..=255).contains(&code) => Release::Key(code),
                2 if code == 0 => Release::Mouse,
                _ => {
                    release(&held);
                    return Err("guardian_record".into());
                }
            });
        }
        held = next;
    }
    release(&held);
    Ok(())
}

pub struct InputSafety {
    pub watch: AtomicBool,
    pub foreground: AtomicIsize,
    allowed: AtomicBool,
    armed_epoch: AtomicU64,
    epoch: Arc<AtomicU64>,
    owned: Mutex<(Vec<Release>, ChildStdin)>,
    cleanup: mpsc::SyncSender<()>,
}
impl InputSafety {
    pub fn start(epoch: Arc<AtomicU64>) -> Result<Arc<Self>, String> {
        let mut child =
            std::process::Command::new(std::env::current_exe().map_err(|_| "guardian_path")?)
                .arg("--input-guardian")
                .arg(tag().to_string())
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .env_clear()
                .creation_flags(0x08000000)
                .spawn()
                .map_err(|_| "guardian_unavailable")?;
        let pipe = child.stdin.take().ok_or("guardian_unavailable")?;
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        let (tx, rx) = mpsc::sync_channel(1);
        let safety = Arc::new(Self {
            watch: AtomicBool::new(false),
            foreground: AtomicIsize::new(0),
            allowed: AtomicBool::new(false),
            armed_epoch: AtomicU64::new(0),
            epoch,
            owned: Mutex::new((Vec::new(), pipe)),
            cleanup: tx,
        });
        let weak = Arc::downgrade(&safety);
        std::thread::spawn(move || {
            while rx.recv().is_ok() {
                let Some(safety) = weak.upgrade() else {
                    break;
                };
                safety.release();
            }
        });
        Ok(safety)
    }
    pub fn injected_allowed(&self) -> bool {
        self.allowed.load(Ordering::SeqCst)
            && self.armed_epoch.load(Ordering::SeqCst) == self.epoch.load(Ordering::SeqCst)
    }
    pub fn cancel(&self) {
        self.allowed.store(false, Ordering::SeqCst);
        self.watch.store(false, Ordering::SeqCst);
        let _ = self.cleanup.try_send(());
    }
    fn release(&self) {
        if let Ok(mut state) = self.owned.lock() {
            release(&state.0);
            state.0.clear();
            let _ = packet(&mut state.1, &[]);
        }
    }
    fn begin(
        &self,
        records: &[INPUT],
        releases: &[Release],
        request: &Request,
    ) -> Result<(), String> {
        check(&self.epoch, request)?;
        if releases.len() > 64 {
            return Err("input_budget".into());
        }
        {
            let mut state = self.owned.lock().map_err(|_| "input_state")?;
            packet(&mut state.1, releases).map_err(|_| "guardian_unavailable")?;
            state.0 = releases.to_vec();
        }
        self.armed_epoch.store(request.epoch, Ordering::SeqCst);
        self.allowed.store(true, Ordering::SeqCst);
        check(&self.epoch, request).and_then(|_| {
            let n = unsafe { SendInput(records, size_of::<INPUT>() as i32) };
            if n as usize == records.len() {
                Ok(())
            } else {
                Err("input_uncertain".into())
            }
        })
    }
    pub fn send(
        &self,
        records: &[INPUT],
        releases: &[Release],
        request: &Request,
    ) -> Result<(), String> {
        let result = self.begin(records, releases, request);
        self.allowed.store(false, Ordering::SeqCst);
        self.release();
        result?;
        check(&self.epoch, request)
    }
    /// Only the sibling fixture probe can reach this fixed-key hold. Never a session action.
    pub fn fixture_hold(&self, request: &Request) -> Result<(), String> {
        if unsafe { GetAsyncKeyState(VK_LSHIFT.0 as i32) } < 0 {
            return Err("user_modifier".into());
        }
        let result = self.begin(
            &[key(VK_LSHIFT.0, 0, KEYBD_EVENT_FLAGS(0))],
            &[Release::Key(VK_LSHIFT.0)],
            request,
        );
        if result.is_ok() {
            while check(&self.epoch, request).is_ok() {
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
        }
        self.allowed.store(false, Ordering::SeqCst);
        self.release();
        result?;
        check(&self.epoch, request)
    }
}
