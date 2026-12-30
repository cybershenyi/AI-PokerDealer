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
  return '(($.getenv("HOME") || "") + "/Library/Application Support/AI发牌手 Beta 3/bridge")';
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
    "    var token = __aifp_token();",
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
    '    var dir = __aifp_join(__aifp_join(ROOT, "jobs"), token);',
    '    var base = new Folder(ROOT); base.parent.create(); base.create(); new Folder(ROOT + "/jobs").create(); var df = new Folder(dir); df.create();',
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
    "    var sigPts = [",
    "      [Math.min(W - 1, Math.max(0, bx)), Math.min(H - 1, Math.max(0, by))],",
    "      [Math.min(W - 1, Math.max(0, bx + Math.floor(bw / 2))), Math.min(H - 1, Math.max(0, by + Math.floor(bh / 2)))],",
    "      [Math.min(W - 1, Math.max(0, bx + bw - 1)), Math.min(H - 1, Math.max(0, by + bh - 1))],",
    "      [Math.min(W - 1, Math.max(0, Math.floor(W / 2))), Math.min(H - 1, Math.max(0, Math.floor(H / 2)))]",
    "    ];",
    "    // Compute content signature while composite RGB channels are active (before adding Alpha)",
    "    var signature = __aifp_signature(doc, sigPts);",
    '    if(doc.mode!==DocumentMode.RGB || doc.bitsPerChannel!==BitsPerChannelType.EIGHT) throw Error("请先使用 RGB 8 位文档副本");',
    "    var prevState = doc.activeHistoryState;",
    "    var restoreSource=true, ch=doc.channels.add();",
    "    if(hasSel){doc.selection.store(ch);}else{doc.selection.selectAll();doc.selection.store(ch);doc.selection.deselect();}",
    '    var channelName=ch.name,mdup=doc.duplicate("__AI发牌手_蒙版",false);',
    "    app.activeDocument=doc;doc.activeHistoryState=prevState;restoreSource=false;",
    "    // Duplicate for source crop (never modifies source doc)",
    '    var dup = doc.duplicate("__AI发牌手_取图", false);',
    "    app.activeDocument = dup;",
    '    dup.crop([UnitValue(bx, "px"), UnitValue(by, "px"), UnitValue(bx + bw, "px"), UnitValue(by + bh, "px")]);',
    '    var sourceFile = __aifp_join(dir, "source.png");',
    "    dup.saveAs(new File(sourceFile), new PNGSaveOptions(), true, Extension.LOWERCASE);",
    "    dup.close(SaveOptions.DONOTSAVECHANGES);dup=null;",
    "    // Duplicate for mask PNG (exact feather / holes / disconnected regions)",

    "    app.activeDocument = mdup;",
    "    mdup.selection.load(mdup.channels.getByName(channelName), SelectionType.REPLACE);",
    "    var white = new SolidColor(); white.rgb.red = 255; white.rgb.green = 255; white.rgb.blue = 255;",
    "    var black = new SolidColor(); black.rgb.red = 0; black.rgb.green = 0; black.rgb.blue = 0;",
    '    var ml = mdup.artLayers.add(); ml.name = "__mask";',
    "    mdup.selection.selectAll(); mdup.selection.fill(white);",
    "    mdup.selection.load(mdup.channels.getByName(channelName), SelectionType.REPLACE);",
    "    if(hasSel){ mdup.selection.invert(); try {var inverseBounds=mdup.selection.bounds; mdup.selection.fill(black);} catch(empty){} }",
    "    mdup.selection.deselect();",
    '    mdup.crop([UnitValue(bx, "px"), UnitValue(by, "px"), UnitValue(bx + bw, "px"), UnitValue(by + bh, "px")]);',
    '    var maskFile = __aifp_join(dir, "mask.png");',
    "    mdup.saveAs(new File(maskFile), new PNGSaveOptions(), true, Extension.LOWERCASE);",
    "    mdup.close(SaveOptions.DONOTSAVECHANGES);mdup=null;",
    "    // Restore source history state -> no extra channels / history entries",
    "    app.activeDocument = doc;",
    "    // Original history restored immediately after duplication.",
    '    var historyId=null; try {var ref=new ActionReference(); ref.putEnumerated(charIDToTypeID("HstS"),charIDToTypeID("Ordn"),charIDToTypeID("Trgt")); historyId=executeActionGet(ref).getInteger(charIDToTypeID("Idnt"));}catch(noHistory){}',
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
    "      hasSelection: hasSel,",
    "      bounds: [bx, by, bw, bh],",
    "      signature: signature,",
    "      signaturePoints: sigPts,",
    "      sourceFile: sourceFile,",
    "      maskFile: maskFile",
    "    };",
    '    __aifp_writeAtomic(__aifp_join(dir, "handoff.json"), __aifp_json(handoff));',
    opts.reply
      ? '    __aifp_writeAtomic("' + jsString(opts.reply) + '",token);'
      : "    " + launchLine,
    "  } catch (e) {",
    opts.reply
      ? '    __aifp_writeAtomic("' +
        jsString(opts.reply) +
        '","ERROR "+e.message);'
      : '    try { __aifp_write(__aifp_join(ROOT, "last_error.txt"), "menu: " + e.message + " @ " + e.line); } catch (ignore) {}',
    "  } finally { try { if (dup) dup.close(SaveOptions.DONOTSAVECHANGES); } catch (ignore) {} try { if (mdup) mdup.close(SaveOptions.DONOTSAVECHANGES); } catch (ignore) {} try { if(doc) app.activeDocument=doc;if(restoreSource)doc.activeHistoryState=prevState; } catch(ignore) {} app.displayDialogs = oldDialogs; }",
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
    "function __aifp_placeFile(file) {",
    "  var desc = new ActionDescriptor();",
    '  desc.putPath(charIDToTypeID("null"), new File(file));',
    '  desc.putEnumerated(charIDToTypeID("FTcs"), charIDToTypeID("QCSt"), charIDToTypeID("Qcsa"));',
    '  executeAction(charIDToTypeID("Plc "), desc, DialogModes.NO);',
    "}",
    "var __AIFP_CMD = " + JSON.stringify(command) + ";",
    "var __AIFP_TARGET = null;",
    "var __AIFP_CREATED = [];",
    "function findDoc() {",
    "  for (var i = 0; i < app.documents.length; i++) {",
    "    if (app.documents[i].id === __AIFP_CMD.docId) return app.documents[i];",
    "  }",
    "  return null;",
    "}",
    "function findLayer(container, id) {",
    "  for (var i = 0; i < container.layers.length; i++) {",
    "    var l = container.layers[i];",
    '    if (l.typename === "ArtLayer" && l.id === id) return l;',
    '    if (l.typename === "LayerSet") { var sub = findLayer(l, id); if (sub) return sub; }',
    "  }",
    "  return null;",
    "}",
    "function " + fnName + "() {",
    "  var target = __AIFP_TARGET, CMD = __AIFP_CMD, created = __AIFP_CREATED;",
    '  var chName = "__AIFP_MASK_" + CMD.commandId + "__";',
    "  app.activeDocument = target;",
    "  // Everything (mask channel, result layers, visibility, selection restore) lives in ONE suspendHistory step.",
    "  // Cross-document duplication is blocked inside suspendHistory, so place files via the single-document AM Plc command.",
    '  var restored=null,deepName=chName+"deep";',
    '  try {target.selection.bounds;restored=target.channels.add();restored.name=chName+"original";target.selection.store(restored);target.activeChannels=[target.channels[0],target.channels[1],target.channels[2]];}catch(empty){if(restored)throw empty;}',
    "  function readMask(file,name){",
    "  target.selection.deselect();",
    "  __aifp_placeFile(file);",
    "  var ml = target.activeLayer;",
    '  ml.translate(UnitValue(CMD.crop.x - ml.bounds[0].as("px"), "px"), UnitValue(CMD.crop.y - ml.bounds[1].as("px"), "px"));',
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
    "  group.name = CMD.batchName;",
    "  for (var i = 0; i < CMD.layers.length; i++) {",
    "    var item = CMD.layers[i];",
    "    __aifp_placeFile(item.file);",
    '    if(target.activeLayer.kind!==LayerKind.SMARTOBJECT)executeAction(stringIDToTypeID("newPlacedLayer"),new ActionDescriptor(),DialogModes.NO);',
    "    var rlayer = target.activeLayer;",
    '    if(rlayer.kind!==LayerKind.SMARTOBJECT)throw Error("未能创建智能对象");',
    '    rlayer.translate(UnitValue(CMD.crop.x - rlayer.bounds[0].as("px"), "px"), UnitValue(CMD.crop.y - rlayer.bounds[1].as("px"), "px"));',
    "    rlayer.name = item.name;",
    "    target.selection.load(target.channels.getByName(chName), SelectionType.REPLACE);",
    "    __aifp_addRevealMask(target, rlayer);",
    "    target.selection.deselect();",
    "    rlayer.move(group, ElementPlacement.INSIDE);",
    "    created.push({ name: item.name });",
    "  }",
    "  // Plc inserts each new layer at the top of the group; match by name so layer 0 is visible by default.",
    "  for (var vi = 0; vi < CMD.layers.length; vi++) {",
    "    for (var gi = 0; gi < group.layers.length; gi++) {",
    "      if (group.layers[gi].name === CMD.layers[vi].name) {",
    "        try { group.layers[gi].visible = !!CMD.layers[vi].visible; } catch (ve) {}",
    "        break;",
    "      }",
    "    }",
    "  }",
    "  if(CMD.deepMaskFile){",
    "    target.activeLayer=group;",
    "    target.selection.load(target.channels.getByName(deepName), SelectionType.REPLACE);",
    "    __aifp_addRevealMask(target,group);",
    "    target.channels.getByName(deepName).remove();",
    "    for(var k=0;k<group.layers.length;k++){if(group.layers[k].visible){target.activeLayer=group.layers[k];break;}}",
    "  }",
    "  target.channels.getByName(chName).remove();",
    "  if(restored){target.selection.load(restored,SelectionType.REPLACE);restored.remove();}else target.selection.deselect();",
    "}",
    "(function() {",
    "  var previousDialogs=app.displayDialogs; app.displayDialogs=DialogModes.NO; try {",
    "  var ROOT = " + rootExpr + ";",
    "  var CMD = __AIFP_CMD;",
    '  var outFile = __aifp_join(__aifp_join(ROOT, "commands"), CMD.commandId + ".result.json");',
    '  var status = "OK", detail = "", created = [];',
    "  var target = null, historyBefore = null;",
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
    '      var changed=false; if(CMD.historyId!=null){var ref=new ActionReference(); ref.putEnumerated(charIDToTypeID("HstS"),charIDToTypeID("Ordn"),charIDToTypeID("Trgt"));changed=executeActionGet(ref).getInteger(charIDToTypeID("Idnt"))!==CMD.historyId;}',
    "      var actualSig = changed ? null : __aifp_signature(target, CMD.signaturePoints);",
    "      if (changed || actualSig !== CMD.signature) {",
    '        status = "SOURCE_CHANGED"; detail= changed ? "文档编辑历史有变化，请重新取图。" : "取样颜色已变化，请重新取图。";',
    "      } else {",
    "        historyBefore = target.activeHistoryState;",
    "        __AIFP_TARGET = target; __AIFP_CREATED = created;",
    '        target.suspendHistory(CMD.batchName, "' + fnName + '()");',
    "      }",
    "    }",
    "  } catch (e) {",
    '    status = "ERROR"; detail = e.message + " @ " + e.line;',
    "    try { if (target && historyBefore) target.activeHistoryState = historyBefore; } catch (rb) {}",
    "    created = [];",
    "  }",
    "  __aifp_writeAtomic(outFile, __aifp_json({",
    "    commandId: CMD.commandId, status: status, detail: detail,",
    "    docId: CMD.docId, createdLayers: created, finishedAt: new Date().getTime()",
    "  }));",
    "  } finally {app.displayDialogs=previousDialogs;}",
    "})();",
  ].join("\n");
}

module.exports = { buildMenuScript, buildWritebackJsx, jsString };
