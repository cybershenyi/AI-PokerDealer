"use strict";
/** Shared application commands for the AppKit and Electron hosts. */
const mac =
  process.env.DEALER_APP && !process.versions.electron
    ? require("../mac/host")
    : null;
const fs = require("fs");
const path = require("path");
const { app, BrowserWindow, ipcMain, dialog, Menu, nativeImage } =
  mac || require("electron");
const { platform } = require("./platform");
const { Store, SERVICE } = require("./core/store");
const { PhotoshopBridge } = require("./core/bridge");
const {
  ProviderEngine,
  listModels,
  findModel,
  capabilityReport,
  BUILTIN_PROVIDERS,
} = require("./core/aiProviders");
const imageOps = require("./core/imageOps");
const pcs = require("./core/pcs");

const ad = platform();
const store = new Store(ad.appSupportDir());

pcs.load(store);
const bus =
  mac?.bus ||
  ((e) => {
    for (const w of windows.values()) {
      try {
        w.webContents.send("core-event", e);
      } catch (_) {}
    }
  });
const bridge = new PhotoshopBridge(store, bus);
const engine = new ProviderEngine(store, (e) => {
  bus(e);
  follow.check();
});
const windows = new Map();
let capturePending = false,
  rail,
  mcp;

const follow = require("./core/follow").create({
  store,
  bridge,
  bus,
  capture,
  isBusy: () => capturePending || bridge.writing,
  native: mac,
});
const plugin = require("./core/plugin").create({
  native: mac,
  store,
  bridge,
  follow,
});
ipcMain.handle("ui:follow", (_, action) => follow.act(action));
ipcMain.handle("ui:plugin", (_, action, id) => plugin.act(action, id));
const { safeStorage, screen, clipboard } = mac || require("electron");
if (!mac) app.setPath("userData", ad.appSupportDir());
const keyFile = (id) => {
  if (!/^[a-z0-9_-]+$/i.test(id)) throw Error("无效服务商");
  return path.join(store.rootDir, id + ".secret");
};
store.setApiKey = async (id, key) => {
  const file = keyFile(id);
  if (!key) return fs.rmSync(file, { force: true });
  if (!safeStorage.isEncryptionAvailable()) throw Error("系统加密不可用");
  fs.writeFileSync(file, safeStorage.encryptString(key), { mode: 0o600 });
};
store.getApiKey = async (id) =>
  fs.existsSync(keyFile(id))
    ? safeStorage.decryptString(fs.readFileSync(keyFile(id)))
    : "";
