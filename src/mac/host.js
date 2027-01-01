"use strict";
// Private, inherited pipes between the signed AppKit shell and its one backend.
// The WebView can invoke only named application commands, never shell requests.
const { createInterface } = require("node:readline");

const handlers = new Map(),
  pending = new Map();
let sequence = 0,
  detached = false;
function send(op, data, id) {
  process.stdout.write(JSON.stringify({ op, data, id }) + "\n");
}
function ask(op, data) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    send(op, data, id);
  });
}
const ipcMain = { handle: (key, handler) => handlers.set(key, handler) };
const dialog = {
  showMessageBox: (opts) => ask("alert", opts),
  showOpenDialog: (opts) => ask("import", { directory:opts.properties.includes("openDirectory"), multiple: opts.properties.includes("multiSelections") }),
  showSaveDialog: (opts) => ask("export", opts.defaultPath),
};
const clipboard = {
  writeText: (text) => ask("copy", text),
  readImage: async () => {
    const bytes = Buffer.from(await ask("paste"), "base64");
    return { isEmpty: () => !bytes.length, toPNG: () => bytes };
  },
};
function start({ store, bus, bridge, engine, follow }) {
  const checked = (id) => {
    if (typeof id !== "string" || !/^[a-z0-9_-]{1,120}$/i.test(id))
      throw Error("无效服务商");
    return id;
  };
  store.setApiKey = (provider, value) =>
    ask("putSecret", { provider: checked(provider), value });
  store.getApiKey = (provider) => ask("getSecret", checked(provider));
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  lines.on("close", () => process.exit(0));
  lines.on("line", async (line) => {
    const msg = JSON.parse(line);
    const { id, type } = msg;
    if (type === "reply") {
      const request = pending.get(id);
      if (!request) return;
      pending.delete(id);
      if (msg.error) request.reject(Error(msg.error));
      else request.resolve(msg.value);
    } else if (type === "layerHint") {
      follow.layerHint();
    } else if (type === "selectionHint") {
      follow.hint();
    } else if (type === "layout") {
      detached = msg.detached;
      bus({ type: "layout" });
    } else if (type === "handoff") {
      const result = bridge.consumeHandoff(msg.token);
      if (result.ok) {
        const pid = (await ask("psApps").catch(() => ({})))[bridge.selectedPhotoshop()?.appPath];
        if (pid && store.state.host === result.target) {
          result.target.psSession = pid;
          bridge.selections.record(result.target);
          store.save();
        }
        show("tool");
      }
      bus({ type: "handoff", result });
    } else if (type === "checkIdle") {
      send("idle", !store.state.tasks.some(t => ["queued", "generating", "downloading"].includes(t.status)));
    } else if (type === "terminate") {
      const tasks = store.state.tasks.filter((t) =>
        ["queued", "generating", "downloading"].includes(t.status),
      );
      const ok =
        tasks.length === 0 ||
        (
          await dialog.showMessageBox({
            buttons: ["仍要退出", "取消"],
            message: `有 ${tasks.length} 个任务正在排队或生成，可能产生费用。确定退出吗？`,
          })
        ).response === 0;
      if (ok) for (const t of tasks) engine.stop(t.id);
      if (ok) await follow.drain?.();
      send("terminate", ok);
    } else if (type === "call") {
      try {
        const handler = handlers.get(msg.channel);
        if (!handler || !Array.isArray(msg.args)) throw Error("未知请求");
        const value = await handler(null, ...msg.args);
        send("result", { value: value ?? null }, id);
      } catch (e) {
        send("result", { error: e.message || "操作失败" }, id);
      }
    }
  });
  send("ready", {
    enabled: store.get("settings.psRail") !== false,
    pinned: !!store.get("settings.alwaysOnTop"),
  });
  return {
    async act(action) {
      if (
        ![
          "status",
          "enable",
          "disable",
          "reset",
          "login-on",
          "login-off",
          "quit-on",
          "quit-off",
        ].includes(action)
      )
        throw Error("未知的面板设置");
      const result = await ask("rail", action);
      if (action === "enable" || action === "disable")
        store.set("settings.psRail", result.enabled);
      if (action !== "status") bus({ type: "rail" });
      return result;
    },
  };
}
function show(view) {
  send("show", view);
}
function layout(mode, store, bus) {
  if (mode === "pin") {
    const pinned = !store.state.settings.alwaysOnTop;
    store.set("settings.alwaysOnTop", pinned);
    send("pin", pinned);
    bus({ type: "layout" });
  } else if (["detach", "dock", "focus", "collapse"].includes(mode))
    send("layout", mode);
}
module.exports = {
  psApps: () => ask("psApps"),
  psStarted: path => ask("psStarted",path),
  isRunning: async (path) => !!(await ask("psApps"))[path],
  openUXP: () => ask("uxp"),
  hasSecret: (id) => ask("hasSecret", id),
  ipcMain,
  dialog,
  clipboard,
  start,
  show,
  layout,
  detached: () => detached,
  bus: (e) => send("event", e),
};
