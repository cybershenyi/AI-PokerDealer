import WebKit
import AppKit

@MainActor
func keepOnScreen(_ window: NSWindow) {
  guard let area = (window.screen ?? NSScreen.main)?.visibleFrame else { return }
  var f = window.frame
  f.size.width = min(f.width, area.width)
  f.size.height = min(f.height, area.height)
  f.origin.x = min(max(f.minX, area.minX), area.maxX - f.width)
  f.origin.y = min(max(f.minY, area.minY), area.maxY - f.height)
  if f != window.frame { window.setFrame(f, display: true) }
}

private let railSide: CGFloat = 32

// Keep all layout and mouse coordinates in AppKit points (origin at bottom left).
private struct RailLayout: Equatable {
  let host: CGRect
  let area: CGRect

  var track: CGRect {
    // Leave room for Photoshop's menu and options bars.
    let workspace = CGRect(x: host.minX, y: host.minY, width: host.width, height: host.height - 86)
    return workspace.intersection(area).insetBy(dx: railSide / 2, dy: railSide / 2)
  }

  func center(_ point: CGPoint) -> CGPoint {
    let limits = track
    return CGPoint(
      x: min(max(point.x.rounded(), limits.minX), limits.maxX),
      y: min(max(point.y.rounded(), limits.minY), limits.maxY))
  }

  func icon(_ offset: CGPoint?) -> CGRect {
    let right = offset?.x ?? min(283, host.width * 0.34)
    let down = offset.map { $0.y * host.height } ?? 174
    let p = center(CGPoint(x: host.maxX - right, y: host.maxY - down))
    return CGRect(x: p.x - railSide / 2, y: p.y - railSide / 2, width: railSide, height: railSide)
  }

  func tool(beside icon: CGRect, size: CGSize) -> CGRect {
    let width = min(size.width, area.width)
    let height = min(size.height, area.height, max(396, host.height - 80))
    var x = icon.minX - 6 - width
    if x < area.minX && icon.maxX + 6 + width <= area.maxX { x = icon.maxX + 6 }
    x = min(max(x, area.minX), area.maxX - width)
    let highest = min(area.maxY, max(host.maxY - 72, area.minY + height))
    let lowest = max(host.minY, area.minY) + height
    let top = min(highest, max(icon.maxY + 48, lowest))
    return CGRect(x: x, y: top - height, width: width, height: height)
  }

  // Only on-screen geometry is used. Ignore palettes, sheets and splash windows.
  static func current(pid: pid_t) -> RailLayout? {
    let screens = NSScreen.screens
    guard let primary = screens.first,
      let windows = CGWindowListCopyWindowInfo(
        [.optionOnScreenOnly, .excludeDesktopElements],
        kCGNullWindowID) as? [[String: Any]]
    else { return nil }
    var best = CGRect.zero
    for window in windows
    where window[kCGWindowOwnerPID as String] as? pid_t == pid
      && window[kCGWindowLayer as String] as? Int == 0
    {
      guard let bounds = window[kCGWindowBounds as String] as? [String: Any],
        let rect = CGRect(dictionaryRepresentation: bounds as CFDictionary),
        rect.width >= 480, rect.height >= 370
      else { continue }
      if rect.width * rect.height > best.width * best.height { best = rect }
    }
    guard !best.isEmpty else { return nil }
    let host = CGRect(
      x: best.minX, y: primary.frame.maxY - best.maxY,
      width: best.width, height: best.height)
    func overlap(_ screen: NSScreen) -> CGFloat {
      let rect = screen.frame.intersection(host)
      return rect.width * rect.height
    }
    guard let screen = screens.max(by: { overlap($0) < overlap($1) }) else { return nil }
    let layout = RailLayout(host: host, area: screen.visibleFrame)
    return layout.track.isEmpty ? nil : layout
  }
}

private final class RailPanel: NSPanel {
  override var canBecomeKey: Bool { false }
  override var canBecomeMain: Bool { false }

  init(button: NSView) {
    super.init(
      contentRect: button.frame, styleMask: [.borderless, .nonactivatingPanel],
      backing: .buffered, defer: true)
    title = "AI 发牌手 · Photoshop 入口"
    isFloatingPanel = true
    level = NSWindow.Level(rawValue: NSWindow.Level.floating.rawValue + 1)
    collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
    isExcludedFromWindowsMenu = true
    hidesOnDeactivate = false
    isMovable = false
    hasShadow = false
    isOpaque = false
    backgroundColor = .clear
    contentView = button
  }
}

