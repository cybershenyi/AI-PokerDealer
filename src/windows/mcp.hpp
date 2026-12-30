#pragma once
#include "native.hpp"
#include <atomic>
#include <condition_variable>
#include <iostream>
namespace mcp {
atomic<bool> enabled = false, connected = false;
mutex gate;
condition_variable ready;
J reply;
int sequence = 0;
wstring pipeName() {
  DWORD sid = 0;
  ProcessIdToSessionId(GetCurrentProcessId(), &sid);
  return L"\\\\.\\pipe\\ai-dealer-095-" + to_wstring(sid);
}
struct FileHandle {
  HANDLE h;
  ~FileHandle() {
    if (h && h != INVALID_HANDLE_VALUE)
      CloseHandle(h);
  }
};
bool peer(HANDLE pipe, bool server) {
  ULONG pid = 0;
  if (!(server ? GetNamedPipeClientProcessId(pipe, &pid) : GetNamedPipeServerProcessId(pipe, &pid)))
    return false;
  FileHandle proc{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid)};
  wchar_t name[32768];
  DWORD n = 32768;
  return proc.h && QueryFullProcessImageNameW(proc.h, 0, name, &n) &&
         !_wcsicmp(name, (bin / "AI-Dealer.exe").c_str());
}
bool sendFrame(HANDLE pipe, string msg) {
  DWORD n = msg.size(), written;
  return WriteFile(pipe, &n, 4, &written, nullptr) && written == 4 &&
         WriteFile(pipe, msg.data(), n, &written, nullptr) && written == n;
}
string receive(HANDLE pipe) {
  DWORD n = 0, got = 0;
  if (!ReadFile(pipe, &n, 4, &got, nullptr) || got != 4 || !n || n > 5 * 1024 * 1024)
    return {};
  string s(n, 0);
  for (DWORD i = 0; i < n; i += got)
    if (!ReadFile(pipe, s.data() + i, n - i, &got, nullptr) || !got)
      return {};
  return s;
}
int stdioMode() {
  FileHandle pipe{CreateFileW(pipeName().c_str(), GENERIC_READ | GENERIC_WRITE, 0, nullptr,
                              OPEN_EXISTING, SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION, nullptr)};
  if (pipe.h == INVALID_HANDLE_VALUE || !peer(pipe.h, false))
    return 5;
  string line;
  while (getline(cin, line)) {
    J q = J::parse(line, nullptr, false);
    if (!q.is_object() || !q.contains("id"))
      continue;
    if (!sendFrame(pipe.h, line))
      return 6;
    auto s = receive(pipe.h);
    if (s.empty())
      return 7;
    cout << s << endl;
  }
  return 0;
}
void serve(HWND h) {
  auto post = [h](J e) {
    auto m = new J({{"event", e}});
    if (!PostMessageW(h, WM_APP + 1, 0, (LPARAM)m))
      delete m;
  };
  for (;;) {
    FileHandle pipe{
        CreateNamedPipeW(pipeName().c_str(), PIPE_ACCESS_DUPLEX | FILE_FLAG_FIRST_PIPE_INSTANCE,
                         PIPE_TYPE_BYTE | PIPE_REJECT_REMOTE_CLIENTS, 1, 65536, 65536, 0, nullptr)};
    if (pipe.h == INVALID_HANDLE_VALUE) {
      Sleep(1000);
      continue;
    }
    if (!ConnectNamedPipe(pipe.h, nullptr) && GetLastError() != ERROR_PIPE_CONNECTED)
      continue;
    if (!enabled || !peer(pipe.h, true))
      continue;
    connected = true;
    post({{"type", "mcp"}});
    while (enabled) {
      auto text = receive(pipe.h);
      if (!enabled || text.empty())
        break;
      auto q = J::parse(text, nullptr, false);
      if (!q.is_object() || !q.contains("id"))
        break;
      unique_lock<mutex> hold(gate);
      reply = nullptr;
      post({{"type", "rpc"}, {"seq", ++sequence}, {"request", q}});
      if (!ready.wait_for(hold, chrono::minutes(3), [] { return !enabled || !reply.is_null(); }) ||
          !enabled)
        break;
      if (!sendFrame(pipe.h, reply.dump()))
        break;
    }
    connected = false;
    post({{"type", "mcp"}});
  }
}
J action(HWND h, string c, J &a) {
  if (c == "approve")
    return MessageBoxW(h, wide(a.at(0)).c_str(), L"AI 发牌手 · MCP",
                       MB_OKCANCEL | MB_DEFBUTTON2 | MB_ICONQUESTION) == IDOK;
  if (c == "answer") {
    lock_guard<mutex> hold(gate);
    if (a.at(0) == sequence) {
      reply = a.at(1);
      ready.notify_one();
    }
    return true;
  }
  auto op = a.at(0);
  auto flag = root / "mcp.on";
  auto off = root / "mcp.off";
  if (op == "disable") {
    save(off, "1");
    enabled = false;
    ready.notify_one();
    fs::remove(flag);
  }
  if (op == "enable" || op == "copy" || op == "copy-chat") {
    if (op != "enable") {
      J cfg = {{"mcpServers",
                {{"ai_fapaishou",
                  {{"command", utf((bin / "AI-Dealer.exe").wstring())},
                   {"args", J::array({"--mcp-stdio"})}}}}}};
      copyText(
          h, wide((op == "copy-chat" ? "请连接本机 AI 发牌手 MCP，仅检查状态。\n" : "") + cfg.dump(2)));
    }
    save(flag, "1");
    fs::remove(off);
    enabled = true;
  }
  return {{"serverName", "ai_fapaishou"},
          {"clients", connected ? 1 : 0},
          {"connected", enabled && connected},
          {"enabled", enabled.load()}};
}
} // namespace mcp
