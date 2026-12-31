"use strict";
// The bundled runtime also runs this file as a small Node stdio
// relay. All tool execution stays inside the single existing desktop process.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const net = require("node:net");
const { execFile } = require("node:child_process");
const run = require("node:util").promisify(execFile);
const { version } = require("../../package.json");

const serverName = "ai_fapaishou";
const versions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const stdioMode = () => process.argv.includes("--mcp-stdio");
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function paths(root) {
  const dir = path.join(root, "mcp");
  let socket =
    process.platform === "win32"
      ? "\\\\.\\pipe\\ai-fapaishou-" +
        crypto.createHash("sha256").update(dir).digest("hex")
      : path.join(dir, "app.sock");
  if (process.platform !== "win32" && Buffer.byteLength(socket) > 103)
    socket = path.join(
      os.tmpdir(),
      "aif-" +
        crypto.createHash("sha256").update(dir).digest("hex").slice(0, 24) +
        ".sock",
    );
  return { dir, socket, wake: path.join(dir, "allow-wake"), key: path.join(dir, "enabled") };
}

// Only local, explicitly enabled installations have this capability file.
// The value is never put in client configuration, logs or the clipboard.
function readKey(p) {
  for (const [file, kind] of [
    [p.dir, "isDirectory"],
    [p.key, "isFile"],
  ]) {
    const info = fs.lstatSync(file);
    if (
      !info[kind]() ||
      (process.getuid &&
        (info.uid !== process.getuid() || (info.mode & 0o077) !== 0))
    )
      throw Error("请检查 MCP 本机连接目录的权限");
  }
  const key = fs.readFileSync(p.key, "ascii");
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error("请重新启用 MCP");
  return key;
}

async function launchHost() {
  const executable = process.execPath;
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  if (
    process.platform === "darwin" &&
    executable.includes(".app/Contents/MacOS/")
  ) {
    const bundle = path.resolve(executable, "../../..");
    await run(
      "/usr/bin/open",
      ["-g", "-a", bundle, "--args", "--", "--mcp-background"],
      { env, timeout: 5000 },
    );
  } else if (process.platform === "win32" && process.versions.electron) {
    require("node:child_process")
      .spawn(executable, ["--", "--mcp-background"], {
        env,
        detached: true,
        stdio: "ignore",
      })
      .unref();
  } else throw Error("请先启动 AI 发牌手");
}

async function connect(p) {
  const socket = net.createConnection(p.socket);
  try {
    await require("node:events").once(socket, "connect");
    return socket;
  } catch (e) {
    socket.destroy();
    if (["ECONNREFUSED", "ENOENT"].includes(e.code)) return null;
    throw e;
  }
}

// Discovery works with the desktop closed. Only a validated tool call may
// start it. Never replay a request after a disconnect (it may be billable).
function standby(p, key, finish) {
  const { create, valid } = require("./mcpTools");
  const { tools } = create({});
  const pending = new Map();
  let opening, host, sequence = 0, closed = false;
  const failure = (text) => ({ isError: true, content: [{ type: "text", text }] });
  function active() {
    try {
      return !closed && readKey(p) === key;
    } catch {
      return false;
    }
  }
  function request(method, params) {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      host.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }
  async function open() {
    let socket = await connect(p);
    if (!socket) {
      if (!active() || !fs.existsSync(p.wake)) return false;
      await launchHost();
      const deadline = Date.now() + 8500;
      while (!socket && Date.now() < deadline && active()) {
        await delay(120);
        socket = await connect(p);
      }
    }
    if (!socket) throw Error("Host unavailable");
    if (closed) { socket.destroy(); return false; }
    host = socket;
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      host = null;
      for (const item of pending.values()) item.reject();
      pending.clear();
    });
    const lines = require("node:readline").createInterface({ input: socket });
    lines.on("error", () => socket.destroy());
    lines.on("line", line => {
      try {
        const response = JSON.parse(line);
        const item = pending.get(response.id);
        if (!item) return;
        pending.delete(response.id);
        if (response.error) item.reject();
        else item.resolve(response.result);
      } catch { socket.destroy(); }
    });
    socket.write(key + "\n");
    await request("initialize", { protocolVersion: versions[0] });
    return true;
  }
  async function call(name, args) {
    if (!valid(tools.find(t => t.name === name).inputSchema, args))
      return failure("参数不符合工具定义。");
    if (!active()) return failure("请重新连接 MCP。");
    if (!opening && !host) opening = open().finally(() => { opening = null; });
    if (opening && !(await opening))
      return failure("请先手动打开 AI 发牌手，或在 MCP 设置中允许后台唤醒。");
    return request("tools/call", { name, arguments: args });
  }
  const io = require("node:stream").Duplex.from({
    readable: process.stdin, writable: process.stdout,
  });
  io.once("finish", shutdown);
  io.once("close", shutdown);
  function shutdown() {
    if (closed) return;
    closed = true;
    host?.destroy();
    finish(0);
  }
  serve(io, null, tools, call, () => {});
}

