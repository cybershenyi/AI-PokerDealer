"use strict";
/**
 * Photoshop bridge: validates one-time handoff manifests, generates fixed JSX,
 * dispatches writeback to a specific document session (never by filename or active window).
 */
const fs = require("fs");
const path = require("path");
const { platform } = require("../platform");
const jsx = require("./jsxTemplates");
const fusionMasks = require("./fusion");

const TOKEN_RE = /^[0-9]{10,16}_[0-9]{1,12}_[0-9]{1,12}$/;

function resultName(item, task) {
  const model = (item.modelId || task?.modelId || "选区副本")
    .replace(/^gpt-image-/, "GPT ")
    .replace(/^doubao-seedream-/, "Seedream ")
    .replace(/^qwen-image-/, "千问 Image ")
    .replace(/-(turbo|sunburst|flare|pro|flash)$/i, (_, word) =>
      " " + word[0].toUpperCase() + word.slice(1));
  const prompt = task?.prompt?.replace(/\s+/g, " ").trim();
  const name = [model, prompt].filter(Boolean).join(" · ");
  return name.length <= 240 ? name : name.slice(0, 239).replace(/[\uD800-\uDBFF]$/, "") + "…";
}

class PhotoshopBridge {
  constructor(store, bus) {
    this.store = store;
    this.bus = bus || (() => {});
    this.platform = platform();
    this.lastWriteKey = null;
    this.lastCapture = null;
    this.root = this.platform.taskRoot();
    fs.mkdirSync(this.root, { recursive: true, mode: 0o700 });
    fs.mkdirSync(path.join(this.root, "jobs"), { recursive: true });
    fs.mkdirSync(path.join(this.root, "commands"), { recursive: true });
  }

  jsxSource(reply, options = {}) {
    const launchCommand = this.platform.appLaunchCommand("TOKEN");
    // The watcher clears host on deselect. Keep just the previous handoff
    // for safe copy replacement, never for submitting or writing results.
    const old = this.store.state.host || this.lastCapture;
    const script = jsx.buildMenuScript({
      restoreSelection: !!options.restoreSelection,
      reply,
      expectedDocId: options.expectedDocId,
      requireSelection: options.requireSelection === true,
      keepSelectionCopy: options.keepSelectionCopy === true,
      previousCopy: old?.selectionCopy && {
        docId: old.selectionCopy.docId,
        name: old.selectionCopy.name,
        historyId: old.selectionCopy.historyId,
        source: old.docId,
        selectionKey: old.selectionKey,
      },
      platformName: this.platform.name,
      taskRoot: this.root,
      launchCommand: launchCommand.replace("TOKEN", ""),
      exePath: this.platform.installedAppPath(),
    });
    if (!options.restoreSelection) return script;
    const prior = JSON.stringify(options.restoreSelection).replace(/[\u2028\u2029]/g,
      c => "\\u" + c.charCodeAt(0).toString(16));
    return script.replace('"__PREVIOUS_SELECTION__"', () => prior);
  }

  selectedPhotoshop() {
    const versions = this.platform.findPhotoshopVersions();
    const id = this.store.state.settings.selectedPhotoshopId;
    return versions.find((v) => v.id === id) || versions[0] || null;
  }

  async connect() {
    const versions = this.platform.findPhotoshopVersions();
    if (!versions.length)
      return {
        ok: false,
        reason: "未检测到已安装的 Photoshop；创作台与文件输入仍可使用。",
      };
    const preferred =
      versions.find(
        (v) => v.id === this.store.state.settings.selectedPhotoshopId,
      ) || versions[0];
    const content = this.jsxSource();
    const res = await this.platform.installScriptEntry(preferred, content);
    if (res.ok)
      this.store.patch("settings", { selectedPhotoshopId: preferred.id });
    return { ok: res.ok, target: preferred, ...res };
  }

  async repair() {
    return this.connect();
  }

  async removeEntry() {
    const versions = this.platform.findPhotoshopVersions();
    const out = [];
    const content = this.jsxSource();
    for (const ps of versions)
      out.push(await this.platform.removeScriptEntry(ps, content));
    return out;
  }

