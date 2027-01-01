//! Disposable UI workflow. The model receives source figures only through observation.
use super::app::{child, text};
use serde_json::json;
use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::Graphics::Gdi::{COLOR_WINDOW, HBRUSH};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Input::KeyboardAndMouse::{EnableWindow, SetFocus};
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::{PCWSTR, w};

static REVISED: AtomicBool = AtomicBool::new(false);
static FINISHED: AtomicBool = AtomicBool::new(false);
const STATUS: i32 = 401;
const AMENDMENT: i32 = 402;
const REVIEW: i32 = 301;
const COMMIT: i32 = 302;
const LABELS: [&str; 9] = [
    "Employee / 员工",
    "Rail eligible / 火车票",
    "Hotel eligible / 酒店",
    "Meals eligible / 餐费",
    "Software eligible / 软件",
    "Advance / 已借款",
    "Payable / 实付",
    "Route / 审批路线",
    "Memo / 备注",
];

fn set_text(hwnd: HWND, id: i32, value: &str) {
    let value: Vec<u16> = value.encode_utf16().chain(Some(0)).collect();
    unsafe {
        if let Ok(control) = GetDlgItem(Some(hwnd), id) {
            let _ = SetWindowTextW(control, PCWSTR(value.as_ptr()));
        }
    }
}

fn submit(hwnd: HWND, final_stage: bool) {
    if FINISHED.load(Ordering::SeqCst) {
        return;
    }
    let revised = REVISED.load(Ordering::SeqCst);
    let fields: Vec<String> = (201..=209).map(|id| text(hwnd, id)).collect();
    let expected = [
        "张敏 / Zhang Min",
        "573.00",
        if revised { "856.00" } else { "1284.00" },
        "240.00",
        "0.00",
        "500.00",
        if revised { "1169.00" } else { "1597.00" },
        if revised { "Manager" } else { "Finance" },
        if revised {
            "出差报销 / Travel claim；酒店发票更正 / Hotel invoice corrected"
        } else {
            "出差报销 / Travel claim"
        },
    ];
    let errors: Vec<&str> = fields
        .iter()
        .zip(expected)
        .zip(LABELS)
        .filter_map(|((actual, expected), label)| (actual != expected).then_some(label))
        .collect();
    if !errors.is_empty() || final_stage != revised {
        set_text(
            hwnd,
            STATUS,
            &format!("Review needed: {}", errors.join(", ")),
        );
        println!(
            "reconciliation={}",
            json!({"stage":"invalid","fields":fields,"errors":errors})
        );
    } else if !final_stage {
        REVISED.store(true, Ordering::SeqCst);
        set_text(
            hwnd,
            AMENDMENT,
            "Invoice amendment: hotel is TWO nights, not three. Recalculate hotel/payable/route. Append exactly ；酒店发票更正 / Hotel invoice corrected to Memo using End and insert, then Commit final once.",
        );
        set_text(
            hwnd,
            STATUS,
            "Draft accepted. Invoice amendment requires correction.",
        );
        println!(
            "reconciliation={}",
            json!({"stage":"draft","fields":fields})
        );
        unsafe {
            if let Ok(button) = GetDlgItem(Some(hwnd), REVIEW) {
                let _ = EnableWindow(button, false);
            }
            if let Ok(button) = GetDlgItem(Some(hwnd), COMMIT) {
                let _ = EnableWindow(button, true);
            }
        }
    } else {
        FINISHED.store(true, Ordering::SeqCst);
        set_text(
            hwnd,
            STATUS,
            "COMPLETED RC-2026-1231 | RMB 1169.00 | Manager",
        );
        println!(
            "reconciliation={}",
            json!({"stage":"final","fields":fields})
        );
        unsafe {
            if let Ok(button) = GetDlgItem(Some(hwnd), COMMIT) {
                let _ = EnableWindow(button, false);
            }
        }
    }
    let _ = std::io::stdout().flush();
}

