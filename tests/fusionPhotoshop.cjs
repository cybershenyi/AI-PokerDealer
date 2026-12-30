"use strict";
// Local Photoshop pixel/structure regression on synthetic test documents only.
const { execFileSync, spawn } = require("node:child_process"),
  fs = require("fs"),
  path = require("path"),
  assert = require("node:assert/strict"),
  ad = require("../src/main/platform/darwin"),
  { PNG } = require("pngjs");
const dir = fs.mkdtempSync(path.resolve("build/fusion-")),
  title = "Fusion-" + path.basename(dir);
console.log(dir);
const ps = ad.findPhotoshopVersions()[0];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn) {
  for (let n = 0; n < 360; n++) {
    const m = fn();
    if (m) return m;
    await wait(100);
  }
  throw Error("Photoshop timeout");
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
  const s = await until(
    () =>
      fs.existsSync(res) && fs.readFileSync(res, "utf8").replace(/^\uFEFF/, ""),
  );
  if (s.startsWith("ERROR")) throw Error(s);
  return s;
}
const { Store } = require("../src/main/core/store"),
  ops = require("../src/main/core/imageOps"),
  { PhotoshopBridge } = require("../src/main/core/bridge");
ad.taskRoot = () => path.join(dir, "bridge");
const store = new Store(dir),
  bridge = new PhotoshopBridge(store),
  file = path.join(dir, "black.png");
