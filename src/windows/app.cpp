#include "photoshop.hpp"
#include "windowPlacement.hpp"
#include "mcp.hpp"
#include <tlhelp32.h>
#include <WebView2.h>
#include "web-uuid.h"

template <class I, class Method = decltype(&I::Invoke)> struct Handler;
template <class I, class... Args> struct Handler<I, HRESULT (STDMETHODCALLTYPE I::*)(Args...)> : I {
  LONG refs = 1;
  function<HRESULT(Args...)> fn;
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID iid, void **p) override {
    *p = nullptr;
    if (iid != IID_IUnknown && iid != __uuidof(I))
      return E_NOINTERFACE;
    *p = this;
    AddRef();
    return S_OK;
  }
  ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&refs); }
  ULONG STDMETHODCALLTYPE Release() override {
    auto n = InterlockedDecrement(&refs);
    if (!n)
      delete this;
    return n;
  }
  HRESULT STDMETHODCALLTYPE Invoke(Args... args) override {
    try {
      return fn(args...);
    } catch (...) {
      return E_FAIL;
    }
  }
};
template <class I, class F> ComPtr<I> callback(F f) {
  auto h = new Handler<I>();
  h->fn = f;
  ComPtr<I> p;
  p.Attach(h);
  return p;
}
const wchar_t *title = L"AI 发牌手 · 1.0.0";
ComPtr<ICoreWebView2Environment> env;
struct View {
  HWND h = nullptr;
  bool dialogExpanded = false;
  ComPtr<ICoreWebView2Controller> controller;
  ComPtr<ICoreWebView2> web;
  void fit() {
    if (!controller)
      return;
    RECT r{};
    if (!GetClientRect(h, &r))
      return;
    // A controller created on a hidden HWND starts invisible. Showing the
    // parent alone doesn't resume composition, even when the DOM is ready.
    const BOOL show = IsWindowVisible(h) && !IsIconic(h) && r.right > 0 && r.bottom > 0;
    if (show) {
      controller->put_Bounds(r);
      controller->NotifyParentWindowPositionChanged();
    }
    controller->put_IsVisible(show);
  }
  void send(const J &j) {
    if (web)
      web->PostWebMessageAsJson(wide(j.dump(-1, ' ', false, J::error_handler_t::replace)).c_str());
  }
} mainView, panel;
HWND bubble;
placement::Window bubblePosition(true), panelPosition(false);
bool movingPanel = false, applyingBounds = false, panelPending = false;
constexpr UINT_PTR savePanelTimer = 45, screenTimer = 46;

