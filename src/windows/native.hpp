#pragma once
#define NOMINMAX
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <wincrypt.h>
#include <winhttp.h>
#include <dwmapi.h>
#include <shlobj.h>
#include <commdlg.h>
#include <wrl/client.h>
#include <filesystem>
#include <fstream>
#include <thread>
#include <mutex>
#include "json.hpp"
namespace fs = std::filesystem;
using namespace std;
using J = nlohmann::json;
using Microsoft::WRL::ComPtr;
fs::path root, bin;
void check(bool ok, string msg = "Windows 操作失败") {
  if (!ok)
    throw runtime_error(msg);
}
wstring wide(const string &s) {
  int n = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, s.data(), s.size(), nullptr, 0);
  check(n || s.empty());
  wstring r(n, 0);
  MultiByteToWideChar(CP_UTF8, 0, s.data(), s.size(), r.data(), n);
  return r;
}
string utf(const wstring &s) {
  int n = WideCharToMultiByte(CP_UTF8, 0, s.data(), s.size(), nullptr, 0, nullptr, nullptr);
  string r(n, 0);
  WideCharToMultiByte(CP_UTF8, 0, s.data(), s.size(), r.data(), n, nullptr, nullptr);
  return r;
}
string readFile(fs::path p) {
  ifstream f(p, ios::binary | ios::ate);
  auto n = f.tellg();
  check(n >= 0 && n <= 100 * 1024 * 1024, "文件无法读取或超过 100 MB");
  string s(size_t(n), 0);
  f.seekg(0);
  check(bool(f.read(s.data(), n)));
  return s;
}
void save(fs::path p, const string &s) {
  auto tmp = p;
  tmp += L".tmp";
  ofstream f(tmp, ios::binary | ios::trunc);
  f.write(s.data(), s.size());
  f.close();
  check(bool(f) &&
            MoveFileExW(tmp.c_str(), p.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH),
        "保存失败，请检查磁盘空间");
}
string token(string s) {
  check(!s.empty() && s.size() < 120 &&
            s.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-") ==
                string::npos,
        "无效编号");
  return s;
}
fs::path imagePath(string id) { return root / "images" / ("img-" + token(id) + ".png"); }
string encode(const string &s) {
  if (s.empty())
    return "";
  DWORD n = 0, flags = CRYPT_STRING_BASE64 | CRYPT_STRING_NOCRLF;
  check(CryptBinaryToStringA((BYTE *)s.data(), s.size(), flags, nullptr, &n));
  string r(n, 0);
  check(CryptBinaryToStringA((BYTE *)s.data(), s.size(), flags, r.data(), &n));
  r.resize(n);
  return r;
}
string decode64(string s) {
  if (s.empty())
    return "";
  DWORD n = 0;
  check(CryptStringToBinaryA(s.data(), s.size(), CRYPT_STRING_BASE64, nullptr, &n, nullptr, nullptr));
  string r(n, 0);
  check(CryptStringToBinaryA(s.data(), s.size(), CRYPT_STRING_BASE64, (BYTE *)r.data(), &n, nullptr,
                             nullptr));
  return r;
}
string protect(string data, bool lock) {
  DATA_BLOB src = {(DWORD)data.size(), (BYTE *)data.data()}, dst{};
  check(lock
            ? CryptProtectData(&src, nullptr, nullptr, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &dst)
            : CryptUnprotectData(&src, nullptr, nullptr, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN,
                                 &dst),
        "Windows 无法访问密钥");
  string result((char *)dst.pbData, dst.cbData);
  SecureZeroMemory(dst.pbData, dst.cbData);
  LocalFree(dst.pbData);
  return result;
}
fs::path keyFile(string id) { return root / ("secret-" + token(id) + ".dat"); }
string secret(string id) {
  auto p = keyFile(id);
  return fs::exists(p) ? protect(readFile(p), false) : "";
}
void copyText(HWND h, wstring s) {
  auto n = (s.size() + 1) * sizeof(wchar_t);
  HGLOBAL mem = GlobalAlloc(GMEM_MOVEABLE, n);
  check(mem != nullptr);
  auto p = GlobalLock(mem);
  check(p != nullptr);
  memcpy(p, s.c_str(), n);
  GlobalUnlock(mem);
  bool ok = false;
  if (OpenClipboard(h)) {
    ok = EmptyClipboard() && SetClipboardData(CF_UNICODETEXT, mem);
    CloseClipboard();
  }
  if (!ok)
    GlobalFree(mem);
  check(ok, "剪贴板不可用");
}
struct Internet {
  HINTERNET h;
  Internet(HINTERNET x) : h(x) { check(h, "网络连接失败"); }
  ~Internet() { WinHttpCloseHandle(h); }
};
string requestHttp(J &a) {
  string addr = a.at(0), id = a.at(1), type = a.at(2), body = decode64(a.at(3));
  check(type.find_first_of("\r\n") == string::npos && addr.find_first_of("\r\n\\") == string::npos);
  auto url = wide(addr);
  URL_COMPONENTS u{};
  u.dwStructSize = sizeof(u);
  u.dwHostNameLength = u.dwUrlPathLength = u.dwExtraInfoLength = u.dwUserNameLength =
      u.dwPasswordLength = DWORD(-1);
  check(WinHttpCrackUrl(url.c_str(), 0, 0, &u) && u.nScheme == INTERNET_SCHEME_HTTPS &&
            !u.dwUserNameLength && !u.dwPasswordLength,
        "只支持 HTTPS");
  wstring host(u.lpszHostName, u.dwHostNameLength), route(u.lpszUrlPath, u.dwUrlPathLength);
  if (u.dwExtraInfoLength)
    route.append(u.lpszExtraInfo, u.dwExtraInfoLength);
  string headers;
  if (id.size()) {
    auto config = J::parse(protect(readFile(keyFile(id)), false));
    string base = config.at("base");
    check(addr.rfind(base + "/", 0) == 0, "接口地址变化，请重新保存独立密钥");
    string key = config.at("key");
    headers = (a.at(4) == true ? "x-goog-api-key: " : "Authorization: Bearer ") + key + "\r\n";
    if (type.size())
      headers += "Content-Type: " + type + "\r\n";
  }
  Internet session(
      WinHttpOpen(L"AI-Dealer/1.0.1", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, nullptr, nullptr, 0));
  WinHttpSetTimeouts(session.h, 15000, 20000, 90000, 300000);
  Internet conn(WinHttpConnect(session.h, host.c_str(), u.nPort, 0));
  Internet req(WinHttpOpenRequest(conn.h, body.empty() ? L"GET" : L"POST", route.c_str(), nullptr,
                                  nullptr, nullptr, WINHTTP_FLAG_SECURE));
  DWORD flags = WINHTTP_DISABLE_REDIRECTS | WINHTTP_DISABLE_COOKIES | WINHTTP_DISABLE_AUTHENTICATION;
  check(WinHttpSetOption(req.h, WINHTTP_OPTION_DISABLE_FEATURE, &flags, sizeof(flags)));
  auto hdr = wide(headers);
  check(WinHttpSendRequest(req.h, hdr.c_str(), hdr.size(), body.data(), body.size(), body.size(), 0) &&
            WinHttpReceiveResponse(req.h, nullptr),
        "请求未完成，请核对服务商记录");
  DWORD code = 0, len = sizeof(code);
  check(WinHttpQueryHeaders(req.h, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, nullptr, &code,
                            &len, nullptr));
  check(code >= 200 && code < 300, "HTTP " + to_string(code));
  string result;
  char buf[32768];
  DWORD got;
  do {
    check(WinHttpReadData(req.h, buf, sizeof(buf), &got));
    result.append(buf, got);
    check(result.size() <= 100 * 1024 * 1024, "响应超过 100 MB");
  } while (got);
  return id.empty() ? encode(result) : result;
}
