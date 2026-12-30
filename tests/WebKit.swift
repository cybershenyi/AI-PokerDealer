#if TEST_UI
  import AppKit
  import WebKit

  private struct UIFailure: Error, CustomStringConvertible {
    let description: String
    init(_ message: String) { description = message }
  }

  @MainActor private struct WebKitTests {
    let dealer: Dealer
    let output: URL

    func waitFor(_ label: String, _ predicate: () async throws -> Bool) async throws {
      let deadline = ProcessInfo.processInfo.systemUptime + 22
      repeat {
        if try await predicate() { return }
        try await Task.sleep(nanoseconds: 80_000_000)
      } while ProcessInfo.processInfo.systemUptime < deadline
      throw UIFailure("等待超时 · \(label)")
    }

    func check(_ web: WKWebView, _ expression: String) async throws {
      try await waitFor(expression) {
        try await web.callAsyncJavaScript(
          "return !!(\(expression))", arguments: [:], in: nil, contentWorld: .page) as? Bool == true
      }
    }

    func ready(_ panel: Bool = false) async throws -> WKWebView {
      var result: WKWebView?
      try await waitFor(panel ? "独立面板" : "主窗") {
        guard let window = panel ? dealer.panel : dealer.main, window.isVisible,
          let web = window.contentView as? WKWebView, !web.isLoading,
          web.url?.lastPathComponent == "index.html"
        else { return false }
        result = web
        return true
      }
      guard let web = result else { throw UIFailure("未找到 WKWebView") }
      try await check(
        web,
        "document.readyState==='complete' && document.querySelector('main #prompt') && document.querySelector('header .mcpButton')"
      )
      return web
    }

    func click(_ web: WKWebView, _ action: String) async throws {
      let clicked = try await web.callAsyncJavaScript(
        """
        const scope = document.querySelector('dialog[open]') || document;
        const control = Array.from(scope.querySelectorAll('button[data-act]'))
          .find(b => b.dataset.act === action && !b.disabled && b.getClientRects().length);
        if (!control) return false;
        control.click();
        return true;
        """, arguments: ["action": action], in: nil, contentWorld: .page)
      guard clicked as? Bool == true else { throw UIFailure("按钮不可用 · \(action)") }
    }

    func shot(_ web: WKWebView, _ name: String) async throws {
      let report = try await web.callAsyncJavaScript(
        """
        await document.fonts.ready;
        await Promise.all(Array.from(document.images, async img => {
          await img.decode();
          if (!img.naturalWidth || !img.naturalHeight) throw Error("图片无法解码");
        }));
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        await Promise.all(document.getAnimations().map(a => a.finished.catch(() => {})));
        const errors = [];
        for (const el of document.querySelectorAll('html,header,main,main>aside,main>section,.deck,dialog[open]')) {
          const extra = el.scrollWidth - el.clientWidth;
          if (extra > 1) errors.push(el.tagName + ' 横向溢出 ' + extra + 'px');
        }
        for (const card of document.querySelectorAll(".card")) {
          const rect = card.getBoundingClientRect();
          const deck = card.closest(".deck").getBoundingClientRect();
          if (!rect.width || Math.abs(rect.width*1.4-rect.height)>1 ||
              rect.top<deck.top-1 || rect.bottom>deck.bottom+1 ||
              getComputedStyle(card.querySelector(".portrait")).objectFit !== "contain" ||
              card.classList.contains("active") !== (card.getAttribute("aria-pressed")==="true"))
            errors.push(card.dataset.act + " 牌面比例、布局或选中状态异常");
        }
        for (const button of document.querySelectorAll('header button,dialog[open] [data-act="close"]')) {
          const box = button.getBoundingClientRect();
          if (box.width < 12 || box.height < 12 || box.left < -1 || box.right > innerWidth+1 ||
              button.scrollWidth > button.clientWidth + 1) errors.push(button.dataset.act + ' 标签被裁切');
        }
        const brightness = color => color.match(/[0-9.]+/g).slice(0,3)
          .map(n => n/255).map(n => n <= 0.04045 ? n/12.92 : ((n+.055)/1.055)**2.4)
          .reduce((s,n,i) => s + n*[.2126,.7152,.0722][i],0);
        for (const node of document.querySelectorAll('header,textarea#prompt,dialog[open]')) {
          const css = getComputedStyle(node);
          const fg = brightness(css.color), bg = brightness(css.backgroundColor);
          if (parseFloat(css.fontSize) < 12 || (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05) < 4.5)
            errors.push(node.tagName + ' 文字过小或对比度不足');
        }
        for (const face of document.querySelectorAll('.card .face')) {
          const fg = brightness(getComputedStyle(face).color);
          const bg = brightness(getComputedStyle(face, '::before').backgroundColor);
          if ((Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05) < 4.5)
            errors.push(face.dataset.frame + ' 正面文字对比度不足');
        }
        return errors.join(', ');
        """, arguments: [:], in: nil, contentWorld: .page)
      let image = try await web.takeSnapshot(configuration: nil)
      guard let tiff = image.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff),
        let png = bitmap.representation(using: .png, properties: [:]),
        let decoded = NSBitmapImageRep(data: png),
        decoded.pixelsWide >= Int(web.bounds.width), decoded.pixelsHigh >= Int(web.bounds.height),
        decoded.pixelsWide > 0, decoded.pixelsHigh > 0
      else { throw UIFailure("无效截图 · \(name)") }
      try png.write(to: output.appendingPathComponent(name + ".png"), options: .atomic)
      guard let errors = report as? String, errors.isEmpty else {
        throw UIFailure("\(name) · \(report ?? "无检查结果")")
      }
      print("PASS \(name) \(decoded.pixelsWide)×\(decoded.pixelsHigh)")
      fflush(stdout)
    }

    func dialogs(_ web: WKWebView, _ prefix: String) async throws {
      for (action, selector) in [
        ("settings", "#railControls .connectionBox"),
        ("mcp", "#mcpControls [data-act=\"mcp:configure\"]"),
      ] {
        try await click(web, action)
        try await check(web, "document.querySelector('dialog[open] \(selector)')")
        if action == "settings" {
          try await check(
            web, "document.querySelectorAll('#followControls [role=switch]').length===3")
        } else {
          try await check(
            web, "document.querySelector('#mcpControls [data-act=\"mcp:copy-chat\"]')")
        }
        try await shot(web, prefix + action)
        try await click(web, "close")
        try await check(web, "!document.querySelector('dialog').open")
      }
    }

    func run() async throws {
      let main = try await ready()
      try await check(
        main,
        "document.querySelector('main.dealer') && document.querySelector('nav button').dataset.act==='view:dealer'"
      )
      let originalDark =
        try await main.callAsyncJavaScript(
          "return document.documentElement.classList.contains('dark')", arguments: [:], in: nil,
          contentWorld: .page) as? Bool == true
      if originalDark { try await click(main, "theme") }
      for theme in ["light", "dark"] {
        try await check(main, "document.documentElement.classList.contains('\(theme)')")
        for tab in ["dealer", "studio", "tool"] {
          try await click(main, "view:" + tab)
          try await click(main, "view:" + tab)
          try await check(
            main,
            "document.querySelector('main.\(tab)') && document.querySelector('nav .on').dataset.act === 'view:\(tab)'"
          )
          guard dealer.panel == nil else { throw UIFailure("重复点击标签打开了额外窗口") }
          if tab == "dealer" { try await click(main, "slots:0") }
          try await shot(main, theme + tab)
          if tab == "dealer" {
            let initial =
              try await main.callAsyncJavaScript(
                "return document.querySelector('.card').getAttribute('aria-pressed')==='true'",
                arguments: [:], in: nil, contentWorld: .page) as? Bool == true
            try await click(main, "seat:0")
            try await check(
              main,
              "document.querySelector('.card').getAttribute('aria-pressed')==='\(!initial)' && (selectedModels().some(m=>m.i===0)===\(!initial))"
            )
            try await shot(main, theme + "flip")
            try await click(main, "seat:0")
            try await check(
              main,
              "document.querySelector('.card').getAttribute('aria-pressed')==='\(initial)' && (selectedModels().some(m=>m.i===0)===\(initial))"
            )
            try await click(main, "seat-settings:0")
            try await check(
              main,
              "document.querySelector('dialog[open] select[data-provider]') && document.querySelectorAll('dialog [data-act^=\"cards:\"]').length===4"
            )
            try await shot(main, theme + "seat")
            try await click(main, "close")
            try await click(main, "slots:1")
            try await check(main, "document.querySelectorAll('.card').length === 6")
            try await shot(main, theme + "dealer6")
            try await click(main, "slots:2")
            try await check(main, "document.querySelectorAll('.card').length === 8")
            try await shot(main, theme + "dealer8")
            try await click(main, "slots:0")
          }
        }
        try await dialogs(main, theme)
        _ = try await main.callAsyncJavaScript(
          """
          const prompt = document.querySelector('#prompt');
          prompt.value = draftText;
          prompt.dispatchEvent(new Event('input', {bubbles:true}));
          """, arguments: ["draftText": "可拆测试-" + theme], in: nil, contentWorld: .page)
        try await click(main, "detach")
        let panel = try await ready(true)
        try await check(main, "document.querySelector('main.dealer')")
        try await check(
          panel,
          "document.querySelector('html.float.\(theme) main.tool #prompt')?.value === '可拆测试-\(theme)'"
        )
        try await click(main, "view:tool")
        guard dealer.panel?.contentView === panel else { throw UIFailure("悬浮面板重复创建") }
        let pinned = dealer.pinned
        try await click(panel, "pin")
        try await waitFor("切换置顶") { dealer.pinned != pinned }
        try await check(
          panel,
          "document.querySelector('[data-act=\"pin\"]').classList.contains('on') === \(!pinned)")
        try await check(
          panel,
          "document.querySelectorAll('main input[type=range][data-fusion]').length === 2 && [...document.querySelectorAll('main .fusion input')].every(x => !x.disabled && x.getBoundingClientRect().bottom < innerHeight && x.clientWidth > 55)"
        )
        let edge = theme == "light" ? 75 : 42
        let deep = theme == "light" ? 65 : 23
        _ = try await panel.callAsyncJavaScript(
          """
          for(const k of ['edge','deep']) {
            const input=document.querySelector('main [data-fusion='+k+']')
            input.value=k==='edge'?edge:deep
            for(const type of ['input','change']) input.dispatchEvent(new Event(type,{bubbles:true}))
            await fusionSave
          }
          """, arguments: ["edge": edge, "deep": deep], in: nil, contentWorld: .page)
        for web in [panel, main] {
          try await check(
            web,
            "document.querySelector('main [data-fusion=edge]').value === '\(edge)' && document.querySelector('main [data-fusion=deep]').value === '\(deep)'"
          )
        }
        try await shot(panel, theme + "floating")
        if let win = dealer.panel, let area = win.screen?.visibleFrame {
          let sim = Rail { win }
          sim.simulateLayout(area)
          let y = win.frame.minY
          win.setFrameOrigin(NSPoint(x: area.maxX - win.frame.width - 7, y: y))
          sim.moved(win)
          try await waitFor("贴边吸附") { abs(win.frame.maxX - area.maxX) < 1 }
          let parked = win.frame
          sim.collapse(win)
          guard !win.isVisible else { throw UIFailure("浮窗没有收起") }
          sim.reveal()
          guard win.isVisible, win.frame == parked else { throw UIFailure("贴边位置未保留") }
          sim.finishSimulation()
          win.makeKeyAndOrderFront(nil)
          print("PASS snap, collapse, reopen at same position")
        }
        try await dialogs(panel, theme + "floating")
        try await click(panel, "pin")
        try await waitFor("恢复置顶") { dealer.pinned == pinned }
        try await click(panel, "theme")
        let next = theme == "light" ? "dark" : "light"
        for web in [main, panel] {
          try await check(web, "document.documentElement.classList.contains('\(next)')")
        }
        try await click(panel, "dock")
        try await waitFor("收回面板") { dealer.panel == nil }
        try await check(
          main,
          "document.querySelector('main.tool #prompt')?.value === '可拆测试-\(theme)' && document.querySelector('[data-act=\"detach\"]')"
        )
        try await shot(main, next + "docked")
      }
      if originalDark {
        try await click(main, "theme")
        try await check(main, "document.documentElement.classList.contains('dark')")
      }
    }
  }

  @MainActor func runUITests(_ delegate: Dealer) {
    DispatchQueue.main.asyncAfter(deadline: .now() + 120) {
      fputs("FAIL WKWebView 测试超时\n", stderr)
      delegate.stopping = true
      delegate.core.stop()
      exit(1)
    }
    Task { @MainActor in
      do {
        guard let path = ProcessInfo.processInfo.environment["DEALER_QA"], !path.isEmpty else {
          throw UIFailure("缺少 DEALER_QA 输出目录")
        }
        let url = URL(fileURLWithPath: path, isDirectory: true)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        try await WebKitTests(dealer: delegate, output: url).run()
        print("PASS WKWebView · 主窗、悬浮面板、草稿、主题、配置与 MCP 弹窗")
        delegate.stopping = true
        delegate.core.stop()
        exit(0)
      } catch {
        fputs("FAIL WKWebView · \(error)\n", stderr)
        delegate.stopping = true
        delegate.core.stop()
        exit(1)
      }
    }
  }
#endif
