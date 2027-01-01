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
const selections = new (require("./core/selectionHistory").SelectionHistory)(bridge.root);
bridge.selections = selections;
const engine = new ProviderEngine(store, (e) => {
  bus(e);
  follow.check();
});
const windows = new Map();
let rail,
  mcp;

const follow = require("./core/follow").create({
  store,
  bridge,
  bus,
  capture,
  isBusy: () => bridge.capturing || bridge.writing || bridge.adjusting,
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
    title: "AI发牌手 · 1.1",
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
  if (!float) w.on("will-resize", (_event, bounds) => {
    if (w.heightKey && bounds.height !== w.getBounds().height)
      store.set("windows." + w.heightKey, bounds.height);
  });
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
        submenu: ["AI 发牌手", "AI 创作台", "AI 贴边面板"].map((label, i) => ({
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
  if (mode === "compact" || mode === "regular") {
    const w = windows.get("main");
    if (!w) return;
    w.heightKey = mode === "compact" ? "fourSeatHeight" : "workspaceHeight";
    if (w.isMaximized() || w.isFullScreen()) return;
    const bounds = w.getBounds();
    const area = screen.getDisplayMatching(bounds).workArea;
    const compact = Math.min(752, Math.max(668, 668 + Math.round((bounds.width - 1180) * .33)));
    bounds.height = Math.min(area.height, store.get("windows." + w.heightKey) ||
      (mode === "compact" ? compact : 820));
    bounds.y = Math.max(area.y, Math.min(bounds.y, area.y + area.height - bounds.height));
    w.setBounds(bounds);
    return;
  }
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
    case "wake-on":
    case "wake-off":
      return mcp.setWake(action === "wake-on");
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
  if (!rail) return { available: false };
  const startup = action === "startup-on" || action === "startup-off";
  const result = await rail.act(startup ? "status" : action);
  if (startup) {
    store.set("settings.launchWithPhotoshop", action === "startup-on");
    follow.flags();
    bus({ type: "rail" });
  }
  return { ...result, startup: store.get("settings.launchWithPhotoshop") === true };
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
  if (bridge.capturing || bridge.writing || bridge.adjusting)
    throw Error("请等待 Photoshop 完成当前操作");
  bridge.capturing = true;
  const file = path.join(
    bridge.root,
    "commands",
    store.newId("capture") + ".jsx",
  );
  const reply = file + ".reply";
  try {
    if (options.navigation) {
      const {step, token} = options.navigation;
      const prior = selections.restore(step, token, (await mac.psApps())[ps.appPath]);
      options = {...options, restoreSelection: prior, expectedDocId: prior.docId, requireSelection: true};
    }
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
        const pid = mac && (await mac.psApps())[ps.appPath];
        if (mac && !pid) throw Error("Photoshop 已关闭");
        if (options.restoreSelection && pid !== options.restoreSelection.psSession)
          throw Error("Photoshop 会话已变化，请重新取图");
        const result = bridge.consumeHandoff(token);
        if (!result.ok) throw Error(result.reason);
        if (mac) {
          result.target.psSession = pid;
          selections.record(result.target, options.restoreSelection);
          store.save();
        }
        bus({ type: "handoff", result });
        return store.state.host;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw Error("没有收到新图，请在 Photoshop 打开 RGB 8 位文档并重新取图。");
  } finally {
    bridge.capturing = false;
    for (const f of [file, reply]) fs.rmSync(f, { force: true });
  }
}
ipcMain.handle("ui:capture", async () => {
  await capture({ keepSelectionCopy: store.get("settings.copy") === true });
  return true;
});
for (const [method, step] of [["previousSelection",-1], ["nextSelection",1]]) {
  ipcMain.handle("ui:" + method, async (_, token) => {
    if (!mac) throw Error("当前宿主不支持恢复选区");
    await capture({navigation:{step, token}, keepSelectionCopy:store.get("settings.copy") === true});
    return true;
  });
}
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

const uiRequests = new Map();
ipcMain.handle("ui:reply", (_, id, ok) => uiRequests.get(id)?.(ok === true));
async function control(command) {
  const {op,value} = command;
  if (["language","theme","fusion"].includes(op)) {
    const key = "settings."+op;
    store.set(key,op==="fusion" ? {edge:command.fusion.edge,deep:command.fusion.deep??0} : value);
    bus({type:"settings",key});
    return true;
  }
  if (op==="quit_with_photoshop") {
    if (!mac) return false;
    await rail.act("quit-"+value);
    return true;
  }
  if (op==="panel") {
    if (!mac) return false;
    mac.layout(value,store,bus);
    return true;
  }
  const id = store.newId("control");
  return new Promise(resolve=>{
    const timeout=setTimeout(()=>uiRequests.get(id)?.(false),command.style==="upload"?90000:5000);
    uiRequests.set(id,ok=>{clearTimeout(timeout);uiRequests.delete(id);resolve(ok)});
    bus({type:"control",id,command});
  });
}
function startServer() {
  const api = require("./mcpTools").create({
    store,
    engine,
    bridge,
    capture,
    submit: specs => {
      const tasks=submit(specs);
      follow.watch(tasks,false);
      return tasks;
    },
    approve,
    show: navigate,
    control,
  });
  mcp = require("./mcpServer").start({ store, ...api, bus });
}
if (mac) {
  rail = mac.start({ store, engine, bridge, bus, follow });
  const prior = store.state.host;
  if (prior && !process.env.DEALER_QA) {
    // Keep stale captures out of the renderer until Photoshop confirms the target.
    store.state.host = null;
    follow.resume(prior).catch(()=>false).then(ok=>{
      if (store.state.host || bridge.capturing || selections.key) return;
      if (ok) selections.record(prior);
      store.set("host",ok ? prior : null);
      bus({type:"handoff",result:{ok:true,target:store.state.host}});
    });
  }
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
    fs.lstatSync(f, { throwIfNoEntry: false })?.isFile()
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
const rounds = require("./core/rounds");
const sessionId = require("node:crypto").randomUUID();
ipcMain.handle("gallery:candidateRef", (_, id) =>
  rounds.candidateRef(store, id),
);
ipcMain.handle("core:state", () => ({
  sessionId,
  ...store.state,
  ...selections.nav(),
  detached: mac ? mac.detached() : windows.has("float"),
}));
ipcMain.handle("core:set", (_, key, v) => {
  if (key === "settings.providerProfile") {
    const {id,name,icon} = v || {};
    if (!listModels(store).some(p=>p.id===id) || typeof name!=="string" || name.length>32 ||
        typeof icon!=="string" || icon.length>160000 ||
        (icon && !/^(?:[a-z0-9-]+|data:image\/png;base64,[A-Za-z0-9+/]+=*)$/.test(icon)))
      throw Error("厂商名称或头像无效");
    const profiles = {...store.state.settings.providerProfiles};
    if (name || icon) profiles[id] = {name,icon};
    else delete profiles[id];
    store.set("settings.providerProfiles",profiles);
    bus({type:"settings",key});
    return;
  }
  if (key === "settings.fusion") {
    if (!v || !require("./core/fusion").valid(v)) throw Error("融合强度无效");
    v = { edge: v.edge, deep: v.deep };
  } else if (key === "settings.compareMode") {
    if (!["wipe","pair"].includes(v)) throw Error("无效对比模式");
  } else if (key === "settings.language") {
    if (!["zh-CN", "zh-Hant", "en", "ja", "ko"].includes(v)) throw Error("无效语言");
  } else if (!["settings.theme", "prompts"].includes(key))
    throw Error("无效设置");
  store.set(key, v);
  bus({ type: "settings", key });
});
ipcMain.handle("ps:feather", (_, value, final, key) => follow.feather(value, final === true, key));
ipcMain.handle("ps:layer", () => follow.layerState());
ipcMain.handle("ui:releasePage", () => {
  const url = "https://github.com/cybershenyi/AI-PokerDealer/releases/latest";
  return mac ? ad.openFolder(url) : require("electron").shell.openExternal(url);
});
ipcMain.handle("ui:pcs", () => {
  const url = "https://github.com/cybershenyi/PhotoCraft-Station";
  return mac ? ad.openFolder(url) : require("electron").shell.openExternal(url);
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
ipcMain.handle("ui:discover", async (_, id) => {
  const p = listModels(store).find(x => x.id === id);
  if (!p) throw Error("厂商不存在");
  const key = await savedCredential(id);
  if (!key) throw Error("请先配置 API Key");
  const models = await require("./core/discover").discover(p,key);
  const current = listModels(store).find(x => x.id === id);
  if (!current || p.baseUrl !== current.baseUrl || p.protocol !== current.protocol)
    throw Error("厂商配置已变化，请重新获取");
  const added = models.filter(id => !current.models.some(m => m.id === id));
  if (added.length) {
    const saved = store.state.settings.extraModels || {};
    store.set("settings.extraModels", {...saved,[id]:[...(saved[id] || []),...added]});
    bus({ type:"models" });
  }
  return {added:added.length,found:models.length};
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
  if (bridge.capturing && specs?.some((t) => t.snapshot))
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
  for (const spec of specs) {
    const t = rounds.prepare(store, spec);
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
    if (t.operation === "edit" && !t.snapshot && !t.parentId)
      throw Error("请先从 Photoshop 取图");
    if (
      !Array.isArray(t.refs) ||
      t.refs.length > 8 ||
      !t.refs.every((r) => isRef(r.file))
    )
      throw Error("参考图不可用");
    const n =
      c.provider.protocol !== "openai" || t.modelId === "qwen-image-3.5"
        ? t.count
        : 1;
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
      t.parentId,
      t.refs?.map((r) => r.id),
      t.operation,
      t.size, t.aspectRatio, t.resolution, t.quality,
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
const beside = require("./core/saveBeside");
ipcMain.handle("gallery:saveBeside", (_e,id) => beside.saveBeside(store,dialog,id));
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
  rounds.checkRemovable(store, galleryId);
  if (path.dirname(g.file) !== store.state.settings.galleryDir)
    throw Error("候选文件不在当前图库内");
  if (
    g.writebackFile &&
    g.writebackFile === g.file.replace(/\.png$/, "_full.png")
  )
    fs.rmSync(g.writebackFile, { force: true });
  fs.rmSync(g.file, { force: true });
  store.markGalleryDeleted(galleryId);
  bus({ type: "gallery-removed", id: galleryId });
  return { ok: true };
});
ipcMain.handle("gallery:deleteRecord", (_e, galleryId) => {
  rounds.checkRemovable(store, galleryId);
  store.markGalleryDeleted(galleryId);
  bus({ type: "gallery-removed", id: galleryId });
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
    fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);
    beside.remember(store,dest,src);
    out.push({ id, file: dest, name: path.basename(src) });
  }
  return out;
});
// Resolve an older Photoshop capture only through its completed result. Never
// widen safeFile() to let the renderer supply arbitrary previous source paths.
function capturedOriginal(id) {
  try {
    const { task } = rounds.candidate(store, id);
    const shot = task.snapshot;
    if (!shot?.sourceFile || !/^[a-z0-9_-]+$/i.test(shot.token)) return null;
    const jobs = path.join(bridge.root, "jobs");
    const folder = path.join(jobs, shot.token);
    const file = path.join(folder, "source.png");
    if (
      path.resolve(shot.sourceFile) !== file ||
      !fs.lstatSync(jobs).isDirectory() ||
      !fs.lstatSync(folder).isDirectory() ||
      !fs.lstatSync(file).isFile()
    )
      return null;
    return file;
  } catch {
    return null; // History and cached images have independent lifetimes.
  }
}
ipcMain.handle("gallery:readDataUrl", (_e, fileOrId) =>
  previewUrl(
    typeof fileOrId?.originalOf === "string"
      ? capturedOriginal(fileOrId.originalOf)
      : safeFile(fileOrId),
  ),
);
// Unlike adding a reference, comparison neither saves nor submits this file.
ipcMain.handle("gallery:pickComparison", async () => {
  const r = await dialog.showOpenDialog({
    properties: ["openFile"],
    filters: [{ name: "图像", extensions: ["png", "jpg", "jpeg", "webp"] }],
  });
  if (r.canceled || !r.filePaths.length) return null;
  const file = r.filePaths[0];
  return { name: path.basename(file), url: previewUrl(file) };
});
function previewUrl(f) {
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
}
ipcMain.handle("settings:saveKey", async (_e, providerId, key) => {
  await store.setApiKey(providerId, key);
  bus({ type: "credentials", providerId });
  return true;
});
async function savedCredential(id) {
  const p = listModels(store).find(x => x.id === id);
  if (!p) return "";
  return (await store.getApiKey(id)) || (await pcs.credential(store, p, true));
}
ipcMain.handle("settings:keyLength", async (_, id) => (await savedCredential(id)).length);
ipcMain.handle("settings:readSavedKey", async (_, id, action) => {
  const key = await savedCredential(id);
  if (!key) throw Error("没有找到已保存的密钥");
  if (action === "copy") {
    await clipboard.writeText(key);
    return true;
  }
  if (action === "show") return key;
  throw Error("未知密钥操作");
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
