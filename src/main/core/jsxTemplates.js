"use strict";
/**
 * Shared Photoshop JSX builders (ExtendScript ES3 only).
 * The exact same generators are used for the macOS menu entry, runtime repair,
 * and Windows installer. No network keys, no arbitrary external script execution.
 */

function jsString(s) {
  return String(s)
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n");
}

function jsArray(arr) {
  return "[" + arr.map((v) => '"' + jsString(v) + '"').join(",") + "]";
}

function taskRootJsx(platformName, explicitRoot) {
  if (explicitRoot)
    return '"' + jsString(explicitRoot.replace(/\\/g, "/")) + '"';
  if (platformName === "win32") {
    return '(($.getenv("APPDATA") || "") + "/AI发牌手/bridge").replace(/\\\\/g, "/")';
  }
  return '(($.getenv("HOME") || "") + "/Library/Application Support/AI发牌手 Beta 4/bridge")';
}

/** Common ES3 helpers embedded in every generated JSX. */
function commonHelpers() {
  return [
    'function __aifp_join(a, b) { return a.replace(/\\/+$/, "") + "/" + b; }',
    "function __aifp_write(path, text) {",
    "  var f = new File(path);",
    '  f.encoding = "UTF-8";',
    '  f.open("w"); f.write(text); f.close();',
    "  return f.exists;",
    "}",
    "function __aifp_writeAtomic(path, text) {",
    '  var tmp = new File(path + ".tmp");',
    '  tmp.encoding = "UTF-8"; tmp.open("w"); tmp.write(text); tmp.close();',
    "  var dest = new File(path);",
    "  if (dest.exists) dest.remove();",
    '  var name = path.replace(/^.*[\\/\\\\]/, "");',
    "  tmp.rename(name);",
    "  return dest.exists;",
    "}",
    "function __aifp_json(obj) {",
    "  var parts = [];",
    "  for (var k in obj) {",
    "    if (!obj.hasOwnProperty(k)) continue;",
    '    parts.push("\\"" + k + "\\":" + __aifp_json_val(obj[k]));',
    "  }",
    '  return "{" + parts.join(",") + "}";',
    "}",
    "function __aifp_json_val(v) {",
    '  if (v === null || typeof v === "undefined") return "null";',
    '  if (typeof v === "number" || typeof v === "boolean") return String(v);',
    '  if (v instanceof Array) { var q = []; for (var i = 0; i < v.length; i++) q.push(__aifp_json_val(v[i])); return "[" + q.join(",") + "]"; }',
    '  if (typeof v === "object") return __aifp_json(v);',
    '  var s = String(v).replace(/\\\\/g, "\\\\\\\\").replace(/"/g, "\\\\\\"").replace(/\\r/g, "\\\\r").replace(/\\n/g, "\\\\n");',
    '  return "\\"" + s + "\\"";',
    "}",
    "function __aifp_history() {",
    "  var r = new ActionReference();",
    '  r.putEnumerated(charIDToTypeID("HstS"),charIDToTypeID("Ordn"),charIDToTypeID("Trgt"));',
    '  return executeActionGet(r).getInteger(charIDToTypeID("Idnt"));',
    "}",
    'function __aifp_rgb(c) { return [Math.round(c.rgb.red), Math.round(c.rgb.green), Math.round(c.rgb.blue)].join(","); }',
    "function __aifp_signature(doc, pts) {",
    "  var sig = [];",
    "  for (var i = 0; i < pts.length; i++) {",
    '    var s = doc.colorSamplers.add([UnitValue(pts[i][0], "px"), UnitValue(pts[i][1], "px")]);',
    "    try {sig.push(__aifp_rgb(s.color));}finally{s.remove();}",

    "  }",
    '  return sig.join("|");',
    "}",
    "function __aifp_addRevealMask(doc, layer) {",
    "  // The duplicated layer is selected by Photoshop; avoid DOM activeLayer/id reads inside suspendHistory",
    "  var desc = new ActionDescriptor();",
    '  desc.putClass(charIDToTypeID("Nw  "), charIDToTypeID("Chnl"));',
    "  var ref = new ActionReference();",
    '  ref.putEnumerated(charIDToTypeID("Chnl"), charIDToTypeID("Chnl"), charIDToTypeID("Msk "));',
    '  desc.putReference(charIDToTypeID("At  "), ref);',
    '  desc.putEnumerated(charIDToTypeID("Usng"), charIDToTypeID("UsrM"), charIDToTypeID("RvlS"));',
    '  executeAction(charIDToTypeID("Mk  "), desc, DialogModes.NO);',
    "}",
    "function __aifp_token() {",
    "  var d = new Date();",
    '  return String(d.getTime()) + "_" + Math.floor(Math.random() * 1000000000) + "_" + Math.floor(Math.random() * 1000000000);',
    "}",
  ].join("\n");
}