  _safeInside(file) {
    const rel = path.relative(this.root, path.resolve(file));
    return rel && !rel.startsWith("..") && !path.isAbsolute(rel);
  }

  /** Parse & validate a one-time handoff token written by the JSX entry. */
  consumeHandoff(token) {
    if (!TOKEN_RE.test(String(token || "")))
      return { ok: false, reason: "一次性任务标识格式无效" };
    const dir = path.join(this.root, "jobs", token);
    const manifest = path.join(dir, "handoff.json");
    if (!fs.existsSync(manifest))
      return { ok: false, reason: "交接清单不存在或尚未写完" };
    let data;
    try {
      data = JSON.parse(fs.readFileSync(manifest, "utf8").replace(/^\uFEFF/, ""));
    } catch (_) {
      return { ok: false, reason: "交接清单无法解析" };
    }
    if (data.token !== token) return { ok: false, reason: "交接标识不匹配" };
    if (Date.now() - Number(data.createdAt) > 15 * 60 * 1000)
      return { ok: false, reason: "交接已过期" };
    if (!this._safeInside(data.sourceFile) || !this._safeInside(data.maskFile))
      return { ok: false, reason: "交接文件路径越界" };
    if (!fs.existsSync(data.sourceFile) || !fs.existsSync(data.maskFile))
      return { ok: false, reason: "交接像素文件缺失" };
    const consumed = path.join(dir, "consumed");
    if (fs.existsSync(consumed)) return { ok: false, reason: "重复回调已拒绝" };
    fs.writeFileSync(consumed, String(Date.now()));
    this.store.set("host", data);
    this.lastCapture = data;
    this.store.save();
    return { ok: true, target: data };
  }

  /** Check whether a candidate result can be safely written to the recorded original position. */
  canWriteBack(galleryItem) {
    const { ok, reason } = require("./target").resolveTarget(this.store, [
      galleryItem?.id,
    ]);
    return { ok, reason };
  }

  async writeback(galleryIds, batchName, fusion, options) {
    const target = require("./target").resolveTarget(this.store, galleryIds, options);
    if (!target.ok) return target;
    if (this.capturing || this.adjusting) return {ok:false,detail:"正在取图或调整蒙版，请稍后重试"};
    if (this.writing) return { ok: false, detail: "上一批仍在写入" };
    this.writing = true;
    try {
      return await this._writeValidated(target, batchName, fusion);
    } finally {
      this.writing = false;
    }
  }

