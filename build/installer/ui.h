#pragma once

#include <windows.h>

namespace pidesk {
inline constexpr COLORREF kPaper = RGB(255, 255, 255);
inline constexpr COLORREF kInk = RGB(37, 37, 42);
inline constexpr COLORREF kMuted = RGB(105, 105, 112);
inline constexpr COLORREF kAccent = RGB(169, 79, 70);
inline constexpr COLORREF kAccentHover = RGB(153, 74, 65);
inline constexpr COLORREF kHeader = RGB(248, 247, 246);
inline constexpr COLORREF kDivider = RGB(229, 223, 219);
inline constexpr COLORREF kLine = RGB(238, 234, 232);
inline constexpr COLORREF kHover = RGB(237, 233, 230);
inline constexpr COLORREF kDanger = RGB(196, 43, 28);
inline constexpr COLORREF kSuccess = RGB(15, 123, 108);
inline constexpr UINT kProgressChanged = WM_APP + 0x341;
inline constexpr UINT kShieldChanged = WM_APP + 0x342;
inline constexpr UINT kInstallFailed = WM_APP + 0x343;

enum class ControlRole { Primary, Destructive, Ghost, Browse, Choice, ScopeChoice, Progress, Completion };

/** Retain native control behavior while drawing the installer palette and focus cues. */
void StyleControl(HWND control, ControlRole role, HFONT detailFont = nullptr);
/** Convert design pixels to the control's current Windows DPI. */
int Scale(HWND control, int value);
}  // namespace pidesk
