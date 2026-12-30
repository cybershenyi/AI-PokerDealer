"use strict";
// macOS integration. Uses the real selection probe, Photoshop JSX, task
// queue and automatic completion handler. Only the cloud output is simulated.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");
const { PNG } = require("pngjs");
const ad = require("../src/main/platform/darwin");
const { Store } = require("../src/main/core/store");
const { PhotoshopBridge } = require("../src/main/core/bridge");
const { ProviderEngine } = require("../src/main/core/aiProviders");
const { makePng, readPng } = require("../src/main/core/imageOps");
const { create } = require("../src/main/core/follow");

assert.equal(process.platform, "darwin");
assert(!process.env.DEALER_QA, "Run this integration test without DEALER_QA");
fs.mkdirSync(path.resolve("build"), { recursive: true });
const root = fs.mkdtempSync(path.resolve("build/auto-"));
const title = "AI-Test-" + path.basename(root);
console.log(root);
ad.taskRoot = () => path.join(root, "bridge");
ad.appSupportDir = () => root;
const store = new Store(root);
const bridge = new PhotoshopBridge(store);
const ps = bridge.selectedPhotoshop();
assert(ps, "Photoshop required");
store.set("settings.fusion", { edge: 75, deep: 50 });
store.getApiKey = async () => assert.fail("No credentials in offline test");
global.fetch = async () => assert.fail("No network in offline test");
const events = [];
let a, b, copy, captures = 0;
async function reply(file) {
  for (let i = 0; i < 300; i++) {
    if (fs.existsSync(file)) {
      const value = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "").trim();
      if (value.startsWith("ERROR")) throw Error(value);
      if (value) return value;
    }
    await wait(100);
  }
  throw Error("Photoshop did not respond to " + path.basename(file));
}
async function jsx(id, action) {
  const file = path.join(root, id + ".jsx");
  const dest = file + ".txt";
  fs.writeFileSync(file, `#target photoshop
(function(){
  var title=${JSON.stringify(title)}, oldDialogs=app.displayDialogs, oldUnits=app.preferences.rulerUnits;
  var f=new File(${JSON.stringify(dest)}), out="";
  function doc(id) {
    for(var i=0;i<app.documents.length;i++) if(app.documents[i].id===id)return app.documents[i];
    return null;
  }
  try {
    app.displayDialogs=DialogModes.NO;app.preferences.rulerUnits=Units.PIXELS;
    ${action}
  } catch(e){out="ERROR "+e.message+" @"+e.line;}
  finally{
    app.preferences.rulerUnits=oldUnits;app.displayDialogs=oldDialogs;
    f.encoding="UTF8";f.open("w");f.write(out);f.close();
  }
})();`);
  assert((await ad.triggerPhotoshopJsx(ps, file, true)).ok);
  return reply(dest);
}
async function capture(options) {
  assert.equal(options.expectedDocId, a, "Refusing to capture a non-fixture document");
  assert(options.requireSelection && options.keepSelectionCopy);
  const file = path.join(root, "capture-" + (++captures) + ".jsx");
  fs.writeFileSync(file, bridge.jsxSource(file + ".reply", options));
  assert((await ad.triggerPhotoshopJsx(ps, file, options.background)).ok);
  const result = bridge.consumeHandoff(await reply(file + ".reply"));
  assert(result.ok, result.reason);
  copy = result.target.selectionCopy;
  return result.target;
}
const follow = create({
  store, bridge, capture, bus: (e) => events.push(e), isBusy: () => !!bridge.writing,
  native: { isRunning: async (location) => location === ps.appPath && fs.existsSync(location) },
});
const engine = new ProviderEngine(store, () => follow.check());
let release;
const pending = new Promise((resolve) => { release = resolve; });
engine._remoteOutputs = async (task) => {
  assert.equal(task.snapshot.docId, a);
  await pending;
  const color = task.seat ? [12, 120, 80, 255] : [80, 40, 140, 255];
  const buffer = PNG.sync.write(makePng(500, 400, color));
  return [{ width: 500, height: 400, buffer, full: buffer }];
};