private final class RailButton: NSView {
  weak var rail: Rail?
  var restore: (() -> Void)?
  private var startPoint: CGPoint?
  private var origin = CGPoint.zero
  var hovered = false { didSet { needsDisplay = true } }
  private let image = Bundle.main.resourceURL.flatMap {
    NSImage(contentsOf: $0.appendingPathComponent("src/renderer/art/bubble.ico"))
  }

  init() {
    super.init(frame: CGRect(x: 0, y: 0, width: railSide, height: railSide))
    toolTip = "AI 发牌手 · 单击展开或收起，拖动调整位置"
    setAccessibilityElement(true)
    setAccessibilityRole(.button)
    setAccessibilityLabel("AI 发牌手")
    addTrackingArea(
      NSTrackingArea(
        rect: bounds, options: [.activeAlways, .mouseEnteredAndExited],
        owner: self, userInfo: nil))
  }

  required init?(coder: NSCoder) { nil }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func resetCursorRects() { addCursorRect(bounds, cursor: .pointingHand) }
  override func mouseEntered(with event: NSEvent) { hovered = true }
  override func mouseExited(with event: NSEvent) { hovered = false }
  override func mouseDown(with event: NSEvent) {
    if restore != nil, let window {
      startPoint = NSEvent.mouseLocation
      origin = window.frame.origin
    } else { rail?.press(at: NSEvent.mouseLocation) }
  }
  override func mouseDragged(with event: NSEvent) {
    if let p = startPoint {
      let q = NSEvent.mouseLocation
      window?.setFrameOrigin(CGPoint(x: origin.x + q.x - p.x, y: origin.y + q.y - p.y))
      return
    }
    rail?.move(to: NSEvent.mouseLocation, released: false)
  }
  override func mouseUp(with event: NSEvent) {
    if let p = startPoint {
      startPoint = nil
      let q = NSEvent.mouseLocation
      if hypot(q.x - p.x, q.y - p.y) <= 4 {
        window?.setFrameOrigin(origin)
        restore?()
      } else if let window {
        keepOnScreen(window)
        window.saveFrame(usingName: "DealerMini")
      }
      return
    }
    rail?.move(to: NSEvent.mouseLocation, released: true)
  }
  override func accessibilityPerformPress() -> Bool {
    if let restore { restore() } else { rail?.toggle() }
    return true
  }

  override func draw(_ dirtyRect: NSRect) {
    bounds.fill(using: .clear)
    let expanded = rail?.expanded == true
    if hovered || expanded {
      let path = NSBezierPath(ovalIn: bounds.insetBy(dx: 0.5, dy: 0.5))
      (expanded
        ? NSColor(srgbRed: 0.086, green: 0.47, blue: 0.79, alpha: 1)
        : NSColor(srgbRed: 0.46, green: 0.63, blue: 0.82, alpha: 0.35)).setFill()
      path.fill()
      NSColor(srgbRed: expanded ? 0.67 : 0.54, green: expanded ? 0.85 : 0.76, blue: 1, alpha: 1)
        .setStroke()
      path.stroke()
    }
    let inset: CGFloat = rail?.pressed == true ? 4.3 : 3
    let circle = NSBezierPath(ovalIn: bounds.insetBy(dx: inset, dy: inset))
    circle.addClip()
    image?.draw(in: circle.bounds)
  }
}

@MainActor
final class Rail {
  private static let toolKey = "PhotoshopRail.tool"
  private var toolAnchor: CGPoint?
  private var placedFrame: CGRect?
  private var moving = false
  private var moveCheck: DispatchWorkItem?
  private static let positionKey = "PhotoshopRail.position"
  private let showTool: () -> NSWindow
  private let button = RailButton()
  private let miniButton = RailButton()
  private lazy var mini = RailPanel(button: miniButton)
  func dismissMini() {
    if miniButton.restore != nil {
      mini.orderOut(nil)
      miniButton.restore = nil
    }
  }
  private lazy var panel = RailPanel(button: button)
  private weak var tool: NSWindow?
  private var original: (level: NSWindow.Level, behavior: NSWindow.CollectionBehavior)?
  private var requestedSize = CGSize.zero
  private var fittedSize = CGSize.zero
  private var enabled = false
  private var photoshop: NSRunningApplication?
  private var recovery: DispatchSourceTimer?
  private var timer: DispatchSourceTimer?
  private var layout: RailLayout?
  private var offset: CGPoint?
  private var drag: (start: CGPoint, center: CGPoint, position: CGPoint?)? {
    didSet { button.needsDisplay = true }
  }
  fileprivate var pressed: Bool { drag != nil }
  fileprivate private(set) var expanded = false {
    didSet {
      button.needsDisplay = true
      button.setAccessibilityExpanded(expanded)
    }
  }

