import AppKit
import ServiceManagement
import UniformTypeIdentifiers
import WebKit

let args = CommandLine.arguments
if args.dropFirst().first == "--png", args.count == 3, let limit = Int(args[2]),
  (0...4096).contains(limit)
{
  do {
    try convertPNG(width: 0, height: 0, limit: limit)
    exit(0)
  } catch { exit(1) }
}
if args.contains("--mcp-stdio") { relay() }
signal(SIGPIPE, SIG_IGN)
let app = NSApplication.shared
let identity = Bundle.main.bundleIdentifier!
if NSRunningApplication.runningApplications(withBundleIdentifier: identity)
  .first(where: { $0.processIdentifier != getpid() && !$0.isTerminated }) != nil
{
  if !args.contains("--mcp-background") {
    let token = args.firstIndex(of: "--handoff").flatMap {
      args.indices.contains($0 + 1) ? args[$0 + 1] : nil
    }
    DistributedNotificationCenter.default().postNotificationName(
      .init(identity + ".reopen"), object: nil, userInfo: ["token": token ?? ""],
      deliverImmediately: true)
  }
  exit(0)
}

final class DealerWebView: WKWebView {
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

@MainActor
final class Dealer: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate,
  WKScriptMessageHandlerWithReply
{
  #if TEST_UI
    static let testData = WKWebsiteDataStore.nonPersistent()
  #endif
  let core = Backend()
  var main: NSWindow?, panel: NSWindow?
  var enabled = true, pinned = false, ready = false, quitting = false, stopping = false
  lazy var rail = Rail { [unowned self] in self.open("tool", floating: true, fromRail: true) }
  let renderer = resources.appendingPathComponent("src/renderer")
  private let preload = try! String(
    contentsOf: resources.appendingPathComponent("src/main/preload.js"), encoding: .utf8)
  var pendingRoute: String?
  var menuMonitor: Any?
  var dragStart: NSPoint?
  var loginLaunch = false
  func application(_ application: NSApplication, open urls: [URL]) {
    guard let url = urls.first, url.scheme == "aipokerdealer",
      let route = url.host, ["tool", "dealer", "studio"].contains(route)
    else { return }
    if ready { routeTo(route) } else { pendingRoute = route }
  }
  func routeTo(_ route: String) {
    if route == "tool" {
      if !rail.present() { open("tool", floating: true) }
    } else {
      open(route)
    }
  }
  func photoshopApps() -> [NSRunningApplication] {
    NSWorkspace.shared.runningApplications.filter {
      !$0.isTerminated && $0.bundleIdentifier?.lowercased() == "com.adobe.photoshop"
    }
  }
  private var quitWithPS: Bool {
    get { UserDefaults.standard.bool(forKey: "QuitWithPhotoshop") }
    set { UserDefaults.standard.set(newValue, forKey: "QuitWithPhotoshop") }
  }
  private var reopeningPS = false
  private var pendingExit: DispatchWorkItem?
  @objc private func photoshopChanged(_ notification: Notification) {
    guard let ps = notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
      ps.bundleIdentifier?.lowercased() == "com.adobe.photoshop" else { return }
    pendingExit?.cancel()
    pendingExit = nil
    if notification.name == NSWorkspace.didTerminateApplicationNotification && quitWithPS && !reopeningPS {
      checkExitWhenIdle()
    }
  }
  private func checkExitWhenIdle() {
    let work = DispatchWorkItem { [weak self] in
      guard let self, self.quitWithPS, !self.reopeningPS, !self.quitting,
        self.photoshopApps().isEmpty else { return }
      self.core.send(["type": "checkIdle"])
    }
    pendingExit = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 1, execute: work)
  }
  func openPhotoshop(_ path: String, _ id: Int) async {
    reopeningPS = true
    defer { reopeningPS = false }
    let url = URL(fileURLWithPath: path, isDirectory: true)
    func fail(_ error: String) { core.send(["type": "reply", "id": id, "error": error]) }
    guard Bundle(url: url)?.bundleIdentifier?.lowercased() == "com.adobe.photoshop" else {
      return fail("未找到对应的 Photoshop")
    }
    if let old = photoshopApps().first(where: { $0.bundleURL?.path == path }) {
      guard old.terminate() else { return fail("请保存文档后重新启动 Photoshop") }
      for _ in 0..<240 where !old.isTerminated { try? await Task.sleep(nanoseconds: 250_000_000) }
      if !old.isTerminated { return fail("未退出 Photoshop，已保留打开的文档。") }
    }
    do {
      _ = try await NSWorkspace.shared.openApplication(
        at: url, configuration: NSWorkspace.OpenConfiguration())
      core.send(["type": "reply", "id": id, "value": true])
    } catch { fail("未能启动 Photoshop，请手动打开。") }
  }
  let service = SMAppService.mainApp
  var installed: Bool { Bundle.main.bundleURL.path.hasPrefix("/Applications/") }
  var login: Bool { service.status == .enabled }
  func applicationDidFinishLaunching(_ notification: Notification) {
    loginLaunch =
      NSAppleEventManager.shared().currentAppleEvent?.paramDescriptor(forKeyword: keyAEPropData)?
      .enumCodeValue == keyAELaunchedAsLogInItem
    menu()
    NotificationCenter.default.addObserver(self, selector: #selector(screensChanged(_:)),
      name: NSApplication.didChangeScreenParametersNotification, object: nil)
    for name in [NSWorkspace.didTerminateApplicationNotification, NSWorkspace.didLaunchApplicationNotification] {
      NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(photoshopChanged(_:)), name: name, object: nil)
    }
    DistributedNotificationCenter.default().addObserver(
      self, selector: #selector(reopenNotification(_:)), name: .init(identity + ".reopen"),
      object: nil)
    core.message = { [weak self] op, data, id in self?.receive(op, data, id) }
    core.exitHandler = { [weak self] in
      guard let self, !self.stopping else { return }
      self.fatalErrorDialog()
    }
    do { try core.start() } catch { fatalErrorDialog() }
  }
  func fatalErrorDialog() {
    stopping = true
    let alert = NSAlert()
    alert.messageText = "后台服务意外停止"
    alert.informativeText = "请重新打开 AI 发牌手。未完成的任务不会自动重发。"
    alert.runModal()
    if quitting { app.reply(toApplicationShouldTerminate: true) } else { app.terminate(nil) }
  }
  @objc func reopenNotification(_ n: Notification) {
    guard ready else { return }
    if let token = n.userInfo?["token"] as? String, !token.isEmpty {
      core.send(["type": "handoff", "token": token])
    } else {
      open("dealer")
    }
  }
  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool
  {
    if ready && main?.isVisible != true { open("dealer") } else { main?.makeKeyAndOrderFront(nil) }
    return false
  }
  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    if stopping || !ready { return .terminateNow }
    if !quitting {
      quitting = true
      core.send(["type": "terminate"])
    }
    return .terminateLater
  }
  func applicationWillTerminate(_ notification: Notification) {
    stopping = true
    core.stop()
  }
  private var menuLanguage = "zh-CN"
  func menu() {
    let translated: [String:[String]] = [
      "en":["AI Dealer","Hide AI Dealer","Quit AI Dealer","Edit","Undo","Redo","Cut","Copy","Paste","Select All","Workspace","AI Studio","Pop out panel","Window","Close","Minimize"],
      "ja":["AI ディーラー","AI ディーラーを隠す","AI ディーラーを終了","編集","取り消す","やり直す","カット","コピー","貼り付け","すべて選択","ワークスペース","AI スタジオ","ミニパネル","ウインドウ","閉じる","しまう"],
      "ko":["AI 딜러","AI 딜러 가리기","AI 딜러 종료","편집","실행 취소","다시 실행","잘라내기","복사","붙여넣기","모두 선택","작업 공간","AI 스튜디오","미니 패널","윈도우","닫기","최소화"],
      "zh-Hant":["AI 發牌手","隱藏 AI 發牌手","結束 AI 發牌手","編輯","還原","重做","剪下","複製","貼上","全選","工作區","AI 創作台","小面板","視窗","關閉","最小化"]
    ]
    let labels = ["AI 发牌手","隐藏 AI 发牌手","退出 AI 发牌手","编辑","撤销","重做","剪切","复制","粘贴","全选","工作区","AI 创作台","AI 小面板","窗口","关闭","最小化"]
    let localized = Dictionary(uniqueKeysWithValues:zip(labels, translated[menuLanguage] ?? labels))
    func text(_ key: String) -> String { localized[key] ?? key }
    let bar = NSMenu()
    func make(_ title: String) -> NSMenu {
      let item = NSMenuItem()
      let list = NSMenu(title: text(title))
      item.submenu = list
      bar.addItem(item)
      return list
    }
    let appMenu = make("AI 发牌手")
    appMenu.addItem(
      withTitle: text("隐藏 AI 发牌手"), action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    appMenu.addItem(
      withTitle: text("退出 AI 发牌手"), action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    let edit = make("编辑")
    for (label, selector, key) in [
      ("撤销", "undo:", "z"), ("重做", "redo:", "Z"), ("剪切", "cut:", "x"), ("复制", "copy:", "c"),
      ("粘贴", "paste:", "v"), ("全选", "selectAll:", "a"),
    ] {
      edit.addItem(withTitle: text(label), action: Selector(selector), keyEquivalent: key)
    }
    let workspace = make("工作区")
    for (i, label) in ["AI 发牌手", "AI 创作台", "AI 小面板"].enumerated() {
      let item = workspace.addItem(
        withTitle: text(label), action: #selector(switchTab(_:)), keyEquivalent: String(i + 1))
      item.target = self
      item.tag = i
    }
    let win = make("窗口")
    win.addItem(withTitle: text("关闭"), action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    win.addItem(
      withTitle: text("最小化"), action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    app.windowsMenu = win
    app.mainMenu = bar
  }
  @objc func switchTab(_ sender: NSMenuItem) {
    if ready { show(["dealer", "studio", "tool"][sender.tag]) }
  }
  func show(_ view: String) {
    if ["dealer", "studio", "tool"].contains(view) {
      routeTo(view)
    }
  }
  func event(_ data: Any, to win: NSWindow?) {
    guard let web = win?.contentView as? WKWebView else { return }
    web.callAsyncJavaScript(
      "window.dispatchEvent(new CustomEvent('core-event',{detail:payload}))",
      arguments: ["payload": data], in: nil, in: .page, completionHandler: nil)
  }
  @discardableResult func open(_ view: String, floating: Bool = false, fromRail: Bool = false)
    -> NSWindow
  {
    if let existing = floating ? panel : main {
      if !fromRail && rail.isLinked(existing) { rail.reveal() }
      if existing.isMiniaturized { existing.deminiaturize(nil) }
      existing.makeKeyAndOrderFront(nil)
      app.activate(ignoringOtherApps: true)
      if !floating { event(["type": "route", "view": view], to: existing) }
      return existing
    }
    let config = WKWebViewConfiguration()
    #if TEST_UI
      config.websiteDataStore = Dealer.testData
    #endif
    let hub = config.userContentController
    #if TEST_UI
      hub.addUserScript(
        WKUserScript(
          source:
            "window.addEventListener('error',e=>window.webkit.messageHandlers.dealer.postMessage({error:e.message+' '+e.lineno}));window.addEventListener('unhandledrejection',e=>window.webkit.messageHandlers.dealer.postMessage({error:String(e.reason)}));",
          injectionTime: .atDocumentStart, forMainFrameOnly: true))
    #endif
    let initial = "window.dealerRoute='view=\(view)&float=\(floating)'\n"
    hub.addUserScript(
      WKUserScript(
        source: initial + ";\n" + preload, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    hub.addScriptMessageHandler(self, contentWorld: .page, name: "dealer")
    let web = DealerWebView(frame: .zero, configuration: config)
    web.navigationDelegate = self
    let area = NSScreen.main?.visibleFrame ?? CGRect(x: 0, y: 0, width: 1280, height: 800)
    let rect = NSRect(
      x: 0, y: 0, width: min(area.width, floating ? 372 : 1180),
      height: min(area.height - 30, floating ? min(900, area.height * 0.86) : 820))
    let w = NSWindow(
      contentRect: rect, styleMask: [.titled, .closable, .resizable, .miniaturizable],
      backing: .buffered, defer: false)
    w.title = floating ? "AI发牌手" : "AI 发牌手 · 1.0.0 · 100001"
    w.isReleasedWhenClosed = false
    w.delegate = self
    w.contentMinSize = floating ? NSSize(width: 312, height: 396) : NSSize(width: 830, height: 570)
    w.contentView = web
    w.center()
    if floating {
      w.setFrameTopLeftPoint(NSPoint(x: area.maxX - w.frame.width, y: area.maxY - 28))
      panel = w
      if pinned { w.level = .floating }
      core.send(["type": "layout", "detached": true])
    } else {
      main = w
    }
    #if !TEST_UI
    if floating {
      _ = w.setFrameUsingName("ToolFrame")
      keepOnScreen(w)
    } else { w.setFrameAutosaveName("StudioFrame") }
    #endif
    web.loadFileURL(renderer.appendingPathComponent("index.html"), allowingReadAccessTo: renderer)
    w.makeKeyAndOrderFront(nil)
    app.activate(ignoringOtherApps: true)
    return w
  }
  @objc private func screensChanged(_ notification: Notification) {
    if let panel { keepOnScreen(panel) }
    rail.screensChanged()
  }
  private var beforeExpand: [ObjectIdentifier:NSRect] = [:]
  private func expandDialog(_ w:NSWindow, on:Bool) {
    let id = ObjectIdentifier(w)
    guard !w.styleMask.contains(.fullScreen) else { return }
    if on, let area = w.screen?.visibleFrame {
      beforeExpand[id] = beforeExpand[id] ?? w.frame
      if w === panel { rail.temporarySize = true }
      w.setFrame(area, display:true)
    } else if let old = beforeExpand[id] {
      w.setFrame(old, display:true)
      keepOnScreen(w)
      beforeExpand.removeValue(forKey:id)
      if w === panel { rail.temporarySize = beforeSettings[id] != nil }
    }
  }
  private func saveNormalPanel(_ w:NSWindow) {
    #if !TEST_UI
    guard w === panel, w.isVisible, !w.isMiniaturized, !w.inLiveResize,
      !w.styleMask.contains(.fullScreen), beforeSettings[ObjectIdentifier(w)] == nil,
      beforeExpand[ObjectIdentifier(w)] == nil else { return }
    w.saveFrame(usingName:"ToolFrame")
    #endif
  }
  private var beforeSettings: [ObjectIdentifier: NSRect] = [:]
  private func fitSettings(_ w: NSWindow, height: CGFloat) {
    let id = ObjectIdentifier(w)
    if beforeExpand[id] != nil {
      if height <= 0, let normal = beforeSettings.removeValue(forKey:id) { beforeExpand[id] = normal }
      return
    }
    guard height > 0 else {
      if let frame = beforeSettings[id], !w.styleMask.contains(.fullScreen) {
        w.setFrame(frame, display: true)
      }
      beforeSettings.removeValue(forKey: id)
      if w === panel { rail.temporarySize = false }
      return
    }
    guard let area = w.screen?.visibleFrame, !w.inLiveResize, !w.styleMask.contains(.fullScreen) else { return }
    let original = beforeSettings[id] ?? w.frame
    let chrome = w.frame.height - w.contentLayoutRect.height
    let h = min(area.height, max(original.height, ceil(height) + chrome))
    let width = min(area.width, max(original.width, 530))
    let frame = NSRect(x: min(area.maxX-width, max(area.minX, round(original.midX-width/2))),
                       y: min(area.maxY-h, max(area.minY, round(original.midY-h/2))), width: width, height: h)
    beforeSettings[id] = original
    if w === panel { rail.temporarySize = true }
    if frame != w.frame { w.setFrame(frame, display: true) }
  }
  func windowDidEndLiveResize(_ notification: Notification) {
    if let w = notification.object as? NSWindow, w === panel { saveNormalPanel(w); return }
  }
  func windowDidMove(_ notification: Notification) {
    if let window = notification.object as? NSWindow, window === panel, !rail.temporarySize {
      rail.moved(window)
      saveNormalPanel(window)
    }
  }
  func windowWillClose(_ notification: Notification) {
    guard let win = notification.object as? NSWindow else { return }
    saveNormalPanel(win)
    beforeExpand.removeValue(forKey:ObjectIdentifier(win))
    beforeSettings.removeValue(forKey: ObjectIdentifier(win))
    if win === panel {
      rail.temporarySize = false
      rail.unlink()
      panel = nil
      core.send(["type": "layout", "detached": false])
    }
    if win === main { main = nil }
    if let web = win.contentView as? WKWebView {
      web.configuration.userContentController.removeScriptMessageHandler(
        forName: "dealer", contentWorld: .page)
    }
  }
  func webView(
    _ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    let dest = navigationAction.request.url
    let allowed =
      dest?.isFileURL == true && dest?.path == renderer.appendingPathComponent("index.html").path
      && navigationAction.targetFrame?.isMainFrame == true
    #if TEST_UI
      print("Navigation", dest?.lastPathComponent ?? "none", allowed)
    #endif
    decisionHandler(allowed ? .allow : .cancel)
  }
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
  func userContentController(
    _ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
    replyHandler: @escaping (Any?, String?) -> Void
  ) {
    #if TEST_UI
      if let err = (message.body as? Message)?["error"] {
        print("JS", err)
        replyHandler(nil, nil)
        return
      }
    #endif
    guard message.frameInfo.isMainFrame, message.webView?.url?.isFileURL == true,
      message.webView?.url?.path == renderer.appendingPathComponent("index.html").path,
      let body = message.body as? Message, let key = body["channel"] as? String,
      let params = body["args"] as? [Any]
    else {
      replyHandler(nil, "无效请求")
      return
    }
    if let w = message.webView?.window, w === main || w === panel {
      if key == "ui:expandDialog", let on = params.first as? Bool {
        expandDialog(w, on:on)
        replyHandler(true,nil)
        return
      }
      if key == "ui:fitSettings", let height = params.first as? NSNumber {
        fitSettings(w, height: CGFloat(truncating: height))
        replyHandler(true, nil)
        return
      }
      if key == "ui:appearance", let dark = params.first as? Bool, params.count == 3, let title = params[1] as? String, let lang = params[2] as? String {
        if menuLanguage != lang { menuLanguage = lang; menu() }
        w.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        w.titlebarAppearsTransparent = true
        let shade: CGFloat = w === panel ? (dark ? 0.26 : 0.78) : (dark ? 0.216 : 0.96)
        w.backgroundColor = NSColor(srgbRed: shade, green: shade, blue: shade, alpha: 1)
        w.title = w === panel ? title : title + " · 1.0.0 · 100001"
        replyHandler(true, nil)
        return
      }
    }
    core.invoke(key, params, reply: replyHandler)
  }
  func alert(_ options: Message) -> Message {
    app.activate(ignoringOtherApps: true)
    let box = NSAlert()
    box.messageText = options["message"] as? String ?? "请确认操作"
    box.informativeText = options["detail"] as? String ?? ""
    let labels = options["buttons"] as? [String] ?? ["允许这一次", "取消"]
    for (i, label) in labels.enumerated() {
      let button = box.addButton(withTitle: label)
      button.keyEquivalent = i == 1 ? "\u{1b}" : ""
      if i == 1 { box.window.defaultButtonCell = button.cell as? NSButtonCell }
    }
    box.window.level = .modalPanel
    return ["response": box.runModal() == .alertFirstButtonReturn ? 0 : 1]
  }
  func setLogin(_ on: Bool) throws {
    guard installed else { throw CocoaError(.fileNoSuchFile) }
    if on && !login { try service.register() }
    if !on && service.status != .notRegistered { try service.unregister() }
    UserDefaults.standard.set(true, forKey: "LoginConfigured")
  }
  func receive(_ op: String, _ payload: Any?, _ id: Int?) {
    let data = payload as? Message ?? [:]
    let value = payload as? String ?? ""
    var result: Any = NSNull()
    var failure = "操作未完成"
    do {
      switch op {
      case "ready":
        enabled = data["enabled"] as? Bool ?? true
        pinned = data["pinned"] as? Bool ?? false
        ready = true
        rail.setEnabled(enabled)
        #if !TEST_UI
          menuMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .leftMouseUp])
          { [weak self] mouse in
            guard
              NSWorkspace.shared.frontmostApplication?.bundleIdentifier?.lowercased()
                == "com.adobe.photoshop"
            else { return }
            if mouse.type == .leftMouseDown {
              self?.dragStart = NSEvent.mouseLocation
            } else if let start = self?.dragStart {
              let end = NSEvent.mouseLocation
              self?.dragStart = nil
              if hypot(start.x - end.x, start.y - end.y) > 2 {
                self?.core.send(["type": "selectionHint"])
              } else {
                self?.core.send(["type": "layerHint"])
              }
            }
          }
        #endif
        if let route = pendingRoute {
          pendingRoute = nil
          routeTo(route)
        } else if !loginLaunch && !args.contains("--mcp-background") {
          if let n = args.firstIndex(of: "--handoff"), args.indices.contains(n + 1) {
            core.send(["type": "handoff", "token": args[n + 1]])
          } else if args.contains("--panel") {
            open("tool", floating: true)
          } else {
            open("dealer")
          }
        }
        #if TEST_UI
          runUITests(self)
        #endif
      case "show": show(value)
      case "event":
        if let payload {
          event(payload, to: main)
          event(payload, to: panel)
        }
      case "layout":
        if value == "collapse", let panel { rail.collapse(panel) }
        if value == "detach" { routeTo("tool") }
        if value == "dock" {
          panel?.close()
          open("tool")
        }
        if value == "focus" { show("tool") }
      case "pin":
        pinned = payload as? Bool ?? false
        if let panel, !rail.isLinked(panel) { panel.level = pinned ? .floating : .normal }
      case "rail":
        if value == "enable" || value == "disable" {
          enabled = value == "enable"
          rail.setEnabled(enabled)
        }
        if value == "reset" { rail.reset() }
        if value.hasPrefix("login-") {
          failure = "请先将应用放入「应用程序」，再检查系统设置中的登录项权限。"
          try setLogin(value == "login-on")
        }
        if value == "quit-on" || value == "quit-off" {
          quitWithPS = value == "quit-on"
          pendingExit?.cancel()
          pendingExit = nil
        }
        result = ["login": login, "enabled": enabled, "quitWithPS": quitWithPS, "available": true, "error": ""]
      case "idle":
        guard pendingExit != nil, quitWithPS, !quitting, !reopeningPS, photoshopApps().isEmpty else { return }
        if payload as? Bool == true {
          pendingExit = nil
          app.terminate(nil)
        } else { checkExitWhenIdle() }
      case "terminate":
        stopping = payload as? Bool ?? false
        quitting = false
        app.reply(toApplicationShouldTerminate: stopping)
      case "alert": result = alert(data)
      case "export":
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.png]
        panel.nameFieldStringValue = value
        let accepted = panel.runModal() == .OK
        result = ["canceled": !accepted, "filePath": panel.url?.path ?? ""]
      case "import":
        let panel = NSOpenPanel()
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = data["multiple"] as? Bool ?? false
        panel.allowedContentTypes = [.png, .jpeg, .webP]
        let accepted = panel.runModal() == .OK
        result = ["canceled": !accepted, "filePaths": panel.urls.map(\.path)]
      case "psStarted":
        if let started = photoshopApps().first(where: { $0.bundleURL?.path == value })?.launchDate {
          result = started.timeIntervalSince1970 * 1000
        }
      case "psApps":
        var running: [String: Int32] = [:]
        for instance in photoshopApps() {
          if let path = instance.bundleURL?.path { running[path] = instance.processIdentifier }
        }
        result = running
      case "openPS":
        if let id { Task { await self.openPhotoshop(value, id) } }
        return
      case "uxp":
        let ccx = resources.appendingPathComponent("AIPokerDealer.ccx")
        guard let installer = NSWorkspace.shared.urlForApplication(toOpen: ccx),
          Bundle(url: installer)?.bundleIdentifier?.lowercased().hasPrefix("com.adobe.") == true
        else {
          NSWorkspace.shared.activateFileViewerSelecting([ccx])
          if let id {
            core.send([
              "type": "reply", "id": id,
              "error": "未检测到 Adobe 安装器，已定位 CCX 文件。停靠面板需 Creative Cloud 桌面版。",
            ])
          }
          return
        }
        result = NSWorkspace.shared.open(ccx)
      case "copy":
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(value, forType: .string)
      case "paste":
        if let image = NSImage(pasteboard: .general), let tiff = image.tiffRepresentation,
          let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:])
        {
          result = png.base64EncodedString()
        } else {
          result = ""
        }
      case "hasSecret", "getSecret", "putSecret":
        failure = "无法访问此服务商的本机钥匙串。"
        if op == "hasSecret" { result = try hasSecret(provider: value) }
        if op == "getSecret" { result = try readSecret(provider: value) }
        if op == "putSecret", let provider = data["provider"] as? String,
          let secret = data["value"] as? String
        {
          try saveSecret(provider: provider, value: secret)
        }
      default: return
      }
      if let id { core.send(["type": "reply", "id": id, "value": result]) }
    } catch {
      if let id { core.send(["type": "reply", "id": id, "error": failure]) }
    }
  }
}
let delegate = MainActor.assumeIsolated { Dealer() }
app.setActivationPolicy(.regular)
app.delegate = delegate
app.run()
