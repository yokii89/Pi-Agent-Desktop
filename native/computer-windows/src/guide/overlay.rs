use crate::protocol::{GuideMark, GuideRequest};
use crate::windows::{err, hwnd};
use std::ffi::c_void;
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::w;

// A reserved invisible color key; visible paint uses Windows' high-contrast system palette.
const KEY: COLORREF = COLORREF(1);
struct Paint {
    marks: Vec<GuideMark>,
    width: i32,
    height: i32,
    dpi: u32,
}

unsafe extern "system" fn procedure(h: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    unsafe {
        match message {
            WM_NCHITTEST => return LRESULT(HTTRANSPARENT as isize),
            WM_MOUSEACTIVATE => return LRESULT(MA_NOACTIVATE as isize),
            WM_ERASEBKGND => return LRESULT(1),
            WM_PRINTCLIENT if w.0 != 0 => {
                let pointer = GetWindowLongPtrW(h, GWLP_USERDATA) as *const Paint;
                if !pointer.is_null() {
                    draw(HDC(w.0 as *mut _), &*pointer);
                }
                return LRESULT(0);
            }
            WM_PAINT => {
                let pointer = GetWindowLongPtrW(h, GWLP_USERDATA) as *const Paint;
                if !pointer.is_null() {
                    let mut paint = PAINTSTRUCT::default();
                    let dc = BeginPaint(h, &mut paint);
                    if !dc.is_invalid() {
                        draw(dc, &*pointer);
                    }
                    let _ = EndPaint(h, &paint);
                    return LRESULT(0);
                }
            }
            _ => {}
        }
        DefWindowProcW(h, message, w, l)
    }
}

unsafe fn stroke(dc: HDC, mark: &GuideMark) {
    unsafe {
        match mark {
            GuideMark::Box { bounds: b, .. } => {
                let _ = Rectangle(dc, b[0], b[1], b[0] + b[2], b[1] + b[3]);
            }
            GuideMark::Arrow { from, to, .. } => {
                let _ = MoveToEx(dc, from[0], from[1], None);
                let _ = LineTo(dc, to[0], to[1]);
                let angle = ((to[1] - from[1]) as f64).atan2((to[0] - from[0]) as f64);
                let length = 14.0;
                for offset in [-0.5, 0.5] {
                    let _ = MoveToEx(dc, to[0], to[1], None);
                    let _ = LineTo(
                        dc,
                        to[0] - (length * (angle + offset).cos()) as i32,
                        to[1] - (length * (angle + offset).sin()) as i32,
                    );
                }
            }
        }
    }
}

unsafe fn draw(dc: HDC, paint: &Paint) {
    unsafe {
        let full = RECT {
            left: 0,
            top: 0,
            right: paint.width,
            bottom: paint.height,
        };
        let background = CreateSolidBrush(KEY);
        let _ = FillRect(dc, &full, background);
        let _ = DeleteObject(background.into());
        let scale = |n: i32| ((n as i64 * paint.dpi as i64 / 96) as i32).max(1);
        let font = CreateFontW(
            -scale(16),
            0,
            0,
            0,
            FW_SEMIBOLD.0 as i32,
            0,
            0,
            0,
            DEFAULT_CHARSET,
            OUT_DEFAULT_PRECIS,
            CLIP_DEFAULT_PRECIS,
            ANTIALIASED_QUALITY,
            DEFAULT_PITCH.0 as u32,
            w!("Segoe UI"),
        );
        let old_font = SelectObject(dc, font.into());
        let old_brush = SelectObject(dc, GetStockObject(NULL_BRUSH));
        let _ = SetBkMode(dc, TRANSPARENT);
        for mark in &paint.marks {
            for (width, color) in [
                (scale(7), GetSysColor(COLOR_WINDOW)),
                (scale(3), GetSysColor(COLOR_HIGHLIGHT)),
            ] {
                let pen = CreatePen(PS_SOLID, width, COLORREF(color));
                let old_pen = SelectObject(dc, pen.into());
                stroke(dc, mark);
                let _ = SelectObject(dc, old_pen);
                let _ = DeleteObject(pen.into());
            }
            let (x, y, label, number) = match mark {
                GuideMark::Box {
                    bounds: b,
                    label,
                    number,
                } => (b[0], b[1], label, number),
                GuideMark::Arrow {
                    from,
                    label,
                    number,
                    ..
                } => (from[0], from[1], label, number),
            };
            let mut text: Vec<u16> = format!("{number}. {label}").encode_utf16().collect();
            let pad = scale(8);
            let available = (paint.width - pad * 2).max(1);
            let mut area = RECT {
                left: 0,
                top: 0,
                right: scale(320).min(available),
                bottom: 0,
            };
            let flags = DT_WORDBREAK | DT_NOPREFIX | DT_EDITCONTROL;
            DrawTextW(dc, &mut text, &mut area, flags | DT_CALCRECT);
            let width = (area.right + pad * 2).min(paint.width);
            let height = (area.bottom + pad * 2).min(paint.height);
            let left = x.clamp(0, (paint.width - width).max(0));
            // Keep the target visible whenever either adjacent side has enough room.
            let top = if y > height + pad {
                y - height - pad
            } else {
                y + scale(28)
            }
            .clamp(0, (paint.height - height).max(0));
            let card = RECT {
                left,
                top,
                right: left + width,
                bottom: top + height,
            };
            let brush = CreateSolidBrush(COLORREF(GetSysColor(COLOR_WINDOW)));
            let _ = FillRect(dc, &card, brush);
            let _ = DeleteObject(brush.into());
            let border = CreateSolidBrush(COLORREF(GetSysColor(COLOR_HIGHLIGHT)));
            let _ = FrameRect(dc, &card, border);
            let _ = DeleteObject(border.into());
            let _ = SetTextColor(dc, COLORREF(GetSysColor(COLOR_WINDOWTEXT)));
            let mut area = RECT {
                left: left + pad,
                top: top + pad,
                right: left + width - pad,
                bottom: top + height - pad,
            };
            DrawTextW(dc, &mut text, &mut area, flags);
        }
        let _ = SelectObject(dc, old_brush);
        let _ = SelectObject(dc, old_font);
        let _ = DeleteObject(font.into());
    }
}

