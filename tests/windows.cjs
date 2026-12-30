const { app, BrowserWindow } = require("electron"),
  fs = require("fs"),
  path = require("path"),
  assert = require("node:assert/strict");
const ad = require("../src/main/platform").platform();
const root = fs.mkdtempSync(path.resolve("build/gui-"));
console.log(root);
ad.appSupportDir = () => root;
ad.taskRoot = () => path.join(root, "bridge");
const pcs = require("../src/main/core/pcs");
pcs.credential = async () => "pcs";
const { PNG } = require("pngjs");
const fixture = PNG.sync
  .write(new PNG({ width: 12, height: 12 }))
  .toString("base64");
global.fetch = async (_, o) => ({
  ok: true,
  json: async () => ({
    data: Array.from({ length: JSON.parse(o.body).n || 1 }, () => ({
      b64_json: fixture,
    })),
  }),
});
app.on("web-contents-created", (_, web) => {
  web.on("console-message", (_, level, text) => {
    if (level > 1) console.error(text);
  });
});
require("../src/main/index.js");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function main() {
  await wait(1200);
  const all = () => BrowserWindow.getAllWindows(),
    w = all()[0];
  const run = (js, a = w) => a.webContents.executeJavaScript(js);
  const click = async (key, a = w) => {
    console.log("click",key);
    for(let j=0;j<60&&!await run(`!!document.querySelector('[data-act="${key}"]')`,a);j++)await wait(80);
    await run(`document.querySelector('[data-act="${key}"]').click()`, a);
    await wait(270);
  };
  async function shot(name, a = w) {
    await run("Promise.all(Array.from(document.images,i=>i.decode()))", a);
    await wait(250);
    const snap = await a.webContents.capturePage();
    fs.writeFileSync(
      path.join(root, name + ".png"),
      snap.resize({ width: a === w ? 820 : 348 }).toPNG(),
    );
    console.log(
      name,
      await run(
        '[view,S.settings.theme,document.querySelectorAll(".card").length,document.documentElement.scrollWidth-innerWidth,document.querySelector("main").scrollWidth-document.querySelector("main").clientWidth]',
        a,
      ),
    );
  }
  for (const theme of ["light", "dark"]) {
    for (const v of ["studio", "dealer", "tool"]) {
      await click("view:" + v);
      await click("view:" + v);
      assert.equal(all().length, 1);
      assert.equal(await run("view"), v);
      await shot(theme + v);
    }
    await run(
      "document.querySelector('#prompt').value='可拆测试';document.querySelector('#prompt').dispatchEvent(new Event('input',{bubbles:true}))",
    );
    await click("settings");
    await shot(theme + "settings");
    await click("close");
    await click("detach");
    await wait(550);
    assert.equal(all().length, 2);
    const tool = all().find((a) => a !== w);
    assert.equal(await run("D.prompt", tool), "可拆测试");
    await click("view:tool");
    assert.equal(all().length, 2);
    await click("pin", tool);
    await shot(theme + "floating", tool);
    await click("theme", tool);
    assert.equal(
      await run("S.settings.theme", tool),
      await run("S.settings.theme"),
    );
    await click("dock", tool);
    assert.equal(all().length, 1);
    assert.equal(await run("view"), "tool");
  }
  await click("view:studio");
 const idx=await run("P.findIndex(x=>x.name==='火山Plan')");
 if(idx>=0&&await run("D.seats["+idx+"].on")){
 await click("multi:"+idx);
 await run("document.querySelectorAll('input[name=chosen]')[1].click()");
 await click("apply:"+idx);
 assert.equal(await run("amount()"),2);
 console.log("PASS multi model count");
 }
  await click("view:dealer");
  await click("op:2");
  await click("slots:2");
  assert.equal(await run("document.querySelectorAll('.card').length"), 8);
  for (const i of await run("enabled().map(s=>s.i)"))
    if (i >= 2) await click("seat:" + i);
  for (const i of [0, 1])
    if (!(await run("D.seats[" + i + "].on"))) await click("seat:" + i);
  await click("cards:1:2");
  await run(
    "document.querySelector('textarea').value='队列验证';document.querySelector('textarea').dispatchEvent(new Event('input',{bubbles:true}))",
  );
  await click("submit");
  await click("confirm");
  await wait(850);
  assert.equal(
    await run("S.tasks.every(t=>t.status==='done')&&S.gallery.length"),
    4,
  );
  await click("results");
  await click("select");
  assert.equal(await run("selection.length"), 4);
  await click("close");
  await click("tasks");
  await shot("tasks");
  console.log(
    "PASS single-window, detachable tool, drafts, theme, real IPC queue, 4 outputs",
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
