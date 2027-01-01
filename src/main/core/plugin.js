"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
const filename = "AIPokerDealer.plugin";
const parent = "/Library/Application Support/Adobe/Plug-Ins/CC";
const dest = path.join(parent, filename);
const resources = path.resolve(__dirname, "../../..");
const source = path.join(resources, filename);
const version = require("../../../package.json").version;
const verifier = (file) =>
  execFileSync(
    "/usr/bin/codesign",
    [
      "--verify",
      "--strict",
      "--deep",
      '-R=identifier "cn.aifapishou.photoshop.automate" and anchor apple generic',
      file,
    ],
    { stdio: "ignore" },
  );
// The timestamp in the signature envelope changes on each signed build.
// Compare the verified, signed code and its publisher instead of the envelope.
function signedIdentity(file) {
  verifier(file);
  const result = spawnSync("/usr/bin/codesign", ["-d", "--verbose=4", file], {
    encoding: "utf8",
  });
  if (result.status !== 0) throw Error("无法读取插件签名");
  const team = /^TeamIdentifier=([A-Z0-9]+)$/m.exec(result.stderr)?.[1];
  const hash = /^CandidateCDHashFull sha256=([a-f0-9]{64})$/m.exec(result.stderr)?.[1];
  if (!team || !hash) throw Error("插件签名信息不完整");
  return team + "/" + hash;
}
function matches() {
  try {
    if (fs.lstatSync(dest).isSymbolicLink()) return false;
    for (const name of [
      "Info.plist",
      "Resources/AIPokerDealer.rsrc",
    ]) {
      const read = (f) => fs.readFileSync(path.join(f, "Contents", name));
      if (!read(source).equals(read(dest))) return false;
    }
    return signedIdentity(source) === signedIdentity(dest);
  } catch {
    return false;
  }
}
function deploy() {
  verifier(source);
  if (matches()) return;
  fs.mkdirSync(parent, { recursive: true });
  if (fs.existsSync(dest)) {
    if (fs.lstatSync(dest).isSymbolicLink())
      throw Error("同名链接已保留，请检查 Adobe 插件目录。");
    verifier(dest);
  }
  const stage = fs.mkdtempSync(path.join(parent, ".dealer-"));
  const next = path.join(stage, filename),
    old = path.join(stage, "old");
  try {
    execFileSync("/usr/bin/ditto", [source, next]);
    verifier(next);
    if (fs.existsSync(dest)) fs.renameSync(dest, old);
    try {
      fs.renameSync(next, dest);
      if (!matches()) throw Error("插件安装校验未通过");
    } catch (e) {
      if (fs.existsSync(dest)) fs.renameSync(dest, next);
      if (fs.existsSync(old)) fs.renameSync(old, dest);
      throw e;
    }
    fs.rmSync(stage, { recursive: true });
  } catch (e) {
    if (!fs.existsSync(old)) fs.rmSync(stage, { recursive: true, force: true });
    throw e;
  }
}
function create({ native, store, bridge, follow }) {
  const available = !!native && !process.env.DEALER_QA && fs.existsSync(source);
  let installing = false;
  const hooksPresent = () => ["selection.jsx", "startup.jsx"].every(name =>
    fs.existsSync(path.join(bridge.root, "follow", name)));
  async function act(action = "status", id) {
    if (!available) return { available: false };
    const running = await native.psApps();
    const versions = bridge.platform.findPhotoshopVersions().map(({ id, version, name }) =>
      ({ id, version, name, running: !!running[id] }));
    const ps = versions.find(p => p.id === (id || store.get("settings.selectedPhotoshopId")))
      || versions.find(p => p.running) || versions[0];
    let installed = matches();
    let registered = !!store.get("settings.pluginVersion") && hooksPresent();
    // The old pluginRestart flag also recorded no-op repairs. Only actual
    // replacements made by this installer establish a pending restart.
    let pending = store.get("settings.pluginPendingHosts") || {};
    if (action === "install" || action === "register") {
      if (!ps || !id || ps.id !== id) throw Error("请重新选择 Photoshop");
      if (installing) throw Error("插件安装正在进行");
      installing = true;
      try {
        if (!installed) {
          if (action !== "install") throw Error("请先安装 Photoshop 插件");
          try { deploy(); } catch {
            throw Error("未能写入 Adobe 共享插件目录，请检查权限和同名插件。");
          }
          installed = true;
          pending = { ...running };
          store.patch("settings", { pluginPendingHosts: pending, pluginRestart: null });
        }
        // Never start or quit Photoshop here. Register only on explicit request.
        if (ps.running && (!registered || action === "register")) {
          if ((await native.psApps())[ps.id] !== running[ps.id])
            throw Error("Photoshop 状态已变化，请重新检测。");
          if (await follow.register({ appPath: ps.id }) !== "OK")
            throw Error("联动注册失败，请在 Photoshop 就绪后重试。");
          registered = true;
          store.patch("settings", { pluginVersion: version, selectedPhotoshopId: ps.id });
        }
      } finally {
        installing = false;
      }
    } else if (action === "uxp") {
      await native.openUXP();
    } else if (action !== "status") throw Error("未知插件操作");
    const hosts = await native.psApps();
    for (const item of versions) item.running = !!hosts[item.id];
    return {
      available, versions, installed, registered, selectedId: ps?.id,
      restartRequired: !!(installed && ps && hosts[ps.id] && hosts[ps.id] === pending[ps.id]),
    };
  }
  return { act };
}
module.exports = { create };
