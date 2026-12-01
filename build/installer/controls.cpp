#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include "ui.h"

#include <commctrl.h>
#include <shellapi.h>
#include <uxtheme.h>
#include <windowsx.h>

#include <algorithm>
#include <cstdint>
#include <cwchar>
#include <limits>
#include <memory>
#include <new>

#pragma comment(lib, "Comctl32.lib")
#pragma comment(lib, "Gdi32.lib")
#pragma comment(lib, "Shell32.lib")
#pragma comment(lib, "User32.lib")
#pragma comment(lib, "UxTheme.lib")

namespace pidesk {
namespace {
constexpr UINT_PTR kControlSubclassId = 0x50494354;
// These notifications are available at runtime even with the Windows 7 build target.
constexpr UINT kDpiChanged = 0x02E0;
constexpr UINT kDpiChangedAfterParent = 0x02E3;

struct ControlState {
  ControlRole role;
  HFONT detailFont = nullptr;
  bool hovered = false;
  bool tracking = false;
  bool shield = false;
};

template <typename T>
class GdiObject {
 public:
  explicit GdiObject(T object) : object_(object) {}
  ~GdiObject() {
    if (object_) DeleteObject(object_);
  }
  GdiObject(const GdiObject&) = delete;
  GdiObject& operator=(const GdiObject&) = delete;
  T get() const { return object_; }
  explicit operator bool() const { return object_ != nullptr; }

 private:
  T object_;
};

class Selection {
 public:
  Selection(HDC dc, HGDIOBJ object) : dc_(dc), previous_(SelectObject(dc, object)) {}
  ~Selection() {
    if (previous_ && previous_ != HGDI_ERROR) SelectObject(dc_, previous_);
  }
  Selection(const Selection&) = delete;
  Selection& operator=(const Selection&) = delete;

 private:
  HDC dc_;
  HGDIOBJ previous_;
};

class StockShield {
 public:
  explicit StockShield(int size) {
    if (size <= 0) return;
    SHSTOCKICONINFO info{};
    info.cbSize = sizeof(info);
    const UINT flags = SHGSI_ICON | (size > 16 ? SHGSI_LARGEICON : SHGSI_SMALLICON);
    if (SUCCEEDED(SHGetStockIconInfo(SIID_SHIELD, flags, &info))) icon_ = info.hIcon;
  }
  ~StockShield() {
    if (icon_) DestroyIcon(icon_);
  }
  StockShield(const StockShield&) = delete;
  StockShield& operator=(const StockShield&) = delete;
  HICON get() const { return icon_; }

 private:
  HICON icon_ = nullptr;
};

class WindowText {
 public:
  explicit WindowText(HWND control) {
    const int length = GetWindowTextLengthW(control);
    if (length <= 0 || length == (std::numeric_limits<int>::max)()) return;
    text_.reset(new (std::nothrow) wchar_t[static_cast<std::size_t>(length) + 1]);
    if (text_) length_ = GetWindowTextW(control, text_.get(), length + 1);
  }
  const wchar_t* get() const { return text_.get(); }
  int length() const { return length_; }

