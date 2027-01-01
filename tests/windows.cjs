"use strict";
const { app, BrowserWindow, ipcMain } = require("electron");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { PNG } = require("pngjs");
const ad = require("../src/main/platform").platform();
const root = fs.mkdtempSync(path.resolve("build/gui-"));
console.log(root);
ad.appSupportDir = () => root;
ad.taskRoot = () => path.join(root, "bridge");
ad.findPhotoshopVersions = () => [];
ad.triggerPhotoshopJsx = () => {
  throw Error("Unexpected Photoshop request");
};
const pcs = require("../src/main/core/pcs");
let store;
pcs.load = (target) => {
  store = target;
  // Use deterministic builtins without opening the real PCS catalog.
  store.state.settings.write = false;
  return false;
};
pcs.credential = async (_, provider) =>
  provider.id === "hunyuan" ? "" : "fixture";
require("../src/main/mcpServer").start = () => ({});
const fixture = PNG.sync.write(new PNG({ width: 12, height: 12 }));
const tall = PNG.sync.write(new PNG({ width: 12, height: 18 }));
const file = path.join(ad.taskRoot(), "jobs", "latest", "source.png");
fs.mkdirSync(path.dirname(file), { recursive:true });
fs.writeFileSync(file, fixture);
const capture = (token) => ({
  token,
  docId: 7,
  sourceLayerId: 10,
  docName: "fixture.psd",
  width: 12,
  height: 12,
  bounds: [0, 0, 12, 12],
  hasSelection: true,
  sourceFile: file,
  maskFile: file,
});
const requests = [];
const photos = [];
global.fetch = async (_, o) => {
  const body =
    typeof o.body === "string"
      ? JSON.parse(o.body)
      : Object.fromEntries(o.body);
  requests.push(body.model);
  photos.push(
    typeof o.body === "string"
      ? [].concat(body.image || []).length
      : o.body.getAll("image[]").length + o.body.getAll("image").length,
  );
  return {
    ok: true,
    json: async () => ({
      data: Array.from({ length: Number(body.n) || 1 }, () => ({
        b64_json: (JSON.stringify(body).includes("尺寸不符测试") ? tall : fixture).toString(
          "base64",
        ),
      })),
    }),
  };
};
app.on("web-contents-created", (_, web) => {
  web.on("console-message", (_, level, text) => {
    if (level > 1) console.error(text);
  });
});
require("../src/main/index.js");
const follow = { enabled: true, copy: true, write: true };
let refreshes = 0,
  copies = 0;