pub struct Layer {
    window: HWND,
    owner: HWND,
    // The callback pointer remains valid through DestroyWindow, including final paint messages.
    _paint: Box<Paint>,
}

impl Layer {
    pub fn new(request: &GuideRequest, bounds: [i32; 4], dpi: u32) -> Result<Self, String> {
        unsafe {
            let module = GetModuleHandleW(None).map_err(err)?;
            let class = WNDCLASSW {
                lpfnWndProc: Some(procedure),
                hInstance: module.into(),
                lpszClassName: w!("PiDeskGuideOverlay"),
                ..Default::default()
            };
            // The helper may create several successive layers in the same process.
            let _ = RegisterClassW(&class);
            let owner = hwnd(&request.target.hwnd)?;
            let window = CreateWindowExW(
                WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
                w!("PiDeskGuideOverlay"),
                w!("PiDesk Guide"),
                WS_POPUP,
                bounds[0],
                bounds[1],
                bounds[2],
                bounds[3],
                Some(owner),
                None,
                Some(module.into()),
                None,
            )
            .map_err(err)?;
            let layer = Self {
                window,
                owner,
                _paint: Box::new(Paint {
                    marks: request.marks.clone(),
                    width: bounds[2],
                    height: bounds[3],
                    dpi,
                }),
            };
            SetWindowLongPtrW(
                window,
                GWLP_USERDATA,
                &*layer._paint as *const Paint as *const c_void as isize,
            );
            SetLayeredWindowAttributes(window, KEY, 255, LWA_COLORKEY).map_err(err)?;
            Ok(layer)
        }
    }

    pub fn raw(&self) -> isize {
        self.window.0 as isize
    }

    pub fn show(&self) -> Result<(), String> {
        unsafe {
            // Insert immediately above the owner, below windows already covering it.
            let mut previous = GetWindow(self.owner, GW_HWNDPREV).unwrap_or(HWND_TOP);
            if previous == self.window {
                previous = GetWindow(previous, GW_HWNDPREV).unwrap_or(HWND_TOP);
            }
            SetWindowPos(
                self.window,
                Some(previous),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_SHOWWINDOW,
            )
            .map_err(err)?;
            let _ = UpdateWindow(self.window);
            Ok(())
        }
    }

    pub fn pump(&self) {
        unsafe {
            let mut message = MSG::default();
            while PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
                let _ = TranslateMessage(&message);
                DispatchMessageW(&message);
            }
        }
    }
}

impl Drop for Layer {
    fn drop(&mut self) {
        unsafe {
            let _ = DestroyWindow(self.window);
        }
    }
}
