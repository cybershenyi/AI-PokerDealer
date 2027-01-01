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
        "document.readyState==='complete' && document.querySelector('main #prompt') && (!!document.querySelector('header .mcpButton') !== floating)"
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
      try await check(web, "[...document.images].every(img=>img.hasAttribute('src'))")
      let report = try await web.callAsyncJavaScript(
        """
        await document.fonts.ready;
        await Promise.all(Array.from(document.images, async img => {
          await img.decode();
          if (!img.naturalWidth || !img.naturalHeight) throw Error("图片无法解码");
        }));
        if (!document.hidden) await Promise.race([new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))), new Promise(resolve=>setTimeout(resolve,300))]);
        if (!document.hidden) await Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a => a.finished.catch(() => {})));
        const errors = [];
        for (const el of document.querySelectorAll('select, textarea, input:not([type]), input[type=password]')) {
          const style=getComputedStyle(el);
          if (style.webkitAppearance!=="none" || style.boxShadow!=="none" || style.backgroundImage.includes("gradient") ||
              (el.tagName==="SELECT" && !el.closest('.modelField') && !style.backgroundImage.includes("svg")))
            errors.push("非扁平控件 " + el.outerHTML.slice(0,50));
        }
        for (const el of document.querySelectorAll('html,header,main,main>aside,main>section,.deck,dialog[open]')) {
          const extra = el.scrollWidth - el.clientWidth;
          if (extra > 1 && el.matches(".float main.tool > aside")) {
            const rect=el.getBoundingClientRect();
            const over=[...el.querySelectorAll("button,input,select,textarea,label,.line")].filter(x=>{
              const b=x.getBoundingClientRect();
              return b.width && (b.right>rect.right+1 || b.left<rect.left-1);
            });
            if (!over.length && getComputedStyle(el).overflowX==="clip") continue;
          }
          if (extra > 1) errors.push(el.tagName + ' 横向溢出 ' + extra + 'px ' + [...el.querySelectorAll('*')].filter(x=>x.getBoundingClientRect().right>el.getBoundingClientRect().right+1).map(x=>x.tagName+'.'+x.className).slice(0,6).join(','));
        }
        for (const card of document.querySelectorAll(".card")) {
          const rect = card.getBoundingClientRect();
          const deck = card.closest(".deck").getBoundingClientRect();
          const front = card.classList.contains("active");
          if (!rect.width || Math.abs(rect.width*1.4-rect.height)>1 ||
              rect.top<deck.top-1 || rect.bottom>deck.bottom+1 ||
              getComputedStyle(card.querySelector(".portrait")).objectFit !== "contain" ||
              card.getAttribute("aria-pressed") !== String(front))
            errors.push(card.dataset.act + " 牌面比例、布局或选中状态异常");
          const body = card.querySelector(front ? ".face" : ".portrait").getBoundingClientRect();
          if (Math.abs(body.left-rect.left-rect.width*.065)>1 ||
              Math.abs(body.top-rect.top-rect.height*.065)>1 ||
              Math.abs(body.width-rect.width*.87)>1 || Math.abs(body.height-rect.height*.87)>1)
            errors.push(card.dataset.act + " 正反面未共用牌身边界");
          if (!front) continue;
          const info = card.closest(".slot").querySelector(".faceInfo");
          if (!info?.querySelector("select[data-model]") ||
              info.querySelectorAll('button[data-act^="units:"]').length !== 4) {
            errors.push(card.dataset.act + " 缺少模型或张数控件");
            continue;
          }
          const area = info.getBoundingClientRect();
          for (const control of info.querySelectorAll('select[data-model], button[data-act^="units:"]')) {
            const box = control.getBoundingClientRect();
            if (!box.width || !box.height ||
                box.left < Math.max(area.left,body.left)-1 || box.right > Math.min(area.right,body.right)+1 ||
                box.top < Math.max(area.top,body.top)-1 || box.bottom > Math.min(area.bottom,body.bottom)+1)
              errors.push(card.dataset.act + " 控件超出牌面 " + (control.dataset.act || "模型"));
          }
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
        if action == "mcp" && prefix.hasSuffix("floating") {
          try await check(web, "floating && !document.querySelector('header .mcpButton')")
          continue
        }
        let savedFrame = web.window?.frame
        try await click(web, action)
        try await check(web, "document.querySelector('dialog[open] \(selector)')")
        if action == "settings" {
          try await shot(web, prefix + "providers")
          try await click(web,"pref:1")
          _ = try await web.callAsyncJavaScript(
            """
            const provider=P[Number($("#service").value)];
            await showSavedKey({...provider,keySource:"own"}, async () => 48);
            if ($("#key").placeholder!=="*".repeat(48) || $("#key").value) throw Error("密钥占位不正确");
            $("#key").placeholder=keyPlaceholder(provider.keySource);
            if (!$("#customId").hidden) throw Error("重复模型");
            const current=$("#pick").value;
            $("#pick").value=""; $("#pick").dispatchEvent(new Event("change",{bubbles:true}));
            if ($("#customId").hidden) throw Error("自定义模型");
            $("#pick").value=current; $("#pick").dispatchEvent(new Event("change",{bubbles:true}));
            await toggleSavedKey(provider.id, async () => "qa-value");
            if (document.hasFocus()) {
              if ($("#savedKey").value!=="qa-value") throw Error("显示失败");
            } else if ($("#savedKey").value || !$("#savedKey").hidden) throw Error("后台密钥泄露");
            hideSavedKey();
            if ($("#savedKey").value || !$("#savedKey").hidden) throw Error("隐藏失败");
            """, arguments: [:], in: nil, contentWorld: .page)
          try await check(web, "document.querySelector('[data-act=pcs]') && document.querySelector('main [data-act=submit]').textContent==='提交编辑'")
          try await check(web, "document.querySelector('[data-act=\"rail:quit-on\"]')")
          try await click(web,"rail:quit-on")
          try await check(web, "document.querySelector('[data-act=\"rail:quit-off\"]')?.getAttribute('aria-checked')==='true'")
          try await click(web,"rail:quit-off")
          try await check(web, "document.querySelector('[data-act=\"rail:quit-on\"]')?.getAttribute('aria-checked')==='false'")
          try await check(web, "taskLabel({error:'fetch failed',status:'statusUnknown'})==='连接中断' && !problem('fetch failed').includes('fetch')")
          try await check(
            web, "document.querySelectorAll('#followControls [role=switch]').length===4")
        } else {
          try await check(
            web, "document.querySelector('#mcpControls [data-act=\"mcp:copy-chat\"]')")
        }
        if action == "mcp" {
          try await click(web, "mcp:enable")
          try await check(web, "document.querySelector('[data-act=\"mcp:wake-on\"]')?.getAttribute('aria-checked')==='false'")
          try await click(web, "mcp:wake-on")
          try await check(web, "document.querySelector('[data-act=\"mcp:wake-off\"]')?.getAttribute('aria-checked')==='true'")
          try await click(web, "mcp:wake-off")
          try await check(web, "document.querySelector('[data-act=\"mcp:wake-on\"]')")
        } else {
          try await check(web, "document.querySelector('[data-act=\"rail:startup-on\"]')?.getAttribute('aria-checked')==='false'")
        }
        if action == "settings", (web.window?.screen?.visibleFrame.height ?? 0) > 1150 {
          try await check(web, "document.querySelector('dialog').scrollHeight <= document.querySelector('dialog').clientHeight+1")
        }
        try await shot(web, prefix + action)
        if action == "mcp" {
          try await click(web, "mcp:disable")
          try await check(web, "document.querySelector('[data-act=\"mcp:enable\"]')")
        }
        try await click(web, "close")
        try await check(web, "!document.querySelector('dialog').open")
        if action == "settings" {
          try await shot(web, prefix + "providers")
          try await click(web,"pref:1")
          try await waitFor("恢复窗口") { web.window?.frame == savedFrame }
        }
      }
    }

    func cardLayouts(_ web: WKWebView, _ theme: String) async throws {
      // Recreate mixed faces with the same artwork as the four-seat desktop view.
      // Keep the isolated profile's original seat order and fusion preferences.
      let snapshot = try await web.callAsyncJavaScript(
        """
        const previous = JSON.stringify(D);
        const order = ["openai","plan","qwen","hiapi","gemini","grok","flux","hunyuan"];
        D.seats.forEach((seat, i) => {
          const provider = byId(order[i]) || byId(seat.provider);
          Object.assign(seat, {provider:provider.id, model:provider.models[0].id, on:i<3, count:1});
        });
        render();
        return previous;
        """, arguments: [:], in: nil, contentWorld: .page)
      guard let previous = snapshot as? String else { throw UIFailure("无法备份牌桌草稿") }
      try await check(web, "document.querySelectorAll('.card.active').length===3 && document.querySelectorAll('.card.off').length===1")
      let initialSize = web.bounds.size
      _ = try await web.callAsyncJavaScript(
        """
        window.demoState={keys:P.map(p=>p.keySource),gallery:S.gallery,draft:JSON.stringify(D)};
        P.forEach(p=>p.keySource="own");
        S.gallery=[];
        D.seats.forEach((s,i)=>s.on=i<2);
        D.prompt="把陶瓷杯换成透明玻璃杯，保留杯柄方向、桌面纹理和原来的光影，让桌面的颜色自然透过杯身。";
        document.activeElement.blur();
        render();
        """, arguments: [:], in: nil, contentWorld: .page)
      try await shot(web, theme + "Readme")
      for _ in 0..<11 {
        try await click(web, "scale")
        if try await web.evaluateJavaScript("scale") as? Int == 120 {
          try await shot(web, theme + "Main120")
        }
      }
      for lang in ["en", "ja", "ko", "zh-Hant", "zh-CN"] {
        _ = try await web.evaluateJavaScript("AI.set('settings.language','\(lang)');true")
        try await check(web, "document.documentElement.lang==='\(lang)' && document.querySelector('#language').options.length===5")
        try await shot(web, theme + lang)
      }
      _ = try await web.evaluateJavaScript("D.seats.forEach(x=>{x.on=false;x.style='art'});render();true")
      try await shot(web,theme + "Brand")
      _ = try await web.callAsyncJavaScript("""
        const ok = await remoteControl({op:"card",seat:1,style:"icon",face:"front",units:2});
        if (!ok || !D.seats[0].on || D.seats[0].count!==2) throw Error("MCP seat");
        const slot = document.querySelector(".slot"), target=slot.querySelector(".faceInfo");
        const area = document.createElement("button");
        area.className="slotPreview";
        area.innerHTML='<img class="cardResult" style="--ratio:0.3">';
        target.lastElementChild.replaceWith(area);
        const r=area.getBoundingClientRect(), y=r.y+r.height/2;
        if (!document.elementFromPoint(r.x+r.width/2,y)?.matches(".cardResult")) throw Error("image hit");
        const edge=document.elementFromPoint(r.left+3,y);
        if (!edge.closest(".card")) throw Error("blank hit");
        edge.click();
        if(D.seats[0].on) throw Error("flip");
        """, arguments: [:], in:nil,contentWorld:.page)
      _ = try await web.evaluateJavaScript("D=JSON.parse(window.demoState.draft);save();render();true")
      _ = try await web.callAsyncJavaScript(
        """
        const demo=window.demoState;
        P.forEach((p,i)=>p.keySource=demo.keys[i]);
        S.gallery=demo.gallery;
        D=JSON.parse(demo.draft);
        delete window.demoState;
        render();
        """, arguments: [:], in: nil, contentWorld: .page)
      for (edge, deep, name) in [(0, 100, "dealerMixed"), (50, 50, "dealerMidpoint")] {
        _ = try await web.callAsyncJavaScript(
          "showFusion({edge,deep})", arguments: ["edge": edge, "deep": deep], in: nil, contentWorld: .page)
        try await check(
          web,
          "document.querySelector('main [data-fusion=edge]').value==='\(edge)'"
        )
        try await shot(web, theme + name)
      }
      _ = try await web.callAsyncJavaScript(
        """
        const buttons = document.querySelector('.slot .faceInfo').querySelectorAll('button[data-act^="units:"]');
        buttons[1].click();
        """, arguments: [:], in: nil, contentWorld: .page)
      try await check(
        web, "D.seats[0].count===2 && amount()===4 && document.querySelector('.card').getAttribute('aria-pressed')==='true' && !document.querySelector('dialog[open]')")
      for (slots, first, count) in [(2, 3, 6), (3, 6, 8)] {
        try await click(web, "slots:" + String(slots))
        for index in first..<count { try await click(web, "seat:" + String(index)) }
        try await check(web, "document.querySelectorAll('.card.active').length===\(count)")
        try await shot(web, theme + "dealer" + String(count) + "Front")
        let aligned = try await web.callAsyncJavaScript(
          """
          const boxes = Array.from(document.querySelectorAll('.card'), card => card.getBoundingClientRect());
          const columns = boxes.length/2;
          const deck = document.querySelector(".deck").getBoundingClientRect();
          if (boxes[0].left < deck.left-1 || boxes[columns-1].right > deck.right+1) return false;
          return boxes[columns].top >= boxes[0].bottom &&
            boxes.every((box, i) => box.top >= 0 && box.bottom <= innerHeight+1 &&
              Math.abs(box.top - boxes[i < columns ? 0 : columns].top) < 1 &&
              Math.abs(box.left - boxes[i % columns].left) < 1);
          """, arguments: [:], in: nil, contentWorld: .page)
        if web.bounds.size != initialSize {
          throw UIFailure("切换席位改变了窗口尺寸")
        }
        guard aligned as? Bool == true else { throw UIFailure("\(count) 席牌桌两行未对齐或超出窗口") }
      }
      _ = try await web.callAsyncJavaScript(
        "D=JSON.parse(previous); save(); render(); showFusion(fusion())", arguments: ["previous": previous],
        in: nil, contentWorld: .page)
    }

    func winFixSmoke() async throws {
      let main = try await ready()
      for theme in ["light","dark"] {
        if try await main.evaluateJavaScript("document.documentElement.classList.contains('"+theme+"')") as? Bool != true {
          try await click(main,"theme")
        }
        try await check(main,"document.documentElement.classList.contains('\(theme)') && items().length===8")
        try await check(main,"[...document.querySelectorAll('#language option')].every(o=>o.querySelector('svg')||o.textContent.match(/🇨🇳|🇺🇸|🇯🇵|🇰🇷/))")
        try await click(main,"settings")
        try await click(main,"pref:1")
        try await check(main,"document.querySelector('[data-act=\"rail:quit-on\"]') && document.querySelector('[data-act=\"place-confirm\"]')")
        try await click(main,"rail:quit-on")
        try await check(main,"document.querySelector('[data-act=\"rail:quit-off\"]') && !skipPlace()")
        try await click(main,"rail:quit-off")
        try await click(main,"place-confirm")
        try await check(main,"skipPlace()")
        try await click(main,"place-confirm")
        try await check(main,"!skipPlace()")
        try await click(main,"close")
        try await click(main,"slots:2")
        let bounds = main.window?.frame
        _ = try await main.callAsyncJavaScript("""
          const draftBefore=JSON.stringify(D), keys=P.map(p=>p.keySource);
          const layout=()=>JSON.stringify([".rail",".table > .line","aside","#prompt"].map(q=>{
            let b=document.querySelector(q).getBoundingClientRect();return [b.x,b.y,b.width,b.height];
          }));
          const expected=layout();
          for(let j=0;j<18;j++){
            document.querySelector('[data-act="slots:'+(j%4)+'"]').click();
            if(D.slots!==2+2*(j%4)||layout()!==expected)throw Error("seat layout "+JSON.stringify([j,D.slots,expected,layout(),drawer,busy]));
          }
          changeSlots(1);
          D.seats.forEach(s=>{s.on=false;s.style="auto"});
          P.forEach(p=>p.keySource=false);render();
          if(document.querySelectorAll(".card.off .branded").length!==6)throw Error("cover default");
          const p=byId(D.seats[0].provider);
          p.keySource="own";render();
          if(!document.querySelector('.card img.portrait[src$="-junior.webp"]'))throw Error("configured");
          p.keySource=false;render();
          if(!document.querySelector('.card .branded'))throw Error("clear");
          const card=document.querySelector(".slot .card"), r=card.getBoundingClientRect();
          const hit=(x,y)=>document.elementFromPoint(r.left+x*r.width,r.top+y*r.height);
          const back=hit(.5,.5);
          back.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,button:0,isPrimary:true}));
          render();
          if(!back.isConnected)throw Error("lost click during refresh");
          back.dispatchEvent(new PointerEvent("pointerup",{bubbles:true,isPrimary:true}));
          back.click();
          if(!D.seats[0].on)throw Error("flip front");
          await new Promise(resolve=>setTimeout(resolve,450));
          hit(.06,.7).click();
          if(D.seats[0].on)throw Error("flip back");
          for(let j=0;j<10;j++)hit(.06,.7).click();
          if(D.seats[0].on)throw Error("repeat flip");
          window.restoreCoverTest=()=>{P.forEach((p,i)=>p.keySource=keys[i]);D=JSON.parse(draftBefore);save();render()};
          """,arguments:[:],in:nil,contentWorld:.page)
        guard main.window?.frame == bounds else { throw UIFailure("席位改变窗口") }
        try await shot(main,theme+"Icons")
        _ = try await main.callAsyncJavaScript("""
          const s=D.seats[0];
          byId(s.provider).keySource="own";
          s.on=true;
          S.tasks.push({id:"spin",originWindow:"dealer",seat:0,providerId:s.provider,modelId:s.model,batchId:D.batch,status:"generating"});
          render();
          await new Promise(resolve=>setTimeout(resolve,500));
          const spinner=document.querySelector(".seatSpinner");
          const r=spinner.getBoundingClientRect();
          if(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest("button")?.dataset.act!=="stop:spin")throw Error("stop hit");
          window.spinFrame=i=>{spinner.style.animation="none";spinner.style.transform="rotate("+30*i+"deg)";return true};
          window.spinEnd=()=>{S.tasks.pop();return true};
          """,arguments:[:],in:nil,contentWorld:.page)
        for i in 0..<(ProcessInfo.processInfo.environment["DEALER_FRAMES"]=="1" ? 12 : 1) {
          _ = try await main.evaluateJavaScript("window.spinFrame("+String(i)+")")
          try await shot(main,theme+"Spin"+String(i))
        }
        _ = try await main.evaluateJavaScript("window.spinEnd()")
        _ = try await main.evaluateJavaScript("window.restoreCoverTest();true")
        _ = try await main.callAsyncJavaScript("""
          const previous=JSON.stringify(D);
          const routes=P.filter(isArk);
          if(routes.length!==2)throw Error("Ark routes");
          for(const route of routes) {
            const s=D.seats[1];
            Object.assign(s,{provider:route.id,model:route.models[0].id,on:false});
            render();seatSettings(1);
            for(const key of ["icon","art","original-seed","seed","original-seed","seed"]) {
              const b=modal.querySelector('[data-act="skin:1:'+key+'"]'), r=b.getBoundingClientRect();
              const el=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
              if(!el || el.closest("button")!==b)throw Error("cover hit "+key+" "+JSON.stringify([r.toJSON(),modal.getBoundingClientRect().toJSON(),innerWidth,innerHeight,el?.outerHTML?.slice(0,120)]));
              el.click();
              if(!b.classList.contains("on")||s.provider!==route.id||s.model!==route.models[0].id)throw Error("style "+key);
              if(key.endsWith("seed") && !document.querySelector('[data-act="seat:1"] img.portrait').src.endsWith('/'+key+'-junior.webp'))throw Error("wrong card");
            }
            const box=modal.getBoundingClientRect(),x=box.left+100,y=box.top+2;
            const fire=(type,dx)=>modal.dispatchEvent(new PointerEvent(type,{bubbles:true,clientX:x+dx,clientY:y,button:0}));
            fire("pointerdown",0);fire("pointermove",28);fire("pointerup",28);
            if(Math.abs(modal.getBoundingClientRect().left-box.left-28)>1)throw Error("title drag");
            if(route!==routes.at(-1))close();
          }
          window.endArkTest=()=>{close();D=JSON.parse(previous);save();render()};
          """,arguments:[:],in:nil,contentWorld:.page)
        try await shot(main,theme+"Ark")
        _ = try await main.evaluateJavaScript("window.endArkTest();true")
        try await shot(main,theme+"Six")
        _ = try await main.callAsyncJavaScript("""
          if (!newerVersion("v1.1.1") || newerVersion("v1.1.0") || newerVersion("v1.1") || newerVersion("v1.0.0") || newerVersion("v0.99.99")) throw Error("semver");
          localStorage.removeItem("dealer.seenBuild"); afterUpgrade();
          if(modal.open)throw Error("legacy modal");
          localStorage.setItem("dealer.seenBuild","90511");afterUpgrade();
          if (modal.open || localStorage.getItem("dealer.seenBuild")!==String(dealerBuild)) throw Error("notice");
          close();afterUpgrade();if(modal.open)throw Error("duplicate");
          await checkUpdate(async()=>"v1.2.0");
          if(!modal.textContent.includes("v1.2.0"))throw Error("update");close();
          await checkUpdate(async()=>{throw Error("offline")}); if(!modal.querySelector('[data-act="releasePage"]'))throw Error("offline"); close();
          await remoteControl({op:"updates",value:"notes"});
          """,arguments:[:],in:nil,contentWorld:.page)
        try await shot(main,theme+"Notes")
        try await click(main,"close")
        _ = try await main.callAsyncJavaScript("""
          const before=JSON.stringify(D);
          window.restoreRelease=()=>{D=JSON.parse(before);save();render();return true};
          if(!await remoteControl({op:"slots",value:"8"}) || D.slots!==8)throw Error("slots");
          const id=D.seats[0].cardId;
          if(!await remoteControl({op:"card",seat:1,moveTo:4,units:2})||D.seats[3].cardId!==id)throw Error("order");
          if(!await remoteControl({op:"compare",value:"pair"})||savedCompareMode()!=="pair")throw Error("compare");
          await remoteControl({op:"compare",value:"wipe"});
          const route=P.find(isArk);
          if(!await remoteControl({op:"card",seat:2,providerId:route.id,modelId:route.models[0].id,style:"seed"})||D.seats[1].arkPortrait!=="seed")throw Error("role");
          D.seats.forEach((s,i)=>{s.on=false;s.style=i===1?"character":"icon";s.manualStyle=true});
          D.prompt="给角色换一套星空主题的服装，保留原来的构图。";
          render();
          if(document.querySelectorAll(".card.off .branded").length!==7 ||
             !document.querySelector('.card.off img.portrait[src="art/seed-junior.webp"]'))throw Error("release covers");
          """,arguments:[:],in:nil,contentWorld:.page)
        try await shot(main,theme+"Release")
        _ = try await main.evaluateJavaScript("window.restoreRelease()")
        _ = try await main.callAsyncJavaScript("""
          const before=JSON.stringify(D.seats);
          const items=[...document.querySelectorAll(".slot .card")];
          const fire=(type,index)=>{
            const box=items[index].getBoundingClientRect();
            items[0].dispatchEvent(new PointerEvent(type,{bubbles:true,isPrimary:true,button:0,pointerId:777,clientX:box.left+box.width/2,clientY:box.top+box.height/2}));
          };
          fire("pointerdown",0);
          await new Promise(resolve=>setTimeout(resolve,420));
          fire("pointermove",2);fire("pointerup",2);
          const expected=JSON.parse(before);expected.splice(2,0,expected.shift());
          if(JSON.stringify(D.seats)!==JSON.stringify(expected)||JSON.stringify(draft().seats.map(s=>s.cardId))!==JSON.stringify(expected.map(s=>s.cardId)))throw Error("drag order");
          D.seats=JSON.parse(before);save();render();
          """,arguments:[:],in:nil,contentWorld:.page)
        for _ in 0..<11 {
          try await click(main,"scale")
          let level = try await main.evaluateJavaScript("scale") as? Int
          if level == 50 || level == 150 {
            try await shot(main,theme+"main"+String(level!))
          }
        }
        try await check(main,"scale===100")
        try await click(main,"view:tool")
        let panel = try await ready(true)
        try await check(panel,"document.querySelector('html.float.\(theme) main.tool #prompt') && items().length===8 && document.querySelectorAll('.selectionNav button').length===2")
        if ProcessInfo.processInfo.environment["DEALER_RELEASE_SHOTS"] == "1" {
          _ = try await panel.evaluateJavaScript("P.slice(0,6).forEach(p=>p.keySource='own');D.seats.forEach((s,i)=>s.on=i<2);S.gallery=[];render();true")
        }
        try await shot(panel,theme+"Panel")
        for _ in 0..<11 {
          try await click(panel,"scale")
          let level = try await panel.evaluateJavaScript("scale") as? Int
          if level == 50 || level == 150 {
            try await shot(panel,theme+"panel"+String(level!))
          }
        }
        try await check(panel,"scale===100")
        try await click(panel,"dock")
        try await waitFor("收回面板") { dealer.panel == nil }
        dealer.open("dealer")
        try await check(main,"document.querySelector('main.dealer')")
        try await click(main,"results")
        try await click(main,"resize")
        try await check(main,"document.querySelector('dialog.maximized')")
        try await click(main,"resize")
        try await check(main,"!document.querySelector('dialog.maximized')")
        try await click(main,"compare-original:img_round")
        try await check(main,"document.querySelector('.comparePreview')?.dataset.mode==='wipe'")
        _ = try await main.evaluateJavaScript("document.querySelector('[data-compare-mode=pair]').click()")
        try await check(main,"document.querySelector('.comparePreview')?.dataset.mode==='pair'")
        try await shot(main,theme+"CompareTwo")
        try await click(main,"close")
        try await click(main,"results")
        try await click(main,"compare-original:img_round")
        try await check(main,"document.querySelector('.comparePreview')?.dataset.mode==='pair'")
        _ = try await main.evaluateJavaScript("document.querySelector('[data-compare-mode=wipe]').click()")
        try await check(main,"savedCompareMode()==='wipe'")
        try await click(main,"close")
      }
    }

    func overlayTest() async throws {
      let web = try await ready()
      guard let main = dealer.main, let ps = dealer.photoshopApps().first,
            let finder = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.finder").first
      else { throw UIFailure("Requires Photoshop and Finder") }
      let initial = NSWorkspace.shared.frontmostApplication
      defer { initial?.activate(options: []) }
      for theme in ["light","dark"] {
        if try await web.evaluateJavaScript("document.documentElement.classList.contains('"+theme+"')") as? Bool != true {
          try await click(web, "theme")
        }
        _ = try await web.callAsyncJavaScript("""
          const input = document.querySelector("#prompt");
          input.focus();
          localStorage.setItem("dealer.seenBuild","100201");
          document.querySelector("output").textContent="";
          afterUpgrade();
          if (modal.open || document.activeElement !== input || !document.querySelector("output").textContent.includes(dealerVersion)) throw Error("blocking notice");
          document.querySelector("output").textContent="";
          afterUpgrade();
          if (modal.open || document.querySelector("output").textContent) throw Error("repeated notice");
          """, arguments:[:], in:nil, contentWorld:.page)
        try await shot(web,theme+"Overlay")
      }
      let panel = dealer.open("tool",floating:true)
      _ = try await ready(true)
      for target in [ps,finder,ps] {
        NSApp.activate(ignoringOtherApps: true)
        try await waitFor("dealer active") { NSApp.isActive }
        _ = target.activate(options: [.activateIgnoringOtherApps])
        let level: NSWindow.Level = target === ps ? .floating : .normal
        try await waitFor("window levels") {
          target.isActive && main.level == level && panel.level == level
        }
        for _ in 0..<12 {
          try await Task.sleep(nanoseconds: 100_000_000)
          guard target.isActive, !NSApp.isActive, main.isVisible, panel.isVisible,
            main.level == level, panel.level == level else { throw UIFailure("focus changed") }
        }
        print("PASS overlay",target.bundleIdentifier ?? "",main.level.rawValue,panel.level.rawValue)
      }
    }
    func run() async throws {
      if ProcessInfo.processInfo.environment["DEALER_PROVIDER_TEST"] == "1" {
        let web = try await ready()
        try await check(web,"items().length>0 && !modal.open")
        if let phase = ProcessInfo.processInfo.environment["SIZE_QA"], let main = web.window {
          let panel = dealer.open("tool",floating:true)
          for (window,size) in [(main,NSSize(width:1048,height:697)),(panel,NSSize(width:349,height:519))] {
            if phase=="write" {
              window.setFrame(NSRect(origin:window.frame.origin,size:size),display:false)
              dealer.windowDidEndLiveResize(Notification(name:NSWindow.didEndLiveResizeNotification,object:window))
            }
            guard window.frame.size==size else { throw UIFailure("size mismatch \(window.frame)") }
          }
          UserDefaults.standard.synchronize()
          print("PASS independent window sizes",phase)
          return
        }
        if let expected = ProcessInfo.processInfo.environment["TEST_COMPARE"] {
          try await check(web,"items().length>0")
          _ = try await web.evaluateJavaScript("openPreview('img_round');true")
          try await check(web,"document.querySelector('.comparePreview')?.dataset.mode==='\(expected)'")
          let next = expected == "wipe" ? "pair" : "wipe"
          _ = try await web.evaluateJavaScript("document.querySelector('[data-compare-mode=\(next)]').click();true")
          try await check(web,"savedCompareMode()==='\(next)'")
          _ = try await web.callAsyncJavaScript("if((await AI.state()).settings.compareMode!==next)throw Error('persistence')",arguments:["next":next],in:nil,contentWorld:.page)
          print("PASS restart",expected,next)
          return
        }
        for theme in ["dark","light"] {
          if try await web.evaluateJavaScript("document.documentElement.classList.contains('"+theme+"')") as? Bool != true {
            try await click(web,"theme")
          }
          try await check(web,"document.documentElement.classList.contains('"+theme+"')")
          _ = try await web.evaluateJavaScript("D.op=2;D.slots=8;D.seats.forEach(s=>s.on=false);['openai','qwen'].forEach((id,i)=>Object.assign(D.seats[i],{provider:id,model:byId(id).models[0].id,on:true}));D.resolution='2K';D.quality='high';render();true")
          try await click(web,"ratio:5")
          try await check(web,"document.querySelectorAll('.aspectGrid button').length===9 && creationOptions(D.seats[0]).spec.size==='2560x1440' && document.querySelector('#prompt').offsetHeight>=145")
          try await shot(web,theme+"Create")
          try await click(web,"seat-settings:0")
          try await click(web,"seatProvider:0:"+String(try await web.evaluateJavaScript("P.findIndex(p=>p.id==='qwen')") as! Int))
          try await click(web,"seatModel:0:1")
          try await check(web,"D.seats[0].model===byId('qwen').models[1].id && !!document.querySelector('.seatModels button.on')")
          try await shot(web,theme+"Chooser")
          try await click(web,"close")
          _ = try await web.evaluateJavaScript("D.seats.forEach(s=>s.on=false);true")
          _ = try await web.evaluateJavaScript("D.op=1;D.prompt='test';D.refs=[{file:items()[0].id}];render();true")
          let frame = web.window?.frame
          _ = try await web.evaluateJavaScript("window.geometry=()=>['.rail','#prompt','.deck','.tray'].map(x=>{const r=document.querySelector(x).getBoundingClientRect();return [r.y,r.height]}).flat().join(',');window.layout8=null;true")
          for index in [3,1,0,2,3] {
            try await click(web,"slots:\(index)")
            try await check(web,"document.querySelectorAll('.slot').length===\(2+index*2)")
            guard web.window?.frame == frame else { throw UIFailure("window resized") }
            _ = try await web.evaluateJavaScript("if(!window.layout8)window.layout8=geometry();if(layout8!==geometry())throw Error(geometry()+' vs '+layout8);true")
            try await shot(web,theme+"Table\(index)")
          }
          try await click(web,"inspect:img_round")
          try await check(web,"!modal.open && !!document.querySelector('.inlinePreview .comparePreview')")
          try await check(web,"document.querySelector('.inlinePreview [data-compare-mode=pair]')?.disabled===false")
          _ = try await web.evaluateJavaScript("connections.mcp.state={enabled:true,connected:false};render();true")
          let widths = try await web.evaluateJavaScript("""
            (() => {
              const tabs=[...document.querySelectorAll('.tableHead [data-act=desk],.tableHead [data-act=inspect],.inlinePreview [data-compare-mode]:not([data-compare-mode=batch])')].map(b=>b.offsetWidth);
              const dot=getComputedStyle(document.querySelector('header .mcpIndicator.waiting'),'::before').width;
              if(tabs.length!==5 || new Set(tabs).size!==1 || dot!=='7px') throw Error(tabs+' '+dot);
              return tabs.join(',')+' MCP '+document.querySelector('.mcpButton').offsetWidth;
            })()
          """)
          print("PASS widths",widths ?? "")
          for mode in ["pair","wipe"] {
            _ = try await web.evaluateJavaScript("document.querySelector('.inlinePreview [data-compare-mode=\(mode)]').click();true")
            try await check(web,"document.querySelector('.inlinePreview .comparePreview')?.dataset.mode==='\(mode)'")
            try await shot(web,theme+mode)
          }
          try await click(web,"desk")
          try await check(web,"geometry()===layout8 && D.prompt==='test' && D.refs.length===1")
          try await check(web,"pastedPrompt('GPT 2.6 Sunburst · 改色 · 红')==='改色 · 红' && pastedPrompt('千问 Image 3.5 · 换背景')==='换背景' && pastedPrompt('上海 · 夜景')==='上海 · 夜景'")
          let toolbar = try await web.evaluateJavaScript("getComputedStyle(document.querySelector('header')).backgroundColor") as? String
          guard let color = web.window?.backgroundColor.usingColorSpace(.sRGB) else { throw UIFailure("missing window color") }
          let channels = [color.redComponent,color.greenComponent,color.blueComponent].map { String(Int(($0*255).rounded())) }.joined(separator:", ")
          guard toolbar == "rgb(" + channels + ")" else { throw UIFailure("titlebar mismatch: "+channels) }
          print("PASS titlebar",theme,channels)
          try await click(web,"previewRef:0")
          try await check(web,"modal.open && modal.querySelector('img.zoom')?.naturalWidth>0 && D.refs.length===1")
          try await click(web,"close")
          try await click(web,"unref:0")
          try await check(web,"D.refs.length===0 && !modal.open")
          _ = try await web.evaluateJavaScript("settings(P.findIndex(p=>p.id==='qwen')); true")
          try await check(web,"document.querySelectorAll('#providerNav button').length===9 && document.querySelectorAll('.modelList button').length>=4")
          try await shot(web,theme+"Providers4")
          _ = try await web.evaluateJavaScript("document.querySelector('#profileTitle').click();document.querySelector('#profileName').value='Qwen Test';document.querySelectorAll('.presetIcons button')[9].click();true")
          try await shot(web,theme+"Profile")
          _ = try await web.evaluateJavaScript("document.querySelector('#profileEditor .primary').click();true")
          try await check(web,"document.querySelector('#profileTitle strong').textContent==='Qwen Test' && document.querySelector('#profileTitle img').src.endsWith('brand-deepseek.png') && byId('qwen').name==='Qwen Test'")
          _ = try await web.evaluateJavaScript("document.querySelector('#profileTitle').click();document.querySelector('#profileEditor .flat').click();document.querySelector('#profileEditor .primary').click();true")
          try await check(web,"document.querySelector('#profileTitle strong').textContent!=='Qwen Test' && !profileFor(byId('qwen')).icon")

          try await click(web,"chooseModel:1")
          try await check(web,"document.querySelector('#pick').selectedIndex===1")
          _ = try await web.evaluateJavaScript("window.prefRect=()=>[modal.offsetTop,modal.offsetHeight,modal.offsetWidth].join(',');window.prefStart=prefRect();true")
          for tab in [1,2,0] {
            try await click(web,"pref:\(tab)")
            try await check(web,"prefRect()===prefStart")
            if tab == 2 {
              _ = try await web.callAsyncJavaScript("""
                const old=modal.firstElementChild;
                for(const tag of ["v1.1.0","v1.2",null]){
                  await checkUpdate(async()=>{if(!tag)throw Error("offline");return tag});
                  if(old!==modal.firstElementChild||!modal.open||prefStart!==prefRect()||document.querySelectorAll('#aboutUpdate button').length!==1||document.querySelector('[data-pref="2"]').hidden)throw Error("lost settings");
                }
                await checkUpdate(async()=>"v1.1.0");
              """,arguments:[:],in:nil,contentWorld:.page)
              try await shot(web,theme+"About")
            }
          }
          try await click(web,"manualModel")
          try await check(web,"!document.querySelector('#customId').hidden")
          try await click(web,"pref:1")
          try await check(web,"document.querySelector('#railControls').offsetWidth>0")
          try await click(web,"close")
          try await click(web,"view:dealer")
        }
        print("PASS unified workspace, fixed heights, provider settings, reference preview/removal")
        return
      }
      if let mode = ProcessInfo.processInfo.environment["DEALER_EXIT_TEST"] {
        let web = try await ready()
        try await check(web, "document.querySelectorAll('.card').length > 0 && !modal.open")
        if mode == "follow" {
          guard dealer.photoshopApps().isEmpty else { throw UIFailure("Photoshop is open") }
          dealer.simulatePhotoshopExit()
        } else if mode == "dock" {
          guard NSRunningApplication.current.terminate() else { throw UIFailure("Quit request rejected") }
        } else { throw UIFailure("Unknown test") }
        try await Task.sleep(nanoseconds: 8_000_000_000)
        throw UIFailure("Quit timed out")
      }
      if ProcessInfo.processInfo.environment["DEALER_OVERLAY"] == "1" {
        return try await overlayTest()
      }
      if ProcessInfo.processInfo.environment["DEALER_SMOKE"] == "1" {
        return try await winFixSmoke()
      }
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
          if tab == "tool" {
            dealer.open("tool")
          } else {
            try await click(main, "view:" + tab)
            try await click(main, "view:" + tab)
          }
          try await check(
            main,
            "document.querySelector('main.\(tab)') && document.querySelector('nav .on').dataset.act === 'view:\(tab)'"
          )
          guard dealer.panel == nil else { throw UIFailure("重复点击标签打开了额外窗口") }
          if tab == "dealer" { try await click(main, "slots:1") }
          if tab != "dealer" { try await check(main, "items().length===\(theme == "dark" ? 7 : 8) && workspaceTasks().length===0") }
          try await shot(main, theme + tab)
          if tab == "dealer" {
            try await click(main, "results")
            try await check(main, "document.querySelector('dialog[open] [data-act=\"continue:img_round\"]')")
            try await shot(main, theme + "result")
            try await click(main, "resize")
            try await check(main, "document.querySelector('dialog.maximized') && document.querySelector('dialog').offsetWidth === innerWidth")
            try await click(main, "resize")
            try await check(main, "!document.querySelector('dialog.maximized') && document.querySelector('dialog').offsetWidth < innerWidth")
            try await click(main, "compare-original:img_round")
            try await check(main, "document.querySelector('.comparePreview')?.dataset.mode === 'wipe'")
            _ = try await main.callAsyncJavaScript(
              "const split=document.querySelector('[data-compare-split]');split.value=32;split.dispatchEvent(new Event('input'))",
              arguments: [:], in: nil, contentWorld: .page)
            try await check(main, "document.querySelector('.comparePreview').style.getPropertyValue('--split')==='32%'")
            try await shot(main, theme + "CompareSlide")
            _ = try await main.callAsyncJavaScript(
              "document.querySelector('[data-compare-mode=pair]').click()", arguments: [:], in: nil, contentWorld: .page)
            try await check(main, "document.querySelector('.comparePreview')?.dataset.mode === 'pair'")
            try await shot(main, theme + "ComparePair")
            _ = try await main.evaluateJavaScript("document.querySelector('[data-compare-mode=wipe]').click()")
            _ = try await main.callAsyncJavaScript(
              "document.querySelector('[data-step=next]').click()", arguments: [:], in: nil, contentWorld: .page)
            try await check(main, "!document.querySelector('dialog [data-act=\"continue:img_round\"]')")
            _ = try await main.callAsyncJavaScript(
              "document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft', bubbles:true}))", arguments: [:], in: nil, contentWorld: .page)
            try await check(main, "document.querySelector('dialog [data-act=\"continue:img_round\"]')")
            _ = try await main.callAsyncJavaScript(
              "document.querySelector('[data-compare-mode=batch]').click()", arguments: [:], in: nil, contentWorld: .page)
            try await check(main, "document.querySelectorAll('.batchTile img').length===8 && [...document.querySelectorAll('.batchTile img')].every(img=>img.naturalWidth && img.clientHeight > 130)")
            try await shot(main, theme + "CompareEight")
            if let win = main.window {
              let previous = win.frame
              win.setContentSize(NSSize(width: 900,height: 630))
              try await Task.sleep(nanoseconds: 350_000_000)
              let report = try await main.evaluateJavaScript("JSON.stringify([innerWidth,innerHeight,document.querySelector('.batchGrid').scrollHeight, document.querySelector('.batchGrid').clientHeight])")
              print("Grid geometry", report ?? "")
              try await check(main, "innerWidth < 1000 && document.querySelector('.batchGrid').scrollHeight <= document.querySelector('.batchGrid').clientHeight + 1")
              win.setFrame(previous, display:true)
            }
            _ = try await main.callAsyncJavaScript(
              "selection=items().filter(x=>x.seat<4).map(x=>x.id); openPreview('img_round',true); selection=[]", arguments: [:], in: nil, contentWorld: .page)
            try await check(main, "document.querySelectorAll('.batchTile').length===4")
            try await shot(main, theme + "CompareGrid")
            _ = try await main.callAsyncJavaScript(
              "document.querySelector('[data-batch-id=img_peer1]').click()", arguments: [:], in: nil, contentWorld: .page)
            try await check(main, "document.querySelector('.batchTile[aria-pressed=true]').dataset.batchId==='img_peer1' && document.querySelector('dialog [data-act=\"continue:img_peer1\"]')")
            if theme == "dark" {
              _ = try await main.callAsyncJavaScript(
                "document.querySelector('[data-batch-id=img_peer2]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true}));document.querySelector('.candidateMenu').click()", arguments: [:], in: nil, contentWorld: .page)
              try await check(main, "items().length===7 && !candidate('img_peer2') && !!candidate('img_peer1')")
            }
            try await click(main, "close")
            try await click(main, "results")
            try await click(main, "continue:img_round")
            try await check(main, "document.querySelector('.editSource')?.textContent.includes('第 2 轮') && document.querySelector('#prompt').value === ''")
            try await shot(main, theme + "round")
            try await click(main, "end-round")
            try await check(main, "!document.querySelector('.editSource')")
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
            try await click(main, "slots:2")
            try await check(main, "document.querySelectorAll('.card').length === 6")
            try await shot(main, theme + "dealer6")
            try await click(main, "slots:3")
            try await check(main, "document.querySelectorAll('.card').length === 8")
            try await shot(main, theme + "dealer8")
            try await click(main, "slots:1")
            try await cardLayouts(main, theme)
          }
        }
        // Exercise both version layouts in the shipping WebKit engine.
        // Installation is disabled in the isolated QA profile.
        for count in [1, 2] {
          _ = try await main.callAsyncJavaScript(
            """
            pluginState={available:true,versions:[
              {name:"Adobe Photoshop 2026",id:"ps26",version:"27.5.0",running:true},
              {name:"Adobe Photoshop 2025",id:"ps25",version:"26.4.0",running:false}
            ].slice(0,count)};
            pluginVersion="ps26";
            pluginSetup();
            """, arguments: ["count": count], in: nil, contentWorld: .page)
          try await check(main, count == 1
            ? "document.querySelector('.pluginHost .running') && !document.querySelector('#pluginVersion')"
            : "document.querySelectorAll('#pluginVersion option').length === 2")
          try await shot(main, theme + "plugin" + String(count))
          try await click(main, "close")
        }
        _ = try await main.callAsyncJavaScript(
          "pluginState=undefined; pluginVersion=undefined;", arguments: [:], in: nil,
          contentWorld: .page)
        try await dialogs(main, theme)
        _ = try await main.callAsyncJavaScript(
          """
          const prompt = document.querySelector('#prompt');
          prompt.value = draftText;
          prompt.dispatchEvent(new Event('input', {bubbles:true}));
          """, arguments: ["draftText": "可拆测试-" + theme], in: nil, contentWorld: .page)
        try await check(main, "document.querySelector('[data-act=\"view:tool\"]').textContent.trim()==='弹出小面板'")
        try await click(main, "view:tool")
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
            "document.querySelector('main [data-fusion=edge]').value === '\(edge)'"
          )
        }
        _ = try await panel.callAsyncJavaScript(
          "P.slice(0,5).forEach((p,i)=>{p.keySource='qa'; D.seats[i].on=i<3}); render()", arguments: [:], in: nil, contentWorld: .page)
        try await shot(panel, theme + "floating")
        try await check(panel, "document.querySelectorAll('.modelArrow').length===5 && !document.querySelector('.models select')")
        _ = try await panel.evaluateJavaScript("window.gridH = document.querySelector('.models').offsetHeight; document.querySelector('.providerToggle input').click()")
        try await check(panel, "!D.seats[0].on && document.querySelector('.models').offsetHeight===window.gridH")
        try await click(panel, "multi:0")
        try await check(panel, "!document.querySelector('.choices :checked')")
        _ = try await panel.evaluateJavaScript("document.querySelectorAll('.choices input').forEach((x,i)=>x.checked=i<2)")
        try await shot(panel, theme + "ChooseModels")
        try await click(panel, "apply:0")
        try await check(panel, "D.seats[0].on && D.seats[0].extra.length===1 && document.querySelector('.models').offsetHeight===window.gridH")
        try await click(panel, "multi:0")
        try await check(panel, "document.querySelectorAll('.choices :checked').length===2")
        try await click(panel, "close")
        for _ in 0..<11 {
          try await click(panel, "scale")
          if try await panel.evaluateJavaScript("scale") as? Int == 120 {
            try await shot(panel, theme + "Scale120")
          }
          try await check(panel, "document.querySelector('aside').scrollWidth <= document.querySelector('aside').clientWidth + 1")
        }
        try await click(panel, "collapse")
        try await waitFor("收起") { dealer.panel?.isVisible == false }
        try await click(main, "view:tool")
        try await waitFor("重新展开") { dealer.panel?.isVisible == true }
        try await check(panel, "document.querySelector('#prompt').value === '可拆测试-\(theme)'")
        if let win = dealer.panel, let area = win.screen?.visibleFrame {
          let sim = Rail { win }
          sim.simulateLayout(area)
          let y = win.frame.minY
          win.setFrameOrigin(NSPoint(x: area.maxX - win.frame.width - 7, y: y))
          sim.moved(win)
          try await waitFor("贴边吸附") { abs(win.frame.maxX - area.maxX) < 1 }
          let parked = win.frame
          sim.collapse(win)
          try await waitFor("浮窗收起动画") { !win.isVisible }
          sim.reveal()
          guard win.isVisible, win.frame == parked else { throw UIFailure("贴边位置未保留") }
          sim.finishSimulation()
          try await Task.sleep(nanoseconds: 350_000_000)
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
        print("PASS WKWebView", ProcessInfo.processInfo.environment["DEALER_SMOKE"] == "1" ? "WinFix2" : "完整回归")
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
