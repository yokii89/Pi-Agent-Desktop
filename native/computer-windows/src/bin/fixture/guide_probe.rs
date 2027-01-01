//! Development-only inspection of a layer owned by this fixture, never an arbitrary window.
use serde_json::{Value, json};
use windows::Win32::Foundation::{HWND, LPARAM, POINT, RECT};
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::Storage::Xps::{PW_CLIENTONLY, PrintWindow};
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::BOOL;

unsafe extern "system" fn collect(h: HWND, l: LPARAM) -> BOOL {
    let handles = unsafe { &mut *(l.0 as *mut Vec<HWND>) };
    let mut name = [0u16; 64];
    let n = unsafe { GetClassNameW(h, &mut name) }.max(0) as usize;
    if String::from_utf16_lossy(&name[..n]) == "PiDeskGuideOverlay" {
        handles.push(h);
    }
    BOOL(1)
}

pub fn snapshot(target: HWND) -> Value {
    unsafe {
        let mut handles = Vec::new();
        let _ = EnumWindows(Some(collect), LPARAM(&mut handles as *mut _ as isize));
        let layers: Vec<_> = handles
            .into_iter()
            .filter(|h| GetWindow(*h, GW_OWNER).ok() == Some(target))
            .collect();
        let visible: Vec<_> = layers
            .iter()
            .copied()
            .filter(|h| IsWindowVisible(*h).as_bool())
            .collect();
        let Some(h) = visible.first().copied() else {
            return json!({"visible":0,"windows":layers.len()});
        };
        let mut bounds = RECT::default();
        let _ = GetWindowRect(h, &mut bounds);
        let width = bounds.right - bounds.left;
        let height = bounds.bottom - bounds.top;
        if width <= 0 || height <= 0 || width as i64 * height as i64 > 16_000_000 {
            return json!({"error":"geometry"});
        }
        let dc = CreateCompatibleDC(None);
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut data = std::ptr::null_mut();
        let Ok(bitmap) = CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut data, None, 0)
        else {
            let _ = DeleteDC(dc);
            return json!({"error":"bitmap"});
        };
        let old = SelectObject(dc, bitmap.into());
        let printed = PrintWindow(h, dc, PW_CLIENTONLY).as_bool();
        let pixels = std::slice::from_raw_parts(data as *const u32, (width * height) as usize);
        let to_rgb = |c: u32| ((c & 255) << 16) | (c & 0xff00) | ((c >> 16) & 255);
        let accent = to_rgb(GetSysColor(COLOR_HIGHLIGHT));
        let text = to_rgb(GetSysColor(COLOR_WINDOWTEXT));
        let accent_pixels = pixels.iter().filter(|p| **p & 0xffffff == accent).count();
        let text_pixels = pixels.iter().filter(|p| **p & 0xffffff == text).count();
        if let Ok(path) = std::env::var("PIDESK_GUIDE_ARTIFACT") {
            // A fixed DIB from this exact fixture-owned layer, for visual review only.
            let pixel_bytes = std::slice::from_raw_parts(data as *const u8, pixels.len() * 4);
            let length = 54u32 + pixel_bytes.len() as u32;
            let mut bmp = Vec::new();
            bmp.extend_from_slice(b"BM");
            bmp.extend_from_slice(&length.to_le_bytes());
            bmp.extend_from_slice(&[0; 4]);
            bmp.extend_from_slice(&54u32.to_le_bytes());
            bmp.extend_from_slice(&40u32.to_le_bytes());
            bmp.extend_from_slice(&width.to_le_bytes());
            bmp.extend_from_slice(&(-height).to_le_bytes());
            bmp.extend_from_slice(&1u16.to_le_bytes());
            bmp.extend_from_slice(&32u16.to_le_bytes());
            bmp.extend_from_slice(&[0; 24]);
            bmp.extend_from_slice(pixel_bytes);
            let _ = std::fs::write(path, bmp);
        }
        let _ = SelectObject(dc, old);
        let _ = DeleteObject(bitmap.into());
        let _ = DeleteDC(dc);
        let button = GetDlgItem(Some(target), 3).unwrap_or_default();
        let mut r = RECT::default();
        let _ = GetWindowRect(button, &mut r);
        let hit = WindowFromPoint(POINT {
            x: (r.left + r.right) / 2,
            y: (r.top + r.bottom) / 2,
        });
        let foreground = GetForegroundWindow();
        let mut cursor = GetTopWindow(None).unwrap_or_default();
        let (mut layer_order, mut foreground_order) = (None, None);
        for index in 0..1024 {
            if cursor.0.is_null() {
                break;
            }
            if cursor == h {
                layer_order = Some(index);
            }
            if cursor == foreground {
                foreground_order = Some(index);
            }
            cursor = GetWindow(cursor, GW_HWNDNEXT).unwrap_or_default();
        }
        json!({"visible":visible.len(),"windows":layers.len(),"hwnd":h.0 as isize,
            "style":GetWindowLongW(h,GWL_EXSTYLE) as u32,"printed":printed,
            "accentPixels":accent_pixels,"textPixels":text_pixels,
            "bounds":[bounds.left,bounds.top,width,height],"clickThrough":hit==button,
            "aboveForeground":layer_order.zip(foreground_order).is_some_and(|(a,b)|a<b)})
    }
}

pub unsafe fn input(h: HWND, click: bool) -> u32 {
    use windows::Win32::UI::Input::KeyboardAndMouse::*;
    unsafe {
        let Ok(button) = GetDlgItem(Some(h), 3) else {
            return 0;
        };
        let mut r = RECT::default();
        if GetWindowRect(button, &mut r).is_err() || GetForegroundWindow() != h {
            return 0;
        }
        if click {
            let _ = SetCursorPos((r.left + r.right) / 2, (r.top + r.bottom) / 2);
            let records = [MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP].map(|flags| INPUT {
                r#type: INPUT_MOUSE,
                Anonymous: INPUT_0 {
                    mi: MOUSEINPUT {
                        dwFlags: flags,
                        ..Default::default()
                    },
                },
            });
            SendInput(&records, size_of::<INPUT>() as i32)
        } else {
            let _ = SetFocus(Some(button));
            let records = [KEYBD_EVENT_FLAGS(0), KEYEVENTF_KEYUP].map(|flags| INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: VK_SPACE,
                        dwFlags: flags,
                        ..Default::default()
                    },
                },
            });
            SendInput(&records, size_of::<INPUT>() as i32)
        }
    }
}