  async _writeValidated({ items, host }, batchName, fusion) {
    const ps = this.selectedPhotoshop();
    if (!ps)
      return {
        ok: false,
        status: "NO_PHOTOSHOP",
        detail: "未检测到 Photoshop",
      };
    if (
      ![
        host.maskFile,
        host.sourceFile,
        ...items.map((g) => g.writebackFile || g.file),
      ].every((f) => f && fs.existsSync(f))
    )
      return { ok: false, detail: "取图或结果文件缺失，未写入" };
    const commandId = this.store.newId("wb");
    const prepared = fusionMasks.prepare(
      host,
      fusion ?? this.store.state.settings.fusion,
    );
    const layers = items.map((g, i) => ({
      file: g.writebackFile || g.file,
      name: resultName(g, g.taskId && this.store.getTask(g.taskId)),
      visible: i === 0,
      galleryId: g.id,
    }));
    const cmd = {
      commandId,
      docId: host.docId,
      width: host.width,
      height: host.height,
      inlinePostCheck: this.platform.name === "darwin",
      signature: host.signature,
      historyId: host.historyId,
      previousLayerIds: host.previousLayerIds || [],
      previousGroupId: host.previousGroupId ?? null,
      signaturePoints: host.signaturePoints,
      sourceLayerId: host.sourceLayerId,
      crop: {
        x: host.bounds[0],
        y: host.bounds[1],
        w: host.bounds[2],
        h: host.bounds[3],
      },
      ...prepared,
      batchName:
        batchName ||
        `AI发牌手 · ${new Date().toLocaleTimeString("zh-CN", { hour12: false })}`,
      layers,
    };
    commandId &&
      fs.mkdirSync(path.join(this.root, "commands"), { recursive: true });
    const jsxPath = path.join(this.root, "commands", commandId + ".jsx");
    fs.writeFileSync(
      jsxPath,
      jsx.buildWritebackJsx(cmd, {
        platformName: this.platform.name,
        taskRoot: this.root,
      }),
      "utf8",
    );
    const resultFile = path.join(
      this.root,
      "commands",
      commandId + ".result.json",
    );
    const dispatch = await this.platform.triggerPhotoshopJsx(ps, jsxPath);
    if (!dispatch.ok)
      return {
        ok: false,
        status: "DISPATCH_FAILED",
        detail: "无法唤起 Photoshop 执行置入：" + dispatch.stderr,
      };

    // Poll for the fixed JSX to report its verified result
    const deadline = Date.now() + 20000;
    let result = null;
    while (Date.now() < deadline) {
      if (fs.existsSync(resultFile)) {
        try {
          result = JSON.parse(
            fs.readFileSync(resultFile, "utf8").replace(/^\uFEFF/, ""),
          );
          break;
        } catch (_) {}
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    if (!result)
      return {
        ok: false,
        status: "TIMEOUT",
        detail: "Photoshop 未返回置入结果，请检查脚本权限；候选图仍在图库。",
      };
    if (result.status === "OK" && !verifiedWriteback(result, cmd)) {
      result.status = "UNKNOWN_RESULT";
      result.detail = "Photoshop 未确认智能对象和蒙版，请检查原文档，勿直接重试。";
      result.verified = false;
    }
    this.store.addHistory({
      action: "writeback",
      captureToken: host.token,
      docId: host.docId,
      postHistoryId: result.postHistoryId,
      postSignature: result.postSignature,
      commandId,
      status: result.status,
      detail: result.detail,
      verified: result.verified === true,
      groupId: result.groupId,
      groupMask: result.groupMask,
      maskHost: host.hasSelection ? {
        docId: host.docId, docName:host.docName, createdAt:host.createdAt, psSession: host.psSession, width: host.width, height: host.height,
        bounds: host.bounds, signaturePoints: host.signaturePoints, maskFile: host.maskFile,
        hasSelection: true,
      } : undefined,
      layers: result.createdLayers?.map(layer => ({ ...layer, fusion: prepared.fusion })),
    });
    if (result.status === "OK") {
      this.lastWriteKey = result.selectionKey || null;
      this.onLayerChange?.();
      for (const g of items) {
        const t = this.store.getTask(g.taskId);
        if (t) {
          t.writeback = t.writeback || [];
          t.writeback.push({ commandId, docId: host.docId, at: Date.now() });
        }
      }
      this.store.save();
    }
    return { ...result, ok: result.status === "OK" };
  }

  diagnostics() {
    const content = this.jsxSource();
    const versions = this.platform.findPhotoshopVersions().map((v) => ({
      ...v,
      script: this.platform.verifyInstalledScript(v, content),
    }));
    const errFile = path.join(this.root, "last_error.txt");
    return {
      platform: this.platform.diagnostics(),
      photoshop: versions,
      lastJsError: fs.existsSync(errFile)
        ? fs.readFileSync(errFile, "utf8")
        : "",
      host: this.store.state.host,
    };
  }
}

function verifiedWriteback(result, cmd) {
  const layers = result.createdLayers;
  return result.verified === true &&
    result.commandId === cmd.commandId && result.docId === cmd.docId &&
    result.groupId === null &&
    result.groupMask === false &&
    Array.isArray(layers) && layers.length === cmd.layers.length &&
    layers.every((l, i) => Number.isSafeInteger(l?.id) && l.id > 0 &&
      Number.isFinite(l.maxCornerDelta) && l.maxCornerDelta >= 0 && l.maxCornerDelta <= 0.1 &&
      l.smartObject === true && l.edgeMask === true && l.visible === cmd.layers[i].visible) &&
    new Set(layers.map((l) => l.id)).size === layers.length;
}

module.exports = { PhotoshopBridge };
