"use strict";
// Only bundled modules can run here. The WKWebView never receives this bridge.
const handlers = new Map();
let sequence = 1;
function receive(id, type, value) {
  handlers.get(id)?.(type, value);
}
function call(op, args = [], data) {
  const r = nativeCall(op, args.map(String), data);
  if (r?.nativeError)
    throw Object.assign(Error(r.nativeError), { code: r.code });
  return r;
}
function cancel(id) {
  if (handlers.delete(id)) call("cancel", [id]);
}
function setTimeout(fn, ms = 0, ...args) {
  const id = sequence++;
  handlers.set(id, () => {
    handlers.delete(id);
    fn(...args);
  });
  call("timer", [id, Math.max(0, Number(ms) || 0)]);
  return id;
}
const clearTimeout = cancel;
function structuredClone(x) {
  if (Array.isArray(x)) return x.map(structuredClone);
  return x && typeof x === "object"
    ? Object.fromEntries(
        Object.entries(x).map(([k, v]) => [k, structuredClone(v)]),
      )
    : x;
}
function isDeepStrictEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (
    !a ||
    !b ||
    typeof a !== "object" ||
    typeof b !== "object" ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (k) =>
        Object.prototype.hasOwnProperty.call(b, k) &&
        isDeepStrictEqual(a[k], b[k]),
    )
  );
}
function job(op, args, body, signal) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const id = sequence++;
    function abort() {
      cancel(id);
      reject(Error("操作已取消"));
    }
    function finish(type, v) {
      handlers.delete(id);
      signal?.callbacks.delete(abort);
      if (type === "error") reject(Error(v));
      else resolve(v);
    }
    handlers.set(id, finish);
    signal?.callbacks.add(abort);
    try {
      call(op, [id, ...args], body);
    } catch (e) {
      finish("error", e.message);
    }
  });
}
class AbortSignal {
  callbacks = new Set();
  aborted = false;
  throwIfAborted() {
    if (this.aborted) throw Error("操作已取消");
  }
  stop() {
    if (this.aborted) return;
    this.aborted = true;
    for (const cb of this.callbacks) cb();
    this.callbacks.clear();
  }
  static timeout(ms) {
    const s = new AbortSignal();
    setTimeout(() => s.stop(), ms);
    return s;
  }
  static any(list) {
    const s = new AbortSignal();
    for (const item of list) {
      if (item.aborted) s.stop();
      else item.callbacks.add(() => s.stop());
    }
    return s;
  }
}
class AbortController {
  signal = new AbortSignal();
  abort() {
    this.signal.stop();
  }
}
class Buffer extends Uint8Array {
  static wrap(b) {
    return Object.setPrototypeOf(b, Buffer.prototype);
  }
  static from(b, encoding) {
    return typeof b === "string"
      ? Buffer.wrap(call(encoding === "base64" ? "unbase" : "utf8", [b]))
      : new Buffer(b);
  }
  static byteLength(t) {
    return Buffer.from(t).length;
  }
  static concat(list) {
    const out = new Buffer(list.reduce((n, d) => n + d.length, 0));
    let i = 0;
    for (const b of list) {
      out.set(b, i);
      i += b.length;
    }
    return out;
  }
  equals(other) {
    return other.length === this.length && this.every((v, i) => v === other[i]);
  }
  readUInt32BE(i) {
    return new DataView(
      this.buffer,
      this.byteOffset,
      this.byteLength,
    ).getUint32(i);
  }
  copy(dst) {
    dst.set(this);
  }
  toString(enc) {
    if (enc === "hex")
      return Array.from(this, (b) => b.toString(16).padStart(2, "0")).join("");
    return call(enc === "base64" ? "base64" : "string", [], this);
  }
}
const crypto = {
  randomUUID: () => call("uuid"),
  randomBytes: (n) => Buffer.wrap(call("random", [n])),
  createHash(alg) {
    if (alg !== "sha256") throw Error(alg);
    return {
      update: (s) => ({ digest: () => call("hash", [], Buffer.from(s)) }),
    };
  },
};
class URL {
  constructor(s) {
    const [
      protocol,
      hostname,
      port,
      username,
      password,
      pathname,
      search,
      hash,
    ] = call("url", [s]);
    Object.assign(this, {
      protocol,
      hostname,
      host: hostname + port,
      username,
      password,
      pathname,
      search,
      hash,
    });
    this.params = new Map();
    this.searchParams = { set: (k, v) => this.params.set(k, v) };
  }
  get href() {
    const q =
      [...this.params]
        .map(([k, v]) => encodeURIComponent(k) + "=" + encodeURIComponent(v))
        .join("&") || this.search;
    return (
      this.protocol +
      "//" +
      this.host +
      this.pathname +
      (q ? "?" + q : "") +
      (this.hash ? "#" + this.hash : "")
    );
  }
  toString() {
    return this.href;
  }
  static canParse(s) {
    try {
      new URL(s);
      return true;
    } catch {
      return false;
    }
  }
}
class Blob {
  constructor(parts, { type }) {
    this.data = Buffer.concat(parts);
    this.type = type;
  }
}
class FormData {
  parts = [];
  boundary = "Dealer" + crypto.randomUUID();
  append(key, value, file) {
    const head =
      "--" +
      this.boundary +
      '\r\nContent-Disposition: form-data; name="' +
      key +
      '"';
    if (value instanceof Blob)
      this.parts.push(
        Buffer.from(
          head +
            '; filename="' +
            file +
            '"\r\nContent-Type: ' +
            value.type +
            "\r\n\r\n",
        ),
        value.data,
      );
    else this.parts.push(Buffer.from(head + "\r\n\r\n" + value));
    this.parts.push(Buffer.from("\r\n"));
  }
}
async function fetch(url, { headers = {}, method = "GET", body, signal } = {}) {
  if (body instanceof FormData) {
    headers = {
      ...headers,
      "Content-Type": "multipart/form-data; boundary=" + body.boundary,
    };
    body = Buffer.concat([
      ...body.parts,
      Buffer.from("--" + body.boundary + "--\r\n"),
    ]);
  }
  const [status, d] = await job(
    "fetch",
    [String(url), method, JSON.stringify(headers)],
    typeof body === "string" ? Buffer.from(body) : body,
    signal,
  );
  const b = Buffer.wrap(d);
  return {
    ok: status >= 200 && status < 300,
    status,
    body: [b],
    json: async () => JSON.parse(b.toString()),
    arrayBuffer: async () => b.buffer,
  };
}
class PNG {
  constructor({ width, height }) {
    this.width = width;
    this.height = height;
    this.data = new Buffer(4 * width * height);
  }
  static sync = {
    read(b) {
      const [width, height, data] = call("decode", [], b);
      return { width, height, colorType: b[25], data: Buffer.wrap(data) };
    },
    write(p, options) {
      return Buffer.wrap(call("encode", [p.width, p.height, options?.colorType ?? 6], p.data));
    },
  };
}
function normalize(s) {
  const parts = [];
  for (const part of s.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (parts.length && parts.at(-1) !== "..") parts.pop();
      else if (!s.startsWith("/")) parts.push(part);
    } else parts.push(part);
  }
  return (s.startsWith("/") ? "/" : "") + parts.join("/") || ".";
}
const path = {
  join: (...p) => normalize(p.filter(Boolean).join("/")),
  resolve: (...p) =>
    normalize(
      [config.root, ...p].reduce((a, b) =>
        b.startsWith("/") ? b : a + "/" + b,
      ),
    ),
  isAbsolute: (s) => s.startsWith("/"),
  dirname: (s) => normalize(s).replace(/\/[^/]*$/, "") || "/",
  basename: (s, ext) => {
    let b = s.split("/").pop();
    return ext && b.endsWith(ext) ? b.slice(0, -ext.length) : b;
  },
  extname: (s) => {
    const b = path.basename(s),
      i = b.lastIndexOf(".");
    return i > 0 ? b.slice(i) : "";
  },
  parse: (s) => ({
    name: path.basename(s, path.extname(s)),
    dir: path.dirname(s),
    ext: path.extname(s),
  }),
  relative(a, b) {
    const l = path.resolve(a).split("/"),
      r = path.resolve(b).split("/");
    while (l.length && l[0] === r[0]) {
      l.shift();
      r.shift();
    }
    return [...l.map(() => ".."), ...r].join("/");
  },
};
const fs = {
  constants: { COPYFILE_EXCL: 1, X_OK: 1, W_OK: 2 },
  existsSync: (f) => !!f && call("exists", [f]),
  readdirSync: (f) => call("list", [f]),
  realpathSync: (f) => call("real", [f]),
  accessSync: (f, m = 0) => call("access", [f, m]),
  lstatSync(f, opt) {
    let s;
    try {
      s = call("stat", [f]);
    } catch (e) {
      if (e.code === "ENOENT" && opt?.throwIfNoEntry === false) return;
      throw e;
    }
    const kind = s.mode & 0o170000;
    return {
      ...s,
      isFile: () => kind === 0o100000,
      isSocket: () => kind === 0o140000,
      isDirectory: () => kind === 0o040000,
      isSymbolicLink: () => kind === 0o120000,
    };
  },
  readFileSync(f, enc) {
    return enc
      ? call("read", [f, "text"])
      : Buffer.wrap(call("read", [f, "bytes"]));
  },
  writeFileSync: (f, d, o) => call("write", [f, o?.flag || "w"], d),
  copyFileSync: (f, t, flags = 0) => call("copy", [f, t, flags]),
  renameSync: (f, t) => call("rename", [f, t]),
  unlinkSync: (f) => call("rm", [f, "file"]),
  rmSync(f, opt) {
    try {
      call("rm", [f, opt?.recursive ? "tree" : "file"]);
    } catch (e) {
      if (!opt?.force || e.code !== "ENOENT") throw e;
    }
  },
  mkdtempSync: (f) => call("temp", [f]),
  mkdirSync: (f, o) => call("mkdir", [f, o?.recursive ? 1 : 0]),
  watch(f, fn) {
    const id = sequence++;
    call("watch", [id, f]);
    handlers.set(id, () => fn("change", "selection.txt"));
    return { unref() {}, close: () => cancel(id) };
  },
};
const execArgs = (exe, args, o = {}) => [
  exe,
  o.timeout || 15000,
  o.cwd || "",
  ...args,
];
function check(r) {
  if (r.status)
    throw Object.assign(Error(r.stderr || "执行失败"), {
      ...r,
      code: r.status,
    });
  return r;
}
const child = {
  spawnSync: (...a) => call("exec", execArgs(...a)),
  execFileSync: (...a) => check(child.spawnSync(...a)).stdout,
  execFile(exe, args, opt, cb) {
    job("run", execArgs(exe, args, opt))
      .then(check)
      .then(
        (r) => cb(null, r.stdout, r.stderr),
        (e) => cb(e, e.stdout, e.stderr),
      );
  },
};
class Stream {
  events = new Map();
  writableLength = 0;
  constructor(id = sequence++) {
    this.id = id;
    handlers.set(id, (k, v) => {
      this.emit(k, v);
      if (k === "end" && id !== 0) this.destroy();
    });
  }
  on(k, fn) {
    if (!this.events.has(k)) this.events.set(k, []);
    this.events.get(k).push(fn);
    return this;
  }
  once(k, fn) {
    return this.on(k, fn);
  }
  emit(k, v) {
    for (const fn of this.events.get(k) || []) fn(v);
  }
  setEncoding() {
    return this;
  }
  setTimeout(ms, cb) {
    cancel(this.timer);
    if (ms) this.timer = setTimeout(cb, ms);
  }
  pipe(to) {
    this.on("data", (d) => to.write(d));
    this.on("end", () => to.end?.());
    return to;
  }
  unref() {}
  write(s) {
    if (!this.destroyed) call("send", [this.id, s]);
  }
  pause() {
    setTimeout(() => call("exit", [process.exitCode || 0]), 0);
  }
  end() {
    this.destroy();
  }
  close() {
    this.destroy();
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    clearTimeout(this.timer);
    handlers.delete(this.id);
    call("close", [this.id]);
    this.emit("close");
  }
  listen(p) {
    call("listen", [this.id, p]);
  }
}
const stdin = new Stream(0);
const process = {
  platform: "darwin",
  versions: {},
  env: config.env,
  execPath: config.env.DEALER_APP,
  argv: config.relay
    ? [config.env.DEALER_APP, "--mcp-stdio"]
    : [config.env.DEALER_APP],
  getuid: () => config.uid,
  stdin,
  stdout: { write: (s) => call("send", [0, s]), on() {} },
  stderr: { write() {} },
  exit: (n) => call("exit", [n]),
};
const modules = {
  fs,
  path,
  crypto,
  child_process: child,
  pngjs: { PNG },
  os: {
    homedir: () => config.home,
    tmpdir: () => config.temp,
    arch: () => "arm64",
    release: () => "macOS",
  },
  util: {
    isDeepStrictEqual,
    promisify:
      () =>
      async (...args) =>
        check(await job("run", execArgs(...args))),
  },
  net: {
    createConnection(p) {
      const s = new Stream();
      setTimeout(() => {
        try {
          call("connect", [s.id, p]);
          s.emit("connect");
        } catch (e) {
          s.emit("error", e);
        }
      }, 0);
      return s;
    },
    createServer(opts, cb) {
      return new Stream().on("accept", (id) => cb(new Stream(id)));
    },
  },
  events: {
    once: (s, k) => new Promise((ok, no) => s.on(k, ok).on("error", no)),
  },
  readline: {
    createInterface({ input }) {
      input
        .on("data", (d) => input.emit("line", d.trimEnd()))
        .on("end", () => input.emit("close"));
      return input;
    },
  },
  stream: { Duplex: { from: () => stdin } },
  "timers/promises": {
    setTimeout: (ms, v, { signal }) =>
      new Promise((resolve, reject) => {
        const abort = () => {
          clearTimeout(timer);
          reject(Error("已取消"));
        };
        const timer = setTimeout(() => {
          signal.callbacks.delete(abort);
          resolve(v);
        }, ms);
        signal.callbacks.add(abort);
      }),
  },
};
const loaded = new Map();
function load(name, dir = config.root) {
  if (!name.startsWith(".")) {
    const key = name.replace(/^node:/, "");
    if (!Object.hasOwn(modules, key)) throw Error("模块不存在 " + key);
    return modules[key];
  }
  let file = path.resolve(dir, name).slice(config.root.length + 1);
  if (file === "src/mac/png")
    return (b, limit = 0) => Buffer.wrap(call("preview", [limit], b));
  if (file === "src/main/platform") file += "/index";
  if (!file.endsWith(".json")) file += ".js";
  if (loaded.has(file)) return loaded.get(file).exports;
  const src = call("module", [file]);
  if (file === "package.json") return JSON.parse(src);
  const module = { exports: {} },
    folder = path.dirname(path.join(config.root, file));
  loaded.set(file, module);
  const req = (n) => load(n, folder);
  new Function(
    "module",
    "exports",
    "require",
    "__dirname",
    src + "\n//# sourceURL=" + file,
  )(module, module.exports, req, folder);
  return module.exports;
}
// Start signed backend
if (config.relay)
  load("./src/main/mcpServer")
    .stdio()
    .then(() => call("stdin", [0]));
else {
  load("./src/main/index");
  call("stdin", [0]);
}