 private:
  std::unique_ptr<wchar_t[]> text_;
  int length_ = 0;
};

int Pixel(HWND control) {
  return std::max(1, Scale(control, 1));
}

COLORREF Mix(COLORREF foreground, COLORREF background, int percent) {
  return RGB((GetRValue(foreground) * percent + GetRValue(background) * (100 - percent)) / 100,
             (GetGValue(foreground) * percent + GetGValue(background) * (100 - percent)) / 100,
             (GetBValue(foreground) * percent + GetBValue(background) * (100 - percent)) / 100);
}

bool Interactive(ControlRole role) {
  return role != ControlRole::Progress && role != ControlRole::Completion;
}

void Fill(HDC dc, const RECT& rect, COLORREF color) {
  const GdiObject<HBRUSH> brush(CreateSolidBrush(color));
  if (brush) FillRect(dc, &rect, brush.get());
}

void RoundedBox(HDC dc, const RECT& rect, int radius, int borderWidth,
                COLORREF fill, COLORREF border) {
  if (rect.right <= rect.left || rect.bottom <= rect.top) return;
  const GdiObject<HBRUSH> brush(CreateSolidBrush(fill));
  const GdiObject<HPEN> pen(CreatePen(PS_SOLID, borderWidth, border));
  if (!brush || !pen) return;
  const Selection selectBrush(dc, brush.get());
  const Selection selectPen(dc, pen.get());
  RoundRect(dc, rect.left, rect.top, rect.right, rect.bottom, radius * 2, radius * 2);
}

void Circle(HDC dc, const RECT& rect, int borderWidth, COLORREF fill, COLORREF border) {
  if (rect.right <= rect.left || rect.bottom <= rect.top) return;
  const GdiObject<HBRUSH> brush(CreateSolidBrush(fill));
  const GdiObject<HPEN> pen(CreatePen(PS_SOLID, borderWidth, border));
  if (!brush || !pen) return;
  const Selection selectBrush(dc, brush.get());
  const Selection selectPen(dc, pen.get());
  Ellipse(dc, rect.left, rect.top, rect.right, rect.bottom);
}

void Stroke(HDC dc, const POINT* points, int count, int width, COLORREF color) {
  const LOGBRUSH brush{BS_SOLID, color, 0};
  const GdiObject<HPEN> pen(ExtCreatePen(PS_GEOMETRIC | PS_SOLID | PS_ENDCAP_ROUND | PS_JOIN_ROUND,
                                      static_cast<DWORD>(std::max(1, width)), &brush, 0, nullptr));
  if (!pen) return;
  const Selection selectPen(dc, pen.get());
  Polyline(dc, points, count);
}

UINT PrefixFlags(UINT uiState) {
  return (uiState & UISF_HIDEACCEL) != 0 ? DT_HIDEPREFIX : 0;
}

void Label(HDC dc, const WindowText& text, RECT rect, UINT flags, LONG_PTR style) {
  if (text.length() == 0 || rect.right <= rect.left || rect.bottom <= rect.top) return;
  if ((style & BS_MULTILINE) != 0) {
    flags |= DT_WORDBREAK;
    RECT measured = rect;
    DrawTextW(dc, text.get(), text.length(), &measured, flags | DT_CALCRECT);
    const int height = std::min(measured.bottom - measured.top, rect.bottom - rect.top);
    const LONG_PTR vertical = style & (BS_TOP | BS_BOTTOM);
    if (vertical == BS_BOTTOM) {
      rect.top = rect.bottom - height;
    } else if (vertical != BS_TOP) {
      rect.top += (rect.bottom - rect.top - height) / 2;
    }
  } else {
    flags |= DT_SINGLELINE | DT_END_ELLIPSIS;
    const LONG_PTR vertical = style & (BS_TOP | BS_BOTTOM);
    if (vertical == BS_BOTTOM) flags |= DT_BOTTOM;
    else if (vertical != BS_TOP) flags |= DT_VCENTER;
  }
  DrawTextW(dc, text.get(), text.length(), &rect, flags);
}

void Focus(HDC dc, HWND control, RECT rect, UINT buttonState, UINT uiState) {
  if ((buttonState & BST_FOCUS) == 0 || (uiState & UISF_HIDEFOCUS) != 0 || !IsWindowEnabled(control)) return;
  const int inset = Scale(control, 3);
  InflateRect(&rect, -inset, -inset);
  if (rect.right > rect.left && rect.bottom > rect.top) DrawFocusRect(dc, &rect);
}

void DrawButton(HWND control, HDC dc, const RECT& rect, const ControlState& state,
                LONG_PTR style, UINT buttonState, UINT uiState) {
  const bool enabled = IsWindowEnabled(control) != FALSE;
  const bool pressed = enabled && (buttonState & BST_PUSHED) != 0;
  const bool hot = enabled && state.hovered;
  COLORREF ink = enabled ? kInk : kMuted;
  COLORREF background = kPaper;
  const int pixel = Pixel(control);
  const int radius = Scale(control, 8);

  switch (state.role) {
    case ControlRole::Primary:
    case ControlRole::Destructive:
      background = state.role == ControlRole::Destructive ? kDanger : kAccent;
      if (!enabled) background = kDivider;
      else if (pressed) background = Mix(background, kInk, 76);
      else if (hot) background = state.role == ControlRole::Primary ? kAccentHover : Mix(kDanger, kInk, 88);
      ink = enabled ? kPaper : kMuted;
      RoundedBox(dc, rect, radius, pixel, background, background);
      break;
    case ControlRole::Browse: {
      background = pressed ? kDivider : hot ? kHover : kHeader;
      // The input owns the left corners; the button keeps the destination's right corners.
      RoundedBox(dc, rect, radius, pixel, background, background);
      RECT left = rect;
      left.right = std::min(rect.right, rect.left + radius);
      Fill(dc, left, background);
      left.right = std::min(rect.right, rect.left + pixel);
      Fill(dc, left, kDivider);
      break;
    }
    case ControlRole::Ghost:
      ink = enabled && (hot || pressed) ? kInk : kMuted;
      if (hot || pressed) {
        background = pressed ? kDivider : kHover;
        RoundedBox(dc, rect, radius, pixel, background, background);
      }
      break;
    default:
      break;
  }

  RECT content = rect;
  const int padding = Scale(control, state.role == ControlRole::Browse ? 8 : 12);
  content.left = std::min(content.right, content.left + padding);
  content.right = std::max(content.left, content.right - padding);
  if (pressed) OffsetRect(&content, pixel, pixel);
  const int available = content.right - content.left;
  const int height = content.bottom - content.top;
  if (available > 0 && height > 0) {
    const WindowText text(control);
    const int iconSize = state.shield ? std::min({Scale(control, 16), height, available}) : 0;
    const StockShield shield(iconSize);
    const bool drawShield = state.shield && iconSize > 0 && shield.get();
    const int gap = drawShield && text.length() > 0
                        ? std::min(Scale(control, 8), available - iconSize) : 0;
    const int labelSpace = std::max(0, available - (drawShield ? iconSize + gap : 0));
    RECT measured{0, 0, labelSpace, height};
    const UINT flags = PrefixFlags(uiState);
    if (text.length() > 0 && labelSpace > 0) {
      DrawTextW(dc, text.get(), text.length(), &measured,
                flags | DT_CALCRECT | ((style & BS_MULTILINE) != 0 ? DT_WORDBREAK : DT_SINGLELINE));
    } else {
      measured.right = 0;
    }
    const int labelWidth = std::clamp(measured.right, 0L, static_cast<LONG>(labelSpace));
    const int groupWidth = labelWidth + (drawShield ? iconSize + gap : 0);
    const LONG_PTR alignment = style & BS_CENTER;
    const int left = alignment == BS_LEFT ? content.left
                     : alignment == BS_RIGHT ? content.right - groupWidth
                     : content.left + (available - groupWidth) / 2;
    if (drawShield) {
      const int top = content.top + (height - iconSize) / 2;
      if (enabled) {
        DrawIconEx(dc, left, top, shield.get(), iconSize, iconSize, 0, nullptr, DI_NORMAL);
      } else {
        DrawStateW(dc, nullptr, nullptr, reinterpret_cast<LPARAM>(shield.get()), 0,
                   left, top, iconSize, iconSize, DST_ICON | DSS_DISABLED);
      }
    }
    RECT labelRect = content;
    labelRect.left = left + (drawShield ? iconSize + gap : 0);
    labelRect.right = labelRect.left + labelWidth;
    SetTextColor(dc, ink);
    Label(dc, text, labelRect, flags | DT_CENTER, style);
  }
  SetTextColor(dc, ink);
  SetBkColor(dc, background);
  Focus(dc, control, rect, buttonState, uiState);
}

void DrawChoice(HWND control, HDC dc, const RECT& rect, const ControlState& state,
                LONG_PTR style, UINT buttonState, UINT uiState) {
  const bool enabled = IsWindowEnabled(control) != FALSE;
  const bool pressed = enabled && (buttonState & BST_PUSHED) != 0;
  const bool hot = enabled && state.hovered;
  const LRESULT check = SendMessageW(control, BM_GETCHECK, 0, 0);
  const bool selected = check == BST_CHECKED || check == BST_INDETERMINATE;
  const LONG_PTR type = style & BS_TYPEMASK;
  const bool radio = type == BS_RADIOBUTTON || type == BS_AUTORADIOBUTTON;
  const LONG_PTR extended = GetWindowLongPtrW(control, GWL_EXSTYLE);
  const bool rtl = (extended & WS_EX_LAYOUTRTL) != 0;
  const bool glyphOnRight = ((style & BS_LEFTTEXT) != 0) != rtl;
  const bool scope = state.role == ControlRole::ScopeChoice;
  RECT content = rect;
  if (scope) {
    const COLORREF surface = !enabled ? kHeader : pressed ? Mix(kAccent, kPaper, 12)
                                       : selected ? Mix(kAccent, kPaper, 5) : hot ? kHeader : kPaper;
    const COLORREF outline = selected && enabled ? Mix(kAccent, kPaper, 55) : kDivider;
    RoundedBox(dc, rect, Scale(control, 8), Pixel(control), surface, outline);
    InflateRect(&content, -Scale(control, 16), 0);
  }
  const int size = std::min({Scale(control, 16), static_cast<int>(content.right - content.left),
                             static_cast<int>(content.bottom - content.top)});
  if (size <= 0) return;
  RECT glyph{glyphOnRight ? content.right - size : content.left,
             content.top + (content.bottom - content.top - size) / 2, 0, 0};
  glyph.right = glyph.left + size;
  glyph.bottom = glyph.top + size;
  const int pixel = Pixel(control);
  const COLORREF accent = !enabled ? kMuted : pressed ? kAccentHover : kAccent;
  const COLORREF border = selected ? accent : !enabled ? kDivider : hot ? kMuted : kDivider;
  const COLORREF surface = !enabled ? kHeader : pressed ? Mix(kAccent, kPaper, 16)
                                                       : hot ? Mix(kAccent, kPaper, 8) : kPaper;
  if (radio) {
    Circle(dc, glyph, pixel, surface, border);
    if (selected) {
      const int dot = std::max(1, size / 2);
      RECT center{glyph.left + (size - dot) / 2, glyph.top + (size - dot) / 2, 0, 0};
      center.right = center.left + dot;
      center.bottom = center.top + dot;
      Circle(dc, center, pixel, accent, accent);
    }
  } else {
    RoundedBox(dc, glyph, Scale(control, 3), pixel, selected ? accent : surface, border);
    const int stroke = std::max(1, std::min(Scale(control, 2), size / 3));
    if (check == BST_INDETERMINATE) {
      const POINT dash[] = {{glyph.left + size / 4, glyph.top + size / 2},
                            {glyph.right - size / 4, glyph.top + size / 2}};
      Stroke(dc, dash, 2, stroke, kPaper);
    } else if (selected) {
      const POINT tick[] = {{glyph.left + size * 4 / 16, glyph.top + size * 8 / 16},
                            {glyph.left + size * 7 / 16, glyph.top + size * 11 / 16},
                            {glyph.left + size * 12 / 16, glyph.top + size * 5 / 16}};
      Stroke(dc, tick, 3, stroke, kPaper);
    }
  }

  RECT labelRect = content;
  const int gap = Scale(control, scope ? 12 : 8);
  if (glyphOnRight) labelRect.right = std::max(labelRect.left, glyph.left - gap);
  else labelRect.left = std::min(labelRect.right, glyph.right + gap);
  UINT flags = PrefixFlags(uiState);
  const LONG_PTR alignment = style & (BS_LEFT | BS_RIGHT);
  if (alignment == BS_CENTER) flags |= DT_CENTER;
  else if (alignment == BS_RIGHT || (alignment == 0 && rtl)) flags |= DT_RIGHT;
  if ((extended & (WS_EX_RTLREADING | WS_EX_LAYOUTRTL)) != 0) flags |= DT_RTLREADING;
  const WindowText text(control);
  SetTextColor(dc, enabled ? kInk : kMuted);
  const wchar_t* detail = scope && text.get() ? std::wcschr(text.get(), L'\n') : nullptr;
  if (detail) {
    labelRect.top += Scale(control, 10);
    labelRect.bottom = labelRect.top + Scale(control, 22);
    DrawTextW(dc, text.get(), static_cast<int>(detail - text.get()), &labelRect,
              flags | DT_SINGLELINE | DT_VCENTER | DT_END_ELLIPSIS);
    labelRect.top += Scale(control, 24);
    labelRect.bottom = rect.bottom - Scale(control, 8);
    const Selection selectFont(dc, state.detailFont ? state.detailFont : GetStockObject(DEFAULT_GUI_FONT));
    SetTextColor(dc, kMuted);
    DrawTextW(dc, detail + 1, -1, &labelRect, DT_WORDBREAK | DT_NOPREFIX);
  } else {
    Label(dc, text, labelRect, flags, style);
  }
  SetBkColor(dc, kPaper);
  Focus(dc, control, rect, buttonState, uiState);
}

void DrawProgress(HWND control, HDC dc, const RECT& rect) {
  PBRANGE range{};
  SendMessageW(control, PBM_GETRANGE, FALSE, reinterpret_cast<LPARAM>(&range));
  const std::int64_t low = range.iLow;
  const std::int64_t high = range.iHigh;
  const std::int64_t position = static_cast<int>(SendMessageW(control, PBM_GETPOS, 0, 0));
  const int height = std::min(Scale(control, 8), static_cast<int>(rect.bottom - rect.top));
  RECT track{rect.left, rect.top + (rect.bottom - rect.top - height) / 2, rect.right, 0};
  track.bottom = track.top + height;
  if (height <= 0 || track.right <= track.left) return;
  RoundedBox(dc, track, height / 2, Pixel(control), kLine, kLine);
  if (high <= low) return;
  const std::int64_t offset = std::clamp(position, low, high) - low;
  const int width = static_cast<int>(offset * (track.right - track.left) / (high - low));
  if (width <= 0) return;
  RECT value = track;
  value.right = value.left + width;
  const auto state = SendMessageW(control, PBM_GETSTATE, 0, 0);
  const COLORREF fill = state == PBST_ERROR ? kDanger : IsWindowEnabled(control) ? kAccent : kDivider;
  RoundedBox(dc, value, std::min(height, width) / 2, Pixel(control), fill, fill);
}

void DrawCompletion(HWND control, HDC dc, const RECT& rect) {
  const int size = std::min({Scale(control, 24), static_cast<int>(rect.right - rect.left),
                             static_cast<int>(rect.bottom - rect.top)});
  if (size <= 0) return;
  RECT mark{rect.left + (rect.right - rect.left - size) / 2,
            rect.top + (rect.bottom - rect.top - size) / 2, 0, 0};
  mark.right = mark.left + size;
  mark.bottom = mark.top + size;
  const COLORREF fill = IsWindowEnabled(control) ? kSuccess : kMuted;
  Circle(dc, mark, std::max(1, Scale(control, 2)), kPaper, fill);
  const POINT tick[] = {{mark.left + size * 7 / 24, mark.top + size * 12 / 24},
                        {mark.left + size * 10 / 24, mark.top + size * 15 / 24},
                        {mark.left + size * 17 / 24, mark.top + size * 8 / 24}};
  Stroke(dc, tick, 3, std::max(1, std::min(Scale(control, 2), size / 4)), fill);
}

void Render(HWND control, HDC dc, const RECT& rect, const ControlState& state) {
  Fill(dc, rect, kPaper);
  // This lets transparent controls and rounded corners share the page/footer background.
  DrawThemeParentBackground(control, dc, &rect);
  const auto font = reinterpret_cast<HFONT>(SendMessageW(control, WM_GETFONT, 0, 0));
  const Selection selectFont(dc, font ? font : GetStockObject(DEFAULT_GUI_FONT));
  SetBkMode(dc, TRANSPARENT);
  if (state.role == ControlRole::Progress) {
    DrawProgress(control, dc, rect);
  } else if (state.role == ControlRole::Completion) {
    DrawCompletion(control, dc, rect);
  } else {
    const LONG_PTR style = GetWindowLongPtrW(control, GWL_STYLE);
    const UINT buttonState = static_cast<UINT>(SendMessageW(control, BM_GETSTATE, 0, 0));
    const UINT uiState = static_cast<UINT>(SendMessageW(control, WM_QUERYUISTATE, 0, 0));
    if (state.role == ControlRole::Choice || state.role == ControlRole::ScopeChoice)
      DrawChoice(control, dc, rect, state, style, buttonState, uiState);
    else DrawButton(control, dc, rect, state, style, buttonState, uiState);
  }
}

void Paint(HWND control, HDC target, ControlState state) {
  RECT rect{};
  if (!target || !GetClientRect(control, &rect) || rect.right <= 0 || rect.bottom <= 0) return;
  HDC buffer = CreateCompatibleDC(target);
  const GdiObject<HBITMAP> bitmap(buffer ? CreateCompatibleBitmap(target, rect.right, rect.bottom) : nullptr);
  if (buffer && bitmap) {
    {
      const Selection selectBitmap(buffer, bitmap.get());
      const int saved = SaveDC(buffer);
      if (saved != 0) {
        Render(control, buffer, rect, state);
        RestoreDC(buffer, saved);
        BitBlt(target, 0, 0, rect.right, rect.bottom, buffer, 0, 0, SRCCOPY);
      }
    }
  } else {
    const int saved = SaveDC(target);
    if (saved != 0) {
      Render(control, target, rect, state);
      RestoreDC(target, saved);
    }
  }
  if (buffer) DeleteDC(buffer);
}

LRESULT CALLBACK ControlProc(HWND control, UINT message, WPARAM wParam, LPARAM lParam,
                             UINT_PTR subclassId, DWORD_PTR referenceData);

ControlState* AttachedState(HWND control, DWORD_PTR expected) {
  DWORD_PTR current = 0;
  if (!GetWindowSubclass(control, ControlProc, kControlSubclassId, &current) || current != expected) return nullptr;
  return reinterpret_cast<ControlState*>(current);
}

bool ProgressMutation(UINT message) {
  switch (message) {
    case PBM_SETPOS:
    case PBM_DELTAPOS:
    case PBM_STEPIT:
    case PBM_SETRANGE:
    case PBM_SETRANGE32:
    case PBM_SETSTEP:
    case PBM_SETSTATE:
      return true;
    default:
      return false;
  }
}

void CancelHover(HWND control, ControlState* state) {
  if (state->tracking) {
    TRACKMOUSEEVENT tracking{sizeof(TRACKMOUSEEVENT), TME_CANCEL | TME_LEAVE, control, 0};
    TrackMouseEvent(&tracking);
  }
  state->tracking = false;
  state->hovered = false;
}

LRESULT DefaultAndInvalidate(HWND control, UINT message, WPARAM wParam, LPARAM lParam,
                             DWORD_PTR referenceData) {
  const LRESULT result = DefSubclassProc(control, message, wParam, lParam);
  // Native clicks can synchronously destroy the page, so never reuse the old state here.
  if (AttachedState(control, referenceData)) InvalidateRect(control, nullptr, FALSE);
  return result;
}

// Both notifications use wParam = HWND. Progress has lParam = 0; shield has lParam = BOOL.
void NotifyPage(HWND control, HWND parent, UINT message, LPARAM value) {
  if (parent && GetParent(control) == parent) {
    SendMessageW(parent, message, reinterpret_cast<WPARAM>(control), value);
  }
}

LRESULT CALLBACK ControlProc(HWND control, UINT message, WPARAM wParam, LPARAM lParam,
                             UINT_PTR subclassId, DWORD_PTR referenceData) {
  auto* state = reinterpret_cast<ControlState*>(referenceData);
  if (state->role == ControlRole::Progress && ProgressMutation(message)) {
    const HWND parent = GetParent(control);
    const LRESULT result = DefSubclassProc(control, message, wParam, lParam);
    const auto* current = AttachedState(control, referenceData);
    if (current && current->role == ControlRole::Progress) {
      InvalidateRect(control, nullptr, FALSE);
      NotifyPage(control, parent, kProgressChanged, 0);
    }
    return result;
  }

  switch (message) {
    case WM_NCDESTROY:
      RemoveWindowSubclass(control, ControlProc, subclassId);
      delete state;
      return DefSubclassProc(control, message, wParam, lParam);
    case WM_PAINT: {
      const ControlState snapshot = *state;
      PAINTSTRUCT paint{};
      HDC dc = BeginPaint(control, &paint);
      Paint(control, dc, snapshot);
      EndPaint(control, &paint);
      return 0;
    }
    case WM_PRINTCLIENT:
      if ((lParam & PRF_CHECKVISIBLE) == 0 || IsWindowVisible(control)) {
        Paint(control, reinterpret_cast<HDC>(wParam), *state);
      }
      return 0;
    case WM_ERASEBKGND:
      // The buffered paint covers the entire client, including transparent corners.
      return TRUE;
    case BCM_SETSHIELD: {
      const bool changed = state->shield != (lParam != FALSE);
      state->shield = lParam != FALSE;
      const HWND parent = GetParent(control);
      const LRESULT result = DefSubclassProc(control, message, wParam, lParam);
      const auto* current = AttachedState(control, referenceData);
      if (current) {
        InvalidateRect(control, nullptr, FALSE);
        if (changed) NotifyPage(control, parent, kShieldChanged, current->shield ? TRUE : FALSE);
      }
      return result;
    }
    case WM_MOUSEMOVE:
      if (Interactive(state->role)) {
        RECT rect{};
        GetClientRect(control, &rect);
        const POINT point{GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam)};
        const bool hovered = IsWindowEnabled(control) && PtInRect(&rect, point);
        if (hovered != state->hovered) {
          state->hovered = hovered;
          InvalidateRect(control, nullptr, FALSE);
        }
        if (hovered && !state->tracking) {
          TRACKMOUSEEVENT tracking{sizeof(TRACKMOUSEEVENT), TME_LEAVE, control, 0};
          state->tracking = TrackMouseEvent(&tracking) != FALSE;
        }
      }
      return DefaultAndInvalidate(control, message, wParam, lParam, referenceData);
    case WM_MOUSELEAVE:
      state->tracking = false;
      state->hovered = false;
      return DefaultAndInvalidate(control, message, wParam, lParam, referenceData);
    case WM_ENABLE:
      if (wParam == FALSE) CancelHover(control, state);
      return DefaultAndInvalidate(control, message, wParam, lParam, referenceData);
    case WM_CANCELMODE:
      CancelHover(control, state);
      return DefaultAndInvalidate(control, message, wParam, lParam, referenceData);
    case WM_UPDATEUISTATE:
    case WM_CHANGEUISTATE:
    case WM_SETFOCUS:
    case WM_KILLFOCUS:
    case WM_SETFONT:
    case WM_SETTEXT:
    case WM_STYLECHANGED:
    case WM_THEMECHANGED:
    case WM_SYSCOLORCHANGE:
    case WM_SIZE:
    case kDpiChanged:
    case kDpiChangedAfterParent:
    case BM_SETCHECK:
    case BM_SETSTATE:
    case BM_SETSTYLE:
    case BM_CLICK:
    case WM_LBUTTONDOWN:
    case WM_LBUTTONUP:
    case WM_LBUTTONDBLCLK:
    case WM_KEYDOWN:
    case WM_KEYUP:
    case WM_SYSKEYDOWN:
    case WM_SYSKEYUP:
    case WM_CHAR:
    case WM_SYSCHAR:
    case WM_CAPTURECHANGED:
      return DefaultAndInvalidate(control, message, wParam, lParam, referenceData);
    default:
      return DefSubclassProc(control, message, wParam, lParam);
  }
}
}  // namespace