/**
 * Lightweight menu entry script installed into Photoshop Presets/Scripts.
 * Captures document/layer/signature/selection/context atomically then returns control.
 * @param {object} opts { platformName, taskRoot, launchCommand (macOS), exePath (Windows) }
 */
function buildMenuScript(opts) {
  const rootExpr = taskRootJsx(opts.platformName, opts.taskRoot);
  const isWin = opts.platformName === "win32";
  const capture = {
    expected: Number.isSafeInteger(opts.expectedDocId) ? opts.expectedDocId : null,
    selectionOnly: !!opts.reply && opts.requireSelection === true,
    keep: opts.keepSelectionCopy === true,
    old: opts.keepSelectionCopy === true ? opts.previousCopy : null,
    reply: opts.reply || null,
  };
  const launchLine = isWin
    ? "app.system('\"' + " +
      jsString(opts.exePath || "") +
      " + '\" --handoff ' + token);"
    : 'app.system("' +
      jsString(
        opts.launchCommand ||
          '/usr/bin/open -a "/Applications/AI发牌手.app" --args -- --handoff ',
      ) +
      '" + token);';

  return [
    "#target photoshop",
    "// AI发牌手 · 轻量入口 (menu: 文件 → 脚本 → AI发牌手)",
    "// Only captures pixels and writes one-time task files; returns immediately, no modal wait.",
    commonHelpers(),
    "(function() {",
    "  var ROOT = " + rootExpr + ";",
    "  var oldDialogs = app.displayDialogs; app.displayDialogs = DialogModes.NO;",
    "  try {",
    "    var cfg = " + JSON.stringify(capture) + ";",
    "    var token = __aifp_token();",
    '    if(cfg.selectionOnly && !app.documents.length){__aifp_writeAtomic(cfg.reply,"NO_SELECTION");return;}',
    "    if (app.documents.length === 0) {",
    opts.reply
      ? '      throw Error("请先在 Photoshop 打开文档");'
      : "      app.system(" +
        (isWin
          ? '"\\"" + ' + jsString(opts.exePath || "") + ' + "\\""'
          : '"' +
            jsString(
              (
                opts.launchCommand ||
                '/usr/bin/open -a "/Applications/AI发牌手.app"'
              ).replace(/--args.*$/, "") + " --args -- --studio",
            ) +
            '"') +
        ");",
    "      return;",
    "    }",
    "    var doc = app.activeDocument;",
    '    if(cfg.reply && cfg.expected != null && doc.id !== cfg.expected){__aifp_writeAtomic(cfg.reply,"DOC_CHANGED");return;}',
    '    var W = doc.width.as("px"), H = doc.height.as("px");',
    "    var activeLayer = doc.activeLayer;",
    "    var hasSel = false;",
    "    var bx = 0, by = 0, bw = W, bh = H;",
    "    try {",
    "      var sb = doc.selection.bounds;",
    '      bx = Math.max(0, Math.floor(sb[0].as("px")));',
    '      by = Math.max(0, Math.floor(sb[1].as("px")));',
    '      bw = Math.min(W - bx, Math.ceil(sb[2].as("px")) - bx);',
    '      bh = Math.min(H - by, Math.ceil(sb[3].as("px")) - by);',
    "      hasSel = (bw > 0 && bh > 0);",
    "    } catch (eSel) { hasSel = false; }",
    '    if(cfg.selectionOnly && !hasSel){__aifp_writeAtomic(cfg.reply,"NO_SELECTION");return;}',
    '    if(doc.mode!==DocumentMode.RGB || doc.bitsPerChannel!==BitsPerChannelType.EIGHT) throw Error("请先使用 RGB 8 位文档副本");',
    '    var dir = __aifp_join(__aifp_join(ROOT, "jobs"), token);',
    '    var base = new Folder(ROOT); base.parent.create(); base.create(); new Folder(ROOT + "/jobs").create(); var df = new Folder(dir); df.create();',
    "    var sigPts = [",
    "      [Math.min(W - 1, Math.max(0, bx)), Math.min(H - 1, Math.max(0, by))],",
    "      [Math.min(W - 1, Math.max(0, bx + Math.floor(bw / 2))), Math.min(H - 1, Math.max(0, by + Math.floor(bh / 2)))],",
    "      [Math.min(W - 1, Math.max(0, bx + bw - 1)), Math.min(H - 1, Math.max(0, by + bh - 1))],",
    "      [Math.min(W - 1, Math.max(0, Math.floor(W / 2))), Math.min(H - 1, Math.max(0, Math.floor(H / 2)))]",
    "    ];",
    `    var historyId = __aifp_history();
    var selectionKey = hasSel ? [doc.id,historyId,bx,by,bw,bh].join(":") : null;
    var keep = cfg.keep && hasSel, selectionCopy = null, previous = null;
    var copyPrefix = "AI发牌手 · 选区副本 · ";
    function untouched(old) {
      if (!old || old.source !== doc.id || old.docId === doc.id || !old.name ||
          old.name.indexOf(copyPrefix) !== 0 || old.historyId == null) return null;
      try {
        for (var i = 0; i < app.documents.length; i++) {
          var d = app.documents[i];
          if (d.id !== old.docId || d.name !== old.name) continue;
          app.activeDocument = d;
          try { if (d.fullName) return null; } catch (unsaved) {}
          return __aifp_history() === old.historyId ? d : null;
        }
      } catch (ignore) {} finally { app.activeDocument = doc; }
      return null;
    }
    if (keep) {
      previous = untouched(cfg.old);
      if (previous && cfg.old.selectionKey === selectionKey) {
        selectionCopy = {docId:previous.id, name:previous.name, historyId:cfg.old.historyId};
        keep = false;
      }
    }
    // Sampling a color adds history states. Work only on a merged duplicate.
    var name = keep ? copyPrefix + doc.id + " · " + token.slice(-6) : "__AI发牌手_取图";
    var dup = doc.duplicate(name, true), mdup = null;
    app.activeDocument = dup;
    var signature = __aifp_signature(dup, sigPts);
    if (hasSel) {
      // Save Selection can target a same-sized document's alpha channel.
      // No channels, samples, history changes or clipboard writes in the original.
      var ch = dup.channels.add();
      app.activeDocument = doc;
      doc.selection.store(ch);
      app.activeDocument = dup;
      dup.activeChannels = [dup.channels[0],dup.channels[1],dup.channels[2]];
      dup.crop([UnitValue(bx,"px"),UnitValue(by,"px"),UnitValue(bx+bw,"px"),UnitValue(by+bh,"px")]);
    }
    var sourceFile = __aifp_join(dir, "source.png");
    var maskFile = __aifp_join(dir, "mask.png");
    mdup = dup.duplicate("__AI发牌手_蒙版",false);
    app.activeDocument = mdup;
    var white = new SolidColor(); white.rgb.red = 255; white.rgb.green = 255; white.rgb.blue = 255;
    var black = new SolidColor(); black.rgb.red = 0; black.rgb.green = 0; black.rgb.blue = 0;
    var ml = mdup.artLayers.add(); ml.name = "__mask";
    mdup.selection.selectAll(); mdup.selection.fill(white);
    if (hasSel) {
      mdup.selection.load(mdup.channels[mdup.channels.length-1], SelectionType.REPLACE);
      mdup.selection.invert();
      var inverse = false;
      try { inverse = !!mdup.selection.bounds; } catch(empty) {}
      if (inverse) mdup.selection.fill(black);
    }
    mdup.selection.deselect();
    mdup.saveAs(new File(maskFile), new PNGSaveOptions(), true, Extension.LOWERCASE);
    mdup.close(SaveOptions.DONOTSAVECHANGES); mdup = null;
    app.activeDocument = dup;
    if (hasSel) {
      var stored = dup.channels[dup.channels.length-1];
      if (keep) dup.selection.load(stored, SelectionType.REPLACE);
      stored.remove();
    }
    dup.saveAs(new File(sourceFile), new PNGSaveOptions(), true, Extension.LOWERCASE);
    if (keep) {
      if (dup.activeLayer.isBackgroundLayer) dup.activeLayer.isBackgroundLayer = false;
      dup.activeLayer.name = "选区合成副本";
      __aifp_addRevealMask(dup,dup.activeLayer);
      dup.selection.deselect();
      dup.activeChannels = [dup.channels[0],dup.channels[1],dup.channels[2]];
      selectionCopy = {docId:dup.id, name:dup.name, historyId:__aifp_history()};
    }
    app.activeDocument = doc;
    if (__aifp_history() !== historyId) throw Error("原文档已变化，请重新取图");`,
    "    var handoff = {historyId:historyId,",
    "      token: token,",
    '      protocol: "aifapishou-handoff/1",',
    "      createdAt: new Date().getTime(),",
    "      hostVersion: app.version,",
    "      docId: doc.id,",
    "      docName: doc.name,",
    "      docSaved: doc.saved,",
    "      width: W,",
    "      height: H,",
    "      colorMode: String(doc.mode),",
    "      bitsPerChannel: String(doc.bitsPerChannel),",
    "      colorProfileName: (function(){try{return doc.colorProfileName}catch(noProfile){return null}})(),",
    "      sourceLayerId: activeLayer.id,",
    "      sourceLayerName: activeLayer.name,",
    "      hasSelection: hasSel, selectionKey: selectionKey, selectionCopy: selectionCopy,",
    "      bounds: [bx, by, bw, bh],",
    "      signature: signature,",
    "      signaturePoints: sigPts,",
    "      sourceFile: sourceFile,",
    "      maskFile: maskFile",
    "    };",
    '    if(!__aifp_writeAtomic(__aifp_join(dir, "handoff.json"), __aifp_json(handoff))) throw Error("无法保存取图信息");',
    "    if (keep) {",
    "      dup = null;",
    "      try {if (previous && untouched(cfg.old)) previous.close(SaveOptions.DONOTSAVECHANGES);} catch(ignore){}",
    "      app.activeDocument = doc;",
    "    }",
    opts.reply
      ? '    __aifp_writeAtomic("' + jsString(opts.reply) + '",token);'
      : "    " + launchLine,
    "  } catch (e) {",
    opts.reply
      ? '    __aifp_writeAtomic("' +
        jsString(opts.reply) +
        '","ERROR "+e.message);'
      : '    try { __aifp_write(__aifp_join(ROOT, "last_error.txt"), "menu: " + e.message + " @ " + e.line); } catch (ignore) {}',
    "  } finally { try { if (dup) dup.close(SaveOptions.DONOTSAVECHANGES); } catch (ignore) {} try { if (mdup) mdup.close(SaveOptions.DONOTSAVECHANGES); } catch (ignore) {} try { if(doc) app.activeDocument=doc; } catch(ignore) {} app.displayDialogs = oldDialogs; }",
    "})();",
  ].join("\n");
}

