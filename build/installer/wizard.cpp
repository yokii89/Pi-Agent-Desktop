#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <commctrl.h>
#include <uxtheme.h>
#include <algorithm>
#include <iterator>
#include <new>
#include <string>
#include <vector>
#include "ui.h"

namespace {
using pidesk::ControlRole;
using pidesk::Scale;
constexpr UINT_PTR kWizardSubclass = 0x50495749;
constexpr UINT_PTR kPageSubclass = 0x50495041;
constexpr int kVersionId = 0x7f01;
constexpr int kDetailsId = 0x7f02;
constexpr int kHeadingId = 0x7f03;
constexpr int kPercentId = 0x7f04;
constexpr int kAdminId = 0x7f05;
constexpr int kCompletionId = 0x7f06;

enum Text : size_t {
  Font, Caption, Scope, CurrentUser, AllUsers, Admin, Directory, Browse,
  Next, Back, Cancel, Install, Uninstall, Finish, Installing, Uninstalling,
  Details, HideDetails, TextCount
};
enum class PageKind { Welcome, Scope, Directory, Progress, Finish };

struct WizardState {
  HWND window = nullptr;
  HWND page = nullptr;
  HHOOK hook = nullptr;
  HFONT body = nullptr;
  HFONT small = nullptr;
  HFONT title = nullptr;
  HFONT mono = nullptr;
  HBRUSH paper = CreateSolidBrush(pidesk::kPaper);
  HBRUSH header = CreateSolidBrush(pidesk::kHeader);
  std::wstring version;
  std::vector<std::wstring> text;
  bool uninstall = false;
  bool layout = false;
  bool shield = false;
  ~WizardState() {
    if (hook) UnhookWindowsHookEx(hook);
    for (auto font : {body, small, title, mono}) if (font) DeleteObject(font);
    DeleteObject(paper);
    DeleteObject(header);
  }
};
struct PageState {
  WizardState* wizard;
  PageKind kind;
  bool details = false;
  bool settled = false;
};
thread_local WizardState* currentWizard = nullptr;

const wchar_t* Label(const WizardState* state, Text key) {
  return state->text[static_cast<size_t>(key)].c_str();
}

void Move(HWND window, HWND scaleFrom, int x, int y, int width, int height) {
  if (window) SetWindowPos(window, nullptr, Scale(scaleFrom, x), Scale(scaleFrom, y),
                           Scale(scaleFrom, width), Scale(scaleFrom, height), SWP_NOZORDER | SWP_NOACTIVATE);
}
void SetFont(HWND window, HFONT font) {
  if (window) SendMessageW(window, WM_SETFONT, reinterpret_cast<WPARAM>(font), FALSE);
}
void Hide(HWND parent, int id) { ShowWindow(GetDlgItem(parent, id), SW_HIDE); }

HWND EnsureControl(HWND parent, int id, const wchar_t* type, DWORD style, const wchar_t* text = L"") {
  HWND control = GetDlgItem(parent, id);
  if (!control) control = CreateWindowExW(0, type, text, WS_CHILD | WS_VISIBLE | style, 0, 0, 0, 0,
                                          parent, reinterpret_cast<HMENU>(static_cast<INT_PTR>(id)),
                                          GetModuleHandleW(nullptr), nullptr);
  return control;
}

void CreateFonts(WizardState* state) {
  const auto make = [state](int pixels, int weight, const wchar_t* face) {
    return CreateFontW(-Scale(state->window, pixels), 0, 0, 0, weight, FALSE, FALSE, FALSE,
                        DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS,
                        CLEARTYPE_QUALITY, DEFAULT_PITCH, face);
  };
  for (auto font : {state->body, state->small, state->title, state->mono}) if (font) DeleteObject(font);
  state->body = make(14, FW_NORMAL, Label(state, Font));
  state->small = make(12, FW_NORMAL, Label(state, Font));
  state->title = make(24, FW_SEMIBOLD, Label(state, Font));
  state->mono = make(12, FW_NORMAL, L"Cascadia Code");
}

LRESULT CALLBACK PageProc(HWND, UINT, WPARAM, LPARAM, UINT_PTR, DWORD_PTR);
PageState* PageData(HWND page) {
  DWORD_PTR value = 0;
  return page && GetWindowSubclass(page, PageProc, kPageSubclass, &value)
         ? reinterpret_cast<PageState*>(value) : nullptr;
}

int LogicalWidth(const WizardState* state) {
  RECT client{};
  GetClientRect(state->window, &client);
  return MulDiv(client.right, 96, static_cast<int>(Scale(state->window, 96)));
}
int LogicalBodyHeight(const WizardState* state) {
  RECT client{};
  GetClientRect(state->window, &client);
  return MulDiv(client.bottom, 96, static_cast<int>(Scale(state->window, 96))) - 64;
}

void LayoutFooter(WizardState* state, PageState* page) {
  const int width = LogicalWidth(state);
  const int top = LogicalBodyHeight(state) + 13;
  const bool progress = page->kind == PageKind::Progress;
  const bool finish = page->kind == PageKind::Finish;
  const bool back = page->kind == PageKind::Scope || page->kind == PageKind::Directory;
  HWND next = GetDlgItem(state->window, 1);
  HWND cancel = GetDlgItem(state->window, 2);
  HWND previous = GetDlgItem(state->window, 3);
  SetFont(next, state->body);
  SetFont(cancel, state->body);
  SetFont(previous, state->body);
  pidesk::StyleControl(next, state->uninstall && page->kind == PageKind::Welcome
                            ? ControlRole::Destructive : ControlRole::Primary);
  pidesk::StyleControl(cancel, ControlRole::Ghost);
  pidesk::StyleControl(previous, ControlRole::Ghost);
  // NSIS still owns enabled state, default action, UAC elevation and page transitions.
  if (!progress) {
    SetWindowTextW(next, Label(state, finish ? Finish : state->uninstall ? Uninstall
                                         : page->kind == PageKind::Directory ? Install : Next));
  }
  SetWindowTextW(cancel, Label(state, Cancel));
  SetWindowTextW(previous, Label(state, Back));
  Move(next, state->window, width - 128, top, 96, 36);
  Move(cancel, state->window, width - 212, top, 76, 36);
  SetWindowLongPtrW(previous, GWL_STYLE, (GetWindowLongPtrW(previous, GWL_STYLE) & ~BS_CENTER) | BS_LEFT);
  Move(previous, state->window, 20, top, 96, 36);
  ShowWindow(next, progress && (!page->settled || !IsWindowEnabled(next)) ? SW_HIDE : SW_SHOWNA);
  ShowWindow(cancel, finish || (progress && (!page->settled || !IsWindowEnabled(cancel))) ? SW_HIDE : SW_SHOWNA);
  ShowWindow(previous, back ? SW_SHOWNA : SW_HIDE);
  HWND version = EnsureControl(state->window, kVersionId, L"Static", SS_CENTERIMAGE, state->version.c_str());
  SetFont(version, state->small);
  Move(version, state->window, 32, top, 170, 36);
  ShowWindow(version, !back && !progress ? SW_SHOWNA : SW_HIDE);
  HWND details = EnsureControl(state->window, kDetailsId, L"Button", BS_PUSHBUTTON | BS_LEFT | WS_TABSTOP);
  SetFont(details, state->small);
  pidesk::StyleControl(details, ControlRole::Ghost);
  SetWindowTextW(details, Label(state, page->details ? HideDetails : Details));
  Move(details, state->window, 20, top, 144, 36);
  ShowWindow(details, progress ? SW_SHOWNA : SW_HIDE);
  SendMessageW(next, BCM_SETSHIELD, 0, page->kind == PageKind::Scope && state->shield);
  InvalidateRect(state->window, nullptr, TRUE);
}

int TextHeight(HWND window, HFONT font, const wchar_t* text, int width) {
  HDC dc = GetDC(window);
  HGDIOBJ old = SelectObject(dc, font);
  RECT rect{0, 0, Scale(window, width), 0};
  DrawTextW(dc, text, -1, &rect, DT_CALCRECT | DT_WORDBREAK | DT_NOPREFIX);
  SelectObject(dc, old);
  ReleaseDC(window, dc);
  return std::max(24, MulDiv(rect.bottom, 96, Scale(window, 96)));
}

void UpdatePercentage(HWND page) {
  HWND progress = GetDlgItem(page, 1004);
  PBRANGE range{};
  SendMessageW(progress, PBM_GETRANGE, FALSE, reinterpret_cast<LPARAM>(&range));
  const auto position = static_cast<int>(SendMessageW(progress, PBM_GETPOS, 0, 0));
  const auto total = static_cast<long long>(range.iHigh) - range.iLow;
  const int percent = total > 0 ? static_cast<int>(std::clamp(
    (static_cast<long long>(position) - range.iLow) * 100 / total, 0LL, 100LL)) : 0;
  wchar_t text[16]{};
  swprintf_s(text, L"%d%%", percent);
  SetWindowTextW(GetDlgItem(page, kPercentId), text);
}

void LayoutPage(HWND page, PageState* data) {
  auto* state = data->wizard;
  if (state->layout || !IsWindow(page)) return;
  state->layout = true;
  state->page = page;
  const int width = LogicalWidth(state);
  const int height = LogicalBodyHeight(state);
  const int contentWidth = width - 64;
  for (const int id : {1028, 1256, 1034, 1035, 1036, 1037, 1038, 1039, 1045, 1046}) Hide(state->window, id);
  Move(page, state->window, 0, 0, width, height);
  for (HWND control = GetWindow(page, GW_CHILD); control; control = GetWindow(control, GW_HWNDNEXT))
    SetFont(control, state->body);

  if (data->kind == PageKind::Welcome || data->kind == PageKind::Finish) {
    const bool finish = data->kind == PageKind::Finish;
    HWND heading = GetDlgItem(page, finish ? 1201 : 1200);
    HWND description = GetDlgItem(page, finish ? 1202 : 1201);
    wchar_t text[1024]{};
    GetWindowTextW(description, text, static_cast<int>(std::size(text)));
    const int descriptionHeight = finish && !state->uninstall ? 0 : TextHeight(page, state->body, text, contentWidth);
    HWND choice = finish ? GetDlgItem(page, 1203) : nullptr;
    const int groupHeight = 32 + (descriptionHeight ? 8 + descriptionHeight : 0) + (choice ? 46 : 0);
    const int top = (height - groupHeight) / 2;
    Move(heading, page, finish ? 64 : 32, top, contentWidth - (finish ? 32 : 0), 34);
    SetFont(heading, state->title);
    Move(description, page, 32, top + 40, contentWidth, descriptionHeight);
    ShowWindow(description, descriptionHeight ? SW_SHOWNA : SW_HIDE);
    if (finish) {
      Hide(page, 1200);
      HWND mark = EnsureControl(page, kCompletionId, L"Static", 0);
      Move(mark, page, 32, top + 4, 24, 24);
      pidesk::StyleControl(mark, ControlRole::Completion);
      if (choice) {
        Move(choice, page, 32, top + 56, contentWidth, 24);
        pidesk::StyleControl(choice, ControlRole::Choice);
      }
    }
  } else if (data->kind == PageKind::Scope) {
    HWND heading = GetDlgItem(page, 1200);
    SetWindowTextW(heading, Label(state, Scope));
    SetFont(heading, state->title);
    Move(heading, page, 32, 32, contentWidth, 34);
    HWND all = GetDlgItem(page, 1201);
    HWND user = GetDlgItem(page, 1202);
    SetWindowTextW(user, Label(state, CurrentUser));
    SetWindowTextW(all, Label(state, AllUsers));
    Move(user, page, 32, 88, contentWidth, 40);
    Move(all, page, 32, 128, 120, 40);
    pidesk::StyleControl(user, ControlRole::Choice);
    pidesk::StyleControl(all, ControlRole::Choice);
    Hide(page, 1203);
    HWND note = EnsureControl(page, kAdminId, L"Static", SS_CENTERIMAGE | SS_NOTIFY, Label(state, Admin));
    SetFont(note, state->small);
    Move(note, page, 156, 128, contentWidth - 124, 40);
  } else if (data->kind == PageKind::Directory) {
    HWND heading = GetDlgItem(page, 1006);
    SetWindowTextW(heading, Label(state, Directory));
    SetFont(heading, state->title);
    Move(heading, page, 32, 32, contentWidth, 34);
    Hide(page, 1020);
    HWND path = GetDlgItem(page, 1019);
    SetWindowTheme(path, L"", L"");
    SetWindowLongPtrW(path, GWL_EXSTYLE, GetWindowLongPtrW(path, GWL_EXSTYLE) & ~WS_EX_CLIENTEDGE);
    SetWindowLongPtrW(path, GWL_STYLE, GetWindowLongPtrW(path, GWL_STYLE) & ~WS_BORDER);
    SetWindowPos(path, nullptr, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED);
    SetFont(path, state->mono);
    Move(path, page, 40, 98, contentWidth - 108, 20);
    HWND browse = GetDlgItem(page, 1001);
    SetWindowTextW(browse, Label(state, Browse));
    SetFont(browse, state->small);
    Move(browse, page, width - 124, 89, 91, 36);
    pidesk::StyleControl(browse, ControlRole::Browse);
    Move(GetDlgItem(page, 1023), page, 32, 140, contentWidth / 2, 24);
    Move(GetDlgItem(page, 1024), page, 32 + contentWidth / 2, 140, contentWidth / 2, 24);
    SetFont(GetDlgItem(page, 1023), state->small);
    SetFont(GetDlgItem(page, 1024), state->small);
  } else if (data->kind == PageKind::Progress) {
    HWND heading = EnsureControl(page, kHeadingId, L"Static", 0, Label(state, state->uninstall ? Uninstalling : Installing));
    SetFont(heading, state->title);
    Move(heading, page, 32, 32, contentWidth, 34);
    Move(GetDlgItem(page, 1006), page, 32, 98, contentWidth - 56, 24);
    SetFont(GetDlgItem(page, 1006), state->small);
    HWND percent = EnsureControl(page, kPercentId, L"Static", SS_RIGHT);
    SetFont(percent, state->small);
    Move(percent, page, width - 80, 98, 48, 24);
    Move(GetDlgItem(page, 1004), page, 32, 128, contentWidth, 8);
    pidesk::StyleControl(GetDlgItem(page, 1004), ControlRole::Progress);
    Hide(page, 1027);
    HWND log = GetDlgItem(page, 1016);
    Move(log, page, 32, 152, contentWidth, 112);
    SetFont(log, state->mono);
    ListView_SetBkColor(log, pidesk::kHeader);
    ListView_SetTextBkColor(log, pidesk::kHeader);
    ListView_SetTextColor(log, pidesk::kMuted);
    ShowWindow(log, data->details ? SW_SHOWNA : SW_HIDE);
    UpdatePercentage(page);
  }
  LayoutFooter(state, data);
  state->layout = false;
  RedrawWindow(page, nullptr, nullptr, RDW_INVALIDATE | RDW_ERASE | RDW_ALLCHILDREN);
}

void ToggleDetails(WizardState* state) {
  auto* data = PageData(state->page);
  if (!data || data->kind != PageKind::Progress) return;
  data->details = !data->details;
  ShowWindow(GetDlgItem(state->page, 1016), data->details ? SW_SHOWNA : SW_HIDE);
  SetWindowTextW(GetDlgItem(state->window, kDetailsId), Label(state, data->details ? HideDetails : Details));
}

LRESULT ControlColor(WizardState* state, HDC dc, HWND control, bool footer) {
  const int id = GetDlgCtrlID(control);
  const auto* page = PageData(GetParent(control));
  const bool heading = id == kHeadingId || (page &&
    ((id == 1200 && page->kind != PageKind::Finish) ||
     (id == 1201 && page->kind == PageKind::Finish) ||
     (id == 1006 && page->kind == PageKind::Directory)));
  SetBkColor(dc, footer ? pidesk::kHeader : pidesk::kPaper);
  SetTextColor(dc, heading || id == 1019 ? pidesk::kInk : pidesk::kMuted);
  return reinterpret_cast<LRESULT>(footer ? state->header : state->paper);
}

void DrawDestination(HWND page, HDC dc) {
  RECT client{};
  GetClientRect(page, &client);
  const bool focus = GetFocus() == GetDlgItem(page, 1019);
  HPEN pen = CreatePen(PS_SOLID, Scale(page, focus ? 2 : 1), focus ? pidesk::kAccent : pidesk::kDivider);
  HGDIOBJ oldPen = SelectObject(dc, pen);
  HGDIOBJ oldBrush = SelectObject(dc, GetStockObject(WHITE_BRUSH));
  RoundRect(dc, Scale(page, 32), Scale(page, 88), client.right - Scale(page, 32), Scale(page, 126),
            Scale(page, 16), Scale(page, 16));
  SelectObject(dc, oldPen);
  SelectObject(dc, oldBrush);
  DeleteObject(pen);
}

LRESULT CALLBACK PageProc(HWND page, UINT message, WPARAM wParam, LPARAM lParam, UINT_PTR id, DWORD_PTR reference) {
  auto* data = reinterpret_cast<PageState*>(reference);
  auto* state = data->wizard;
  switch (message) {
    case WM_CTLCOLORSTATIC:
    case WM_CTLCOLORBTN:
    case WM_CTLCOLOREDIT:
      return ControlColor(state, reinterpret_cast<HDC>(wParam), reinterpret_cast<HWND>(lParam), false);
    case WM_ERASEBKGND: {
      RECT rect{};
      GetClientRect(page, &rect);
      FillRect(reinterpret_cast<HDC>(wParam), &rect, state->paper);
      if (data->kind == PageKind::Directory) DrawDestination(page, reinterpret_cast<HDC>(wParam));
      return TRUE;
    }
    case WM_COMMAND:
      if ((LOWORD(wParam) == 1019) && (HIWORD(wParam) == EN_SETFOCUS || HIWORD(wParam) == EN_KILLFOCUS))
        InvalidateRect(page, nullptr, TRUE);
      if (LOWORD(wParam) == kAdminId) {
        SendMessageW(GetDlgItem(page, 1201), BM_CLICK, 0, 0);
        return TRUE;
      }
      if (LOWORD(wParam) == 1027 && HIWORD(wParam) == BN_CLICKED) {
        ToggleDetails(state);
        return TRUE;
      }
      break;
    case pidesk::kProgressChanged:
      UpdatePercentage(page);
      return 0;
    case WM_NCDESTROY:
      if (state->page == page) state->page = nullptr;
      RemoveWindowSubclass(page, PageProc, id);
      delete data;
      break;
    default:
      break;
  }
  return DefSubclassProc(page, message, wParam, lParam);
}

void AttachPage(WizardState* state, HWND page) {
  auto* data = PageData(page);
  if (!data) {
    PageKind kind = PageKind::Welcome;
    if (GetDlgItem(page, 1019)) kind = PageKind::Directory;
    else if (GetDlgItem(page, 1004)) kind = PageKind::Progress;
    else if (HWND first = GetDlgItem(page, 1200)) {
      if ((GetWindowLongPtrW(first, GWL_STYLE) & SS_TYPEMASK) == SS_BITMAP) kind = PageKind::Finish;
      else if (HWND radio = GetDlgItem(page, 1201)) {
        wchar_t name[32]{};
        GetClassNameW(radio, name, static_cast<int>(std::size(name)));
        if (lstrcmpiW(name, L"Button") == 0) kind = PageKind::Scope;
      }
    }
    data = new (std::nothrow) PageState{state, kind};
    if (!data) return;
    if (!SetWindowSubclass(page, PageProc, kPageSubclass, reinterpret_cast<DWORD_PTR>(data))) {
      delete data;
      return;
    }
  }
  LayoutPage(page, data);
}

LRESULT CALLBACK PageHook(int code, WPARAM wParam, LPARAM lParam) {
  if (code >= 0 && currentWizard && !currentWizard->layout) {
    const auto* message = reinterpret_cast<CWPRETSTRUCT*>(lParam);
    auto* state = currentWizard;
    if (message->message == WM_WINDOWPOSCHANGED && GetParent(message->hwnd) == state->window &&
        (GetWindowLongPtrW(message->hwnd, GWL_STYLE) & WS_CHILD) &&
        (reinterpret_cast<WINDOWPOS*>(message->lParam)->flags & SWP_SHOWWINDOW)) {
      wchar_t name[32]{};
      GetClassNameW(message->hwnd, name, static_cast<int>(std::size(name)));
      if (lstrcmpW(name, L"#32770") == 0) AttachPage(state, message->hwnd);
    } else if (message->hwnd == GetDlgItem(state->window, 1) ||
               message->hwnd == GetDlgItem(state->window, 2)) {
      if (message->message == BCM_SETSHIELD && message->hwnd == GetDlgItem(state->window, 1))
        state->shield = message->lParam != 0;
      if (message->message == WM_ENABLE && message->wParam) {
        auto* data = PageData(state->page);
        if (data && data->kind == PageKind::Progress) {
          // An aborted install must retain NSIS's enabled exit/retry actions.
          data->settled = true;
          LayoutFooter(state, data);
        }
      }
    }
  }
  return CallNextHookEx(nullptr, code, wParam, lParam);
}

void ResizeWizard(WizardState* state) {
  RECT rect{};
  GetWindowRect(state->window, &rect);
  const int width = Scale(state->window, 560);
  const int height = Scale(state->window, 400);
  SetWindowPos(state->window, nullptr, rect.left + (rect.right - rect.left - width) / 2,
                rect.top + (rect.bottom - rect.top - height) / 2, width, height,
                SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
  HRGN region = CreateRoundRectRgn(0, 0, width + 1, height + 1, Scale(state->window, 24), Scale(state->window, 24));
  if (!SetWindowRgn(state->window, region, TRUE)) DeleteObject(region);
}

LRESULT CALLBACK WizardProc(HWND window, UINT message, WPARAM wParam, LPARAM lParam, UINT_PTR id, DWORD_PTR reference) {
  auto* state = reinterpret_cast<WizardState*>(reference);
  switch (message) {
    case WM_SETTEXT:
      return DefSubclassProc(window, message, wParam, reinterpret_cast<LPARAM>(Label(state, Caption)));
    case WM_ERASEBKGND: {
      RECT rect{};
      GetClientRect(window, &rect);
      HDC dc = reinterpret_cast<HDC>(wParam);
      FillRect(dc, &rect, state->paper);
      rect.top = rect.bottom - Scale(window, 64);
      FillRect(dc, &rect, state->header);
      RECT line = rect;
      line.bottom = line.top + std::max(1, Scale(window, 1));
      HBRUSH brush = CreateSolidBrush(pidesk::kLine);
      FillRect(dc, &line, brush);
      DeleteObject(brush);
      return TRUE;
    }
    case WM_CTLCOLORSTATIC:
    case WM_CTLCOLORBTN:
      return ControlColor(state, reinterpret_cast<HDC>(wParam), reinterpret_cast<HWND>(lParam), true);
    case WM_COMMAND:
      if (LOWORD(wParam) == kDetailsId && HIWORD(wParam) == BN_CLICKED) {
        ToggleDetails(state);
        return TRUE;
      }
      break;
    case WM_DPICHANGED: {
      const LRESULT result = DefSubclassProc(window, message, wParam, lParam);
      CreateFonts(state);
      ResizeWizard(state);
      if (auto* data = PageData(state->page)) LayoutPage(state->page, data);
      return result;
    }
    case WM_NCDESTROY:
      currentWizard = nullptr;
      RemoveWindowSubclass(window, WizardProc, id);
      delete state;
      break;
    default:
      break;
  }
  return DefSubclassProc(window, message, wParam, lParam);
}
}  // namespace

// All copy comes from the NSIS language table, separated by newlines in enum Text order.
extern "C" __declspec(dllexport) BOOL WINAPI PiDeskWizardAttach(HWND window, BOOL uninstall,
                                                               const wchar_t* version, const wchar_t* strings) {
  if (!IsWindow(window) || currentWizard || !version || !strings ||
      GetWindowThreadProcessId(window, nullptr) != GetCurrentThreadId()) return FALSE;
  auto* state = new (std::nothrow) WizardState();
  if (!state) return FALSE;
  state->window = window;
  state->uninstall = uninstall != FALSE;
  state->version = version;
  std::wstring copy(strings);
  size_t begin = 0;
  while (true) {
    const size_t end = copy.find(L'\n', begin);
    state->text.push_back(copy.substr(begin, end == std::wstring::npos ? end : end - begin));
    if (end == std::wstring::npos) break;
    begin = end + 1;
  }
  if (state->text.size() != TextCount) { delete state; return FALSE; }
  if (!SetWindowSubclass(window, WizardProc, kWizardSubclass, reinterpret_cast<DWORD_PTR>(state))) {
    delete state;
    return FALSE;
  }
  // The titlebar entry pins this same DLL before any page/control callbacks are installed.
  currentWizard = state;
  state->hook = SetWindowsHookExW(WH_CALLWNDPROCRET, PageHook, nullptr, GetCurrentThreadId());
  if (!state->hook) {
    currentWizard = nullptr;
    RemoveWindowSubclass(window, WizardProc, kWizardSubclass);
    delete state;
    return FALSE;
  }
  CreateFonts(state);
  ResizeWizard(state);
  SetWindowTextW(window, Label(state, Caption));
  return TRUE;
}