int Scale(HWND control, int value) {
  using GetDpiForWindowFn = UINT(WINAPI*)(HWND);
  static const auto getDpiForWindow = []() -> GetDpiForWindowFn {
    const HMODULE user32 = GetModuleHandleW(L"user32.dll");
    return user32 ? reinterpret_cast<GetDpiForWindowFn>(GetProcAddress(user32, "GetDpiForWindow")) : nullptr;
  }();
  const UINT reported = control && getDpiForWindow ? getDpiForWindow(control) : 0;
  const int dpi = reported != 0 ? static_cast<int>(reported) : 96;
  return MulDiv(value, dpi, 96);
}

void StyleControl(HWND control, ControlRole role, HFONT detailFont) {
  if (!control || !IsWindow(control)) return;
  DWORD_PTR referenceData = 0;
  if (GetWindowSubclass(control, ControlProc, kControlSubclassId, &referenceData)) {
    auto* state = reinterpret_cast<ControlState*>(referenceData);
    state->role = role;
    state->detailFont = detailFont;
    if (!Interactive(role)) CancelHover(control, state);
    InvalidateRect(control, nullptr, FALSE);
    return;
  }
  auto* state = new (std::nothrow) ControlState{role, detailFont};
  if (!state) return;
  if (!SetWindowSubclass(control, ControlProc, kControlSubclassId, reinterpret_cast<DWORD_PTR>(state))) {
    delete state;
    return;
  }
  InvalidateRect(control, nullptr, FALSE);
}
}  // namespace pidesk
