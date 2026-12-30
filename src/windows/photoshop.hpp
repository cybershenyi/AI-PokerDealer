#pragma once
#include "native.hpp"
void replaceAll(string &s, string key, string val) {
  size_t i = 0;
  while ((i = s.find(key, i)) != string::npos) {
    s.replace(i, key.size(), val);
    i += val.size();
  }
}
string pathJS(fs::path p) { return utf(p.generic_wstring()); }
string photoshop(string code) {
  CLSID cls{};
  ComPtr<IUnknown> obj;
  ComPtr<IDispatch> app;
  check(SUCCEEDED(CLSIDFromProgID(L"Photoshop.Application", &cls)) &&
            SUCCEEDED(GetActiveObject(cls, nullptr, &obj)) && SUCCEEDED(obj.As(&app)),
        "请先启动 Photoshop，并确认已注册 COM 接口");
  DISPID id;
  LPOLESTR method = const_cast<LPOLESTR>(L"DoJavaScript");
  check(SUCCEEDED(app->GetIDsOfNames(IID_NULL, &method, 1, LOCALE_USER_DEFAULT, &id)),
        "Photoshop 不支持脚本");
  VARIANT arg{};
  arg.vt = VT_BSTR;
  arg.bstrVal = SysAllocString(wide(code).c_str());
  DISPPARAMS params{&arg, nullptr, 1, 0};
  VARIANT output{};
  HRESULT hr = app->Invoke(id, IID_NULL, LOCALE_USER_DEFAULT, DISPATCH_METHOD, &params, &output, nullptr,
                           nullptr);
  string text = output.vt == VT_BSTR && output.bstrVal ? utf(output.bstrVal) : "";
  VariantClear(&output);
  VariantClear(&arg);
  check(SUCCEEDED(hr), "Photoshop 脚本执行失败，请退出模态操作后重试");
  return text;
}
J bridge(string op, J &a) {
  static mutex serial;
  lock_guard<mutex> held(serial);
  auto dir = root / "bridge";
  auto reply = dir / "reply.txt";
  auto source = [&](string name) {
    string s = readFile(bin / "scripts" / name);
    replaceAll(s, "#target photoshop", "");
    replaceAll(s, "__ROOT__", pathJS(dir));
    replaceAll(s, "__REPLY__", pathJS(reply));
    return s;
  };
  if (op == "openImage") {
    photoshop("app.open(new File(" + J(pathJS(imagePath(a.at(0)))).dump(-1, ' ', true) + "));");
    return {{"ok", true}};
  }
  if (op == "probe" || op == "layer")
    return photoshop(source(op + ".jsx"));
  if (op == "adjust" || op == "progress") {
    J cfg = a.at(0);
    if (op == "adjust" && cfg.contains("mask"))
      cfg["mask"] = pathJS(imagePath(cfg.at("mask")));
    auto code = source(op + ".jsx");
    replaceAll(code, "\"FIXED_CONFIG\"", cfg.dump(-1, ' ', true));
    return photoshop(code);
  }
  if (op == "capture") {
    fs::remove(reply);
    if (a.size() > 2 && a.at(2).is_object()) {
      const auto &h = a.at(2);
      J prior = {{"docId",h.at("docId")},{"docName",h.at("docName")},
                 {"width",h.at("width")},{"height",h.at("height")},{"bounds",h.at("bounds")},
                 {"maskFile",pathJS(imagePath(h.at("maskFile")))},{"rectangle",h.at("rectangle")}};
      auto code = source(a.at(0) == true ? "restoreCopy.jsx" : "restore.jsx");
      replaceAll(code, "\"__PREVIOUS_SELECTION__\"", prior.dump(-1,' ',true));
      photoshop(code);
    } else {
      photoshop(source(a.size() > 1 && a.at(1) == true
                           ? (a.at(0) == true ? "selectionCopy.jsx" : "selection.jsx")
                           : (a.at(0) == true ? "copy.jsx" : "capture.jsx")));
    }
    auto id = readFile(reply);
    if (id.substr(0, 3) == "\xef\xbb\xbf")
      id.erase(0, 3);
    check(id.find_first_not_of("0123456789_") == string::npos, id);
    auto job = dir / "jobs" / token(id);
    auto h = J::parse(readFile(job / "handoff.json"));
    check(h.at("token") == id);
    for (string kind : {"source", "mask"}) {
      auto file = id + "_" + kind;
      save(imagePath(file), readFile(job / (kind + ".png")));
      h[kind + "File"] = file;
    }
    return h;
  }
  auto cmd = a.at(0);
  cmd["inlinePostCheck"] = true;
  string id = token(cmd.at("commandId"));
  auto result = dir / "commands" / (id + ".result.json");
  fs::remove(result);
  cmd["maskFile"] = pathJS(imagePath(cmd.at("maskFile")));
  for (auto &layer : cmd.at("layers"))
    layer["file"] = pathJS(imagePath(layer.at("file")));
  auto code = source("place.jsx");
  // UUIDs are valid file names, but hyphens are operators in ExtendScript.
  // Substitute the function name before injecting the document's JSON.
  string suffix = id;
  replaceAll(suffix, "-", "_");
  replaceAll(code, "__aifp_wb_FIXED_ID", "__aifp_wb_" + suffix);
  replaceAll(code, "{\"commandId\":\"FIXED_ID\"}", cmd.dump(-1, ' ', true));
  photoshop(code);
  auto r = J::parse(readFile(result));
  check(r.at("commandId") == id);
  return r;
}
