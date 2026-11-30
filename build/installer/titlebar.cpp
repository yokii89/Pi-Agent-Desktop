#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <windowsx.h>
#include <commctrl.h>
#include <dwmapi.h>
#include <uxtheme.h>
#include <algorithm>
#include <iterator>
#include <new>

#pragma comment(lib, "Comctl32.lib")
#pragma comment(lib, "Dwmapi.lib")
#pragma comment(lib, "UxTheme.lib")

namespace {
constexpr UINT_PTR kSubclassId = 0x50494445;
constexpr COLORREF kHeaderColor = RGB(248, 247, 246);
constexpr COLORREF kHeaderText = RGB(37, 37, 42);
constexpr COLORREF kMutedText = RGB(105, 105, 112);
constexpr COLORREF kDivider = RGB(229, 223, 219);
constexpr COLORREF kHover = RGB(237, 233, 230);
constexpr COLORREF kCloseHover = RGB(196, 43, 28);

enum class CaptionButton { None, Minimize, Maximize, Close };

struct CaptionState {
  CaptionButton hot = CaptionButton::None;
  CaptionButton pressed = CaptionButton::None;
  bool tracking = false;
  bool active = false;
};

UINT DpiFor(HWND hwnd) {
  using GetDpiForWindowFn = UINT(WINAPI*)(HWND);
  auto user32 = GetModuleHandleW(L"user32.dll");
  auto getDpiForWindow = reinterpret_cast<GetDpiForWindowFn>(GetProcAddress(user32, "GetDpiForWindow"));
  return getDpiForWindow ? getDpiForWindow(hwnd) : 96;
}

int BorderWidth(HWND hwnd) {
  return IsZoomed(hwnd) ? 0 : std::max(1, MulDiv(1, DpiFor(hwnd), 96));
}

int CaptionHeight(HWND hwnd) {
  return MulDiv(36, DpiFor(hwnd), 96);
}

bool CaptionRect(HWND hwnd, RECT* result) {
  RECT windowRect{};
  if (!GetWindowRect(hwnd, &windowRect)) return false;
  const int border = BorderWidth(hwnd);
  result->left = windowRect.left + border;
  result->top = windowRect.top + border;
  result->right = windowRect.right - border;
  result->bottom = result->top + CaptionHeight(hwnd);
  return result->right > result->left;
}

RECT ButtonRect(const RECT& caption, CaptionButton button, int buttonWidth) {
  RECT rect = caption;
  switch (button) {
    case CaptionButton::Close:
      rect.left = caption.right - buttonWidth;
      break;
    case CaptionButton::Maximize:
      rect.left = caption.right - 2 * buttonWidth;
      rect.right = caption.right - buttonWidth;
      break;
    case CaptionButton::Minimize:
      rect.left = caption.right - 3 * buttonWidth;
      rect.right = caption.right - 2 * buttonWidth;
      break;
    case CaptionButton::None:
      rect.left = rect.right;
      break;
  }
  return rect;
}

bool ButtonEnabled(HWND hwnd, CaptionButton button) {
  const LONG_PTR style = GetWindowLongPtrW(hwnd, GWL_STYLE);
  if (button == CaptionButton::Minimize) return (style & WS_MINIMIZEBOX) != 0;
  if (button == CaptionButton::Maximize) return (style & WS_MAXIMIZEBOX) != 0;
  if (button == CaptionButton::Close) {
    const HMENU menu = GetSystemMenu(hwnd, FALSE);
    return menu && (GetMenuState(menu, SC_CLOSE, MF_BYCOMMAND) & (MF_DISABLED | MF_GRAYED)) == 0;
  }
  return false;
}

CaptionButton ButtonAt(HWND hwnd, POINT screenPoint) {
  RECT caption{};
  if (!CaptionRect(hwnd, &caption) || !PtInRect(&caption, screenPoint)) return CaptionButton::None;
  const int width = MulDiv(44, DpiFor(hwnd), 96);
  for (const auto button : {CaptionButton::Close, CaptionButton::Maximize, CaptionButton::Minimize}) {
    RECT rect = ButtonRect(caption, button, width);
    if (PtInRect(&rect, screenPoint)) return button;
  }
  return CaptionButton::None;
}

void DrawCaptionButton(HDC dc, HWND hwnd, const RECT& rect, CaptionButton button, CaptionState* state) {
  const bool enabled = ButtonEnabled(hwnd, button) && IsWindowEnabled(hwnd);
  const bool hovered = enabled && state->hot == button;
  if (hovered) {
    const COLORREF color = button == CaptionButton::Close ? kCloseHover
                         : state->pressed == button ? kDivider : kHover;
    HBRUSH brush = CreateSolidBrush(color);
    FillRect(dc, &rect, brush);
    DeleteObject(brush);
  }

  const int cx = (rect.left + rect.right) / 2;
  const int cy = (rect.top + rect.bottom) / 2;
  const int size = std::max(4, MulDiv(10, DpiFor(hwnd), 96));
  const COLORREF color = !enabled ? kMutedText
                       : button == CaptionButton::Close && hovered ? RGB(255, 255, 255) : kHeaderText;
  HPEN pen = CreatePen(PS_SOLID, std::max(1, MulDiv(1, DpiFor(hwnd), 96)), color);
  HGDIOBJ oldPen = SelectObject(dc, pen);
  HGDIOBJ oldBrush = SelectObject(dc, GetStockObject(HOLLOW_BRUSH));

  if (button == CaptionButton::Minimize) {
    MoveToEx(dc, cx - size / 2, cy + size / 3, nullptr);
    LineTo(dc, cx + size / 2 + 1, cy + size / 3);
  } else if (button == CaptionButton::Maximize && IsZoomed(hwnd)) {
    Rectangle(dc, cx - size / 2 + 2, cy - size / 2 - 2, cx + size / 2 + 2, cy + size / 2 - 2);
    MoveToEx(dc, cx - size / 2, cy - size / 2 + 2, nullptr);
    LineTo(dc, cx - size / 2, cy + size / 2);
    LineTo(dc, cx + size / 2 - 2, cy + size / 2);
  } else if (button == CaptionButton::Maximize) {
    Rectangle(dc, cx - size / 2, cy - size / 2, cx + size / 2, cy + size / 2);
  } else if (button == CaptionButton::Close) {
    MoveToEx(dc, cx - size / 2, cy - size / 2, nullptr);
    LineTo(dc, cx + size / 2 + 1, cy + size / 2 + 1);
    MoveToEx(dc, cx + size / 2, cy - size / 2, nullptr);
    LineTo(dc, cx - size / 2 - 1, cy + size / 2 + 1);
  }

  SelectObject(dc, oldBrush);
  SelectObject(dc, oldPen);
  DeleteObject(pen);
}

void DrawCaption(HWND hwnd, CaptionState* state) {
  if (IsIconic(hwnd)) return;
  RECT caption{};
  RECT windowRect{};
  if (!CaptionRect(hwnd, &caption) || !GetWindowRect(hwnd, &windowRect)) return;
  HDC dc = GetWindowDC(hwnd);
  if (!dc) return;
  OffsetRect(&caption, -windowRect.left, -windowRect.top);

  const int border = BorderWidth(hwnd);
  HBRUSH dividerBrush = CreateSolidBrush(kDivider);
  if (border > 0) {
    RECT frame{0, 0, windowRect.right - windowRect.left, windowRect.bottom - windowRect.top};
    // FrameRect uses one physical pixel; each inset keeps the border consistent with WM_NCCALCSIZE.
    for (int i = 0; i < border; ++i) {
      FrameRect(dc, &frame, dividerBrush);
      InflateRect(&frame, -1, -1);
    }
  }
  HBRUSH background = CreateSolidBrush(kHeaderColor);
  FillRect(dc, &caption, background);
  DeleteObject(background);

  const UINT dpi = DpiFor(hwnd);
  const int buttonWidth = MulDiv(44, dpi, 96);
  RECT divider = caption;
  divider.top = divider.bottom - std::max(1, MulDiv(1, dpi, 96));
  FillRect(dc, &divider, dividerBrush);
  DeleteObject(dividerBrush);

  const int iconSize = MulDiv(16, dpi, 96);
  const int leftInset = MulDiv(16, dpi, 96);
  HICON icon = reinterpret_cast<HICON>(SendMessageW(hwnd, WM_GETICON, ICON_SMALL, 0));
  if (!icon) icon = reinterpret_cast<HICON>(GetClassLongPtrW(hwnd, GCLP_HICONSM));
  if (icon) {
    DrawIconEx(dc, caption.left + leftInset, caption.top + (caption.bottom - caption.top - iconSize) / 2,
               icon, iconSize, iconSize, 0, nullptr, DI_NORMAL);
  }

  wchar_t title[256]{};
  GetWindowTextW(hwnd, title, static_cast<int>(std::size(title)));
  RECT textRect = caption;
  textRect.left += leftInset + iconSize + MulDiv(8, dpi, 96);
  textRect.right -= buttonWidth * 3;
  NONCLIENTMETRICSW metrics{};
  metrics.cbSize = sizeof(metrics);
  HFONT font = nullptr;
  using SystemParametersInfoForDpiFn = BOOL(WINAPI*)(UINT, UINT, PVOID, UINT, UINT);
  auto user32 = GetModuleHandleW(L"user32.dll");
  auto getMetricsForDpi = reinterpret_cast<SystemParametersInfoForDpiFn>(GetProcAddress(user32, "SystemParametersInfoForDpi"));
  if (getMetricsForDpi && getMetricsForDpi(SPI_GETNONCLIENTMETRICS, sizeof(metrics), &metrics, 0, dpi)) {
    font = CreateFontIndirectW(&metrics.lfCaptionFont);
  } else if (SystemParametersInfoW(SPI_GETNONCLIENTMETRICS, sizeof(metrics), &metrics, 0)) {
    font = CreateFontIndirectW(&metrics.lfCaptionFont);
  }
  if (!font) font = reinterpret_cast<HFONT>(GetStockObject(DEFAULT_GUI_FONT));
  SetBkMode(dc, TRANSPARENT);
  SetTextColor(dc, state->active && IsWindowEnabled(hwnd) ? kHeaderText : kMutedText);
  HGDIOBJ previousFont = SelectObject(dc, font);
  DrawTextW(dc, title, -1, &textRect, DT_SINGLELINE | DT_VCENTER | DT_END_ELLIPSIS | DT_NOPREFIX);
  SelectObject(dc, previousFont);
  if (font != GetStockObject(DEFAULT_GUI_FONT)) DeleteObject(font);

  for (const auto button : {CaptionButton::Minimize, CaptionButton::Maximize, CaptionButton::Close}) {
    DrawCaptionButton(dc, hwnd, ButtonRect(caption, button, buttonWidth), button, state);
  }
  ReleaseDC(hwnd, dc);
}

void SetHotButton(HWND hwnd, CaptionState* state, POINT screenPoint) {
  const CaptionButton next = ButtonAt(hwnd, screenPoint);
  if (next != state->hot) {
    state->hot = next;
    DrawCaption(hwnd, state);
  }
}

void ReleaseButton(HWND hwnd, CaptionState* state, POINT screenPoint) {
  const CaptionButton pressed = state->pressed;
  const bool clicked = pressed != CaptionButton::None && pressed == ButtonAt(hwnd, screenPoint)
                       && ButtonEnabled(hwnd, pressed);
  state->pressed = CaptionButton::None;
  if (GetCapture() == hwnd) ReleaseCapture();
  DrawCaption(hwnd, state);
  if (clicked) {
    const WPARAM command = pressed == CaptionButton::Close ? SC_CLOSE
                           : pressed == CaptionButton::Minimize ? SC_MINIMIZE
                           : IsZoomed(hwnd) ? SC_RESTORE : SC_MAXIMIZE;
    // NSIS handles SC_CLOSE itself, including its cancel confirmation and installation state.
    PostMessageW(hwnd, WM_SYSCOMMAND, command, 0);
  }
}

LRESULT CALLBACK CaptionProc(HWND hwnd, UINT message, WPARAM wParam, LPARAM lParam,
                             UINT_PTR subclassId, DWORD_PTR referenceData) {
  auto* state = reinterpret_cast<CaptionState*>(referenceData);
  switch (message) {
    case WM_NCCALCSIZE: {
      RECT* rect = wParam ? &reinterpret_cast<NCCALCSIZE_PARAMS*>(lParam)->rgrc[0]
                         : reinterpret_cast<RECT*>(lParam);
      const int border = BorderWidth(hwnd);
      InflateRect(rect, -border, -border);
      rect->top += CaptionHeight(hwnd);
      return 0;
    }
    case WM_NCPAINT:
      DrawCaption(hwnd, state);
      return 0;
    case WM_NCACTIVATE:
      state->active = wParam != FALSE;
      DrawCaption(hwnd, state);
      return TRUE;
    case WM_NCHITTEST: {
      const POINT point{GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam)};
      RECT caption{};
      if (CaptionRect(hwnd, &caption) && PtInRect(&caption, point)) {
        const CaptionButton button = ButtonAt(hwnd, point);
        if (button == CaptionButton::Close) return HTCLOSE;
        if (button == CaptionButton::Maximize) return HTMAXBUTTON;
        if (button == CaptionButton::Minimize) return HTMINBUTTON;
        if (point.x < caption.left + MulDiv(36, DpiFor(hwnd), 96)) return HTSYSMENU;
        return HTCAPTION;
      }
      POINT clientPoint = point;
      ScreenToClient(hwnd, &clientPoint);
      RECT client{};
      GetClientRect(hwnd, &client);
      return PtInRect(&client, clientPoint) ? HTCLIENT : HTBORDER;
    }
    case WM_NCMOUSEMOVE: {
      if (!state->tracking) {
        TRACKMOUSEEVENT event{sizeof(event), TME_LEAVE | TME_NONCLIENT, hwnd, 0};
        state->tracking = TrackMouseEvent(&event) != FALSE;
      }
      SetHotButton(hwnd, state, POINT{GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam)});
      // The default handler starts native caption-button painting and its own mouse loop.
      return 0;
    }
    case WM_NCMOUSELEAVE:
      state->tracking = false;
      state->hot = CaptionButton::None;
      DrawCaption(hwnd, state);
      return 0;
    case WM_NCLBUTTONDOWN:
    case WM_NCLBUTTONDBLCLK: {
      const POINT point{GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam)};
      const CaptionButton button = ButtonAt(hwnd, point);
      if (button != CaptionButton::None) {
        if (ButtonEnabled(hwnd, button)) {
          state->hot = button;
          state->pressed = button;
          SetCapture(hwnd);
          DrawCaption(hwnd, state);
        }
        return 0;
      }
      return DefSubclassProc(hwnd, message, wParam, lParam);
    }
    case WM_MOUSEMOVE:
    case WM_LBUTTONUP: {
      if (state->pressed == CaptionButton::None) return DefSubclassProc(hwnd, message, wParam, lParam);
      POINT point{GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam)};
      ClientToScreen(hwnd, &point);
      if (message == WM_LBUTTONUP) ReleaseButton(hwnd, state, point);
      else SetHotButton(hwnd, state, point);
      return 0;
    }
    case WM_NCLBUTTONUP:
      if (state->pressed != CaptionButton::None) {
        ReleaseButton(hwnd, state, POINT{GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam)});
        return 0;
      }
      return ButtonAt(hwnd, POINT{GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam)}) != CaptionButton::None
             ? 0 : DefSubclassProc(hwnd, message, wParam, lParam);
    case WM_CANCELMODE:
    case WM_CAPTURECHANGED:
      state->pressed = CaptionButton::None;
      state->hot = CaptionButton::None;
      if (message == WM_CANCELMODE && GetCapture() == hwnd) ReleaseCapture();
      DrawCaption(hwnd, state);
      return DefSubclassProc(hwnd, message, wParam, lParam);
    case WM_SIZE:
    case WM_SETTEXT:
    case WM_SETICON:
    case WM_ENABLE:
    case WM_DPICHANGED: {
      const LRESULT result = DefSubclassProc(hwnd, message, wParam, lParam);
      DrawCaption(hwnd, state);
      return result;
    }
    case WM_NCDESTROY:
      RemoveWindowSubclass(hwnd, CaptionProc, subclassId);
      delete state;
      return DefSubclassProc(hwnd, message, wParam, lParam);
    default:
      return DefSubclassProc(hwnd, message, wParam, lParam);
  }
}
}  // namespace