ops.writePng(file, ops.makePng(500, 500));
async function main() {
  const old = Number(
    await jsx(
      "original",
      "out=String(app.documents.length?app.activeDocument.id:-1)",
    ),
  );
  let a, copy;
  const createdCopies = new Set();
  try {
    a = Number(
      await jsx(
        "make",
        "var d=app.documents.add(600,600,144,TITLE,NewDocumentMode.RGB,DocumentFill.WHITE);d.selection.select([[50,50],[550,50],[550,550],[50,550]]);d.selection.select([[115,115],[150,115],[150,150],[115,150]],SelectionType.DIMINISH,0,false);out=String(d.id)",
      ),
    );
    const cases = [
      { edge: 0, deep: 100 },
      { edge: 65, deep: 0 },
      { edge: 100, deep: 0 },
      { edge: 25, deep: 0 },
      { edge: 0, deep: 0 },
    ];
    async function capture(id, options = {}) {
      const script = path.join(dir, id + ".jsx"), reply = script + ".reply";
      fs.writeFileSync(script, bridge.jsxSource(reply, {
        keepSelectionCopy: true, expectedDocId: a, requireSelection: true, ...options,
      }));
      assert((await ad.triggerPhotoshopJsx(ps, script)).ok);
      const token = await until(() => fs.existsSync(reply) &&
        fs.readFileSync(reply, "utf8").replace(/^\uFEFF/, ""));
      if (token.startsWith("ERROR")) throw Error(token);
      if (token === "NO_SELECTION" || token === "DOC_CHANGED") return token;
      const result = bridge.consumeHandoff(token);
      assert(result.ok, result.reason);
      const host = result.target;
      assert.equal(host.docId, a);
      if (host.selectionCopy) createdCopies.add(host.selectionCopy.docId);
      return host;
    }
    const select = (x) => `var d=doc(${a});app.activeDocument=d;d.selection.select([[${x},50],[${x+500},50],[${x+500},550],[${x},550]]);out="ok";`;
    const probe = (id) => jsx("before-" + id, `
      var d=doc(${a}), h=new ActionReference();
      h.putEnumerated(charIDToTypeID("HstS"),charIDToTypeID("Ordn"),charIDToTypeID("Trgt"));
      out=[app.activeDocument.id,executeActionGet(h).getInteger(charIDToTypeID("Idnt")),d.selection.bounds[0].as("px")].join("/");
    `);
    const before = await probe("original");
    for (const fusion of cases) {
      const id = fusion.edge + "-" + fusion.deep;
      assert.equal(await probe(id), before);
      const host = await capture(id);
      assert(host.selectionCopy?.docId, JSON.stringify(host));
      assert.equal(host.docId+"/"+host.historyId+"/"+host.bounds[0], before);
      if (copy) assert.equal(host.selectionCopy.docId, copy.docId);
      copy = host.selectionCopy;
      assert.notEqual(copy.docId, a);
      const copyReport = await jsx("copy-" + id,
        `var d=doc(${a}), c=doc(${copy.docId});
        out=[app.activeDocument.id,d.layers.length,d.channels.length,c.width.as("px"),c.height.as("px")].join("|");`);
      console.log("copy", copyReport);
      assert.equal(copyReport, a + "|1|3|500|500");
      if (fusion.deep) {
        const {script} = require("../src/main/core/placeholder");
        const cfg = {name:"◌ 正在编辑中",doc:a,before:host.historyId};
        const marker=JSON.parse(await jsx("progress",`out=(function(){${script(cfg)}})();`));
        assert(marker.layer && marker.after!==cfg.before);
        assert.equal(await jsx("remove-progress",`out=(function(){${script({...cfg,...marker})}})();`),String(cfg.before));
        assert.equal(await probe("after-progress"),before);
      }
      const r = await bridge._writeValidated(
        {
          host,
          items: [
            { file, modelId: "A" },
            { file, modelId: "B" },
          ],
        },
        "Fusion-" + id,
        fusion,
      );
      console.log(id, r.status, r.detail);
      assert(r.ok);
      assert(r.verified && !r.groupId && !r.groupMask);
      assert.equal(r.createdLayers.length, 2);
      assert(r.createdLayers.every(l => l.smartObject && l.edgeMask));
      assert.deepEqual(r.createdLayers.map(l => l.visible), [true,false]);
      assert.equal(r.selectionKey,[a,r.postHistoryId,50,50,500,500].join(":"));
      assert.equal(bridge.lastWriteKey,r.selectionKey);
      assert.equal(await probe("post-"+id),[a,r.postHistoryId,50].join("/"));
      const png = path.join(dir, id + ".png");
      const val = await jsx(
        "read-" + id,
        "var d=doc(" +
          a +
          ');app.activeDocument=d;var g=d;function mask(l){var r=new ActionReference();r.putIdentifier(charIDToTypeID("Lyr "),l.id);return executeActionGet(r).getBoolean(stringIDToTypeID("hasUserMask"));}out=[Number(g.layers[0].visible)+Number(g.layers[1].visible),d.channels.length,g.layers.length,d.layerSets.length,mask(g.layers[0]),mask(g.layers[1]),g.layers[0].kind===LayerKind.SMARTOBJECT,g.layers[1].kind===LayerKind.SMARTOBJECT,d.selection.bounds[0].as("px")].join("|");var c=d.duplicate(TITLE+"-check",true);var opt=new ExportOptionsSaveForWeb();opt.format=SaveDocumentType.PNG;opt.PNG8=false;opt.transparency=true;c.exportDocument(new File(' +
          JSON.stringify(png) +
          '),ExportType.SAVEFORWEB,opt);c.close(SaveOptions.DONOTSAVECHANGES);app.activeDocument=d;d.activeHistoryState=d.historyStates[d.historyStates.length-2];out+="|"+d.layerSets.length;',
      );
      console.log(val);
      assert.equal(val, "1|3|3|0|true|true|true|true|50|0");
      const im = ops.readPng(png),
        at = (x, y = 300) => im.data[4 * (y * 600 + x)];
      console.log("feather", fusion.edge, "outside/hole/near/center", at(49),at(130,130),at(52),at(300));
      assert.equal(at(49), 255);
      assert.equal(at(300), 0);
      if (!fusion.edge) {
        assert.equal(at(130,130),255);
        if (fusion.deep) assert(at(52)>130 && at(52)<200);
        else assert.equal(at(52),0);
      } else {
        assert(at(130,130)>at(300));
        assert(at(52)>at(300));
      }
    }
    assert.equal(await probe("rollback"), before);
    const failFile = path.join(dir, "missing.png");
    fs.copyFileSync(file, failFile);
    const dispatch = ad.triggerPhotoshopJsx;
    // Disappear after Node validated all files, after placing one good layer.
    ad.triggerPhotoshopJsx = (...args) => {
      fs.renameSync(failFile, failFile + ".moved");
      return dispatch(...args);
    };
    try {
      const failed = await bridge._writeValidated({
        host: store.state.host, items: [{file:failFile, modelId:"fail"},{file, modelId:"good"}],
      }, "test rollback", {edge:50,deep:50});
      console.log("rollback",failed.status,failed.detail);
      assert.equal(failed.status,"ROLLED_BACK");
      assert.equal(failed.createdLayers.length,0);
    } finally { ad.triggerPhotoshopJsx = dispatch; }
    assert.equal(await probe("rolled-back"), before);
    await jsx("rect",select(65));
    store.set("host",null); // notifier cleared the displayed capture on deselect
    const replaced=await capture("rect-capture");
    assert.equal(replaced.bounds[0],65);
    const second=replaced.selectionCopy.docId;
    assert.notEqual(second,copy.docId);
    assert.equal(await jsx("edit-copy", `
      var c=doc(${second});app.activeDocument=c;c.artLayers.add().name="test edit";
      app.activeDocument=doc(${a});out=String(!doc(${copy.docId}));`), "true");
    await jsx("rect2",select(75));
    const third=await capture("rect-capture-2");
    assert.notEqual(third.selectionCopy.docId,second);
    assert.equal(await jsx("edit-remains",`out=String(doc(${second}).layers.length);`),"2");
    const off=await capture("nocopy",{keepSelectionCopy:false});
    assert.equal(off.selectionCopy,null);
    assert.equal(await capture("mismatch",{expectedDocId:second}),"DOC_CHANGED");
    await jsx("clear",`app.activeDocument=doc(${a});app.activeDocument.selection.deselect();out="ok";`);
    assert.equal(await capture("noselection"),"NO_SELECTION");
    const whole=await capture("whole",{requireSelection:false});
    assert.equal(whole.selectionCopy,null);
    assert.equal(whole.hasSelection,false);
    assert.deepEqual(whole.bounds,[0,0,600,600]);
    console.log("PASS duplicate suppression, preserve edited copy, no copy, deselect, full document");
  } finally {
    if (a)
      await jsx(
        "restore",
        "var ids=" + JSON.stringify([...createdCopies]) + ";for(var i=0;i<ids.length;i++){var c=doc(ids[i]);if(c&&c.name.indexOf('AI发牌手 · 选区副本 · ')===0)c.close(SaveOptions.DONOTSAVECHANGES);}var d=doc(" +
          a +
          ");if(d&&d.name===TITLE)d.close(SaveOptions.DONOTSAVECHANGES);var old=doc(" +
          old +
          ');if(old)app.activeDocument=old;out="ok"',
      );
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