async function stdio() {
  const app =
    process.versions.electron && !process.env.ELECTRON_RUN_AS_NODE
      ? require("electron").app
      : null;
  app?.dock?.hide();
  function finish(code) {
    process.stdin.pause();
    process.exitCode = code;
    if (app) app.exit(code);
  }
  try {
    const root =
      process.argv[process.argv.indexOf("--mcp-stdio") + 1] ||
      require("./platform").platform().appSupportDir();
    const p = paths(root);
    const key = readKey(p);
    const socket = await connect(p);
    if (!socket) return standby(p, key, finish);
    socket.on("error", () => finish(1));
    socket.on("close", () => finish(process.exitCode || 0));
    for (const stream of [process.stdin, process.stdout])
      stream.on("error", () => socket.destroy());
    socket.write(key + "\n");
    socket.pipe(process.stdout, { end: false });
    process.stdin.pipe(socket);
  } catch {
    process.stderr.write("请打开 AI 发牌手，在顶部 MCP 菜单中启用本机连接。\n");
    finish(1);
  }
}

function serve(socket, key, tools, call, initialized) {
  let buffer = "",
    authorized = key === null,
    ready = false,
    ended = false;
  const pending = new Set(),
    cancelled = new Set();
  const reply = (id, payload) => {
    if (!socket.destroyed && !cancelled.has(id))
      socket.write(JSON.stringify({ jsonrpc: "2.0", id, ...payload }) + "\n");
  };
  const fail = (id, code, message) => reply(id, { error: { code, message } });
  const object = (x) =>
    x !== null && typeof x === "object" && !Array.isArray(x);
  async function handle(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return fail(null, -32700, "Parse error");
    }
    if (
      !object(message) ||
      message.jsonrpc !== "2.0" ||
      typeof message.method !== "string"
    )
      return fail(null, -32600, "Invalid Request");
    const { id, method, params = {} } = message;
    if (id === undefined) {
      if (
        method === "notifications/cancelled" &&
        pending.has(params?.requestId)
      )
        cancelled.add(params.requestId);
      return;
    }
    if (typeof id !== "string" && !Number.isSafeInteger(id))
      return fail(null, -32600, "Invalid Request ID");
    if (pending.has(id)) return fail(id, -32600, "Duplicate request ID");
    if (!object(params)) return fail(id, -32602, "Invalid params");
    if (method === "ping") return reply(id, { result: {} });
    if (method === "initialize") {
      if (ready) return fail(id, -32600, "Already initialized");
      ready = true;
      initialized();
      return reply(id, {
        result: {
          protocolVersion: versions.includes(params.protocolVersion)
            ? params.protocolVersion
            : versions[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: serverName, title: "AI 发牌手", version },
        },
      });
    }
    if (!ready) return fail(id, -32002, "Initialize first");
    if (method === "tools/list") return reply(id, { result: { tools } });
    if (method !== "tools/call") return fail(id, -32601, "Method not found");
    const { name, arguments: args = {} } = params;
    if (!tools.some((t) => t.name === name) || !object(args))
      return fail(id, -32602, "Unknown tool or invalid arguments");
    if (pending.size >= 8) return fail(id, -32000, "Too many requests");
    pending.add(id);
    try {
      reply(id, { result: await call(name, args) });
    } catch {
      reply(id, {
        result: {
          isError: true,
          content: [{ type: "text", text: "工具执行失败，请检查 AI 发牌手。" }],
        },
      });
    } finally {
      pending.delete(id);
      cancelled.delete(id);
      if (ended && !pending.size) socket.end();
    }
  }
  if (!authorized) socket.setTimeout(5000, () => socket.destroy());
  socket.on("error", () => socket.destroy());
  socket.setEncoding("utf8").on("data", (chunk) => {
    buffer += chunk;
    let n;
    while ((n = buffer.indexOf("\n")) >= 0) {
      if (n > 8 * 1024 * 1024 || socket.writableLength > 16 * 1024 * 1024)
        return socket.destroy();
      const line = buffer.slice(0, n);
      buffer = buffer.slice(n + 1);
      if (!authorized) {
        if (line !== key) return socket.destroy();
        authorized = true;
        socket.setTimeout(0);
      } else if (line.trim()) handle(line).catch(() => socket.destroy());
    }
    if (buffer.length > (authorized ? 8 * 1024 * 1024 : 64)) socket.destroy();
  });
  socket.on("end", () => {
    ended = true;
    if (!pending.size) socket.end();
  });
}