// System::Call uses this x86 stdcall entry; titlebar.def also exposes its undecorated name.
extern "C" __declspec(dllexport) BOOL WINAPI PiDeskTitleBarAttach(HWND hwnd) {
  if (!IsWindow(hwnd) || GetWindowThreadProcessId(hwnd, nullptr) != GetCurrentThreadId()) return FALSE;
  DWORD_PTR existing = 0;
  if (GetWindowSubclass(hwnd, CaptionProc, kSubclassId, &existing)) return TRUE;
  RECT windowRect{};
  RECT clientRect{};
  if (!GetWindowRect(hwnd, &windowRect) || !GetClientRect(hwnd, &clientRect)) return FALSE;
  auto* state = new (std::nothrow) CaptionState();
  if (!state) return FALSE;
  state->active = GetActiveWindow() == hwnd;
  if (!SetWindowSubclass(hwnd, CaptionProc, kSubclassId, reinterpret_cast<DWORD_PTR>(state))) {
    delete state;
    return FALSE;
  }

  // System may unload the DLL after returning; callbacks must remain valid until the host exits.
  HMODULE module = nullptr;
  if (!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_PIN,
                          reinterpret_cast<LPCWSTR>(CaptionProc), &module)) {
    RemoveWindowSubclass(hwnd, CaptionProc, kSubclassId);
    delete state;
    return FALSE;
  }
  // Both themed USER32 painting and DWM must yield ownership of the non-client area.
  SetWindowTheme(hwnd, L"", L"");
  const DWMNCRENDERINGPOLICY policy = DWMNCRP_DISABLED;
  DwmSetWindowAttribute(hwnd, DWMWA_NCRENDERING_POLICY, &policy, sizeof(policy));
  const int width = clientRect.right + 2 * BorderWidth(hwnd);
  const int height = clientRect.bottom + 2 * BorderWidth(hwnd) + CaptionHeight(hwnd);
  // Preserve the NSIS client geometry so its pages and navigation buttons keep their original layout.
  SetWindowPos(hwnd, nullptr,
               windowRect.left + (windowRect.right - windowRect.left - width) / 2,
               windowRect.top + (windowRect.bottom - windowRect.top - height) / 2,
               width, height, SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
  RedrawWindow(hwnd, nullptr, nullptr, RDW_INVALIDATE | RDW_FRAME | RDW_UPDATENOW);
  return TRUE;
}
