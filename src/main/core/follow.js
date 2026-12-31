"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { selectAutoResults } = require("./target");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Only selection geometry is written by Photoshop. No network or generation in an event handler.
function probe() {
  if (!app.documents.length) return "none";
  var doc = app.activeDocument,
    b,
    ref = new ActionReference(),
    c = charIDToTypeID;
  if (/^(__AI发牌手_|AI发牌手 · 选区副本 · )/.test(doc.name))
    return "private:" + doc.id;
  try {
    b = doc.selection.bounds;
  } catch (e) {
    return "empty:" + doc.id;
  }
  var x = Math.max(0, Math.floor(b[0].as("px"))),
    y = Math.max(0, Math.floor(b[1].as("px")));
  ref.putEnumerated(c("HstS"), c("Ordn"), c("Trgt"));
  var history = executeActionGet(ref).getInteger(c("Idnt"));
  return [
    doc.id,
    history,
    x,
    y,
    Math.min(doc.width.as("px"), Math.ceil(b[2].as("px"))) - x,
    Math.min(doc.height.as("px"), Math.ceil(b[3].as("px"))) - y,
  ].join(":");
}
const q = JSON.stringify;
function hooks(dir, appPath) {
  const select = path.join(dir, "selection.jsx"),
    start = path.join(dir, "startup.jsx"),
    signal = path.join(dir, "selection.txt");
  const command =
    "/usr/bin/open -g -n -a '" +
    appPath.replaceAll("'", "'\\''") +
    "' --args --mcp-background";
  fs.writeFileSync(
    start,
    `#target photoshop
(function(){try{if(new File(${q(path.join(dir, "startup.on"))}).exists && new Folder(${q(appPath)}).exists) app.system(${q(command)});}catch(_){} }());`,
    { mode: 0o600 },
  );
  fs.writeFileSync(
    select,
    `#target photoshop
(function(){try{
if(!new File(${q(path.join(dir, "selection.on"))}).exists)return;
var key=(${probe.toString()})();
if(key.indexOf("private:")===0)return;
var f=new File(${q(signal)});if(f.open("w")){f.write(key);f.close();}
}catch(_){} }());`,
    { mode: 0o600 },
  );
  return `var start=new File(${q(start)}),select=new File(${q(select)}),ns=app.notifiers;
 if(!app.notifiersEnabled && ns.length)throw Error("请先在 Photoshop 的脚本事件管理器中启用事件，再安装联动。");
 for(var i=ns.length-1;i>=0;i--){
 var file=ns[i].eventFile.fsName;
 if(file===start.fsName||file===select.fsName) ns[i].remove();
 }
 ns.add('Ntfy',start);
 ns.add('setd',select,'Chnl');
 var events=['Invs','Fthr','Expn','Cntc','Dslc','addTo','subtractFrom','intersectWith','autoCutout','selectSubject','selectAll','selectNone','selectSky','colorRange','refineSelectionEdge','selectAndMask'];
 for(var i=0;i<events.length;i++){try{ns.add(events[i],select);}catch(skip){}}
 app.notifiersEnabled=true;
 return "OK";`;
}
function create({ store, bridge, bus, capture, isBusy, native }) {
  const ad = bridge.platform,
    dir = path.join(bridge.root, "follow"),
    batches = new Map();
  let chain = Promise.resolve(),
    pending,
    timer,
    error = "",
    busy = false;
  const available =
    native && !process.env.DEALER_QA && process.platform === "darwin";
  const status = () => ({
    enabled: store.get("settings.follow") !== false,
    copy: store.get("settings.copy") === true,
    write: store.get("settings.write") !== false,
    error,
    busy,
  });
  const change = () => bus({ type: "follow" });
  const queue = (fn) => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => {});
    return run;
  };
  function flags() {
    if (!available) return;
    for (const [name, value] of [
      ["selection", status().enabled],
      ["startup", store.get("settings.launchWithPhotoshop") === true],
    ]) {
      const flag = path.join(dir, name + ".on");
      if (value) fs.writeFileSync(flag, "1", { mode: 0o600 });
      else fs.rmSync(flag, { force: true });
    }
  }
  async function execute(ps, body) {
    const file = path.join(dir, store.newId("read") + ".jsx"),
      reply = file + ".txt";
    try {
      fs.writeFileSync(
        file,
        `#target photoshop
(function(){var val,f=new File(${q(reply)});try{val=(function(){${body}})();}catch(e){val="ERROR "+e.message;}f.encoding="UTF8";f.open("w");f.write(val);f.close();})();`,
        { mode: 0o600 },
      );
      if (!(await ad.triggerPhotoshopJsx(ps, file, true)).ok)
        throw Error("Photoshop 暂不可用");
      for (let i = 0; i < 140; i++) {
        if (!fs.existsSync(reply)) {
          await wait(80);
          continue;
        }
        const result = fs
          .readFileSync(reply, "utf8")
          .replace(/^\uFEFF/, "")
          .trim();
        if (result.startsWith("ERROR ")) throw Error(result.slice(6, 180));
        if (result) return result;
      }
      throw Error("Photoshop 尚未响应，请完成当前操作再试。");
    } finally {
      for (const f of [file, reply]) fs.rmSync(f, { force: true });
    }
  }
  const layers = require("./layerFusion").create({store,bridge,native,execute,queue,bus,available});
  bridge.onLayerChange = layers.hint;
  async function register(ps) {
    flags();
    return queue(() => execute(ps, hooks(dir, ad.installedAppPath())));
  }
  async function refresh(force, expected) {
    if (!status().enabled || !available) return store.state.host;
    const ps = bridge.selectedPhotoshop();
    if (!ps) throw Error("请先打开 Photoshop");
    if (!(await native.isRunning(ps.appPath)))
      throw Error("请先打开 Photoshop");
    const current = store.state.host;
    const key = await execute(ps, `return (${probe.toString()})();`);
    if (current && [...markers.values()].some(m => m.doc === current.docId &&
        key === [m.doc,m.after,...current.bounds].join(":"))) return current;
    if (
      !status().enabled ||
      (expected &&
        key.split(":")[key.startsWith("empty:") ? 1 : 0] !== expected)
    )
      return current;
    if (key.startsWith("private:")) {
      if (current?.selectionCopy?.docId === Number(key.split(":")[1]))
        return current;
      throw Error("请切回原文档选择要编辑的区域");
    }
    if (key === "none" || key.startsWith("empty:")) {
      if (
        current &&
        !current.hasSelection &&
        key === "empty:" + current.docId &&
        force
      )
        return capture({ expectedDocId: current.docId, background: true });
      const doc = key === "none" ? null : Number(key.split(":")[1]);
      const pid = native.psApps && doc ? (await native.psApps())[ps.appPath] : null;
      const changed = bridge.selections?.clearSelection(pid, doc);
      if (current?.hasSelection || (current && current.docId !== doc) || changed) {
        store.set("host", null);
        bus({ type: "handoff", result: { ok: true, target: null } });
      }
      if (force) throw Error("请先在 Photoshop 选区，或主动取整图。");
      return null;
    }
    if (!/^\d+:\d+:\d+:\d+:\d+:\d+$/.test(key)) throw Error("未能确定原选区");
    if (!force && key === bridge.lastWriteKey) return current;
    const session = native.psApps
      ? (await native.psApps())[ps.appPath]
      : undefined;
    if (native.psApps && !session) throw Error("Photoshop 已退出");
    if (
      key === current?.selectionKey &&
      current.psSession === session &&
      fs.existsSync(current.sourceFile) &&
      fs.existsSync(current.maskFile) &&
      (!status().copy || current.selectionCopy)
    )
      return current;
    return capture({
      expectedDocId: Number(key.split(":")[0]),
      requireSelection: true,
      keepSelectionCopy: status().copy,
      background: true,
    });
  }
  function request(force, expected) {
    if (pending && !force) return pending;
    const op = queue(async () => {
      busy = true;
      error = "";
      change();
      try {
        return await refresh(force, expected);
      } catch (e) {
        error = e.message;
        return null;
      } finally {
        busy = false;
        change();
      }
    });
    pending = op;
    op.finally(() => {
      if (pending === op) pending = undefined;
    });
    return op;
  }
  if (available) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    flags();
    const watcher = fs.watch(dir, (_, name) => {
      if (name !== "selection.txt" || !status().enabled) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        try {
          const key = fs.readFileSync(path.join(dir, name), "utf8").trim();
          if (
            !key ||
            key === bridge.lastWriteKey ||
            key === store.state.host?.selectionKey ||
            !status().enabled ||
            isBusy()
          )
            return;
          const id = key.match(/^(?:empty:)?(\d+)(?::|$)/)?.[1];
          request(false, id);
        } catch {}
      }, 400);
    });
    watcher.unref();
  }
  async function act(action) {
    if (action === "status") return status();
    if (action === "refresh") {
      clearTimeout(timer);
      const host = await request(true);
      return { ...status(), host };
    }
    const k = /^(?:(copy|write)-)?(on|off)$/.exec(action);
    if (!k) throw Error("未知的选区设置");
    store.set("settings." + (k[1] || "follow"), k[2] === "on");
    flags();
    error = "";
    change();
    return status();
  }
  const markers = new Map();
  async function progress(first, start) {
    const host = first.snapshot, ps = bridge.selectedPhotoshop();
    if (!ps || !host.psSession || !Number.isInteger(host.historyId) ||
        (await native.psApps())[ps.appPath] !== host.psSession) return;
    const key = first.batchId;
    const script = require("./placeholder").script;
    if (start) {
      if (!batches.has(key) || isBusy()) return;
      const label = {en:"Editing",ja:"編集中",ko:"편집 중","zh-Hant":"正在編輯中"}[store.get("settings.language")] || "正在编辑中";
      const cfg = {doc:host.docId, before:host.historyId, name:"◌ "+label+"… · "+key.slice(-6)};
      const result = await execute(ps, script(cfg));
      if (result !== "skip") markers.set(key, {...cfg,...JSON.parse(result)});
    } else {
      const cfg = markers.get(key);
      if (!cfg) return;
      await execute(ps, script(cfg));
      markers.delete(key);
    }
  }
  function watch(tasks, auto = true) {
    const first = tasks[0];
    if (!first?.snapshot || first.operation !== "edit")
      return;
    if (available) queue(() => progress(first,true)).catch(() => {});
    batches.set(first.batchId, {
      write: auto && status().write,
      tasks,
      fusion: structuredClone(
        store.get("settings.fusion") || { edge: 100, deep: 0 },
      ),
    });
    check();
  }
  function check() {
    for (const [batchId, { tasks, fusion, write }] of batches) {
      if (
        tasks.some((t) =>
          ["queued", "generating", "downloading"].includes(t.status),
        )
      )
        continue;
      batches.delete(batchId);
      if (available) queue(() => progress(tasks[0],false)).catch(() => {
        bus({type:"auto-result",ok:false,message:"未能清理占位层，请检查 Photoshop 图层。"});
      });
      if (!write) continue;
      const ids = tasks.flatMap((t) =>
        t.status === "done" ? t.resultIds : [],
      );
      if (!ids.length || tasks.some((t) => t.status === "stopped")) continue;
      queue(async () => {
        if (!status().write) return;
        const t = tasks[0];
        try {
          const candidates = selectAutoResults(store, ids, t);
          if (!candidates.ok) throw Error(candidates.reason);
          const { ids: ready, skipped } = candidates;
          const note = skipped ? `${skipped} 张尺寸不符，已保留在图库` : "";
          if (!ready.length) {
            bus({ type: "auto-result", ok: false, message: note });
            return;
          }
          if (available) {
            const appPath = bridge.selectedPhotoshop()?.appPath;
            if (!(await native.isRunning(appPath)))
              throw Error("Photoshop 已关闭");
            if (
              t.snapshot.psSession &&
              native.psApps &&
              (await native.psApps())[appPath] !== t.snapshot.psSession
            )
              throw Error("Photoshop 已重新启动");
          }
          if (isBusy()) throw Error("Photoshop 正在操作");
          const r = await bridge.writeback(ready, t.batchName, fusion, {
            captureToken: t.snapshot.token,
          });
          if (!r.ok || !r.verified) throw Error(r.detail || "无法核实置入结果");
          bus({
            type: "auto-result",
            ok: true,
            message: `已置入 ${ready.length} 个智能对象${note ? "。" + note : ""}`,
          });
        } catch (e) {
          bus({
            type: "auto-result",
            ok: false,
            message: `${e.message}。结果已保留在候选图中。`,
          });
        }
      });
    }
  }
  function hint() {
    if (
      !available ||
      !store.get("settings.pluginVersion") ||
      !status().enabled ||
      isBusy() ||
      pending
    )
      return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!isBusy() && status().enabled) request(false);
    }, 450);
  }
  async function resume(h) {
    if (!available || !h?.psSession || !h.hasSelection) return false;
    const ps=bridge.selectedPhotoshop();
    if (!ps || (await native.psApps())[ps.appPath]!==h.psSession) return false;
    const started=await native.psStarted(ps.appPath);
    if (!started || !(h.createdAt>=started && h.createdAt<=Date.now())) return false;
    const key=await queue(()=>execute(ps,`
      if(!app.documents.length)return "none";
      var d=app.activeDocument;
      return [(${probe.toString()})(),d.width.as("px"),d.height.as("px"),d.name].join("|");`));
    return key === [[h.docId,h.historyId,...h.bounds].join(":"),h.width,h.height,h.docName].join("|");
  }
  return { resume, feather: layers.adjust, layerHint: layers.hint, layerState: layers.inspect, act, register, flags, watch, check, hint, drain: () => chain };
}
module.exports = { create };