function codexClient(config) {
  const home = os.homedir();
  // Skip shell wrappers which may redirect CODEX_HOME to a different profile.
  const cli = [
    "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
    path.join(
      home,
      "Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
    ),
    "/Applications/Codex.app/Contents/Resources/codex",
    path.join(home, "Applications/Codex.app/Contents/Resources/codex"),
    path.join(home, ".local/lib/codex/codex"),
    "/opt/homebrew/bin/codex",
    "/usr/local/bin/codex",
  ].find((file) => fs.existsSync(file));
  const options = {
    cwd: home,
    timeout: 8000,
    env: {
      ...process.env,
      CODEX_HOME: process.env.CODEX_HOME || path.join(home, ".codex"),
    },
  };
  async function check() {
    if (!cli) throw Error("未找到 Codex CLI，可复制通用配置。");
    let entry;
    try {
      const { stdout } = await run(
        cli,
        ["mcp", "get", serverName, "--json"],
        options,
      );
      entry = JSON.parse(stdout);
    } catch (e) {
      if (
        e.code === 1 &&
        e.stderr?.includes("No MCP server named '" + serverName + "' found")
      )
        return false;
      throw Error("无法读取 Codex 配置，请检查 Codex CLI 和配置文件。");
    }
    const t = entry.transport;
    // Only replace a previous default install. A customized command must be preserved.
    if (
      entry.enabled &&
      t?.type === "stdio" &&
      !t.cwd &&
      !t.env &&
      !t.env_vars?.length &&
      config.command ===
        "/Applications/AI发牌手.app/Contents/MacOS/AI发牌手" &&
      (([4,5,6].some(n=>t.command === `/Applications/AI发牌手 Beta ${n}.app/Contents/MacOS/AI发牌手 Beta ${n}`) &&
        JSON.stringify(t.args) === JSON.stringify(config.args)) ||
        (t.command === "/Applications/AI发牌手 Beta 3.app/Contents/MacOS/AI发牌手 Beta 3" &&
          JSON.stringify(t.args) === JSON.stringify([
            "--mcp-stdio",
            path.join(home, "Library/Application Support/AI发牌手 Beta 3"),
          ])))
    )
      return false;
    if (
      !entry.enabled ||
      t?.type !== "stdio" ||
      t.command !== config.command ||
      JSON.stringify(t.args) !== JSON.stringify(config.args) ||
      (config.env && t.env?.ELECTRON_RUN_AS_NODE !== "1")
    )
      throw Error("Codex 已有同名配置，已保留原设置。请先核对 ai_fapaishou。");
    return true;
  }
  async function add() {
    if (await check()) return;
    try {
      await run(
        cli,
        [
          "mcp",
          "add",
          serverName,
          ...(config.env ? ["--env", "ELECTRON_RUN_AS_NODE=1"] : []),
          "--",
          config.command,
          ...config.args,
        ],
        options,
      );
    } catch {
      throw Error("Codex 未能保存配置，请检查配置文件权限。");
    }
    if (!(await check())) throw Error("Codex 配置核验失败。");
  }
  return { check, add };
}