async function main() {
  const old = Number(await jsx("before", "out=String(app.documents.length?app.activeDocument.id:-1);"));
  try {
    a = Number(await jsx("source", `
      var d=app.documents.add(700,600,144,title,NewDocumentMode.RGB,DocumentFill.WHITE);
      d.selection.select([[100,80],[600,80],[600,480],[100,480]]);
      d.selection.select([[140,120],[180,120],[180,160],[140,160]],SelectionType.DIMINISH,0,false);
      out=String(d.id);`));
    assert(Number.isInteger(a) && a > 0);
    const state = await follow.act("refresh");
    assert(state.host, state.error);
    const host = state.host;
    assert.equal(host.docId, a);
    assert.equal(host.docName, title);
    assert(copy?.docId && copy.docId !== a);
    assert.deepEqual(host.bounds, [100, 80, 500, 400]);
    const mask = readPng(host.maskFile);
    assert(mask.data[(60*500+60)*4] < 10 && mask.data[(200*500+250)*4] > 245);
    assert.equal((await follow.act("refresh")).host.token, host.token);
    assert.equal(captures, 1);
    console.log("PASS auto capture, source copy, mask hole, no duplicate", a, copy.docId);

    const batchName = title + "-results";
    const { tasks } = store.submitBatch({
      originWindow: "dealer", batchName,
      tasks: [0, 1].map((seat) => ({
        seat, index: 0, snapshot: host, operation: "edit", providerId: "fixture",
        modelId: "offline-" + seat, count: 1, batchName,
      })),
    });
    follow.watch(tasks);
    engine.enqueue(tasks);
    assert(tasks.every((t) => t.status === "generating"));
    b = Number(await jsx("switch", `
      var d=app.documents.add(140,120,72,title+"-B",NewDocumentMode.RGB,DocumentFill.WHITE);
      out=String(d.id);`));
    assert(b && b !== a && b !== copy.docId);
    // Clear the preview as if the user deselected while waiting. The pinned
    // task snapshots should still write into A while B is active.
    store.set("host", null);
    release();
    for (let i = 0; i < 300 && !events.some((e) => e.type === "auto-result"); i++)
      await wait(100);
    const results = events.filter((e) => e.type === "auto-result");
    assert.equal(results.length, 1, "Expected one completion for the batch");
    assert(results[0].ok, results[0].message);
    assert(tasks.every((t) => t.status === "done" && t.writeback.length === 1 && t.writeback[0].docId === a));
    const history = store.state.history.filter((h) => h.action === "writeback");
    assert.equal(history.length, 1);
    assert(history[0].verified && history[0].groupMask && history[0].layers.length === 2);
    assert(history[0].layers.every((l) => l.smartObject && l.edgeMask));
    console.log("PASS automatic completion", results[0].message);
    const report = await jsx("inspect", `
      var a=doc(${a}), b=doc(${b}), c=doc(${copy.docId});
      if(a.name!==title||b.name!==title+"-B"||c.name!==${JSON.stringify(copy.name)})throw Error("Document changed");
      function mask(l){
        var r=new ActionReference();r.putIdentifier(charIDToTypeID("Lyr "),l.id);
        return executeActionGet(r).getBoolean(stringIDToTypeID("hasUserMask"));
      }
      out=[app.activeDocument.id===b.id,b.layers.length,b.layerSets.length,c.width.as("px"),c.height.as("px")].join("|");
      app.activeDocument=a;
      var g=a.layerSets[0], x=g.layers[0], y=g.layers[1];
      out+="|"+[a.layerSets.length,a.channels.length,g.layers.length,mask(g),
        mask(x),mask(y),x.kind===LayerKind.SMARTOBJECT,y.kind===LayerKind.SMARTOBJECT,
        Number(x.visible)+Number(y.visible),a.activeLayer.kind===LayerKind.SMARTOBJECT,
        Math.round(a.selection.bounds[0].as("px")),Math.round(a.selection.bounds[1].as("px"))].join("|");`);
    console.log("Photoshop structure", report);
    assert.equal(report, "true|1|0|500|400|1|3|2|true|true|true|true|true|1|true|100|80");
    console.log("PASS two smart objects, independent edge and group masks, selection restored, B unchanged");
  } finally {
    await follow.act("off");
    if (a || b) await jsx("restore", `
      var ids=${JSON.stringify([copy?.docId,b,a])};
      var names=${JSON.stringify([copy?.name,title+"-B",title])};
      for(var i=0;i<ids.length;i++) {
        var d=doc(ids[i]);
        if(d&&d.name===names[i])d.close(SaveOptions.DONOTSAVECHANGES);
      }
      var previous=doc(${Number.isInteger(old)?old:-1});
      if(previous)app.activeDocument=previous;
      out="ok";`);
  }
}
main().catch((e) => {console.error(e);process.exitCode=1;});