void restorePanel() {
  if (!panel.h || IsIconic(panel.h) || IsZoomed(panel.h) || movingPanel) return;
  auto p=panelPosition.resolve(mainView.h);
  applyingBounds=true;
  SetWindowPos(panel.h,nullptr,p.pos.x,p.pos.y,p.width,p.height,SWP_NOACTIVATE|SWP_NOZORDER);
  applyingBounds=false;
}
void savePanel() {
  if (!panel.h || !panelPending) return;
  KillTimer(panel.h,savePanelTimer);
  panelPending=false;
  if (!panel.dialogExpanded) panelPosition.remember(panel.h);
}
// Use a separate alpha icon. The launch icon has a square background and
// a beta badge that become illegible when clipped to a small circle.
bool paintBubble(UINT dpi, POINT pos) {
  int n = MulDiv(40, dpi, 96);
  auto icon = (HICON)LoadImageW(GetModuleHandleW(nullptr), MAKEINTRESOURCEW(2),
                               IMAGE_ICON, n, n, LR_DEFAULTCOLOR);
  if (!icon)
    return false;
  HDC dc = CreateCompatibleDC(nullptr);
  BITMAPINFO info{};
  info.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
  info.bmiHeader.biWidth = n;
  info.bmiHeader.biHeight = -n;
  info.bmiHeader.biPlanes = 1;
  info.bmiHeader.biBitCount = 32;
  void *pixels = nullptr;
  HBITMAP image = dc ? CreateDIBSection(dc, &info, DIB_RGB_COLORS, &pixels, nullptr, 0) : nullptr;
  bool ok = false;
  if (image) {
    ZeroMemory(pixels, n * n * 4);
    auto old = SelectObject(dc, image);
    SIZE size{n, n};
    POINT src{};
    BLENDFUNCTION blend{AC_SRC_OVER, 0, 255, AC_SRC_ALPHA};
    ok = DrawIconEx(dc, 0, 0, icon, n, n, 0, nullptr, DI_NORMAL) &&
         UpdateLayeredWindow(bubble, nullptr, &pos, &size, dc, &src, 0, &blend, ULW_ALPHA);
    SelectObject(dc, old);
    DeleteObject(image);
  }
  if (dc)
    DeleteDC(dc);
  DestroyIcon(icon);
  return ok;
}
bool positionBubble(HWND anchor) {
  const auto p=bubblePosition.resolve(anchor);
  return bubble && paintBubble(p.dpi,p.pos);
}
bool detached = false, pinned = true;
void broadcast(J e) {
  for (auto v : {&mainView, &panel})
    v->send({{"event", e}});
}
int controlId = 0;
J control = nullptr;
bool busy = false, seenPS = false, quitWithPS = false, rail = false, collapsed = false;
bool photoshopRunning() {
  mcp::FileHandle snapshot{CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)};
  PROCESSENTRY32W entry{sizeof(entry)};
  if (!Process32FirstW(snapshot.h, &entry))
    return seenPS;
  do {
    if (!_wcsicmp(entry.szExeFile, L"Photoshop.exe"))
      return true;
  } while (Process32NextW(snapshot.h, &entry));
  return false;
}
// Document and layer IDs can be reused by a new Photoshop process.
// A missing or ambiguous process stamp disables session recovery.
long long photoshopStarted() {
  mcp::FileHandle snapshot{CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)};
  PROCESSENTRY32W entry{sizeof(entry)};
  if (!Process32FirstW(snapshot.h, &entry)) return 0;
  long long stamp = 0;
  do {
    if (_wcsicmp(entry.szExeFile, L"Photoshop.exe")) continue;
    if (stamp) return 0;
    mcp::FileHandle process{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, entry.th32ProcessID)};
    FILETIME created{}, exited{}, kernel{}, user{};
    if (!process.h || !GetProcessTimes(process.h, &created, &exited, &kernel, &user)) return 0;
    ULARGE_INTEGER time{};
    time.LowPart=created.dwLowDateTime;
    time.HighPart=created.dwHighDateTime;
    stamp = static_cast<long long>(time.QuadPart / 10000) - 11644473600000LL;
  } while (Process32NextW(snapshot.h, &entry));
  return stamp;
}
void watch() {
  if (!rail && !quitWithPS)
    return;
  bool running = photoshopRunning();
  if (running)
    seenPS = true;
  if (rail && !collapsed && !detached)
    ShowWindow(bubble, running ? SW_SHOWNOACTIVATE : SW_HIDE);
  if (!running && seenPS && quitWithPS && !busy)
    PostMessageW(mainView.h, WM_CLOSE, 0, 0);
}
void layout(string mode) {
  if (mode == "collapse") {
    savePanel();
    if (!positionBubble(panel.h))
      return;
    collapsed = true;
    detached = true;
    ShowWindow(panel.h, SW_HIDE);
    panel.fit();
    ShowWindow(bubble, SW_SHOW);
    return;
  }
  if (mode == "pin") {
    pinned = !pinned;
    SetWindowPos(panel.h, pinned ? HWND_TOPMOST : HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
  } else if (mode == "dock" || mode == "detach" || mode == "focus") {
    savePanel();
    collapsed = false;
    detached = mode != "dock";
    ShowWindow(bubble, SW_HIDE);
    if (detached && !IsWindowVisible(panel.h)) restorePanel();
    ShowWindow(panel.h, !detached ? SW_HIDE : IsIconic(panel.h) ? SW_RESTORE : SW_SHOW);
    panel.fit();
    if (!detached && IsIconic(mainView.h))
      ShowWindow(mainView.h, SW_RESTORE);
    SetForegroundWindow(detached ? panel.h : mainView.h);
  } else
    return;
  broadcast({{"type", "layout"}});
}
J fileDialog(HWND h, string id) {
  wchar_t file[32768] = {};
  OPENFILENAMEW o{sizeof(o)};
  o.hwndOwner = h;
  o.lpstrFile = file;
  o.nMaxFile = 32768;
  o.Flags = OFN_NOCHANGEDIR | OFN_PATHMUSTEXIST | OFN_EXPLORER;
  if (id.empty()) {
    o.lpstrFilter = L"图像\0*.jpg;*.png;*.webp;*.jpeg;*.bmp\0";
    o.Flags |= OFN_FILEMUSTEXIST;
    if (!GetOpenFileNameW(&o))
      return nullptr;
    return {{"name", utf(fs::path(file).filename().wstring())}, {"data", encode(readFile(file))}};
  }
  o.lpstrFilter = L"PNG\0*.png\0";
  o.lpstrDefExt = L"png";
  o.Flags |= OFN_OVERWRITEPROMPT;
  if (!GetSaveFileNameW(&o))
    return false;
  fs::copy_file(imagePath(id), file, fs::copy_options::overwrite_existing);
  return true;
}
J invoke(View &v, string c, J &a) {
  if (c == "ui:mcp" || c == "approve" || c == "answer")
    return mcp::action(v.h, c, a);
  if (c == "show") {
    string view = a.at(0);
    if (view == "tool")
      layout("detach");
    else {
      ShowWindow(mainView.h, SW_RESTORE);
      SetForegroundWindow(mainView.h);
      broadcast({{"type", "route"}, {"view", view}});
    }
    return true;
  }
  auto state = root / "state.json";
  if (c == "state") {
    if (!fs::exists(state))
      return nullptr;
    auto s = J::parse(readFile(state));
    return s;
  }
  if (c == "ui:rail") {
    auto op = a.at(0);
    if (op == "quit-on" || op == "quit-off") {
      quitWithPS = op == "quit-on";
      seenPS = photoshopRunning();
      if (quitWithPS)
        save(root / "quit.on", "1");
      else
        fs::remove(root / "quit.on");
    }
    if (op == "enable" || op == "disable") {
      rail = op == "enable";
      if (rail)
        save(root / "rail.on", "1");
      else {
        fs::remove(root / "rail.on");
        if (!collapsed)
          ShowWindow(bubble, SW_HIDE);
      }
    }
    if (op == "reset") {
      bubblePosition.data=nullptr;
      if (positionBubble(mainView.h)) bubblePosition.remember(bubble);
    }
    return {{"available", true}, {"enabled", rail}, {"quitWithPS", quitWithPS}};
  }
  if (c == "save") {
    busy = false;
    for (const auto &t : a.at(0).at("tasks"))
      if (t.at("status") == "queued" || t.at("status") == "generating")
        busy = true;
    save(state, a.at(0).dump());
    broadcast(a.at(1));
    return true;
  }
  if (c == "windows")
    return {{"detached", detached}, {"pinned", pinned}};
  if (c == "ui:fitSettings") {
    // Settings scroll inside the user's chosen panel, never stretch it.
    if (&v == &panel) return true;
    RECT r;
    GetWindowRect(v.h, &r);
    MONITORINFO info{sizeof(info)};
    GetMonitorInfoW(MonitorFromWindow(v.h, MONITOR_DEFAULTTONEAREST), &info);
    int height = min(int(info.rcWork.bottom - info.rcWork.top),
                     MulDiv(a.at(0).get<double>() + 70, GetDpiForWindow(v.h), 96));
    if (height > r.bottom - r.top && !IsZoomed(v.h))
      SetWindowPos(v.h, nullptr, r.left, min(r.top, info.rcWork.bottom - height), r.right - r.left,
                   height, SWP_NOZORDER | SWP_NOACTIVATE);
    return true;
  }
  if (c == "ui:expandDialog") {
    const bool expand = a.at(0).get<bool>();
    if (expand && !IsZoomed(v.h) && IsWindowVisible(v.h) && !IsIconic(v.h)) {
      if (&v == &panel) savePanel();
      ShowWindow(v.h, SW_MAXIMIZE);
      v.dialogExpanded = IsZoomed(v.h);
    } else if (!expand && v.dialogExpanded) {
      v.dialogExpanded = false;
      if (IsZoomed(v.h) && IsWindowVisible(v.h)) ShowWindow(v.h, SW_RESTORE);
    }
    return IsZoomed(v.h) != FALSE;
  }
  if (c == "ui:layout") {
    layout(a.at(0));
    return true;
  }
  if (c == "ui:appearance") {
    BOOL dark = a.at(0);
    DwmSetWindowAttribute(v.h, 20, &dark, sizeof(dark));
    SetWindowTextW(v.h, wide(a.at(1).get<string>() + (&v == &panel ? "" : " · 1.0.0")).c_str());
    return true;
  }
  if (c == "ui:releasePage") {
    return reinterpret_cast<INT_PTR>(ShellExecuteW(v.h, L"open", L"https://github.com/cybershenyi/AI-PokerDealer/releases/latest", nullptr, nullptr, SW_SHOW)) > 32;
  }
  if (c == "ui:pcs") {
    ShellExecuteW(v.h, L"open", L"https://github.com/cybershenyi/PhotoCraft-Station", nullptr, nullptr,
                  SW_SHOW);
    return true;
  }
  if (c == "pick")
    return fileDialog(v.h, "");
  if (c == "gallery:export")
    return fileDialog(v.h, a.at(0));
  if (c == "folder") {
    ShellExecuteW(v.h, L"open", (root / "images").c_str(), nullptr, nullptr, SW_SHOW);
    return true;
  }
  if (c == "load")
    return encode(readFile(imagePath(a.at(0))));
  if (c == "store") {
    auto s = decode64(a.at(1));
    check(s.substr(0, 8) == "\x89PNG\r\n\x1a\n");
    save(imagePath(a.at(0)), s);
    return true;
  }
  if (c == "remove")
    return fs::remove(imagePath(a.at(0)));
  if (c == "settings:saveKey") {
    string id = a.at(0), k = a.at(1).is_null() ? "" : a.at(1).get<string>();
    check(k.find_first_of("\r\n") == string::npos);
    if (k.empty())
      fs::remove(keyFile(id));
    else
      save(keyFile(id), protect(J{{"key", k}, {"base", a.at(2)}}.dump(), true));
    return true;
  }
  if (c == "ps:started") return photoshopStarted();
  if (c == "settings:hasKey")
    return fs::exists(keyFile(a.at(0))) ? J("own") : J(false);
  if (c == "settings:keyLength" || c == "settings:readSavedKey") {
    auto s = secret(a.at(0));
    string k = s.empty() ? "" : J::parse(s).at("key").get<string>();
    if (c == "settings:keyLength")
      return k.size();
    if (a.at(1) == "copy") {
      copyText(v.h, wide(k));
      return true;
    }
    return k;
  }
  throw runtime_error("Windows 预览版暂未支持此操作");
}
void dispatch(View &v, J msg) {
  string c = msg.at("channel");
  auto a = std::move(msg.at("args"));
  J out = {{"id", msg.at("id")}};

  if (c == "control") {
    if (!control.is_null()) {
      out["result"] = false;
      v.send(out);
      return;
    }
    control = out;
    SetTimer(mainView.h, 42, 60000, nullptr);
    broadcast({{"type", "control"}, {"id", ++controlId}, {"command", a.at(0)}});
    return;
  }
  if (c == "ui:reply") {
    if (!control.is_null() && a[0] == controlId) {
      control["result"] = a.at(1);
      mainView.send(control);
      control = nullptr;
      KillTimer(mainView.h, 42);
    }
    out["result"] = true;
    v.send(out);
    return;
  }
  if (c == "http" || c == "capture" || c == "place" || c == "openImage" || c == "probe" ||
      c == "layer" || c == "adjust" || c == "progress") {
    thread([h = v.h, c, a = std::move(a), out]() mutable {
      CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
      try {
        if (c == "http")
          out["result"] = requestHttp(a);
        else
          out["result"] = bridge(c, a);
      } catch (const exception &e) {
        out["error"] = e.what();
      }
      CoUninitialize();
      auto p = new J(std::move(out));
      if (!PostMessageW(h, WM_APP + 1, 0, (LPARAM)p))
        delete p;
    }).detach();
    return;
  }
  try {
    out["result"] = invoke(v, c, a);
  } catch (const exception &e) {
    out["error"] = e.what();
  }
  v.send(out);
}
void failure() {
  if (MessageBoxW(mainView.h, L"无法启动 Microsoft Edge WebView2。打开运行时下载页面？", title,
                  MB_YESNO) == IDYES)
    ShellExecuteW(nullptr, L"open", L"https://developer.microsoft.com/microsoft-edge/webview2/", nullptr,
                  nullptr, SW_SHOW);
  PostQuitMessage(1);
}
void attach(View &v) {
  auto cb = callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
      [&v](HRESULT hr, ICoreWebView2Controller *c) {
        if (FAILED(hr) || !c) {
          failure();
          return S_OK;
        }
        v.controller = c;
        c->get_CoreWebView2(&v.web);
        v.fit();
        ComPtr<ICoreWebView2_3> mapped;
        if (FAILED(v.web.As(&mapped)) ||
            FAILED(mapped->SetVirtualHostNameToFolderMapping(
                L"dealer.invalid", (bin / "ui").c_str(), COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY))) {
          failure();
          return S_OK;
        }
        wstring url = L"https://dealer.invalid/index.html";
        if (&v == &panel)
          url += L"?view=tool&float=true";
        EventRegistrationToken tok{};
        v.web->add_NavigationStarting(callback<ICoreWebView2NavigationStartingEventHandler>(
                                          [url](auto *, ICoreWebView2NavigationStartingEventArgs *e) {
                                            LPWSTR uri = nullptr;
                                            e->get_Uri(&uri);
                                            e->put_Cancel(!uri || url != uri);
                                            CoTaskMemFree(uri);
                                            return S_OK;
                                          })
                                          .Get(),
                                      &tok);
        v.web->add_NewWindowRequested(callback<ICoreWebView2NewWindowRequestedEventHandler>(
                                          [](auto *, ICoreWebView2NewWindowRequestedEventArgs *e) {
                                            e->put_Handled(TRUE);
                                            return S_OK;
                                          })
                                          .Get(),
                                      &tok);
        v.web->add_WebMessageReceived(
            callback<ICoreWebView2WebMessageReceivedEventHandler>(
                [url, &v](auto *, ICoreWebView2WebMessageReceivedEventArgs *e) {
                  LPWSTR uri = nullptr;
                  e->get_Source(&uri);
                  bool valid = uri && url == uri;
                  CoTaskMemFree(uri);
                  if (!valid)
                    return S_OK;
                  LPWSTR raw = nullptr;
                  e->get_WebMessageAsJson(&raw);
                  if (raw) {
                    string s = utf(raw);
                    CoTaskMemFree(raw);
                    auto m = new J(J::parse(s));
                    if (!PostMessageW(v.h, WM_APP + 2, 0, (LPARAM)m))
                      delete m;
                  }
                  return S_OK;
                })
                .Get(),
            &tok);
        ComPtr<ICoreWebView2Settings> settings;
        v.web->get_Settings(&settings);
        settings->put_AreDevToolsEnabled(FALSE);
        ComPtr<ICoreWebView2Settings3> shortcuts;
        if (SUCCEEDED(settings.As(&shortcuts)))
          shortcuts->put_AreBrowserAcceleratorKeysEnabled(FALSE);
        settings->put_AreDefaultContextMenusEnabled(FALSE);
        settings->put_IsZoomControlEnabled(FALSE);
        v.web->Navigate(url.c_str());
        return S_OK;
      });
  if (FAILED(env->CreateCoreWebView2Controller(v.h, cb.Get())))
    failure();
}
LRESULT CALLBACK wnd(HWND h, UINT m, WPARAM w, LPARAM l) {
  if (h == bubble) {
    static POINT down{};
    static RECT start{};
    static bool dragged = false;
    if (m == WM_LBUTTONDOWN) {
      down = {short(LOWORD(l)), short(HIWORD(l))};
      ClientToScreen(h, &down);
      GetWindowRect(h, &start);
      dragged = false;
      SetCapture(h);
      return 0;
    }
    if ((m == WM_MOUSEMOVE || m == WM_LBUTTONUP) && GetCapture() == h) {
      POINT p{short(LOWORD(l)), short(HIWORD(l))};
      ClientToScreen(h, &p);
      int dx = p.x - down.x, dy = p.y - down.y;
      int threshold = MulDiv(4, GetDpiForWindow(h), 96);
      if (abs(dx) >= threshold || abs(dy) >= threshold)
        dragged = true;
      if (dragged)
        SetWindowPos(h, nullptr, start.left + dx, start.top + dy, 0, 0,
                     SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
      if (m == WM_LBUTTONUP) {
        ReleaseCapture();
        if (dragged) {
          bubblePosition.remember(h);
          positionBubble(h);
        } else layout("focus");
      }
      return 0;
    }
    if (m == WM_CANCELMODE) {
      if (GetCapture() == h)
        ReleaseCapture();
      return 0;
    }
    if (m == WM_DPICHANGED) {
      auto r = reinterpret_cast<RECT *>(l);
      paintBubble(LOWORD(w), {r->left, r->top});
      return 0;
    }
  }
  if (h == panel.h || h == mainView.h) {
    auto &v = h == panel.h ? panel : mainView;
    switch (m) {
    case WM_ENTERSIZEMOVE:
      if (h == panel.h) movingPanel=true;
      break;
    case WM_EXITSIZEMOVE:
      if (h == panel.h) {
        movingPanel=false;
        panelPending=true;
        savePanel();
      }
      break;
    case WM_WINDOWPOSCHANGED: {
      // Keyboard moves and Windows snap can skip WM_EXITSIZEMOVE.
      auto flags=reinterpret_cast<WINDOWPOS *>(l)->flags;
      if (h==panel.h && !applyingBounds && !movingPanel && !v.dialogExpanded &&
          IsWindowVisible(h) && !IsIconic(h) && !IsZoomed(h) &&
          !(flags & (SWP_HIDEWINDOW|SWP_SHOWWINDOW)) &&
          (flags & (SWP_NOMOVE|SWP_NOSIZE)) != (SWP_NOMOVE|SWP_NOSIZE)) {
        panelPending=true;
        SetTimer(h,savePanelTimer,300,nullptr);
      }
      break;
    }
    case WM_DISPLAYCHANGE:
    case WM_SETTINGCHANGE:
      if (h==mainView.h && (m==WM_DISPLAYCHANGE || w==SPI_SETWORKAREA))
        SetTimer(h,screenTimer,400,nullptr);
      break;
    case WM_TIMER:
      if (h==panel.h && w==savePanelTimer) {
        if (!movingPanel) savePanel();
        return 0;
      }
      if (h==mainView.h && w==screenTimer) {
        KillTimer(h,screenTimer);
        if (GetCapture()!=bubble) positionBubble(mainView.h);
        restorePanel();
        return 0;
      }
      if (w == 42) {
        KillTimer(h, 42);
        if (!control.is_null()) {
          control["result"] = false;
          mainView.send(control);
          control = nullptr;
        }
      } else if (w == 43)
        watch();
      break;
    case WM_MOVING:
      if (h == panel.h) {
        auto box = (RECT *)l;
        MONITORINFO info{sizeof(info)};
        GetMonitorInfoW(MonitorFromRect(box, MONITOR_DEFAULTTONEAREST), &info);
        auto r = info.rcWork;
        if (abs(box->right - r.right) < 16)
          OffsetRect(box, r.right - box->right, 0);
        if (abs(box->left - r.left) < 16)
          OffsetRect(box, r.left - box->left, 0);
        if (abs(box->top - r.top) < 16)
          OffsetRect(box, 0, r.top - box->top);
        return TRUE;
      }
      break;
    case WM_SIZE:
      if (w == SIZE_RESTORED) v.dialogExpanded = false;
      v.fit();
      return 0;
    case WM_GETMINMAXINFO:
      if (h == panel.h) {
        auto limits = reinterpret_cast<MINMAXINFO *>(l);
        limits->ptMinTrackSize.x = MulDiv(350, GetDpiForWindow(h), 96);
        limits->ptMinTrackSize.y = MulDiv(260, GetDpiForWindow(h), 96);
        return 0;
      }
      break;
    case WM_MOVE:
      if (v.controller)
        v.controller->NotifyParentWindowPositionChanged();
      break;
    case WM_DPICHANGED: {
      auto r = (RECT *)l;
      SetWindowPos(h, nullptr, r->left, r->top, r->right - r->left, r->bottom - r->top, SWP_NOZORDER);
      v.fit();
      return 0;
    }
    case WM_APP + 1:
    case WM_APP + 2: {
      unique_ptr<J> msg((J *)l);
      if (m == WM_APP + 1)
        v.send(*msg);
      else
        dispatch(v, std::move(*msg));
      return 0;
    }
    case WM_CLOSE:
      savePanel();
      if (h == panel.h)
        layout("dock");
      else if (!busy ||
               MessageBoxW(h, L"仍有生成任务，退出将停止接收结果，服务商可能仍会计费。确认退出？", title,
                           MB_YESNO | MB_DEFBUTTON2) == IDYES)
        PostQuitMessage(0);
      return 0;
    }
  }
  return DefWindowProcW(h, m, w, l);
}
int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, LPWSTR args, int) {
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
  try {
    wchar_t path[32768];
    GetModuleFileNameW(nullptr, path, 32768);
    bin = fs::path(path).parent_path();
    if (wstring(args) == L"--mcp-stdio")
      return mcp::stdioMode();
    if (wstring(args) == L"--self-test") {
      auto loader = LoadLibraryExW((bin / "WebView2Loader.dll").c_str(), nullptr,
                                   LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
      if (!loader || !GetProcAddress(loader, "CreateCoreWebView2EnvironmentWithOptions"))
        return 8;
      FreeLibrary(loader);
      check(readFile(bin / "ui" / "windows.js").find("get_status") != string::npos);
      string s = "abc 测试";
      check(decode64(encode(s)) == s && utf(wide(s)) == s);
      check(fs::exists(bin / "ui" / "index.html") &&
            readFile(bin / "scripts" / "place.jsx").find("__AIFP_CMD") != string::npos);
      try {
        token("../secret");
        return 3;
      } catch (...) {
      }
      return protect(protect(s, true), false) == s ? 0 : 4;
    }
    auto lock = CreateMutexW(nullptr, TRUE, L"Local\\AI-Dealer-095");
    if (GetLastError() == ERROR_ALREADY_EXISTS) {
      auto h = FindWindowW(L"DealerNativeMain", nullptr);
      if (h) {
        ShowWindow(h, SW_RESTORE);
        SetForegroundWindow(h);
      }
      return 0;
    }
    check(lock);
    check(SUCCEEDED(SHGetFolderPathW(nullptr, CSIDL_LOCAL_APPDATA, nullptr, 0, path)));
    root = fs::path(path) / "AI-Dealer";
    for (auto p : {"images", "bridge/jobs", "bridge/commands"})
      fs::create_directories(root / p);
    WNDCLASSW wc{};
    wc.hInstance = instance;
    wc.lpfnWndProc = wnd;
    wc.lpszClassName = L"DealerNativeMain";
    wc.hIcon = LoadIconW(instance, MAKEINTRESOURCEW(1));
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hbrBackground = GetSysColorBrush(COLOR_WINDOW);
    RegisterClassW(&wc);
    RECT r;
    SystemParametersInfoW(SPI_GETWORKAREA, 0, &r, 0);
    mainView.h = CreateWindowW(wc.lpszClassName, title, WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN,
                               CW_USEDEFAULT, CW_USEDEFAULT, 800, 600, nullptr, nullptr, instance, nullptr);
    check(mainView.h);
    MONITORINFO monitor{sizeof(monitor)};
    if (GetMonitorInfoW(MonitorFromWindow(mainView.h, MONITOR_DEFAULTTONEAREST), &monitor))
      r = monitor.rcWork;
    auto px = [dpi = GetDpiForWindow(mainView.h)](int n) { return MulDiv(n, dpi, 96); };
    int width = min(int(r.right - r.left), px(1200));
    int height = min(int(r.bottom - r.top), px(890));
    SetWindowPos(mainView.h, nullptr, (r.left + r.right - width) / 2, (r.top + r.bottom - height) / 2,
                 width, height, SWP_NOZORDER | SWP_SHOWWINDOW);
    wc.lpszClassName = L"DealerNative";
    RegisterClassW(&wc);
    panelPosition.load();
    bubblePosition.load();
    const auto initial=panelPosition.resolve(mainView.h);
    panel.h = CreateWindowExW(WS_EX_TOPMOST | WS_EX_TOOLWINDOW, wc.lpszClassName, L"AI 小面板",
                              WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN, initial.pos.x, initial.pos.y,
                              initial.width, initial.height,
                              nullptr, nullptr, instance, nullptr);
    bubble = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_LAYERED, wc.lpszClassName,
                             L"AI 发牌手", WS_POPUP, r.right - px(46), r.top + px(88),
                             px(40), px(40), nullptr, nullptr, instance, nullptr);
    if (bubble)
      positionBubble(mainView.h);
    rail = fs::exists(root / "rail.on");
    quitWithPS = fs::exists(root / "quit.on");
    SetTimer(mainView.h, 43, 1800, nullptr);
    mcp::enabled = !fs::exists(root / "mcp.off");
    thread(mcp::serve, mainView.h).detach();
    auto dll = LoadLibraryExW((bin / "WebView2Loader.dll").c_str(), nullptr,
                              LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
    auto create = (decltype(&CreateCoreWebView2EnvironmentWithOptions))GetProcAddress(
        dll, "CreateCoreWebView2EnvironmentWithOptions");
    if (!create || FAILED(create(nullptr, (root / "web").c_str(), nullptr,
                                 callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
                                     [](HRESULT hr, ICoreWebView2Environment *e) {
                                       if (FAILED(hr) || !e)
                                         failure();
                                       else {
                                         env = e;
                                         attach(mainView);
                                         attach(panel);
                                       }
                                       return S_OK;
                                     })
                                     .Get())))
      failure();
    MSG m;
    while (GetMessageW(&m, nullptr, 0, 0) > 0) {
      TranslateMessage(&m);
      DispatchMessageW(&m);
    }
    savePanel();
    for (auto v : {&panel, &mainView})
      if (v->controller) {
        v->controller->Close();
        v->web.Reset();
        v->controller.Reset();
      }
    env.Reset();
    CoUninitialize();
    ExitProcess(m.wParam);
  } catch (const exception &e) {
    if (wstring(args) != L"--self-test")
      MessageBoxW(nullptr, wide(e.what()).c_str(), title, MB_ICONERROR);
    return 2;
  }
}
