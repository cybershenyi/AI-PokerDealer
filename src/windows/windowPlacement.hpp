#pragma once
#include "native.hpp"
#include <shellscalingapi.h>

// Store normal window bounds separately from the renderer-owned app state.
// Coordinates are physical pixels relative to the monitor's work area.
namespace placement {
struct Display {
  wstring device;
  HMONITOR match = nullptr;
};
inline BOOL CALLBACK findDisplay(HMONITOR monitor, HDC, LPRECT, LPARAM value) {
  auto &display = *reinterpret_cast<Display *>(value);
  MONITORINFOEXW info{};
  info.cbSize = sizeof(info);
  if (GetMonitorInfoW(monitor, &info) && display.device == info.szDevice) {
    display.match = monitor;
    return FALSE;
  }
  return TRUE;
}

struct Bounds {
  POINT pos;
  int width, height;
  UINT dpi;
};

struct Window {
  bool icon;
  J data = nullptr;
  explicit Window(bool isIcon) : icon(isIcon) {}
  fs::path file() const { return root / (icon ? "bubble-position.json" : "panel-position.json"); }
  void load() {
    try {
      if (fs::exists(file())) data = J::parse(readFile(file()));
    } catch (...) { data = nullptr; }
  }

  // Missing screens fall back to the nearest work area. Keep the original
  // record so reconnecting a screen can restore it until the next user move.
  Bounds resolve(HWND anchor) const {
    HMONITOR monitor = MonitorFromWindow(anchor, MONITOR_DEFAULTTONEAREST);
    int x=0, y=0, width=0, height=0, savedDpi=0;
    if (data.is_object()) {
      try {
        auto number = [&](const char *key, int low, int high) {
          const auto &n = data.at(key);
          check(n.is_number_integer() && n >= low && n <= high);
          return n.get<int>();
        };
        x=number("x",-100000,100000);
        y=number("y",-100000,100000);
        width=number("width",1,100000);
        height=number("height",1,100000);
        POINT origin{number("left",-100000,100000),number("top",-100000,100000)};
        Display display{wide(data.at("screen").get<string>())};
        EnumDisplayMonitors(nullptr,nullptr,findDisplay,reinterpret_cast<LPARAM>(&display));
        int dpi=number("dpi",48,960);
        monitor=display.match ? display.match : MonitorFromPoint(origin,MONITOR_DEFAULTTONEAREST);
        savedDpi=dpi;
      } catch (...) { savedDpi=0; }
    }
    MONITORINFO info{sizeof(info)};
    if (!GetMonitorInfoW(monitor,&info)) SystemParametersInfoW(SPI_GETWORKAREA,0,&info.rcWork,0);
    RECT work=info.rcWork;
    const int w=max(1L,work.right-work.left), h=max(1L,work.bottom-work.top);
    UINT dpi=0, vertical=0;
    if (FAILED(GetDpiForMonitor(monitor,MDT_EFFECTIVE_DPI,&dpi,&vertical)) || !dpi)
      dpi=GetDpiForWindow(anchor);
    auto px=[dpi](int n){return MulDiv(n,dpi,96);};
    auto scale=[dpi,savedDpi](int n){return MulDiv(n,dpi,savedDpi);};
    if (savedDpi) {
      width=scale(width); height=scale(height); x=scale(x); y=scale(y);
    } else {
      width=px(372);
      height=min(px(900),h*86/100);
      x=w-px(icon ? 46 : 384);
      y=icon ? px(88) : (h-height)/2;
    }
    width=min(w,icon ? px(40) : max(px(350),width));
    height=min(h,icon ? px(40) : max(px(260),height));
    return {{work.left+clamp(x,0,w-width),work.top+clamp(y,0,h-height)},width,height,dpi};
  }
  void remember(HWND hwnd) {
    if (!hwnd || IsIconic(hwnd) || IsZoomed(hwnd)) return;
    RECT r{};
    MONITORINFOEXW info{};
    info.cbSize=sizeof(info);
    if (!GetWindowRect(hwnd,&r) || IsRectEmpty(&r) ||
        !GetMonitorInfoW(MonitorFromWindow(hwnd,MONITOR_DEFAULTTONEAREST),&info)) return;
    try {
      const auto &work=info.rcWork;
      J next={{"screen",utf(info.szDevice)},{"left",work.left},{"top",work.top},
              {"x",r.left-work.left},{"y",r.top-work.top},{"dpi",GetDpiForWindow(hwnd)},
              {"width",r.right-r.left},{"height",r.bottom-r.top}};
      if (next==data) return;
      data=next;
      save(file(),data.dump());
    } catch (...) {
      // A read-only profile must not break dragging or opening the panel.
    }
  }
};
} // namespace placement
