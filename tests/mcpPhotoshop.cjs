"use strict";
// Explicit live test. Verifies the installed Codex transport against an isolated
// Photoshop fixture and asks for one local write. No service calls or keys.
const { execFileSync, spawn } = require("node:child_process"),
  fs = require("fs"),
  path = require("path"),
  assert = require("node:assert/strict"),
  ad = require("../src/main/platform/darwin"),
  { PNG } = require("pngjs");
const dir = fs.mkdtempSync(path.resolve("build/mcp-ps-")),
  title = "MCP-" + path.basename(dir);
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
const cli =
  process.env.OFFICIAL_CODEX ||
  "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex";
const c = JSON.parse(
  execFileSync(cli, ["mcp", "get", "ai_fapaishou", "--json"], {
    encoding: "utf8",
  }),
).transport;
assert.equal(
  c.command,
  "/Applications/AI发牌手 Beta 3.app/Contents/MacOS/AI发牌手 Beta 3",
);
assert(
  c.args[0] === "--mcp-stdio" ||
    (c.args[0].endsWith("app.asar/src/main/mcpServer.js") &&
      c.env.ELECTRON_RUN_AS_NODE === "1"),
);
const proc = spawn(c.command, c.args, {
  stdio: ["pipe", "pipe", "inherit"],
  env: { ...process.env, ...c.env },
});
const pending = new Map();
let n = 0;
require("readline")
  .createInterface({ input: proc.stdout })
  .on("line", (line) => {
    const r = JSON.parse(line);
    pending.get(r.id)?.(r);
    pending.delete(r.id);
  });
proc.on("exit", () => {
  for (const cb of pending.values()) cb({ error: "connection closed" });
});
function rpc(method, params = {}) {
  const id = ++n;
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(Error("timeout " + method)),
      180000,
    );
    pending.set(id, (r) => {
      clearTimeout(timeout);
      if (r.error) reject(Error(JSON.stringify(r.error)));
      else resolve(r.result);
    });
    proc.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n",
    );
  });
}
async function call(name, args = {}) {
  const r = await rpc("tools/call", { name, arguments: args }),
    obj = JSON.parse(r.content[0].text);
  assert(!r.isError && obj.ok, JSON.stringify(obj));
  if (r.content[1]) {
    const bytes = Buffer.from(r.content[1].data, "base64");
    const img = PNG.sync.read(bytes);
    assert(img.width <= 640 && img.height <= 640);
    fs.writeFileSync(path.join(dir, args.kind + ".png"), bytes);
  }
  return obj;
}
async function test() {
  const init = await rpc("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "Dealer acceptance", version: "1" },
  });
  console.log("initialize", init.serverInfo);
  proc.stdin.write(
    JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) +
      "\n",
  );
  const names = (await rpc("tools/list")).tools.map((t) => t.name);
  console.log("tools", names.length, names.join(","));
  const status = await call("get_status"),
    models = await call("list_models");
  console.log(
    "status",
    status.version,
    status.photoshop,
    status.running,
    models.providers.length,
    "providers",
    models.providers.flatMap((p) => p.models).length,
    "models",
  );
  if (process.argv.includes("--status")) return;
  assert(process.argv.includes("--live-selection"));
  const input = path.resolve(process.argv.at(-1));
  assert(input.includes("/build/live-") && input.endsWith("/source.png"));
  const copy = path.join(dir, "fixture.png");
  fs.copyFileSync(input, copy);
  let a, b;
  const old = Number(
    await jsx(
      "original",
      "out=String(app.documents.length?app.activeDocument.id:-1)",
    ),
  );
  try {
    a = Number(
      await jsx(
        "make",
        `var src=app.open(new File(${JSON.stringify(copy)})), d=src.duplicate(TITLE,false);src.close(SaveOptions.DONOTSAVECHANGES);app.activeDocument=d;
   d.selection.select([[128,128],[1152,128],[1152,1152],[128,1152]]);
   d.selection.select([[150,150],[228,150],[228,228],[150,228]],SelectionType.DIMINISH,0,false);out=String(d.id);`,
      ),
    );
    const { host } = await call("photoshop_capture");
    assert.equal(host.docId, a);
    assert.equal(host.docName, title);
    assert.deepEqual(host.bounds, [128, 128, 1024, 1024]);
    console.log("capture", title, a, host.bounds);
    for (const kind of ["source", "mask"])
      await call("photoshop_preview", { kind, token: host.token });
    const mask = PNG.sync.read(fs.readFileSync(path.join(dir, "mask.png")));
    assert(
      mask.data[4 * (mask.width * 30 + 30)] < 10 &&
        mask.data[4 * (mask.width * 300 + 300)] > 244,
    );
    b = Number(
      await jsx(
        "switch",
        'var b=app.documents.add(350,300,72,TITLE+"-B",NewDocumentMode.RGB,DocumentFill.WHITE);out=String(b.id)',
      ),
    );
    console.log(
      "mask hole verified. B active",
      b,
      "awaiting local confirmation to write to",
      title,
    );
    const result = await call("photoshop_duplicate_selection", {
      token: host.token,
      fusion: { edge: 75, deep: 65 },
    });
    assert.equal(result.docId, a);
    assert.equal(result.createdLayers.length, 1);
    console.log("MCP writeback", result);
    const report = await jsx(
      "verify",
      `var a=doc(${a}),b=doc(${b});app.activeDocument=a;
    var group=a.layerSets[0],l=group.layers[0],r=new ActionReference();r.putIdentifier(charIDToTypeID("Lyr "),l.id);
    var mask=executeActionGet(r).getBoolean(stringIDToTypeID("hasUserMask"));
    var gr=new ActionReference();gr.putIdentifier(charIDToTypeID("Lyr "),group.id);
    var deep=executeActionGet(gr).getBoolean(stringIDToTypeID("hasUserMask"));
    out=[a.layerSets.length,group.layers.length,mask,deep,l.kind===LayerKind.SMARTOBJECT,a.channels.length,b.layers.length,b.layerSets.length,Math.round(a.selection.bounds[0].as("px")),Math.round(a.selection.bounds[1].as("px")),a.activeHistoryState.name].join("|");`,
    );
    console.log("PS readback", report);
    assert.match(
      report,
      /^1\|1\|true\|true\|true\|3\|1\|0\|128\|128\|.*复制选区/,
    );
    const undone = await jsx(
      "undo",
      `var d=doc(${a});app.activeDocument=d;executeAction(charIDToTypeID("undo"),undefined,DialogModes.NO);out=[d.layers.length,d.layerSets.length,doc(${b}).layers.length].join("|");`,
    );
    assert.equal(undone, "1|0|1");
    console.log("PASS one undo, original unchanged, B intact");
  } finally {
    const ids = [a, b].filter(Number.isInteger);
    await jsx(
      "restore",
      `var ids=${JSON.stringify(ids)};for(var i=0;i<ids.length;i++){var d=doc(ids[i]);if(d && (d.name===TITLE||d.name===TITLE+"-B"))d.close(SaveOptions.DONOTSAVECHANGES)} var orig=doc(${old});if(orig)app.activeDocument=orig;out="done";`,
    );
  }
}
test()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => proc.stdin.end());
