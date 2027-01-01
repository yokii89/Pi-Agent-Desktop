use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::{self, Read, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

pub const VERSION: u32 = 2;
pub const MAX_REQUEST: usize = 64 * 1024;
pub const MAX_RESPONSE: usize = 4 * 1024 * 1024;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Request {
    pub v: u32,
    pub id: String,
    pub epoch: u64,
    pub deadline_ms: u64,
    #[serde(flatten)]
    pub command: Command,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "method", content = "params", rename_all = "camelCase")]
pub enum Command {
    Hello,
    Windows,
    GuideWindows,
    Observe(Target),
    ObserveControls(Target),
    Act(ActionRequest),
    Guide(GuideRequest),
    ClearGuide {
        #[serde(rename = "guideId")]
        guide_id: String,
    },
    Watch {
        enabled: bool,
    },
    VoiceShortcut {
        shortcut: Option<VoiceShortcut>,
    },
    FixtureInput(FixtureInput),
    FixtureHold(Target),
    FixtureDelay {
        milliseconds: u64,
    },
    Stop,
    Shutdown,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
pub enum VoiceShortcut {
    #[serde(rename = "Control+Shift+Space")]
    ControlShiftSpace,
    #[serde(rename = "Control+Shift+F9")]
    ControlShiftF9,
    #[serde(rename = "Alt+Shift+F9")]
    AltShiftF9,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Target {
    pub pid: u32,
    pub created: String,
    pub hwnd: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct GuideRequest {
    pub guide_id: String,
    pub task_id: String,
    pub generation: String,
    pub observation_id: String,
    pub target: Target,
    pub marks: Vec<GuideMark>,
    pub expires_at_ms: u64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "kind", deny_unknown_fields, rename_all = "camelCase")]
pub enum GuideMark {
    Box {
        bounds: [i32; 4],
        label: String,
        number: u32,
    },
    Arrow {
        from: [i32; 2],
        to: [i32; 2],
        label: String,
        number: u32,
    },
}

impl GuideRequest {
    pub fn valid(&self, width: i32, height: i32) -> bool {
        let id = |s: &str| {
            !s.is_empty()
                && s.len() <= 64
                && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        };
        let point = |p: &[i32; 2]| p[0] >= 0 && p[1] >= 0 && p[0] < width && p[1] < height;
        id(&self.guide_id)
            && id(&self.task_id)
            && id(&self.generation)
            && id(&self.observation_id)
            && !self.marks.is_empty()
            && self.marks.len() <= 6
            && self.expires_at_ms > now_ms()
            && self.expires_at_ms <= now_ms() + 60_000
            && self.marks.iter().enumerate().all(|(i, mark)| {
                let (label, number, geometry) = match mark {
                    GuideMark::Box {
                        bounds: b,
                        label,
                        number,
                    } => (
                        label,
                        number,
                        b[0] >= 0
                            && b[1] >= 0
                            && b[2] > 0
                            && b[3] > 0
                            && b[0].checked_add(b[2]).is_some_and(|x| x <= width)
                            && b[1].checked_add(b[3]).is_some_and(|y| y <= height),
                    ),
                    GuideMark::Arrow {
                        from,
                        to,
                        label,
                        number,
                    } => (label, number, point(from) && point(to) && from != to),
                };
                *number == i as u32 + 1
                    && geometry
                    && !label.trim().is_empty()
                    && label.encode_utf16().count() <= 80
                    && !label.chars().any(char::is_control)
            })
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct FixtureInput {
    pub target: Target,
    pub text: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ActionRequest {
    #[serde(default)]
    pub mode: ActionMode,
    pub task_id: String,
    pub generation: String,
    pub sequence: u32,
    pub target: Target,
    pub observation_id: String,
    pub action: Action,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ActionMode {
    #[default]
    Foreground,
    Background,
}

#[derive(Clone, Debug)]
pub enum Action {
    Click {
        at: ActionTarget,
    },
    DoubleClick {
        at: ActionTarget,
    },
    Scroll {
        at: ActionTarget,
        direction: String,
        amount: u32,
    },
    Type {
        element_id: String,
        text: String,
        mode: String,
    },
    Shortcut {
        element_id: String,
        shortcut: String,
    },
}
impl Action {
    pub fn background_element(&self) -> Result<&str, String> {
        match self {
            Self::Click {
                at: ActionTarget::Element { element_id },
            } => Ok(element_id),
            Self::Type {
                element_id, mode, ..
            } if mode == "replace" => Ok(element_id),
            _ => Err("unsupported_background_action".into()),
        }
    }
}
impl<'de> Deserialize<'de> for Action {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        use serde::de::Error;
        let value = Value::deserialize(deserializer)?;
        let map = value
            .as_object()
            .ok_or_else(|| D::Error::custom("invalid_action"))?;
        let kind = map
            .get("kind")
            .and_then(Value::as_str)
            .ok_or_else(|| D::Error::custom("invalid_action"))?;
        let allowed: &[&str] = match kind {
            "click" | "doubleClick" => &["kind", "elementId", "x", "y"],
            "scroll" => &["kind", "elementId", "x", "y", "direction", "amount"],
            "type" => &["kind", "elementId", "text", "mode"],
            "shortcut" => &["kind", "elementId", "shortcut"],
            _ => return Err(D::Error::custom("invalid_action")),
        };
        if map.keys().any(|k| !allowed.contains(&k.as_str())) {
            return Err(D::Error::custom("invalid_action"));
        }
        let text = |key: &str| -> Result<String, D::Error> {
            map.get(key)
                .and_then(Value::as_str)
                .map(str::to_owned)
                .ok_or_else(|| D::Error::custom("invalid_action"))
        };
        let at = || -> Result<ActionTarget, D::Error> {
            if map.contains_key("elementId") && !map.contains_key("x") && !map.contains_key("y") {
                Ok(ActionTarget::Element {
                    element_id: text("elementId")?,
                })
            } else if !map.contains_key("elementId") {
                Ok(ActionTarget::Point {
                    x: map
                        .get("x")
                        .and_then(Value::as_f64)
                        .ok_or_else(|| D::Error::custom("invalid_action"))?,
                    y: map
                        .get("y")
                        .and_then(Value::as_f64)
                        .ok_or_else(|| D::Error::custom("invalid_action"))?,
                })
            } else {
                Err(D::Error::custom("invalid_action"))
            }
        };
        Ok(match kind {
            "click" => Action::Click { at: at()? },
            "doubleClick" => Action::DoubleClick { at: at()? },
            "scroll" => Action::Scroll {
                at: at()?,
                direction: text("direction")?,
                amount: map
                    .get("amount")
                    .and_then(Value::as_u64)
                    .and_then(|n| u32::try_from(n).ok())
                    .ok_or_else(|| D::Error::custom("invalid_action"))?,
            },
            "type" => Action::Type {
                element_id: text("elementId")?,
                text: text("text")?,
                mode: text("mode")?,
            },
            "shortcut" => Action::Shortcut {
                element_id: text("elementId")?,
                shortcut: text("shortcut")?,
            },
            _ => return Err(D::Error::custom("invalid_action")),
        })
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(untagged)]
pub enum ActionTarget {
    Element {
        #[serde(rename = "elementId")]
        element_id: String,
    },
    Point {
        x: f64,
        y: f64,
    },
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

pub fn check(epoch: &AtomicU64, request: &Request) -> Result<(), String> {
    if epoch.load(Ordering::SeqCst) != request.epoch {
        return Err("cancelled".into());
    }
    if request.deadline_ms <= now_ms() {
        return Err("deadline".into());
    }
    Ok(())
}

pub fn read_frame(input: &mut impl Read) -> io::Result<Option<Request>> {
    let mut prefix = [0u8; 4];
    if input.read(&mut prefix[..1])? == 0 {
        return Ok(None);
    }
    input.read_exact(&mut prefix[1..])?;
    let size = u32::from_be_bytes(prefix) as usize;
    if size == 0 || size > MAX_REQUEST {
        return Err(io::Error::other("frame_size"));
    }
    let mut bytes = vec![0; size];
    input.read_exact(&mut bytes)?;
    let request: Request =
        serde_json::from_slice(&bytes).map_err(|_| io::Error::other("invalid_request"))?;
    if request.v != VERSION
        || request.id.is_empty()
        || request.id.len() > 64
        || !request
            .id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        || request.epoch > 9_007_199_254_740_991
        || request.deadline_ms > now_ms().saturating_add(60_000)
    {
        return Err(io::Error::other("invalid_request"));
    }
    Ok(Some(request))
}

pub fn write_frame(output: &mut impl Write, value: &Value) -> io::Result<()> {
    let bytes = serde_json::to_vec(value)?;
    if bytes.len() > MAX_RESPONSE {
        return Err(io::Error::other("response_size"));
    }
    output.write_all(&(bytes.len() as u32).to_be_bytes())?;
    output.write_all(&bytes)?;
    output.flush()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn guide_marks_are_bounded_and_cannot_carry_input_or_extra_fields() {
        let value = serde_json::json!({"guideId":"g","taskId":"t","generation":"e",
            "observationId":"o","target":{"pid":1,"created":"1","hwnd":"2"},
            "expiresAtMs":now_ms()+10_000,
            "marks":[{"kind":"box","bounds":[0,0,100,100],"label":"点击 Apply","number":1}]});
        let guide: GuideRequest = serde_json::from_value(value.clone()).unwrap();
        assert!(guide.valid(100, 100));
        assert!(!guide.valid(99, 100));
        for mark in [
            serde_json::json!({"kind":"arrow","from":[0,0],"to":[0,0],"label":"x","number":1}),
            serde_json::json!({"kind":"box","bounds":[-1,0,100,100],"label":"x","number":1}),
            serde_json::json!({"kind":"box","bounds":[0,0,100,100],"label":"x","number":2}),
            serde_json::json!({"kind":"box","bounds":[0,0,100,100],"label":"x\ny","number":1}),
        ] {
            let mut invalid = value.clone();
            invalid["marks"] = serde_json::json!([mark]);
            assert!(
                !serde_json::from_value::<GuideRequest>(invalid)
                    .unwrap()
                    .valid(100, 100)
            );
        }
        let mut invalid = value;
        invalid["marks"][0]["action"] = serde_json::json!("click");
        assert!(serde_json::from_value::<GuideRequest>(invalid).is_err());
        let clear: Command = serde_json::from_value(
            serde_json::json!({"method":"clearGuide","params":{"guideId":"g"}}),
        )
        .unwrap();
        assert!(matches!(clear,Command::ClearGuide{guide_id} if guide_id == "g"));
    }
    #[test]
    fn framed_messages_reject_truncation_and_oversize_before_allocation() {
        assert!(read_frame(&mut &[0, 1][..]).is_err());
        assert!(read_frame(&mut ((MAX_REQUEST + 1) as u32).to_be_bytes().as_slice()).is_err());
        let value = serde_json::json!({"v":2,"id":"a","epoch":0,"deadlineMs":now_ms()+1000,"method":"hello"});
        let mut bytes = Vec::new();
        write_frame(&mut bytes, &value).unwrap();
        let request = read_frame(&mut bytes.as_slice()).unwrap().unwrap();
        assert!(matches!(request.command, Command::Hello));
        bytes.pop();
        assert!(read_frame(&mut bytes.as_slice()).is_err());
    }
    #[test]
    fn stop_and_deadline_are_rechecked_after_waits() {
        let epoch = AtomicU64::new(2);
        let mut request = Request {
            v: 2,
            id: "a".into(),
            epoch: 2,
            deadline_ms: now_ms() + 1000,
            command: Command::Windows,
        };
        assert!(check(&epoch, &request).is_ok());
        epoch.fetch_add(1, Ordering::SeqCst);
        assert_eq!(check(&epoch, &request), Err("cancelled".into()));
        request.epoch = 3;
        request.deadline_ms = 0;
        assert_eq!(check(&epoch, &request), Err("deadline".into()));
    }
    #[test]
    fn background_never_plans_pointer_keys_or_insertion() {
        for value in [
            serde_json::json!({"kind":"click","elementId":"o-1"}),
            serde_json::json!({"kind":"type","elementId":"o-1","text":"中文","mode":"replace"}),
        ] {
            assert_eq!(
                serde_json::from_value::<Action>(value)
                    .unwrap()
                    .background_element()
                    .unwrap(),
                "o-1"
            );
        }
        for value in [
            serde_json::json!({"kind":"click","x":1,"y":2}),
            serde_json::json!({"kind":"doubleClick","elementId":"o-1"}),
            serde_json::json!({"kind":"scroll","elementId":"o-1","direction":"down","amount":1}),
            serde_json::json!({"kind":"shortcut","elementId":"o-1","shortcut":"Enter"}),
            serde_json::json!({"kind":"type","elementId":"o-1","text":"x","mode":"insert"}),
        ] {
            assert_eq!(
                serde_json::from_value::<Action>(value)
                    .unwrap()
                    .background_element(),
                Err("unsupported_background_action".into())
            );
        }
        assert!(serde_json::from_value::<ActionMode>(serde_json::json!("auto")).is_err());
    }
    #[test]
    fn action_wire_roundtrips_allowlisted_shapes() {
        for action in [
            serde_json::json!({"kind":"click","elementId":"1-2"}),
            serde_json::json!({"kind":"doubleClick","x":10.0,"y":20.0}),
            serde_json::json!({"kind":"scroll","x":10.0,"y":20.0,"direction":"down","amount":2}),
            serde_json::json!({"kind":"type","elementId":"1-2","text":"中文","mode":"replace"}),
        ] {
            assert!(serde_json::from_value::<Action>(action).is_ok());
        }
        for action in [
            serde_json::json!({"kind":"shell","command":"anything"}),
            serde_json::json!({"kind":"type","elementId":"1-2","text":"x","mode":"replace","extra":true}),
        ] {
            assert!(serde_json::from_value::<Action>(action).is_err());
        }
    }
}
