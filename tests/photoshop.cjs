const fs = require("fs"),
  path = require("path"),
  assert = require("node:assert/strict");
const { app, BrowserWindow } = require("electron");
const ops = require("../src/main/core/imageOps"),
  ad = require("../src/main/platform").platform();
const dir = fs.mkdtempSync(path.resolve("build/live-")),
  title = "FPS-" + path.basename(dir);
console.log(dir);
ad.taskRoot = () => path.join(dir, "bridge");
ad.appSupportDir = () => dir;
ad.appLaunchCommand = () => "/usr/bin/true ";
const ps = ad.findPhotoshopVersions()[0];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const { PNG } = require("pngjs");
const live = process.env.LIVE_SEEDREAM_ONCE === "1";
const receipt = path.resolve("build/one-live-submitted");
const realFetch = global.fetch;
const input = path.join(dir, "source.png");
const img = new PNG({ width: 1280, height: 1280 });
for (let y = 0; y < 1280; y++)
  for (let x = 0; x < 1280; x++) {
    const offset = (y * 1280 + x) * 4,
      u = (x - 640) / 288,
      v = (y - 624) / 288,
      r = u * u + v * v;
    const z = Math.sqrt(Math.max(0, 1 - r)),
      shine = Math.exp(-((u + 0.37) ** 2 + (v + 0.42) ** 2) * 48);
    const light = 0.38 + 0.6 * Math.max(0, z * 0.81 - u * 0.38 - v * 0.44);
    const bg =
      241 -
      (12 * y) / 1280 -
      70 * Math.exp(-((u - 0.18) ** 2 + (v - 1) ** 2 * 20) * 1.7);
    const rgb =
      r < 1
        ? [255, 126, 26].map((c) => Math.min(255, c * light + 110 * shine))
        : [bg, bg + 3, bg + 5];
    img.data.set([...rgb, 255], offset);
  }
