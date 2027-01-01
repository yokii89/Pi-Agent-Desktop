#[cfg(windows)]
mod actions;
#[cfg(windows)]
mod background;
#[cfg(windows)]
mod capture;
#[cfg(windows)]
mod frame;
#[cfg(windows)]
mod guide;
#[cfg(windows)]
mod hooks;
#[cfg(windows)]
mod input;
#[cfg(windows)]
mod jpeg;
mod protocol;
#[cfg(windows)]
mod windows;

use protocol::{Command, Request, VERSION, check, now_ms, read_frame, write_frame};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::sync::{
    Arc,
    atomic::{AtomicU64, Ordering},
    mpsc,
};

fn response(id: &str, result: Result<Value, String>) -> Value {
    match result {
        Ok(data) => json!({"v":VERSION,"id":id,"ok":true,"data":data}),
        Err(code) => {
            // Upstream Windows/WIC diagnostics are not part of the wire contract.
            let safe = !code.is_empty()
                && code.len() <= 64
                && code.bytes().all(|b| b.is_ascii_lowercase() || b == b'_');
            json!({"v":VERSION,"id":id,"ok":false,"error":if safe { code.as_str() } else { "native_failure" }})
        }
    }
}

#[cfg(windows)]
fn run() -> Result<(), String> {
    let fixture_input = std::env::args().skip(1).any(|a| a == "--fixture-input");
    let epoch = Arc::new(AtomicU64::new(0));
    let safety = input::InputSafety::start(epoch.clone())?;
    let (out_tx, out_rx) = mpsc::sync_channel::<Value>(16);
    let (work_tx, work_rx) = mpsc::sync_channel::<Request>(1);
    std::thread::spawn(move || {
        let mut output = std::io::stdout().lock();
        for value in out_rx {
            if write_frame(&mut output, &value).is_err() {
                std::process::exit(1);
            }
        }
    });
    let hook = hooks::start(epoch.clone(), out_tx.clone(), safety.clone())?;
    let worker_epoch = epoch.clone();
    let worker_tx = out_tx.clone();
    let worker_safety = safety.clone();
    std::thread::spawn(move || {
        let initialized = windows::init();
        let mut desktop = windows::Desktop::default();
        for request in work_rx {
            let result = initialized
                .clone()
                .and_then(|_| check(&worker_epoch, &request))
                .and_then(|_| {
                    windows::dispatch(
                        &request,
                        &worker_epoch,
                        fixture_input,
                        &mut desktop,
                        &worker_safety,
                        &worker_tx,
                    )
                })
                .and_then(|value| {
                    check(&worker_epoch, &request)?;
                    Ok(value)
                });
            if worker_tx.send(response(&request.id, result)).is_err() {
                break;
            }
        }
    });
    let mut seen = HashSet::new();
    let mut hello = false;
    let mut input = std::io::stdin().lock();
    while let Some(request) = read_frame(&mut input).map_err(|_| "invalid_protocol")? {
        if !seen.insert(request.id.clone()) || seen.len() > 4096 {
            return Err("duplicate_or_exhausted_id".into());
        }
        let result = match request.command {
            Command::Hello if !hello => {
                hello = true;
                Ok(
                    json!({"protocolVersion":VERSION,"phase":"p2","epoch":epoch.load(Ordering::SeqCst),
                    "capabilities":["windows","windowCapture","uiaRead","holdToTalk","configurableVoice","stop","foregroundInput","takeover","inputGuardian","backgroundUia","uiaLocate","guideOverlay","guideWindowSearch"],
                    "fixtureInput":fixture_input,"maxRequestBytes":protocol::MAX_REQUEST,
                    "maxResponseBytes":protocol::MAX_RESPONSE}),
                )
            }
            Command::Stop if hello => {
                let next = epoch.fetch_add(1, Ordering::SeqCst) + 1;
                safety.cancel();
                guide::clear(None, "stopped");
                Ok(json!({"epoch":next,"stoppedAtMs":now_ms()}))
            }
            Command::VoiceShortcut { shortcut } if hello => check(&epoch, &request)
                .and_then(|_| hook.configure_voice(shortcut))
                .map(|_| json!(null)),
            Command::ClearGuide { ref guide_id } if hello => check(&epoch, &request).map(|_| {
                guide::clear(Some(guide_id), "cleared");
                json!(null)
            }),
            Command::Watch { enabled: false } if hello => {
                safety.cancel();
                Ok(json!(null))
            }
            Command::Shutdown => {
                epoch.fetch_add(1, Ordering::SeqCst);
                break;
            }
            _ if !hello => Err("handshake_required".into()),
            _ => match check(&epoch, &request) {
                Err(e) => Err(e),
                Ok(()) => match work_tx.try_send(request) {
                    Ok(()) => continue,
                    Err(mpsc::TrySendError::Full(req)) => {
                        let _ = out_tx.send(response(&req.id, Err("busy".into())));
                        continue;
                    }
                    Err(_) => return Err("worker_unavailable".into()),
                },
            },
        };
        out_tx
            .send(response(&request.id, result))
            .map_err(|_| "output_unavailable")?;
    }
    epoch.fetch_add(1, Ordering::SeqCst);
    safety.cancel();
    guide::clear(None, "stopped");
    drop(hook);
    Ok(())
}

fn main() {
    #[cfg(windows)]
    {
        if std::env::args().any(|a| a == "--input-guardian") {
            let tag = std::env::args().nth(2).and_then(|s| s.parse().ok());
            let code = if tag.is_some_and(|t| input::guardian(t).is_ok()) {
                0
            } else {
                1
            };
            std::process::exit(code);
        }
        if let Err(code) = run() {
            eprintln!("pidesk-computer: {code}");
            std::process::exit(1);
        }
    }
    #[cfg(not(windows))]
    {
        eprintln!("pidesk-computer: Windows required");
        std::process::exit(2);
    }
    // OS teardown also ends a stuck UIA worker when the parent pipe closes.
    std::process::exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_diagnostics_cannot_escape_as_protocol_errors() {
        assert_eq!(
            response("a", Err("stale_target".into()))["error"],
            "stale_target"
        );
        let message = response("a", Err("jpeg: failure with private details".into()));
        assert_eq!(message["error"], "native_failure");
        assert!(!message.to_string().contains("private details"));
    }
}
