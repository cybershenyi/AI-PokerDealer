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
  let a;
  try {
    a = Number(
      await jsx(
        "make",
        "var d=app.documents.add(600,600,72,TITLE,NewDocumentMode.RGB,DocumentFill.WHITE);d.selection.select([[50,50],[550,50],[550,550],[50,550]]);d.selection.select([[115,115],[150,115],[150,150],[115,150]],SelectionType.DIMINISH,0,false);out=String(d.id)",
      ),
    );
    const cases = [
      { edge: 100, deep: 100 },
      { edge: 100, deep: 0 },
      { edge: 0, deep: 100 },
      { edge: 0, deep: 0 },
    ];
    for (const fusion of cases) {
      const id = fusion.edge + "-" + fusion.deep,
        script = path.join(dir, id + ".jsx"),
        reply = script + ".reply";
      fs.writeFileSync(
        script,
        bridge
          .jsxSource(reply)
          .replace(
            "var doc = app.activeDocument;",
            "var doc = app.activeDocument;if(doc.id!==" +
              a +
              ")throw Error('not test doc');",
          ),
      );
      assert((await ad.triggerPhotoshopJsx(ps, script)).ok);
      const data = await until(
        () =>
          fs.existsSync(reply) &&
          fs.readFileSync(reply, "utf8").replace(/^\uFEFF/, ""),
      );
      const host = bridge.consumeHandoff(data).target;
      assert.equal(host.docId, a);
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
      const png = path.join(dir, id + ".png");
      const val = await jsx(
        "read-" + id,
        "var d=doc(" +
          a +
          ');app.activeDocument=d;var g=d.layerSets[0];function mask(l){var r=new ActionReference();r.putIdentifier(charIDToTypeID("Lyr "),l.id);return executeActionGet(r).getBoolean(stringIDToTypeID("hasUserMask"));}out=[Number(g.layers[0].visible)+Number(g.layers[1].visible),d.channels.length,g.layers.length,mask(g),mask(g.layers[0]),mask(g.layers[1]),g.layers[0].kind===LayerKind.SMARTOBJECT,g.layers[1].kind===LayerKind.SMARTOBJECT,d.selection.bounds[0].as("px")].join("|");var c=d.duplicate(TITLE+"-check",true);c.saveAs(new File(' +
          JSON.stringify(png) +
          '),new PNGSaveOptions(),true,Extension.LOWERCASE);c.close(SaveOptions.DONOTSAVECHANGES);app.activeDocument=d;d.activeHistoryState=d.historyStates[d.historyStates.length-2];out+="|"+d.layerSets.length;',
      );
      console.log(val);
      assert.equal(val, "1|3|2|true|true|true|true|true|50|0");
      const im = ops.readPng(png),
        at = (x, y = 300) => im.data[4 * (y * 600 + x)];
      const ramp = (d, w) => {
        const t = Math.min(1, d / Math.max(0.01, w));
        return t * t * (3 - 2 * t);
      };
      const delta = Array.from({ length: 250 }, (_, j) =>
        Math.abs(
          at(j + 50) -
            Math.round(
              255 *
                (1 -
                  ramp(j + 0.5, 500 * fusion.edge * 0.0009) *
                    (0.34 + 0.66 * ramp(j + 0.5, 500 * fusion.deep * 0.0028))),
            ),
        ),
      );
      const max = Math.max(...delta);
      console.log(
        "max",
        max,
        "outside/hole/near/mid/inner/center",
        at(49),
        at(130, 130),
        at(55),
        at(72),
        at(120),
        at(300),
      );
      assert(at(49) === 255 && at(130, 130) === 255 && at(300) === 0);
      if (max > 7) process.exitCode = 1;
    }
  } finally {
    if (a)
      await jsx(
        "restore",
        "var d=doc(" +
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