fs.writeFileSync(input, PNG.sync.write(img));
if (!live) {
  const pcs = require("../src/main/core/pcs");
  const load = pcs.load;
  pcs.load = (store) => {
    const ok = load(store);
    assert(ok);
    return ok;
  };
  pcs.credential = async () => "fixture";
}
global.fetch = async (url, o) => {
  assert.equal(
    url,
    "https://ark.cn-beijing.volces.com/api/plan/v3/images/generations",
  );
  assert.equal(o.method, "POST");
  const body = JSON.parse(o.body);
  assert.equal(body.model, "doubao-seedream-5.5");
  assert(
    !body.n &&
      !body.sequential_image_generation &&
      body.image.startsWith("data:image/png;"),
  );
  const pic = PNG.sync.read(Buffer.from(body.image.split(",")[1], "base64"));
  assert.equal(pic.width, 1024);
  assert.equal(pic.height, 1024);
  if (!live)
    return {
      ok: true,
      json: async () => ({
        data: [{ b64_json: PNG.sync.write(pic).toString("base64") }],
      }),
    };
  fs.writeFileSync(receipt, dir, { flag: "wx" });
  console.log("LIVE one POST", body.model, Date.now());
  try {
    const resp = await realFetch(url, o);
    console.log("HTTP", resp.status, Date.now());
    return resp;
  } catch (e) {
    console.log("network", e.cause?.code);
    throw e;
  }
};
require("../src/main/index");
async function until(fn) {
  for (let i = 0; i < 1300; i++) {
    const r = await fn();
    if (r) return r;
    await wait(230);
  }
  throw Error("timeout " + String(fn));
}
async function jsx(name, body) {
  const f = path.join(dir, name + ".jsx"),
    res = f + ".txt";
  fs.writeFileSync(
    f,
    `#target photoshop
 (function(){
 var TITLE=${JSON.stringify(title)},dialogs=app.displayDialogs,units=app.preferences.rulerUnits,out="",file=new File(${JSON.stringify(res)});
 function doc(id){for(var j=0;j<app.documents.length;j++){var q=app.documents[j];if(q.id===id)return q;}return null;}
 try{app.displayDialogs=DialogModes.NO;app.preferences.rulerUnits=Units.PIXELS;
 ${body}
 }catch(e){out='ERROR '+e.message+' @'+e.line}
 finally{app.displayDialogs=dialogs;app.preferences.rulerUnits=units;file.encoding="UTF-8";file.open("w");file.write(out);file.close();}
 })();`,
  );
  assert((await ad.triggerPhotoshopJsx(ps, f)).ok);
  const txt = await until(
    () =>
      fs.existsSync(res) && fs.readFileSync(res, "utf8").replace(/^\uFEFF/, ""),
  );
  console.log(name, txt);
  if (txt.startsWith("ERROR")) throw Error(txt);
  return txt;
}
async function test() {
  await wait(1100);
  const w = BrowserWindow.getAllWindows()[0],
    run = (js) => w.webContents.executeJavaScript(js);
  const click = async (k) => {
    await run(`document.querySelector('[data-act="${k}"]').click()`);
    await wait(260);
  };
  // Keep this manual writeback test independent of background selection events.
  await run("AI.follow('off')");
  await run("AI.follow('copy-off')");
  await run("AI.follow('write-off')");
  const original = Number(
    await jsx(
      "before",
      "try{out=String(app.activeDocument.id)}catch(e){out=String(-1)}",
    ),
  );
  let a, b;
  try {
    a = Number(
      await jsx(
        "make",
        `var src=app.open(new File(${JSON.stringify(input)}));var d=src.duplicate(TITLE,false);src.close(SaveOptions.DONOTSAVECHANGES);app.activeDocument=d;d.selection.select([[128,128],[1152,128],[1152,1152],[128,1152]]);out=String(d.id);`,
      ),
    );
    const root = ad.taskRoot(),
      jobs = path.join(root, "jobs");
    const capture = require("../src/main/core/jsxTemplates").buildMenuScript({
      platformName: "darwin",
      taskRoot: root,
      launchCommand: "/usr/bin/true ",
    });
    const f = path.join(dir, "guarded.jsx");
    fs.writeFileSync(
      f,
      capture.replace(
        "var doc = app.activeDocument;",
        `var doc=app.activeDocument;if(doc.id!==${a} || doc.name!==${JSON.stringify(title)})throw Error("document changed");`,
      ),
    );
    assert((await ad.triggerPhotoshopJsx(ps, f)).ok);
    const token = await until(() => {
      if (fs.existsSync(path.join(root, "last_error.txt")))
        throw Error(fs.readFileSync(path.join(root, "last_error.txt"), "utf8"));
      return fs
        .readdirSync(jobs)
        .find((t) => fs.existsSync(path.join(jobs, t, "handoff.json")));
    });
    app.emit("second-instance", {}, ["--handoff", token]);
    await until(() => run('S.host&&view==="tool"'));
    const host = await run("S.host");
    console.log(host.docId, host.bounds, host.historyId);
    assert.equal(host.docId, a);
    assert(host.hasSelection);
    await click("view:dealer");
    const plan = await run(
      'D.seats.findIndex(s=>byId(s.provider).name==="火山Plan")',
    );
    assert(plan >= 0 && plan < 4);
    for (const i of await run("enabled().map(s=>s.i)"))
      if (i !== plan) await click("seat:" + i);
    if (!(await run("D.seats[" + plan + "].on"))) await click("seat:" + plan);
    await click("seat-settings:" + plan);
    await click("cards:" + plan + ":0");
    await click("close");
    await click("op:1");
    await run(
      `$("#prompt").value="把画面中央的橙色圆球变成翡翠绿色的半透明玻璃球，柔和明亮的摄影棚高光，保留球的位置、大小、浅灰背景和地面投影。不要文字。";$("#prompt").dispatchEvent(new Event("input",{bubbles:true}))`,
    );
    assert.equal(await run("amount()"), 1);
    assert(
      await run(
        `selectedModels()[0].model === "doubao-seedream-5.5" && document.querySelector('[data-act="submit"]').textContent.includes("提交编辑")`,
      ),
    );
    await click("submit");
    assert.equal(await run("modal.open"), false);
    const state = await until(() =>
      run(
        "S.tasks.length&&!running(S.tasks[0])&&[S.tasks[0].status,S.tasks[0].error,S.tasks[0].providerTaskId!=null]",
      ),
    );
    console.log(state);
    assert.equal(state[0], "done");
    assert.equal(await run("S.gallery.length"), 1);
    await click("results");
    await click("select");
    const pics = await run("S.gallery");
    await click("write");
    await click("confirm");
    const result = await until(() => {
      const file = fs
        .readdirSync(path.join(root, "commands"))
        .find((t) => t.endsWith(".result.json"));
      if (file)
        return JSON.parse(
          fs.readFileSync(path.join(root, "commands", file), "utf8"),
        );
    });
    console.log(result);
    assert.equal(result.status, "OK");
    assert.equal(result.docId, a);
    assert.equal(result.createdLayers.length, 1);
    const dest = path.join(dir, "test.psd"),
      after = path.join(dir, "after.png");
    const check = await jsx(
      "verify",
      `var t=doc(${a});if(!t||t.name!==TITLE)throw Error("wrong document");
    app.activeDocument=t;if(t.layerSets.length!==0||t.activeLayer.kind!==LayerKind.SMARTOBJECT||t.channels.length!==3)throw Error("layer count");
    t.saveAs(new File(${JSON.stringify(dest)}),new PhotoshopSaveOptions(),true,Extension.LOWERCASE);
    var copy=t.duplicate(TITLE+"-copy",true);
    try{copy.saveAs(new File(${JSON.stringify(after)}),new PNGSaveOptions(),true,Extension.LOWERCASE);}finally{copy.close(SaveOptions.DONOTSAVECHANGES)}
    out="OK";`,
    );
    const full = ops.readPng(after),
      edited = ops.readPng(pics[0].file);
    let outside = 0,
      changed = 0,
      max = 0;
    for (let y = 0; y < 1280; y++)
      for (let x = 0; x < 1280; x++) {
        const i = 4 * (y * 1280 + x),
          j = 4 * ((y - 128) * 1024 + x - 128);
        const inside = x >= 128 && x < 1152 && y >= 128 && y < 1152;
        const d = Math.max(
          ...[0, 1, 2].map((c) => Math.abs(img.data[i + c] - full.data[i + c])),
        );
        if (inside) {
          if (d > 10) changed++;
          for (let c = 0; c < 3; c++)
            max = Math.max(
              max,
              Math.abs(edited.data[j + c] - full.data[i + c]),
            );
        } else if (d > 1) outside++;
      }
    console.log({ outside, changed, max, version: ps.version });
    assert(!outside && max <= 5 && (!live || changed > 1000));
    console.log("PASS Photoshop", live ? "cloud" : "mock");
  } finally {
    await jsx(
      "cleanup",
      `var ids=[${Number(b) || -1},${Number(a) || -1}];for(var j=0;j<2;j++){var t=doc(ids[j]);if(t&&t.name===(j===0?TITLE+"-B":TITLE))t.close(SaveOptions.DONOTSAVECHANGES);}var prev=doc(${original});if(prev)app.activeDocument=prev;out="OK"`,
    );
  }
}
app
  .whenReady()
  .then(test)
  .then(
    () => app.exit(0),
    (e) => {
      console.error(e);
      app.exit(1);
    },
  );