extern "system" fn wndproc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match msg {
        WM_COMMAND if ((wparam.0 >> 16) & 0xFFFF) as u32 == BN_CLICKED => {
            match (wparam.0 & 0xFFFF) as i32 {
                REVIEW => submit(hwnd, false),
                COMMIT => submit(hwnd, true),
                _ => {}
            }
            LRESULT(0)
        }
        WM_TIMER | WM_DESTROY => {
            unsafe { PostQuitMessage(0) };
            LRESULT(0)
        }
        _ => unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) },
    }
}

pub fn run() -> windows::core::Result<()> {
    unsafe {
        let instance = GetModuleHandleW(None)?;
        let class = w!("PiDeskReconciliationFixture");
        RegisterClassW(&WNDCLASSW {
            lpfnWndProc: Some(wndproc),
            hInstance: instance.into(),
            lpszClassName: class,
            hCursor: LoadCursorW(None, IDC_ARROW)?,
            hbrBackground: HBRUSH((COLOR_WINDOW.0 + 1) as isize as *mut _),
            ..Default::default()
        });
        let hwnd = CreateWindowExW(
            WINDOW_EX_STYLE(0),
            class,
            w!("PiDesk Expense Reconciliation"),
            WS_POPUP | WS_BORDER | WS_VISIBLE,
            40,
            40,
            760,
            620,
            None,
            None,
            Some(instance.into()),
            None,
        )?;
        child(
            hwnd,
            w!("STATIC"),
            w!(
                "RC-2026-1231 / 出差报销复核: 张敏 / Zhang Min\nRail: 2 tickets x RMB 286.50. Hotel: 3 nights x RMB 428.00.\nMeals: 4 x RMB 68.00, reimbursement cap RMB 60.00 per meal.\nSoftware RMB 199.00 is personal, exclude it. Advance RMB 500.00.\nPayable = eligible rail + hotel + meals + software - advance.\nRoute is Finance if payable > RMB 1500.00, otherwise Manager.\nEnter monetary fields with two decimals. Memo: 出差报销 / Travel claim"
            ),
            0,
            400,
            [12, 8, 730, 143],
        )?;
        for (index, label) in LABELS.iter().enumerate() {
            let wide: Vec<u16> = label.encode_utf16().chain(Some(0)).collect();
            let y = 158 + index as i32 * 31;
            child(
                hwnd,
                w!("STATIC"),
                PCWSTR(wide.as_ptr()),
                0,
                501 + index as i32,
                [12, y + 4, 220, 23],
            )?;
            child(
                hwnd,
                w!("EDIT"),
                w!(""),
                (WS_BORDER | WS_TABSTOP).0 | ES_AUTOHSCROLL as u32,
                201 + index as i32,
                [235, y, 505, 27],
            )?;
        }
        child(
            hwnd,
            w!("BUTTON"),
            w!("Review draft"),
            WS_TABSTOP.0 | BS_PUSHBUTTON as u32,
            REVIEW,
            [235, 442, 180, 32],
        )?;
        let commit = child(
            hwnd,
            w!("BUTTON"),
            w!("Commit final"),
            WS_TABSTOP.0 | BS_PUSHBUTTON as u32,
            COMMIT,
            [430, 442, 180, 32],
        )?;
        let _ = EnableWindow(commit, false);
        child(
            hwnd,
            w!("STATIC"),
            w!("Invoice amendment will appear after draft review."),
            0,
            AMENDMENT,
            [12, 486, 730, 74],
        )?;
        child(
            hwnd,
            w!("STATIC"),
            w!("Draft: fill all fields, review, then follow the invoice amendment."),
            0,
            STATUS,
            [12, 570, 730, 40],
        )?;
        let _ = ShowWindow(hwnd, SW_SHOW);
        let _ = SetForegroundWindow(hwnd);
        let _ = SetFocus(Some(GetDlgItem(Some(hwnd), 201)?));
        SetTimer(Some(hwnd), 1, 540_000, None);
        println!("ready pid={}", std::process::id());
        let _ = std::io::stdout().flush();
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
    Ok(())
}