let holdRefresh;
ipcMain.removeHandler("ui:follow");
ipcMain.handle("ui:follow", async (_, cmd) => {
  if (cmd === "refresh") {
    refreshes++;
    if (holdRefresh) await holdRefresh;
    store.state.host = capture("latest");
    return { ...follow, host: store.state.host };
  }
  if (cmd !== "status") {
    const [name, value] = cmd.includes("-") ? cmd.split("-") : ["enabled", cmd];
    assert(Object.hasOwn(follow, name));
    follow[name] = value === "on";
  }
  return follow;
});
ipcMain.removeHandler("ui:mcp");
ipcMain.handle("ui:mcp", (_, cmd) => {
  if (cmd === "copy-chat") copies++;
  else assert.equal(cmd, "status");
  return {
    configured: true,
    enabled: true,
    connected: true,
    clients: 1,
    serverName: "fixture",
  };
});
const plugin = {
  available: true,
  showSetup: true,
  installed: false,
  restartRequired: false,
  versions: [
    {
      id: "local-test",
      name: "Adobe Photoshop 2026",
      version: "27.0",
      running: true,
    },
    {
      id: "local-alt",
      name: "Adobe Photoshop 2025",
      version: "26.0",
      running: false,
    },
  ],
};
const pluginActions = [];
const pluginPolls = [];
ipcMain.removeHandler("ui:plugin");
ipcMain.handle("ui:plugin", (_, action, id) => {
  if (action === "status") pluginPolls.push(id);
  else {
    assert.equal(id, "local-test");
    pluginActions.push(action);
  }

  if (action === "install") plugin.installed = plugin.restartRequired = true;

  return plugin;
});
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function main() {
  const windows = () => BrowserWindow.getAllWindows();
  const w = windows()[0];
  async function dockedTool() {
    w.webContents.send("core-event",{type:"route",view:"tool"});
    await until("view==='tool' && document.querySelector('main.tool')");
  }
  const run = (js, win = w) => win.webContents.executeJavaScript(js);
  async function until(js, win = w) {
    for (let i = 0; i < 150; i++) {
      if (await run(js, win)) return;
      await wait(70);
    }
    throw Error("Timeout: " + js);
  }
  async function click(key, win = w) {
    const control = `(document.querySelector('dialog[open]')||document).querySelector('[data-act="${key}"]')`;
    await until(`${control} && !${control}.disabled`, win);
    await run(`${control}.click()`, win);
  }
  async function shot(name, win = w) {
    await run(
      `(async()=>{
      await Promise.all(Array.from(document.images,i=>i.decode()));
      await Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})));
    })()`,
      win,
    );
    await wait(100);
    const snap = await win.webContents.capturePage();
    fs.writeFileSync(path.join(root, name + ".png"), snap.toPNG());
    const errors = await run(
      `[
      ...[...document.querySelectorAll("html,header,main,main>aside,main>section,.deck,dialog[open]")].filter(el=>el.scrollWidth > el.clientWidth+1).map(el=>el.className || el.tagName),
      ...[...document.querySelectorAll("main select,dialog[open] select")].filter(el=>{
        const style=getComputedStyle(el);
        if (el.closest(".modelField")) return !el.nextElementSibling?.matches(".clip") || style.appearance!=="none";
        return style.appearance!=="none" || style.backgroundImage.includes("gradient") ||
          (style.backgroundImage.match(/url[(]/g)||[]).length!==1 ||
          style.backgroundRepeat!=="no-repeat";
      }).map(el=>"select "+(el.id||el.outerHTML.split(">")[0])),
      ...[...document.querySelectorAll(".card")].filter(el=>{
        const r=el.getBoundingClientRect();
        const deck = document.querySelector(".deck").getBoundingClientRect();
        return !r.width || Math.abs(r.height - r.width*1.4)>1 ||
          r.top<deck.top-1 || r.bottom>deck.bottom+1 ||
          getComputedStyle(el.querySelector(".portrait")).objectFit !== "contain" ||
          (getComputedStyle(el.querySelector(".face")).display === "none") !== el.classList.contains("off") ||
          (getComputedStyle(el.querySelector(".portrait")).display === "none") !== el.classList.contains("active") ||
          getComputedStyle(el.querySelector(".turn")).transform !== "none" ||
          el.classList.contains("active") !== (el.getAttribute("aria-pressed")==="true");
      }).map(el=>el.dataset.act),
    ]`,
      win,
    );
    assert.deepEqual(errors, [], name);
    console.log("PASS", name);
  }
  async function pluginVariants(theme) {
    const versions = plugin.versions;
    await until(
      "!pluginBusy && document.querySelector('#pluginVersion')?.options.length===2",
    );
    assert.equal(await run("pluginVersion"), "local-test");
    await run(`(()=>{
      const el=document.querySelector("#pluginVersion");
      el.selectedIndex=1;
      el.dispatchEvent(new Event("change",{bubbles:true}));
    })()`);
    await until(
      "!pluginBusy && pluginVersion==='local-alt' && document.querySelector('#pluginVersion')?.selectedIndex===1",
    );
    assert.equal(pluginPolls.at(-1), "local-alt");
    await shot(theme + "PluginAlternate");
    plugin.versions = [];
    await click("plugin:status");
    await until(
      "!pluginBusy && modal.innerText.includes('未检测到 Photoshop')",
    );
    assert.equal(
      await run(
        "!!modal.querySelector('select,.pluginHost,[data-act=\"plugin:install\"]')",
      ),
      false,
    );
    assert.equal(
      await run("modal.querySelector('[data-act=\"plugin:uxp\"]').disabled"),
      true,
    );
    await shot(theme + "PluginMissing");
    plugin.versions = versions.slice(0, 1);
    await click("plugin:status");
    await until("!pluginBusy && !!modal.querySelector('.pluginHost')");
    assert.equal(await run("!!modal.querySelector('select')"), false);
    assert.equal(await run("pluginVersion"), "local-test");
    const label = await run("modal.querySelector('.pluginHost').innerText");
    for (const text of ["Photoshop 2026", "27.0", "运行中"])
      assert(label.includes(text), label);
    await shot(theme + "PluginSingle");
    plugin.versions = versions;
    await click("plugin:status");
    await until(
      "!pluginBusy && document.querySelector('#pluginVersion')?.options.length===2",
    );
    assert.equal(
      await run("document.querySelector('#pluginVersion').selectedIndex"),
      0,
    );
  }
  await until("!!document.querySelector('main #prompt')");
  assert.equal(await run("view"), "dealer");
  assert.equal(
    await run("document.querySelector('nav button').dataset.act"),
    "view:dealer",
  );
  await until("!pluginBusy && pluginState?.available");
  assert.equal(await run("modal.open"),false);
  await click("settings");
    await click("pref:1");
  await click("plugin:show");
  await shot("firstsetup");
  await pluginVariants("light");
  await click("close");
  await until("!modal.open");
  for (const theme of ["light", "dark"]) {
    await until(`document.documentElement.classList.contains('${theme}')`);
    for (const v of ["dealer", "studio", "tool"]) {
      if (v==="tool") await dockedTool();
      else {
        await click("view:" + v);
        await click("view:" + v);
      }
      assert.equal(windows().length, 1);
      assert.equal(await run("view"), v);
      if (v === "dealer") {
        await click("slots:1");
        const before = await run("amount()");
        assert(
          await run(`(()=>{
          const card=document.querySelector('[data-act="seat:1"]');
          card.click();
          return matchMedia('(prefers-reduced-motion: reduce)').matches ||
            card.getAnimations({subtree:true}).filter(a=>a.animationName==='fold-card').length===2;
        })()`),
        );
        assert.equal(await run("amount()"), before + 1);
        assert(
          await run(
            `document.querySelector('[data-act="seat:1"]').ariaPressed === "true"`,
          ),
        );
        await shot(theme + "dealer");
        await click("seat:1");
        assert.equal(await run("amount()"), before);
        for (const x of [2, 3]) {
          await click("slots:" + x);
          assert.equal(
            await run("document.querySelectorAll('.card').length"),
            2 + x * 2,
          );
          await shot(theme + "dealer" + (2 + x * 2));
        }
        for (let i = 1; i < 8; i++) await click("seat:" + i);
        await shot(theme + "faces");
        const prior = await run("amount()");
        await click("units:0:4");
        assert.equal(await run("amount()"), prior + 3);
        await click("units:0:1");
        await run("document.querySelector('.slot .card').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true}))");
        await until("drawer==='seat-settings' && modal.open");
        const origin=await run("modal.getBoundingClientRect().left");
        const mouse=(type,x,y)=>w.webContents.sendInputEvent({type,x,y,button:"left",clickCount:1});
        const [x,y]=await run("(()=>{const r=modal.querySelector('.dialogTitle').getBoundingClientRect();return [Math.round(r.x+80),Math.round(r.y+r.height/2)]})()");
        mouse("mouseDown",x,y);
        mouse("mouseMove",x+110,y+35);
        mouse("mouseUp",x+110,y+35);
        await until("modal.getBoundingClientRect().left>"+(origin+90));
        await click("resize");
        await click("resize");
        await until("modal.getBoundingClientRect().left>"+(origin+90));
        mouse("mouseDown",15,15);
        mouse("mouseUp",15,15);
        await until("!modal.open");
        console.log("PASS drag, restore, dismiss backdrop",theme);
        for (let i = 1; i < 8; i++) await click("seat:" + i);
        w.setSize(830, 570);
        await wait(180);
        await shot(theme + "small");
        w.setSize(1180, 820);
        await click("slots:1");
        await click("seat-settings:0");
        await shot(theme + "seat");
        await click("close");
      } else await shot(theme + v);
    }
    await run(
      `document.querySelector('#prompt').value='可拆测试';document.querySelector('#prompt').dispatchEvent(new Event('input',{bubbles:true}))`,
    );
    await click("settings");
    await click("pref:1");
    await until(
      "document.querySelectorAll('dialog[open] #followControls .switch').length===4",
    );
    await shot(theme + "settings");
    if (theme === "dark") {
      await click("plugin:show");
      await pluginVariants("dark");
      await click("plugin:install");
      await until(
        "modal.innerText.includes('下次启动 Photoshop') && !modal.querySelector('[data-act=\"plugin:install\"]')",
      );
      await shot("darkplugin");
      plugin.restartRequired = false;
      await click("plugin:status");
      await until("!pluginBusy && modal.innerText.includes('无需修复')");
      await run("modal.querySelector('details').open=true");

      await click("plugin:uxp");
      await click("close");
      await click("settings");
    await click("pref:1");
      assert.deepEqual(pluginActions, ["install", "uxp"]);
    }
    for (const prefix of ["", "copy-", "write-"]) {
      await click("follow:" + prefix + "off");
      await click("follow:" + prefix + "on");
    }
    await until(
      "document.querySelectorAll('#followControls [aria-checked=true]').length===4",
    );
    await click("close");
    await click("mcp");
    await click("mcp:copy-chat");
    await until(
      "document.querySelector('#alert').textContent.includes('已复制')",
    );
    await shot(theme + "mcp");
    await click("close");
    await click("detach");
    await until("S.detached && view==='dealer'");
    assert.equal(windows().length, 2);
    const tool = windows().find((a) => a !== w);
    await until(
      `document.querySelector('#prompt')?.value === '可拆测试'`,
      tool,
    );
    await click("view:tool");
    assert.equal(windows().length, 2);
    await click("pin", tool);
    await shot(theme + "floating", tool);
    await click("theme", tool);
    for (const a of [tool, w]) await until(`S.settings.theme!=='${theme}'`, a);
    await click("dock", tool);
    await until("!S.detached && view==='tool'");
    assert.equal(windows().length, 1);
  }
  assert.equal(copies, 2);
  await click("view:studio");
  await click("multi:0");
  await run("document.querySelectorAll('input[name=chosen]')[1].click()");
  await click("apply:0");
  assert.equal(await run("amount()"), 2);
  await click("view:dealer");
  await click("slots:3");
  await click("seat:1");
  await click("seat-settings:1");
  await click("cards:1:2");
  await click("close");
  await click("seat-settings:0");
  await run(
    `const picker = document.querySelector('dialog [data-model="0"]');picker.selectedIndex=1;picker.dispatchEvent(new Event('change',{bubbles:true}));`,
  );
  await click("close");
  await click("seat:2");
  await click("seat:2");
  await run(
    `document.querySelector('#prompt').value='队列验证';document.querySelector('#prompt').dispatchEvent(new Event('input',{bubbles:true}))`,
  );
  const original = await run("JSON.stringify([D.seats,D.prompt])");
  store.state.host = capture("first");
  w.webContents.send("core-event", { type: "handoff", result:{ok:true,target:null} });
  await until("S.host?.token==='first'");
  assert.equal(await run("JSON.stringify([D.seats,D.prompt])"), original);
  assert.equal(await run("amount()"), 4);
  await click("op:2");
  assert(
    await run(
      `document.querySelector('[data-act="submit"]').innerText.includes('提交编辑')`,
    ),
  );
  await run(
    `document.querySelector('[data-act="submit"]').click();document.querySelector('[data-act="submit"]').click()`,
  );
  await until("S.gallery.length===4 && S.tasks.every(t=>t.status==='done')");
  assert.equal(await run("modal.open"), false);
  assert.equal(refreshes, 0);
  assert.equal(store.state.batches.length, 1);
  assert.deepEqual([...new Set(store.state.tasks.map((t) => t.seat))], [0, 1]);
  assert.equal(store.state.tasks[0].modelId, "gpt-image-2.6-flare");
  await click("results");
  await click("select");
  assert.equal(await run("selection.length"), 4);
  await click("close");
  await click("tasks");
  await shot("tasks");
  await click("close");
  await click("seat:1");
  await click("op:1");
  let finishRefresh;
  holdRefresh = new Promise((resolve) => {
    finishRefresh = resolve;
  });
  await click("submit");
  await until("busy");
  await click("seat:0");
  finishRefresh();
  await until("!busy");
  assert.equal(store.state.batches.length, 1);
  assert.equal(requests.length, 4);
  holdRefresh = null;
  await click("seat:0");
  await click("submit");
  await until("S.gallery.length===5");
  assert.equal(refreshes, 2);
  assert.equal(store.state.tasks.at(-1).snapshot.token, "latest");
  assert.equal(store.state.batches.length, 2);
  assert.equal(requests.length, 5);
  w.webContents.send("core-event", {
    type: "auto-result",
    ok: true,
    message: "自动置入测试完成",
  });
  await until(
    "document.querySelector('output').textContent==='自动置入测试完成'",
  );
  await until("!busy");
  const base = store.state.gallery[0].id;
  const input = async (text) =>
    run(
      `document.querySelector('#prompt').value=${JSON.stringify(text)};document.querySelector('#prompt').dispatchEvent(new Event('input',{bubbles:true}))`,
    );
  await shot("dealerResult");
  await run(`openPreview(${JSON.stringify(base)})`);
  await until("document.querySelector('.comparePreview')?.dataset.mode==='wipe'");
  assert.match(await run("document.querySelector('[data-compare-label]').innerText"), /Photoshop/);
  await run(`document.querySelector('[data-compare-mode=pair]').click()`);
  await until("document.querySelector('.comparePreview').dataset.mode==='pair'");
  await shot("originalComparison");
  await click("close");
  await run("document.querySelector('.cardResult').click()");
  assert.equal(await run("drawer==='results' && D.seats[0].on"), true);
  await click("continue:" + base);
  await click("theme");
  await until("S.settings.theme==='dark'");
  await shot("dealerRoundDark");
  await click("theme");
  await until("S.settings.theme==='light'");
  await click("end-round");
  // Existing selection and unrelated references must not become a hidden
  // second source when an image is promoted to the next round's base.
  await click("results");
  await click("reference:" + base);
  await until("D.refs.length===1 && !modal.open");
  await run(`action('reference:${base}')`);
  assert.equal(await run("D.refs.length"), 1);
  await click("continue:" + base);
  assert.equal(await run("D.continuation.round"), 2);
  assert.equal(
    await run("D.prompt==='' && !D.refs.length && !selection.length"),
    true,
  );
  assert.equal(
    await run("JSON.parse(localStorage.getItem('dealer')).continuation"),
    undefined,
  );
  await shot("dealerRound");
  await click("submit");
  assert.equal(requests.length, 5);
  await input("只修改颜色");
  await click("view:studio");
  assert.equal(await run("!!D.continuation"), false);
  await click("view:dealer");
  assert.equal(await run("D.prompt"), "只修改颜色");
  await click("submit");
  await until("S.gallery.length===6 && !busy");
  assert.equal(refreshes, 2);
  const second = store.state.gallery[0];
  assert.equal(second.round, 2);
  assert.equal(second.parentId, base);
  assert.equal(store.state.tasks.at(-1).operation, "edit");
  assert.equal(store.state.tasks.at(-1).refs.length, 0);
  assert.equal(photos.at(-1), 1);
  await click("results");
  await shot("roundBranch");
  await run("document.querySelector('dialog .stage img').click()");
  await until("document.querySelector('.comparePreview')?.dataset.mode==='pair'");
  assert.match(await run("document.querySelector('[data-compare-label]').innerText"), /上一轮/);
  await run(`const sel=document.querySelector('[data-compare-source]');sel.selectedIndex=1;sel.dispatchEvent(new Event('change',{bubbles:true}))`);
  await until("document.querySelector('.comparePreview')?.dataset.mode==='pair'");
  assert.match(await run("document.querySelector('[data-compare-label]').innerText"), /Photoshop/);
  await click("close");
  await click("results");
  await click("continue:" + second.id);
  assert.equal(await run("D.continuation.round"), 3);
  // Switching providers keeps the original table and sends only the selected result.
  const seedSeat = await run("D.seats.findIndex(s=>s.provider==='doubao')");
  assert(seedSeat > 0);
  await click("seat:0");
  await click("seat:" + seedSeat);
  assert.equal(await run("amount()"), 1);
  await input("保留颜色，增加阴影");
  await click("submit");
  await until("S.gallery.length===7 && !busy");
  assert.equal(refreshes, 2);
  assert.equal(store.state.gallery[0].round, 3);
  assert.equal(store.state.gallery[0].parentId, second.id);
  assert.equal(store.state.tasks.at(-1).providerId, "doubao");
  assert.equal(photos.at(-1), 1);
  await click("end-round");
  assert.equal(
    await run(
      "!D.continuation && D.op===1 && D.prompt==='队列验证' && D.refs.length===1",
    ),
    true,
  );
  await click("results");
  await click("seat-result:" + second.id);
  await click("seat-result:" + base);
  await click("continue:" + base);
  assert.equal(await run("D.continuation.round"), 2);
  await click("end-round");
  // Exercise the same synthetic input separately in each isolated workspace.
  const fixtureOrigin = (item, origin) => { store.getTask(item.taskId).originWindow=origin; };
  const sample = store.state.gallery[0];
  fixtureOrigin(sample,"studio");
  await run("sync()");
  await click("view:studio");
  await until("items().length===7");
  const current = await run("chosen().id");
  await click("continue:" + current);
  await shot("studioRound");
  await click("end-round");
  fixtureOrigin(sample,"tool");
  await run("sync()");
  await dockedTool();
  await until("items().length===7");
  await click("continue:" + current);
  await shot("toolRound");
  await input("保留底图跨窗");
  await click("detach");
  await until("S.detached && view==='dealer'");
  const detached = windows().find((win) => win !== w);
  await until(
    "document.querySelector('#prompt')?.value==='保留底图跨窗'",
    detached,
  );
  assert.equal(await run("D.continuation.id", detached), current);
  await shot("floatingRound", detached);
  await click("theme", detached);
  await until("S.settings.theme==='dark'", detached);
  await shot("floatingRoundDark", detached);
  await run("document.querySelector('main').scrollTop=10000", detached);
  await shot("floatingActions", detached);
  await click("dock", detached);
  await until("!S.detached && view==='tool'");
  await until("D.prompt==='保留底图跨窗'");
  assert.equal(await run("D.continuation.id"), current);
  await click("end-round");
  assert.equal(await run("D.prompt"), "可拆测试");
  assert.equal(await run("localStorage.getItem(toolDraftKey)"), null);
  assert.equal(requests.length, 7);
  await run(
    "localStorage.setItem(toolDraftKey,JSON.stringify({sessionId:'old',draft:{prompt:'过期草稿'}}))",
  );
  await click("view:studio");
  await dockedTool();
  assert.equal(await run("D.prompt"), "可拆测试");
  assert.equal(await run("localStorage.getItem(toolDraftKey)"), null);
  await click("continue:" + current);
  await input("尺寸不符测试");
  await click("submit");
  await until("S.gallery.length===8 && !busy");
  const mismatch = store.state.gallery[0];
  assert.equal(mismatch.height, 18);
  await click("continue:" + mismatch.id);
  assert.equal(
    await run(
      "document.querySelector('.editSource .sizeWarning').innerText.includes('仅存图库')",
    ),
    true,
  );
  assert.equal(
    await run("!!document.querySelector('main .fusion, dialog[open] .fusion')"),
    false,
  );
  w.setSize(830, 570);
  await wait(150);
  await shot("toolMismatchDark");
  await click("end-round");
  fixtureOrigin(mismatch,"studio");
  fixtureOrigin(store.state.gallery.at(-1),"studio");
  await run("sync()");
  await click("view:studio");
  await until("items().length===8");
  await click("continue:" + mismatch.id);
  await shot("studioMismatchDark");
  await click("end-round");
  assert.equal(await run("D.op"), 2);
  await click("pick:" + store.state.gallery.at(-1).id);
  await click("continue:" + store.state.gallery.at(-1).id);
  assert.equal(
    await run(
      "document.querySelector('.editSource').innerText.includes('未关联原文档')",
    ),
    true,
  );
  assert.equal(requests.length, 8);
  assert.equal(refreshes, 2);
  console.log("PASS session expiry, resized and unbound results");
  console.log(
    "PASS two successive edits, branch, drafts, reference deduplication and no hidden capture",
  );
  console.log(
    "PASS flips, full artwork, themes, seat settings, MCP copy, fresh snapshot, one-click billing and double-click guard",
  );
}
app
  .whenReady()
  .then(main)
  .then(
    () => app.exit(0),
    (e) => {
      console.error(e);
      app.exit(1);
    },
  );