function start({ store, tools, call, bus = () => {} }) {
  const p = paths(store.rootDir);
  const config =
    process.env.DEALER_APP && !process.versions.electron
      ? {
          command: process.env.DEALER_APP,
          args: ["--mcp-stdio", store.rootDir],
        }
      : {
          command: process.execPath,
          args: [__filename, "--mcp-stdio", store.rootDir],
          env: { ELECTRON_RUN_AS_NODE: "1" },
        };
  const codex = codexClient(config);
  const sockets = new Set(),
    clients = new Set();
  let server,
    configured = false,
    error = "",
    configuring,
    revision = 0;
  const changed = () => bus({ type: "mcp" });
  const status = () => ({
    serverName,
    ...config,
    enabled: !!server,
    allowWake: !!server && fs.existsSync(p.wake),
    configured,
    connected: clients.size > 0,
    clients: clients.size,
    error,
  });
  function stop() {
    server?.close();
    server = null;
    for (const socket of sockets) socket.destroy();
    clients.clear();
  }
  function listen() {
    if (server) return;
    if (process.platform !== "win32" && Buffer.byteLength(p.socket) > 103)
      throw Error("MCP 本机连接路径过长");
    fs.mkdirSync(p.dir, { mode: 0o700, recursive: true });
    if (!fs.existsSync(p.key)) {
      fs.rmSync(p.wake, { force: true });
      fs.writeFileSync(p.key, crypto.randomBytes(32).toString("hex"), {
        mode: 0o600,
        flag: "wx",
      });
    }
    const key = readKey(p);
    if (process.platform !== "win32" && fs.existsSync(p.socket)) {
      const existing = fs.lstatSync(p.socket);
      if (!existing.isSocket() || existing.uid !== process.getuid())
        throw Error("MCP 连接路径已被其他文件占用");
      fs.unlinkSync(p.socket); // Stale after a crash. The desktop holds the single-instance lock.
    }
    const host = net.createServer({ allowHalfOpen: true }, (socket) => {
      sockets.add(socket);
      socket.on("close", () => {
        sockets.delete(socket);
        if (clients.delete(socket)) changed();
      });
      serve(socket, key, tools, call, () => {
        clients.add(socket);
        changed();
      });
    });
    host.maxConnections = 24;
    host.on("error", () => {
      if (server !== host) return;
      stop();
      error = "MCP 本机连接启动失败，请重新启用。";
      changed();
    });
    host.listen(p.socket);
    host.unref();
    server = host;
  }
  function setWake(enabled) {
    if (enabled === true) {
      if (!server) throw Error("请先启用 MCP 服务");
      if (!fs.existsSync(p.wake))
        fs.writeFileSync(p.wake, "", { mode: 0o600, flag: "wx" });
    } else fs.rmSync(p.wake, { force: true });
    changed();
    return status();
  }
  function toggle(enabled) {
    revision++;
    error = "";
    if (enabled === true) {
      listen();
      fs.rmSync(path.join(p.dir, "mcp.off"), {force:true});
    }
    else {
      fs.mkdirSync(p.dir, {mode:0o700,recursive:true});
      fs.writeFileSync(path.join(p.dir,"mcp.off"), "", {mode:0o600});
      fs.rmSync(p.wake, { force: true });
      stop();
      fs.rmSync(p.key, { force: true });
    }
    changed();
    return status();
  }
  async function configure() {
    if (configuring) return configuring;
    const requested = revision;
    configuring = (async () => {
      try {
        configured = false;
        await codex.add();
        configured = true;
        if (requested !== revision) {
          changed();
          return status();
        }
        return toggle(true);
      } catch (e) {
        error = e.message;
        changed();
        throw e;
      } finally {
        configuring = null;
      }
    })();
    return configuring;
  }
  async function copy(chat = false) {
    const host =
      process.env.DEALER_APP && !process.versions.electron
        ? require("../mac/host")
        : require("electron");
    await host.clipboard.writeText(
      (chat
        ? "请连接本机 AI 发牌手 MCP（ai_fapaishou）。先调用 get_status 和 list_models 检查连接与模型，仅汇报状态，不提交生成或修改文档。若尚未配置，请保留其他 MCP 服务，使用下方配置注册此服务，并告知我是否需要新开对话。\n"
        : "") +
        JSON.stringify({ mcpServers: { [serverName]: config } }, null, 2),
    );
    return toggle(true);
  }
  if (!fs.existsSync(path.join(p.dir,"mcp.off")) &&
      (fs.existsSync(p.key) || (process.platform === "darwin" && process.env.DEALER_APP && !process.env.DEALER_QA))) {
    try {
      listen();
    } catch (e) {
      error = e.message;
    }
  }
  codex
    .check()
    .then((ok) => {
      if (ok && !configured) {
        configured = true;
        changed();
      }
    })
    .catch(() => {});
  return { status, configure, copy, toggle, setWake };
}

module.exports = { stdioMode, stdio, start };
if (require.main === module && stdioMode()) stdio();