  init(showTool: @escaping () -> NSWindow) {
    self.showTool = showTool
    if let saved = UserDefaults.standard.dictionary(forKey: Self.positionKey),
      let x = saved["right"] as? Double, let y = saved["y"] as? Double,
      x.isFinite, (0...1).contains(y)
    {
      offset = CGPoint(x: x, y: y)
    }
    if let saved = UserDefaults.standard.dictionary(forKey: Self.toolKey),
      let x = saved["x"] as? Double, let y = saved["y"] as? Double, x.isFinite, y.isFinite
    {
      toolAnchor = CGPoint(x: x, y: y)
    }
    button.rail = self
  }

  func setEnabled(_ enabled: Bool) {
    guard enabled != self.enabled else { return }
    self.enabled = enabled
    let center = NSWorkspace.shared.notificationCenter
    if enabled {
      for event in [
        NSWorkspace.didActivateApplicationNotification,
        NSWorkspace.activeSpaceDidChangeNotification,
        NSWorkspace.didLaunchApplicationNotification,
        NSWorkspace.didTerminateApplicationNotification,
        NSWorkspace.didUnhideApplicationNotification,
      ] {
        center.addObserver(
          self, selector: #selector(workspaceChanged(_:)), name: event, object: nil)
      }
      let heartbeat = DispatchSource.makeTimerSource(queue: .main)
      heartbeat.schedule(deadline: .now() + 1, repeating: 1.5, leeway: .milliseconds(200))
      heartbeat.setEventHandler { [weak self] in if self?.timer == nil { self?.update() } }
      heartbeat.resume()
      recovery = heartbeat
      update()
    } else {
      recovery?.cancel()
      recovery = nil
      center.removeObserver(self)
      stopFollowing()
      tool?.close()
      unlink()
    }
  }

  func reset() {
    NSWindow.removeFrame(usingName: "DealerMini")
    if mini.isVisible, let area = mini.screen?.visibleFrame {
      mini.setFrameOrigin(CGPoint(x:area.maxX-railSide-8, y:area.midY))
    }
    offset = nil
    drag = nil
    UserDefaults.standard.removeObject(forKey: Self.positionKey)
    follow()
  }

  func isLinked(_ window: NSWindow) -> Bool { tool === window }

  func unlink() {
    dismissMini()
    placedFrame = nil
    moving = false
    moveCheck?.cancel()
    if let original, let tool {
      tool.level = original.level
      tool.collectionBehavior = original.behavior
    }
    tool = nil
    original = nil
    expanded = false
  }

  var temporarySize = false
  func screensChanged() {
    if mini.isVisible { keepOnScreen(mini) }
    follow()
  }
  private var folding = false
  func collapse(_ win: NSWindow) {
    guard !folding else { return }
    guard !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion,
          let web = win.contentView as? WKWebView, win.isVisible else {
      finishCollapse(win)
      return
    }
    folding = true
    let config = WKSnapshotConfiguration()
    config.snapshotWidth = NSNumber(value: Double(win.frame.width))
    web.takeSnapshot(with: config) { [weak self, weak win] image, _ in
      guard let self else { return }
      self.folding = false
      guard let win, win.isVisible else { return }
      let start = win.frame
      self.finishCollapse(win)
      guard let image else { return }
      let end = self.miniButton.restore != nil ? self.mini.frame : self.panel.frame
      let ghost = NSPanel(contentRect: start, styleMask: [.borderless, .nonactivatingPanel],
                          backing: .buffered, defer: false)
      ghost.isOpaque = false
      ghost.backgroundColor = .clear
      ghost.ignoresMouseEvents = true
      ghost.level = .floating
      ghost.isReleasedWhenClosed = false
      let preview = NSImageView(frame: CGRect(origin: .zero, size: start.size))
      preview.image = image
      preview.imageScaling = .scaleAxesIndependently
      preview.wantsLayer = true
      preview.layer?.cornerRadius = 10
      preview.layer?.masksToBounds = true
      ghost.contentView = preview
      ghost.orderFrontRegardless()
      NSAnimationContext.runAnimationGroup { context in
        context.duration = 0.20
        context.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        ghost.animator().setFrame(end, display: true)
        ghost.animator().alphaValue = 0
      } completionHandler: {
        ghost.orderOut(nil)
      }
    }
  }
  private func finishCollapse(_ win: NSWindow) {

    if isLinked(win), expanded, layout != nil {
      expanded = false
      win.orderOut(nil)
      follow()
    } else {
      miniButton.restore = { [weak self, weak win] in
        self?.dismissMini()
        if self?.present() == true { return }
        win?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
      }
      mini.setFrameTopLeftPoint(NSPoint(x: win.frame.maxX - railSide, y: win.frame.maxY))
      _ = mini.setFrameUsingName("DealerMini", force: true)
      keepOnScreen(mini)
      mini.orderFrontRegardless()
      win.orderOut(nil)
    }
  }
  func reveal() {
    guard let tool else { return }
    expanded = true
    if tool.isMiniaturized { tool.deminiaturize(nil) }
    follow()
    tool.makeKeyAndOrderFront(nil)
  }

  @objc private func workspaceChanged(_ notification: Notification) {
    update()
  }

  private func update() {
    guard enabled, let front = NSWorkspace.shared.frontmostApplication else {
      stopFollowing()
      return
    }
    if front.bundleIdentifier?.lowercased() == "com.adobe.photoshop" {
      photoshop = front
    } else if front.processIdentifier != getpid() {
      stopFollowing()
      return
    } else if layout == nil {
      // A standalone launch must not attach to a background Photoshop.
      timer?.cancel()
      timer = nil
      photoshop = nil
      return
    }
    guard let photoshop, !photoshop.isTerminated, !photoshop.isHidden else {
      stopFollowing()
      return
    }
    if timer == nil {
      let source = DispatchSource.makeTimerSource(queue: .main)
      source.schedule(
        deadline: .now() + .milliseconds(250), repeating: .milliseconds(250),
        leeway: .milliseconds(60))
      source.setEventHandler { [weak self] in self?.update() }
      source.resume()
      timer = source
    }
    let current = RailLayout.current(pid: photoshop.processIdentifier)
    guard current != layout || (current != nil && miniButton.restore == nil && !expanded && !panel.isVisible) else { return }
    if let current {
      layout = current
      follow()
    } else {
      hide()
    }
  }

  private func stopFollowing() {
    timer?.cancel()
    timer = nil
    photoshop = nil
    hide()
  }

  private func hide() {
    if layout != nil { panel.orderOut(nil) }
    layout = nil
    drag = nil
    button.hovered = false
    if expanded { tool?.orderOut(nil) }
  }

  private func follow() {
    guard let layout else { return }
    let icon = layout.icon(drag?.position ?? offset)
    panel.setFrame(icon, display: true)
    if expanded || miniButton.restore != nil { panel.orderOut(nil) } else if !panel.isVisible { panel.orderFrontRegardless() }
    guard let tool, expanded, !tool.isMiniaturized else { return }
    if temporarySize { return }
    if tool.frame.size != fittedSize { requestedSize = tool.frame.size }
    if moving { return }
    var frame = layout.tool(beside: icon, size: requestedSize)
    if let a = toolAnchor {
      let area = layout.area
      let host = layout.host
      let x = a.x >= 0 ? host.maxX - a.x - frame.width : host.minX - a.x - 1
      frame.origin.x = min(max(x, area.minX), area.maxX - frame.width)
      frame.origin.y = min(max(host.maxY - a.y - frame.height, area.minY), area.maxY - frame.height)
    }
    placedFrame = frame
    if frame != tool.frame { tool.setFrame(frame, display: true) }
    placedFrame = tool.frame
    fittedSize = tool.frame.size
    if !tool.isVisible { tool.orderFrontRegardless() }
  }

  // AppKit owns title-bar tracking. Snap once on release so a drag stays free.
  func moved(_ win: NSWindow) {
    // AppKit may deliver the final move notification after mouse-up.
    guard win === tool, expanded, layout != nil, drag == nil, let placedFrame,
      win.frame.origin != placedFrame.origin, !win.inLiveResize
    else { return }
    moving = true
    settle()
  }
  private func settle() {
    moveCheck?.cancel()
    let work = DispatchWorkItem { [weak self] in
      guard let self, self.moving else { return }
      if NSEvent.pressedMouseButtons & 1 != 0 {
        self.settle()
        return
      }
      self.moving = false
      guard let layout = self.layout, let tool = self.tool else { return }
      var others = [layout.host, layout.area]
      if let primary = NSScreen.screens.first,
        let windows = CGWindowListCopyWindowInfo(
          [.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]
      {
        for w in windows
        where w[kCGWindowOwnerPID as String] as? pid_t == self.photoshop?.processIdentifier {
          if let bounds = w[kCGWindowBounds as String] as? [String: Any],
            let r = CGRect(dictionaryRepresentation: bounds as CFDictionary),
            r.width >= 80, r.height >= 80
          {
            others.append(
              CGRect(x: r.minX, y: primary.frame.maxY - r.maxY, width: r.width, height: r.height))
          }
        }
      }
      if let main = NSApp.windows.first(where: {
        $0 !== tool && $0.isVisible && $0.title.hasPrefix("AI 发牌手 · 0.")
      }) {
        others.append(main.frame)
      }
      let frame = tool.frame
      var xs = [CGFloat]()
      var ys = [CGFloat]()
      for r in others where r.insetBy(dx: -18, dy: -18).intersects(frame) {
        xs += [
          r.minX - frame.minX, r.maxX - frame.maxX, r.maxX - frame.minX + 4,
          r.minX - frame.maxX - 4,
        ]
        ys += [
          r.minY - frame.minY, r.maxY - frame.maxY, r.maxY - frame.minY + 4,
          r.minY - frame.maxY - 4,
        ]
      }
      func snap(_ values: [CGFloat]) -> CGFloat {
        let v = values.min { abs($0) < abs($1) } ?? 0
        return abs(v) <= 16 && !NSEvent.modifierFlags.contains(.option) ? v : 0
      }
      let f = frame.offsetBy(dx: snap(xs), dy: snap(ys))
      let left = max(0, f.minX - layout.host.minX)
      let right = max(0, layout.host.maxX - f.maxX)
      let x = left < right ? -left - 1 : right
      let y = layout.host.maxY - f.maxY
      self.toolAnchor = CGPoint(x: x, y: y)
      UserDefaults.standard.set(["x": Double(x), "y": Double(y)], forKey: Self.toolKey)
      self.follow()
    }
    moveCheck = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.08, execute: work)
  }
  #if TEST_UI
    func simulateLayout(_ host: CGRect) {
      layout = RailLayout(host: host, area: host)
      follow()
      if expanded { reveal() } else { toggle() }
    }
    func finishSimulation() {
      reset()
      hide()
      unlink()
    }
  #endif
  func present() -> Bool {
    dismissMini()
    if layout == nil, enabled,
      let ps = NSWorkspace.shared.runningApplications.first(where: {
        $0.bundleIdentifier?.lowercased() == "com.adobe.photoshop" && !$0.isHidden
      })
    {
      photoshop = ps
      layout = RailLayout.current(pid: ps.processIdentifier)
      update()
    }
    guard layout != nil else { return false }
    if !panel.isVisible && !expanded { follow() }
    if expanded { reveal() } else { toggle() }
    return true
  }
  fileprivate func toggle() {
    guard layout != nil else { return }
    if let tool, expanded {
      collapse(tool)
      return
    }
    let window = showTool()
    if window !== tool {
      unlink()
      tool = window
      original = (window.level, window.collectionBehavior)
      requestedSize = window.frame.size
      fittedSize = window.frame.size
      window.level = .floating
      var behavior = window.collectionBehavior
      behavior.subtract([.moveToActiveSpace, .fullScreenPrimary, .fullScreenNone])
      behavior.formUnion([.canJoinAllSpaces, .fullScreenAuxiliary])
      window.collectionBehavior = behavior
    }
    expanded = true
    follow()
  }

  fileprivate func press(at point: CGPoint) {
    guard layout != nil else { return }
    drag = (point, CGPoint(x: panel.frame.midX, y: panel.frame.midY), nil)
  }

  fileprivate func move(to point: CGPoint, released: Bool) {
    guard let layout, let drag else { return }
    let dx = point.x - drag.start.x
    let dy = point.y - drag.start.y
    if drag.position != nil || hypot(dx, dy) > 4 {
      let p = layout.center(CGPoint(x: drag.center.x + dx, y: drag.center.y + dy))
      let right = layout.host.maxX - p.x
      let y = (layout.host.maxY - p.y) / layout.host.height
      self.drag?.position = CGPoint(x: right, y: y)
      follow()
      if released {
        offset = self.drag?.position
        UserDefaults.standard.set(
          ["right": Double(right), "y": Double(y)], forKey: Self.positionKey)
      }
    } else if released {
      toggle()
    }
    if released { self.drag = nil }
  }
}
