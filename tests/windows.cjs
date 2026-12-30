"use strict";
const { app, BrowserWindow, ipcMain } = require("electron");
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
const file = path.join(root, "fixture.png");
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
global.fetch = async (_, o) => {
  const body =
    typeof o.body === "string"
      ? JSON.parse(o.body)
      : Object.fromEntries(o.body);
  requests.push(body.model);
  return {
    ok: true,
    json: async () => ({
      data: Array.from({ length: Number(body.n) || 1 }, () => ({
        b64_json: fixture.toString("base64"),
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
ipcMain.removeHandler("ui:plugin");
ipcMain.handle("ui:plugin", (_, action, id) => {
  if (action !== "status") {
    assert.equal(id, "local-test");
    pluginActions.push(action);
  }
  if (action === "later") plugin.showSetup = false;
  if (action === "install") plugin.installed = plugin.restartRequired = true;
  if (action === "restart") plugin.restartRequired = false;
  return plugin;
});
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function main() {
  const windows = () => BrowserWindow.getAllWindows();
  const w = windows()[0];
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
      await Promise.all(document.getAnimations().map(a=>a.finished.catch(()=>{})));
    })()`,
      win,
    );
    await wait(100);
    const snap = await win.webContents.capturePage();
    fs.writeFileSync(path.join(root, name + ".png"), snap.toPNG());
    const errors = await run(
      `[
      ...[...document.querySelectorAll("html,header,main,main>aside,main>section,.deck,dialog[open]")].filter(el=>el.scrollWidth > el.clientWidth+1).map(el=>el.className || el.tagName),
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
  await until("!!document.querySelector('main #prompt')");
  assert.equal(await run("view"), "dealer");
  assert.equal(
    await run("document.querySelector('nav button').dataset.act"),
    "view:dealer",
  );
  await until("!!document.querySelector('dialog[open] #pluginVersion')");
  await shot("firstsetup");
  await click("plugin:later");
  await until("!modal.open");
  for (const theme of ["light", "dark"]) {
    await until(`document.documentElement.classList.contains('${theme}')`);
    for (const v of ["dealer", "studio", "tool"]) {
      await click("view:" + v);
      await click("view:" + v);
      assert.equal(windows().length, 1);
      assert.equal(await run("view"), v);
      if (v === "dealer") {
        await click("slots:0");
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
        for (const x of [1, 2]) {
          await click("slots:" + x);
          assert.equal(
            await run("document.querySelectorAll('.card').length"),
            4 + x * 2,
          );
          await shot(theme + "dealer" + (4 + x * 2));
        }
        for (let i = 1; i < 8; i++) await click("seat:" + i);
        await shot(theme + "faces");
        for (let i = 1; i < 8; i++) await click("seat:" + i);
        w.setSize(830, 570);
        await wait(180);
        await shot(theme + "small");
        w.setSize(1180, 820);
        await click("slots:0");
        await click("seat-settings:0");
        await shot(theme + "seat");
        await click("close");
      } else await shot(theme + v);
    }
    await run(
      `document.querySelector('#prompt').value='可拆测试';document.querySelector('#prompt').dispatchEvent(new Event('input',{bubbles:true}))`,
    );
    await click("settings");
    await until(
      "document.querySelectorAll('dialog[open] #followControls .switch').length===3",
    );
    await shot(theme + "settings");
    if (theme === "dark") {
      await click("plugin:show");
      await click("plugin:install");
      await until(
        "modal.innerText.includes('修复插件') && modal.innerText.includes('会提示保存')",
      );
      await shot("darkplugin");
      await click("plugin:restart");
      await until("!modal.innerText.includes('重启 Photoshop')");
      await click("plugin:uxp");
      await click("close");
      await click("settings");
      assert.deepEqual(pluginActions, ["later", "install", "restart", "uxp"]);
    }
    for (const prefix of ["", "copy-", "write-"]) {
      await click("follow:" + prefix + "off");
      await click("follow:" + prefix + "on");
    }
    await until(
      "document.querySelectorAll('#followControls [aria-checked=true]').length===3",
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
  await click("slots:2");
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
  w.webContents.send("core-event", { type: "follow" });
  await until("S.host?.token==='first'");
  assert.equal(await run("JSON.stringify([D.seats,D.prompt])"), original);
  assert.equal(await run("amount()"), 4);
  await click("op:2");
  assert(
    await run(
      `document.querySelector('[data-act="submit"]').innerText.includes('付费生成 4 张')`,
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
    message: "自动写回测试完成",
  });
  await until(
    "document.querySelector('output').textContent==='自动写回测试完成'",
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
