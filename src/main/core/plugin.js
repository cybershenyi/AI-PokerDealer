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
  async function act(action = "status", id) {
    if (!available) return { available: false };
    const running = await native.psApps();
    const versions = bridge.platform
      .findPhotoshopVersions()
      .map(({ id, version, name }) => ({
        id,
        version,
        name,
        running: !!running[id],
      }));
    const ps =
      versions.find(
        (p) => p.id === (id || store.get("settings.selectedPhotoshopId")),
      ) ||
      versions.find((p) => p.running) ||
      versions[0];
    let message = "";
    if (action === "install" || action === "restart") {
      if (!ps || (id && id !== ps.id)) throw Error("请重新选择 Photoshop");
      if (installing) throw Error("插件安装正在进行");
      installing = true;
      try {
        if (action === "install") {
          try {
            deploy();
          } catch (e) {
            throw Error("未能写入 Adobe 共享插件目录，请检查权限和同名插件。");
          }
          store.patch("settings", {
            selectedPhotoshopId: ps.id,
            pluginRestart: running[ps.id] || null,
          });
        } else if (!matches()) throw Error("请先安装 Photoshop 插件");
        if (!ps.running || action === "restart") {
          await native.openPS(ps.id);
          ps.running = true;
        }
        const result = await follow.register({ appPath: ps.id });
        if (result !== "OK")
          throw Error("联动注册失败，请在 Photoshop 就绪后重试。");
        store.patch("settings", {
          pluginVersion: version,
          skipSetup: false,
          ...(action === "restart" ? { pluginRestart: null } : {}),
        });
        message =
          action === "restart"
            ? "Photoshop 已重新启动"
            : "已安装，选区自动获取已就绪。";
      } finally {
        installing = false;
      }
    } else if (action === "uxp") {
      await native.openUXP();
      message = "请按 Creative Cloud 提示安装面板。";
    } else if (action === "later") {
      store.set("settings.skipSetup", true);
    } else if (action !== "status") throw Error("未知插件操作");
    const installed =
      matches() && store.get("settings.pluginVersion") === version;
    return {
      available,
      versions,
      installed,
      restartRequired: !!(
        ps &&
        running[ps.id] &&
        running[ps.id] === store.get("settings.pluginRestart")
      ),
      message,
      showSetup: !installed && !store.get("settings.skipSetup"),
    };
  }
  return { act };
}
module.exports = { create };