function openWindow(view = "dealer", float = false) {
  const id = float ? "float" : "main";
  const existing = windows.get(id);
  if (existing) {
    if (existing.isMinimized()) existing.restore();
    existing.show();
    existing.focus();
    if (!float)
      existing.webContents.send("core-event", { type: "route", view });
    return existing;
  }
  const saved = store.get("windows." + id) || {};
  const area = screen.getDisplayMatching({
    x: saved.x ?? 0,
    y: saved.y ?? 0,
    width: 100,
    height: 100,
  }).workArea;
  const width = Math.min(area.width, saved.width || (float ? 358 : 1180)),
    height = Math.min(area.height, saved.height || (float ? 790 : 820));
  const w = new BrowserWindow({
    title: "AI发牌手 · 0.9.4 Beta 4",
    width,
    height,
    x: Math.max(
      area.x,
      Math.min(
        area.x + area.width - width,
        saved.x ??
          (float
            ? area.x + area.width - width
            : area.x + ((area.width - width) >> 1)),
      ),
    ),
    y: Math.max(
      area.y,
      Math.min(area.y + area.height - height, saved.y ?? area.y + 36),
    ),
    minWidth: float ? 312 : 830,
    minHeight: float ? 396 : 570,
    show: false,
    alwaysOnTop: float && store.get("settings.alwaysOnTop"),
    backgroundColor:
      store.get("settings.theme") === "dark" ? "#303237" : "#ededed",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  windows.set(id, w);
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  w.webContents.on("will-navigate", (e) => e.preventDefault());
  w.loadFile(path.join(__dirname, "../renderer/index.html"), {
    query: { view, float: String(float) },
  });
  w.once("ready-to-show", () => w.show());
  if (float)
    w.on("moved", () => {
      const b = w.getBounds(),
        r = screen.getDisplayMatching(b).workArea;
      const edges = [r.x, r.x + r.width - b.width];
      const main = windows.get("main")?.getBounds();
      if (main) edges.push(main.x + main.width, main.x - b.width);
      const edge = edges.find(
        (x) =>
          Math.abs(x - b.x) < 16 && x >= r.x && x + b.width <= r.x + r.width,
      );
      if (edge !== undefined && edge !== b.x) w.setPosition(edge, b.y);
    });
  w.on("close", () => store.set("windows." + id, w.getBounds()));
  w.on("closed", () => {
    windows.delete(id);
    bus({ type: "layout" });
  });
  return w;
}
function navigate(view) {
  if (mac) return mac.show(view);
  if (view === "tool" && windows.has("float")) return openWindow(view, true);
  return openWindow(view);
}
function buildMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: "appMenu" },
      { role: "editMenu" },
      {
        label: "工作区",
        submenu: ["AI 发牌手", "AI 创作台", "AI 图像工具"].map((label, i) => ({
          label,
          accelerator: "CmdOrCtrl+" + (i + 1),
          click: () => navigate(["dealer", "studio", "tool"][i]),
        })),
      },
      { role: "windowMenu" },
    ]),
  );
}
function handleStartupArgs(argv) {
  if (argv.includes("--mcp-background")) return;
  if (argv.includes("--panel")) {
    openWindow("tool", true);
    bus({ type: "layout" });
    return;
  }
  const i = argv.indexOf("--handoff");
  if (i >= 0) {
    const r = bridge.consumeHandoff(argv[i + 1]);
    if (r.ok) navigate("tool");
    else if (!windows.size) openWindow();
    bus({ type: "handoff", result: r });
  } else if (!windows.size || argv.includes("--studio")) openWindow();
  else (windows.get("main") || windows.get("float")).show();
}
ipcMain.handle("ui:layout", (_, mode) => {
  if (mac) return mac.layout(mode, store, bus);
  if (mode === "collapse") windows.get("float")?.minimize();
  if (mode === "focus") navigate("tool");
  if (mode === "detach") {
    openWindow("tool", true);
    bus({ type: "layout" });
  }
  if (mode === "dock") {
    windows.get("float")?.close();
    openWindow("tool");
  }
  if (mode === "pin") {
    store.set("settings.alwaysOnTop", !store.state.settings.alwaysOnTop);
    windows.get("float")?.setAlwaysOnTop(store.state.settings.alwaysOnTop);
    bus({ type: "layout" });
  }
});
ipcMain.handle("ui:mcp", (_, action) => {
  switch (action) {
    case "status":
      return mcp.status();
    case "configure":
      return mcp.configure();
    case "enable":
    case "disable":
      return mcp.toggle(action === "enable");
    case "copy-chat":
      return mcp.copy(true);
    case "copy":
      return mcp.copy();
    default:
      throw Error("未知的 MCP 设置");
  }
});
ipcMain.handle("ui:rail", async (_, action) => {
  const result = rail ? await rail.act(action) : { available: false };
  if (["enable", "disable"].includes(action)) follow.flags();
  return result;
});
let approving = false;
async function approve(title, detail) {
  if (approving) return false;
  approving = true;
  try {
    app?.focus({ steal: true });
    const result = await dialog.showMessageBox({
      type: "question",
      title: "AI 发牌手 · MCP",
      message: title,
      detail,
      buttons: ["允许这一次", "取消"],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    return result.response === 0 && mcp.status().enabled;
  } finally {
    approving = false;
  }
}
async function capture(options = {}) {
  const ps = bridge.selectedPhotoshop();
  if (!ps) throw Error("没有找到 Photoshop");
  if (capturePending || bridge.writing)
    throw Error("请等待 Photoshop 完成当前操作");
  capturePending = true;
  const file = path.join(
    bridge.root,
    "commands",
    store.newId("capture") + ".jsx",
  );
  const reply = file + ".reply";
  try {
    fs.writeFileSync(file, bridge.jsxSource(reply, options), { mode: 0o600 });
    const result = await ad.triggerPhotoshopJsx(ps, file, options.background);
    if (!result.ok) throw Error("未能唤起 Photoshop");
    for (let i = 0; i < 300; i++) {
      if (fs.existsSync(reply)) {
        const token = fs
          .readFileSync(reply, "utf8")
          .replace(/^\uFEFF/, "")
          .trim();
        if (token.startsWith("ERROR ")) throw Error(token.slice(6, 200));
        if (token === "DOC_CHANGED" || token === "NO_SELECTION")
          throw Error("文档或选区已改变，请等待同步");
        const result = bridge.consumeHandoff(token);
        if (!result.ok) throw Error(result.reason);
        if (mac) {
          const pid = (await mac.psApps())[ps.appPath];
          if (!pid) throw Error("Photoshop 已关闭");
          result.target.psSession = pid;
          store.save();
        }
        bus({ type: "handoff", result });
        return store.state.host;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw Error("没有收到新图，请在 Photoshop 打开 RGB 8 位文档并重新取图。");
  } finally {
    capturePending = false;
    for (const f of [file, reply]) fs.rmSync(f, { force: true });
  }
}
ipcMain.handle("ui:capture", async () => {
  await capture({ keepSelectionCopy: store.get("settings.copy") !== false });
  return true;
});
ipcMain.handle("ui:paste", async () => {
  const img = await clipboard.readImage();
  if (img.isEmpty()) throw Error("请先复制图片");
  const id = store.newId("ref"),
    file = path.join(store.state.settings.galleryDir, id + ".png");
  fs.writeFileSync(file, img.toPNG());
  return [{ id, file, name: "剪贴板" }];
});
ipcMain.handle("ui:provider", (_, cfg) => {
  const url = new URL(cfg.baseUrl);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !cfg.model.trim() ||
    !cfg.name.trim()
  )
    throw Error("请输入名称、模型和 HTTPS 根地址");
  const id = store.newId("custom");
  if (
    !pcs.valid(cfg.model.trim()) ||
    !["openai", "gemini", "router", "hiapi", "qwen", "seed", "grok"].includes(
      cfg.protocol,
    )
  )
    throw Error("请核对协议和模型 ID");
  store.set("settings.customProviders", [
    ...store.state.settings.customProviders,
    {
      id,
      name: cfg.name.trim(),
      protocol: cfg.protocol,
      baseUrl: url.href.replace(/\/$/, ""),
      models: [pcs.model(cfg.model.trim())],
    },
  ]);
  bus({ type: "models" });
  return id;
});

function startServer() {
  const api = require("./mcpTools").create({
    store,
    engine,
    bridge,
    capture,
    submit,
    approve,
    show: navigate,
  });
  mcp = require("./mcpServer").start({ store, ...api, bus });
}
if (mac) {
  rail = mac.start({ store, engine, bridge, bus, follow });
  const prior = store.state.host;
  if (prior)
    mac
      .psApps()
      .then((running) => {
        if (
          store.state.host === prior &&
          (!prior.psSession ||
            running[bridge.selectedPhotoshop()?.appPath] !== prior.psSession)
        ) {
          store.set("host", null);
          bus({ type: "handoff", result: { ok: true, target: null } });
        }
      })
      .catch(() => {});
  startServer();
} else if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", (_event, argv) => handleStartupArgs(argv));
  app.whenReady().then(() => {
    buildMenu();
    startServer();
    const login =
      process.platform === "darwin" &&
      app.isPackaged &&
      app.getLoginItemSettings().wasOpenedAtLogin;
    if (!login) handleStartupArgs(process.argv);
    app.on("activate", () => {
      if (!windows.size && !approving) openWindow("dealer");
    });
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app.on("before-quit", (e) => {
    const active = store.state.tasks.filter((t) =>
      ["queued", "generating", "downloading"].includes(t.status),
    );
    if (active.length) {
      e.preventDefault();
      dialog
        .showMessageBox({
          type: "warning",
          buttons: ["仍要退出", "取消"],
          defaultId: 1,
          cancelId: 1,
          title: "存在运行中的任务",
          message: `还有 ${active.length} 个任务正在排队或生成，可能产生费用。确定退出吗？`,
        })
        .then((r) => {
          if (r.response === 0) {
            for (const t of active) engine.stop(t.id);
            app.exit(0);
          }
        });
    }
  });
}

function isRef(f) {
  return (
    typeof f === "string" &&
    path.dirname(f) === store.state.settings.galleryDir &&
    /^ref_[a-z0-9_]+[.](png|jpeg|jpg|webp)$/i.test(path.basename(f)) &&
    fs.existsSync(f)
  );
}
function safeFile(id) {
  const g = store.getGallery(id);
  if (g && !g.deleted && fs.existsSync(g.file)) return g.file;
  if (
    isRef(id) ||
    [store.state.host?.sourceFile, store.state.host?.maskFile].includes(id)
  )
    return id;
  return null;
}
ipcMain.handle("core:state", () => ({
  ...store.state,
  detached: mac ? mac.detached() : windows.has("float"),
}));
ipcMain.handle("core:set", (_, key, v) => {
  if (key === "settings.fusion") {
    if (!v || !require("./core/fusion").valid(v)) throw Error("融合强度无效");
    v = { edge: v.edge, deep: v.deep };
  } else if (!["settings.theme", "prompts"].includes(key))
    throw Error("无效设置");
  store.set(key, v);
  bus({ type: "settings", key });
});
ipcMain.handle("ui:sync", () => {
  if (!pcs.load(store)) throw Error("未找到可用的 PCS 模型，已保留原配置");
  bus({ type: "models" });
});
ipcMain.handle("ui:model", (_, id, model) => {
  if (!pcs.valid(model) || !listModels(store).some((x) => x.id === id))
    throw Error("模型 ID 无效");
  const saved = store.state.settings.extraModels || {};
  store.set("settings.extraModels", {
    ...saved,
    [id]: [...new Set([model, ...(saved[id] || [])])],
  });
  bus({ type: "models" });
});
ipcMain.handle("core:models", () => listModels(store));
ipcMain.handle("ps:canWriteBack", (_e, galleryId) =>
  bridge.canWriteBack(store.getGallery(galleryId)),
);
ipcMain.handle("ps:writeback", (_e, ids, name) => bridge.writeback(ids, name));
ipcMain.handle("ps:openResultInPhotoshop", async (_e, galleryId) => {
  const f = safeFile(galleryId);
  const ps = bridge.selectedPhotoshop();
  if (!f || !ps) return { ok: false, reason: "文件或 Photoshop 不可用" };
  return ad.openFile(f, ps.name);
});

function submit(specs) {
  if (capturePending && specs?.some((t) => t.snapshot))
    throw Error("请等待取图完成");
  if (
    !Array.isArray(specs) ||
    !specs.length ||
    specs.length >
      Math.max(
        8,
        listModels(store).reduce((sum, p) => sum + p.models.length, 0),
      ) ||
    new Set(specs.map((t) => t.seat)).size !== specs.length
  )
    throw Error("请检查已选席位");
  const jobs = [];
  const selected = new Set();
  for (const t of specs) {
    if (t.originWindow !== "dealer") {
      const key = JSON.stringify([t.providerId, t.modelId]);
      if (selected.has(key)) throw Error("请取消重复的模型");
      selected.add(key);
    } else if (t.seat > 7) throw Error("席位超出范围");
    const c = capabilityReport(store, t);
    if (!c.ok) throw Error(c.reason);
    if (
      !Number.isInteger(t.seat) ||
      t.seat < 0 ||
      t.seat >=
        Math.max(
          8,
          listModels(store).reduce((sum, p) => sum + p.models.length, 0),
        ) ||
      !Number.isInteger(t.count) ||
      t.count < 1 ||
      t.count > 4 ||
      !t.prompt?.trim()
    )
      throw Error("请核对提示词和数量");
    if (t.operation === "edit" && !t.snapshot)
      throw Error("请先从 Photoshop 取图");
    if (
      !Array.isArray(t.refs) ||
      t.refs.length > 8 ||
      !t.refs.every((r) => isRef(r.file))
    )
      throw Error("参考图不可用");
    const n = c.provider.protocol !== "openai" ? t.count : 1;
    for (let i = 0; i < n; i++)
      jobs.push({
        ...t,
        count: t.count / n,
        channel: { ...c.provider, models: undefined },
        index: i,
      });
  }
  const signature = (t) =>
    JSON.stringify([
      t.prompt,
      t.seat,
      t.providerId,
      t.modelId,
      t.snapshot?.token,
      t.refs?.map((r) => r.id),
      t.operation,
      t.size,
      t.count,
    ]);
  const live = new Set(
    store.state.tasks
      .filter((t) => ["queued", "generating", "downloading"].includes(t.status))
      .map(signature),
  );
  if (jobs.some((t) => live.has(signature(t))))
    throw Error("有相同任务正在处理，请勿重复提交");
  const { tasks } = store.submitBatch({
    tasks: jobs,
    batchName: specs[0].batchName,
    originWindow: specs[0].originWindow,
  });
  engine.enqueue(tasks);
  return tasks;
}
ipcMain.handle("tasks:submit", (_, specs) => {
  const tasks = submit(specs);
  follow.watch(tasks);
  return tasks;
});
ipcMain.handle("tasks:stop", (_, id) => engine.stop(id));
ipcMain.handle("tasks:stopBatch", (_, id) => engine.stopBatch(id));
ipcMain.handle("tasks:retry", (_, id) => {
  const t = store.getTask(id);
  if (
    !t ||
    !["failed", "stopped"].includes(t.status) ||
    engine.controllers.has(t.id)
  )
    throw Error("任务暂不可重试");
  if (t.localMode || !t.channel) throw Error("无法重试旧版任务，请重新确认");
  store.updateTask(id, {
    status: "queued",
    error: null,
    requestedAt: null,
    finishedAt: null,
    providerTaskId: null,
  });
  engine.enqueue([t]);
});
ipcMain.handle("gallery:export", async (_e, galleryId) => {
  const src = safeFile(galleryId);
  if (!src) return { ok: false, reason: "候选原图不存在" };
  const r = await dialog.showSaveDialog({
    defaultPath: path.basename(src),
    filters: [{ name: "PNG 图像", extensions: ["png"] }],
  });
  if (r.canceled) return { ok: false, canceled: true };
  fs.copyFileSync(src, r.filePath);
  store.addHistory({ action: "export", file: r.filePath, galleryId });
  return { ok: true, file: r.filePath };
});
ipcMain.handle("gallery:openFolder", async (_e, galleryId) => {
  const f = safeFile(galleryId);
  return f ? ad.openFolder(path.dirname(f)) : { ok: false };
});
ipcMain.handle("gallery:deleteFile", async (_e, galleryId) => {
  const g = store.getGallery(galleryId);
  if (!g) return { ok: false };
  const r = await dialog.showMessageBox({
    type: "warning",
    buttons: ["删除本地文件", "取消"],
    defaultId: 1,
    cancelId: 1,
    message: "确认删除该候选图的本地文件？此操作不可撤销。",
  });
  if (r.response !== 0) return { ok: false, canceled: true };
  try {
    fs.unlinkSync(g.file);
  } catch (_) {}
  store.markGalleryDeleted(galleryId);
  return { ok: true };
});
ipcMain.handle("gallery:deleteRecord", (_e, galleryId) => {
  store.markGalleryDeleted(galleryId);
  return true;
});
ipcMain.handle("gallery:clearView", () => {
  store.clearGalleryView();
  return true;
});
ipcMain.handle("gallery:importFile", async () => {
  const r = await dialog.showOpenDialog({
    properties: ["openFile", "multiSelections"],
    filters: [{ name: "图像", extensions: ["png", "jpg", "jpeg", "webp"] }],
  });
  if (r.canceled) return [];
  const out = [];
  for (const src of r.filePaths) {
    const id = store.newId("ref");
    const dest = path.join(
      store.state.settings.galleryDir,
      id + path.extname(src),
    );
    fs.copyFileSync(src, dest);
    out.push({ id, file: dest, name: path.basename(src) });
  }
  return out;
});
ipcMain.handle("gallery:readDataUrl", (_e, fileOrId) => {
  const f = safeFile(fileOrId);
  if (!f) return "";

  if (mac)
    return (
      "data:image/png;base64," +
      require("../mac/png")(fs.readFileSync(f), 1500).toString("base64")
    );
  const img = nativeImage.createFromPath(f);
  const { width, height } = img.getSize();
  if (img.isEmpty()) return "";
  return (
    Math.max(width, height) > 1500
      ? img.resize(width > height ? { width: 1500 } : { height: 1500 })
      : img
  ).toDataURL();
});
ipcMain.handle("settings:saveKey", async (_e, providerId, key) => {
  await store.setApiKey(providerId, key);
  bus({ type: "credentials", providerId });
  return true;
});
ipcMain.handle("settings:hasKey", async (_e, id) => {
  const p = listModels(store).find((x) => x.id === id);
  return (
    p &&
    ((mac ? await mac.hasSecret(id) : fs.existsSync(keyFile(id)))
      ? "own"
      : await pcs.credential(store, p))
  );
});
ipcMain.handle("settings:openFolder", () =>
  ad.openFolder(store.state.settings.galleryDir),
);