/**
 * Fixed, app-authored writeback JSX for one command.
 * Validates document session identity before touching pixels; one named undo; full rollback on failure.
 */
function buildWritebackJsx(command, opts) {
  const rootExpr = taskRootJsx(opts.platformName, opts.taskRoot);
  // suspendHistory evaluates a GLOBAL function by name in Photoshop's persistent ExtendScript engine.
  // Use a unique global function name per command to avoid stale closures from earlier runs.
  const fnName =
    "__aifp_wb_" + String(command.commandId).replace(/[^A-Za-z0-9_]/g, "_");
  return [
    "#target photoshop",
    "// AI发牌手 · 原位回写 (fixed whitelist operation; generated by desktop app)",
    commonHelpers(),
    `function __aifp_layerInfo(id) {
  var ref = new ActionReference();
  ref.putIdentifier(charIDToTypeID("Lyr "), id);
  return executeActionGet(ref);
}
function __aifp_hasMask(layer) {
  return __aifp_layerInfo(layer.id).getBoolean(stringIDToTypeID("hasUserMask"));
}
function __aifp_placeFile(file) {
  var f = new File(file);
  if (!f.exists) throw Error("写回文件已丢失");
  var desc = new ActionDescriptor();
  desc.putPath(charIDToTypeID("null"), f);
  desc.putEnumerated(charIDToTypeID("FTcs"), charIDToTypeID("QCSt"), charIDToTypeID("Qcsa"));
  executeAction(charIDToTypeID("Plc "), desc, DialogModes.NO);
  var doc = app.activeDocument;
  if (doc.activeLayer.kind !== LayerKind.SMARTOBJECT)
    executeAction(stringIDToTypeID("newPlacedLayer"), new ActionDescriptor(), DialogModes.NO);
  var layer = doc.activeLayer, crop = __AIFP_CMD.crop;
  if (layer.kind !== LayerKind.SMARTOBJECT) throw Error("未能创建智能对象");
  // Place Embedded may scale the image to the document resolution or canvas.
  // Use its four source corners instead of visible bounds for transparent PNGs.
  function rect() {
    var info = __aifp_layerInfo(layer.id), key = stringIDToTypeID("smartObjectMore");
    if (info.hasKey(key)) {
      var t = info.getObjectValue(key).getList(stringIDToTypeID("transform"));
      return [t.getDouble(0), t.getDouble(1), t.getDouble(4), t.getDouble(5)];
    }
    var b = layer.bounds;
    return [b[0].as("px"),b[1].as("px"),b[2].as("px"),b[3].as("px")];
  }
  var r = rect(), w = r[2]-r[0], h = r[3]-r[1];
  if (w <= 0 || h <= 0) throw Error("置入的图像尺寸无效");
  if (Math.abs(w-crop.w) > 0.01 || Math.abs(h-crop.h) > 0.01) {
    layer.resize(100*crop.w/w, 100*crop.h/h, AnchorPosition.TOPLEFT);
    r = rect();
  }
  layer.translate(UnitValue(crop.x-r[0],"px"), UnitValue(crop.y-r[1],"px"));
  return layer;
}`,
    "var __AIFP_CMD = " + JSON.stringify(command) + ";",
    "var __AIFP_TARGET = null;",
    "var __AIFP_CREATED = [], __AIFP_GROUP = null, __AIFP_DONE = false, __AIFP_ERROR = null;",
    "function findDoc() {",
    "  for (var i = 0; i < app.documents.length; i++) {",
    "    if (app.documents[i].id === __AIFP_CMD.docId) return app.documents[i];",
    "  }",
    "  return null;",
    "}",
    "function findLayer(container, id) {",
    "  for (var i = 0; i < container.layers.length; i++) {",
    "    var l = container.layers[i];",
    '    if (l.id === id) return l;',
    '    if (l.typename === "LayerSet") { var sub = findLayer(l, id); if (sub) return sub; }',
    "  }",
    "  return null;",
    "}",
    "function " + fnName + "() {",
    "  try {",
    "  var target = __AIFP_TARGET, CMD = __AIFP_CMD, created = __AIFP_CREATED;",
    '  var chName = "__AIFP_MASK_" + CMD.commandId + "__";',
    "  app.activeDocument = target;",
    "  target.activeChannels = [target.channels[0],target.channels[1],target.channels[2]];",
    "  target.activeLayer = target.layers[0];",
    "  // Everything (mask channel, result layers, visibility, selection restore) lives in ONE suspendHistory step.",
    "  // Cross-document duplication is blocked inside suspendHistory, so place files via the single-document AM Plc command.",
    '  var restored=null,deepName=chName+"deep";',
    '  try {target.selection.bounds;restored=target.channels.add();restored.name=chName+"original";target.selection.store(restored);target.activeChannels=[target.channels[0],target.channels[1],target.channels[2]];}catch(empty){if(restored)throw empty;}',
    "  function readMask(file,name){",
    "  target.selection.deselect();",
    "  var ml = __aifp_placeFile(file);",
    "  target.selection.selectAll();",
    "  target.selection.copy();",
    "  target.selection.select([[CMD.crop.x, CMD.crop.y], [CMD.crop.x + CMD.crop.w, CMD.crop.y], [CMD.crop.x + CMD.crop.w, CMD.crop.y + CMD.crop.h], [CMD.crop.x, CMD.crop.y + CMD.crop.h]], SelectionType.REPLACE, 0, false);",
    "  var ch = target.channels.add(); ch.name = name;",
    "  target.activeChannels = [target.channels.getByName(name)];",
    "  target.paste();",
    "  target.activeChannels = [target.channels[0], target.channels[1], target.channels[2]];",
    "  target.activeLayer = ml;",
    "  ml.remove();target.selection.deselect();",
    "  }",
    "  readMask(CMD.maskFile,chName);",
    "  if(CMD.deepMaskFile)readMask(CMD.deepMaskFile,deepName);",
    "  var group = target.layerSets.add();",
    `  group.name = CMD.batchName;
  __AIFP_GROUP = group.id;
  // Place from the back so the first, visible candidate is at the top.
  for (var i = CMD.layers.length - 1; i >= 0; i--) {
    var item = CMD.layers[i], rlayer = __aifp_placeFile(item.file);
    rlayer.name = item.name;
    target.selection.load(target.channels.getByName(chName), SelectionType.REPLACE);
    __aifp_addRevealMask(target, rlayer);
    target.selection.deselect();
    rlayer.move(group, ElementPlacement.INSIDE);
    created[i] = { id: rlayer.id, name: rlayer.name };
  }
  var first = null;
  for (var vi = 0; vi < created.length; vi++) {
    var layer = findLayer(group, created[vi].id);
    layer.visible = !!CMD.layers[vi].visible;
    if (layer.visible) first = layer;
  }
  if (CMD.deepMaskFile) {
    target.activeLayer = group;
    target.selection.load(target.channels.getByName(deepName), SelectionType.REPLACE);
    __aifp_addRevealMask(target, group);
    target.channels.getByName(deepName).remove();
  }
  target.channels.getByName(chName).remove();
  if (restored) {
    target.selection.load(restored, SelectionType.REPLACE);
    restored.remove();
  } else target.selection.deselect();
  target.activeLayer = first;
  target.activeChannels = [target.channels[0],target.channels[1],target.channels[2]];
  __AIFP_DONE = true;
  } catch (failure) {
    // Some versions of Photoshop swallow exceptions from suspendHistory.
    __AIFP_ERROR = failure.message + " @ " + failure.line;
  }
}`,
    "(function() {",
    "  var previousDialogs=app.displayDialogs; app.displayDialogs=DialogModes.NO; try {",
    "  var ROOT = " + rootExpr + ";",
    "  var CMD = __AIFP_CMD;",
    '  var outFile = __aifp_join(__aifp_join(ROOT, "commands"), CMD.commandId + ".result.json");',
    '  var status = "OK", detail = "", created = [];',
    "  var target = null, historyBefore = null, groupMask = false, verified = false;",
    "  var postHistoryId = null, selectionKey = null;",
    "  var previousDoc = app.documents.length ? app.activeDocument : null;",
    "  var previousUnits = app.preferences.rulerUnits; app.preferences.rulerUnits = Units.PIXELS;",
    "  try {",
    "    target = findDoc();",
    '    if (!target) { status = "DOC_NOT_FOUND"; detail = "目标文档已关闭或会话标识不匹配，未写入任何文档。"; }',
    '    else if (target.width.as("px") !== CMD.width || target.height.as("px") !== CMD.height) {',
    '      status = "CANVAS_CHANGED"; detail = "画布尺寸已变化，已阻止原位写回。";',
    "    }",
    "    else if (!findLayer(target, CMD.sourceLayerId)) {",
    '      status = "SOURCE_LAYER_MISSING"; detail = "来源图层已删除，已阻止原位写回。";',
    "    }",
    "    else {",
    "      app.activeDocument = target;",
    "      var changed = CMD.historyId != null && __aifp_history() !== CMD.historyId;",
    "      var actualSig = null;",
    "      if (!changed) {",
    '        var check = target.duplicate("__AI发牌手_校验",true);',
    "        try { actualSig = __aifp_signature(check, CMD.signaturePoints); }",
    "        finally { check.close(SaveOptions.DONOTSAVECHANGES); app.activeDocument=target; }",
    "      }",
    "      if (changed || actualSig !== CMD.signature) {",
    '        status = "SOURCE_CHANGED"; detail= changed ? "文档编辑历史有变化，请重新取图。" : "取样颜色已变化，请重新取图。";',
    "      } else {",
    "        var previousChannels = target.channels.length;",
    "        historyBefore = target.activeHistoryState;",
    "        __AIFP_TARGET = target; __AIFP_CREATED = created;",
    '        target.suspendHistory(CMD.batchName, "' + fnName + '()");',
    `        if (!__AIFP_DONE) throw Error(__AIFP_ERROR || "Photoshop 未完成整批写入");
        var group = findLayer(target, __AIFP_GROUP);
        if (!group || !group.visible || group.layers.length !== CMD.layers.length ||
            created.length !== CMD.layers.length || target.channels.length !== previousChannels)
          throw Error("未能核对全部图层或通道");
        groupMask = __aifp_hasMask(group);
        if (groupMask !== !!CMD.deepMaskFile) throw Error("未能核对深度融合组蒙版");
        for (var i = 0; i < created.length; i++) {
          var info = created[i], layer = findLayer(group, info.id);
          info.smartObject = layer.kind === LayerKind.SMARTOBJECT;
          info.edgeMask = __aifp_hasMask(layer);
          info.visible = layer.visible;
          if (!info.smartObject || !info.edgeMask || info.visible !== CMD.layers[i].visible)
            throw Error("未能核对智能对象、边缘蒙版或可见性");
        }
        postHistoryId = __aifp_history();
        selectionKey = CMD.deepMaskFile
          ? [CMD.docId,postHistoryId,CMD.crop.x,CMD.crop.y,CMD.crop.w,CMD.crop.h].join(":")
          : "empty:" + CMD.docId;
        verified = true;
      }
    }
  } catch (e) {
    status = "ERROR"; detail = e.message + " @ " + e.line;
    if (target && historyBefore) {
      try {
        target.activeHistoryState = historyBefore;
        if ((__AIFP_GROUP && findLayer(target,__AIFP_GROUP)) || target.channels.length !== previousChannels)
          throw Error("图层组或临时通道仍存在");
        status = "ROLLED_BACK";
      } catch (rb) {
        status = "ROLLBACK_FAILED";
        detail += "。撤销失败，请手动检查原文档：" + rb.message;
      }
    }
    created = []; groupMask = false;
  }`,
    "  __aifp_writeAtomic(outFile, __aifp_json({",
    "    commandId: CMD.commandId, status: status, detail: detail,",
    "    verified: verified, groupId: verified ? __AIFP_GROUP : null, groupMask: groupMask,",
    "    postHistoryId: postHistoryId, selectionKey: selectionKey,",
    "    docId: CMD.docId, createdLayers: created, finishedAt: new Date().getTime()",
    "  }));",
    "  } finally {",
    "    try {if(previousDoc)app.activeDocument=previousDoc;} catch(ignore){}",
    "    app.preferences.rulerUnits=previousUnits; app.displayDialogs=previousDialogs;",
    "  }",
    "})();",
  ].join("\n");
}

module.exports = { buildMenuScript, buildWritebackJsx, jsString };
