"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const { createHash } = require("node:crypto");
const { execFile } = require("node:child_process");
const { caps, providers: bundled } = require("./channels");
const home = path.join(
  os.homedir(),
  "Library/Application Support/PhotoCraft Studio",
);
const valid = (id) =>
  typeof id === "string" &&
  /^[A-Za-z0-9][\w.:/@+-]{0,159}$/.test(id) &&
  !/^sk-/i.test(id);
function model(id) {
  const onlyText = id.includes("/text-to-image");
  return {
    id,
    caps: onlyText
      ? ["textToImage"]
      : id.includes("/image-to-image") || /\/edit(-image)?$/.test(id)
        ? caps.filter((x) => x !== "textToImage")
        : caps,
  };
}
function catalog(seats, studio = {}) {
  const accounts = new Map(),
    providers = [];
  const order = new Set([
    ...(Array.isArray(studio.order) ? studio.order : []),
    ...seats.keys(),
  ]);
  for (const i of order) {
    const s = seats[i];
    if (!Number.isInteger(i) || !s || s.deleted || !valid(s.model) || !s.name)
      continue;
    const baseUrl = String(s.base).trim().replace(/\/+$/, "");
    if (!URL.canParse(baseUrl)) continue;
    const u = new URL(baseUrl);
    if (
      u.protocol !== "https:" ||
      u.username ||
      u.password ||
      u.search ||
      u.hash
    )
      continue;
    const protocol =
      {
        "openrouter.ai": "router",
        "api.hiapi.sh": "hiapi",
        "api.x.ai": "grok",
        "generativelanguage.googleapis.com": "gemini",
      }[u.hostname] || ["openai", "seed", "qwen"][s.protocol];
    if (!protocol) continue;
    const account =
      i +
      "/" +
      baseUrl +
      (s.ark_plan_full_key_path &&
      baseUrl === "https://ark.cn-beijing.volces.com/api/plan/v3"
        ? "/images/generations"
        : "");
    const id =
      "pcs_" +
      i +
      "_" +
      createHash("sha256").update(account).digest("hex").slice(0, 12);
    accounts.set(id, { account, baseUrl });
    const ids = new Set(
      [
        s.model,
        ...(studio.creatorModels?.[i] || []),
        ...(s.alternatives || []),
      ].filter(
        (x) =>
          valid(x) &&
          (x === s.model ||
            (/image|flux|seedream|banana/i.test(x) &&
              !/video|audio|speech|motion|music|embedding|image-to-text|to-3d|moderation|vision|upscale/i.test(
                x,
              ))),
      ),
    );
    if (protocol === "qwen") for (const m of bundled.find(p => p.id === "qwen").models) ids.add(m.id);
    const icon = {
      Grok: "grok",
      Gemini: "gemini",
      FLUX: "flux",
      腾讯混元形意: "hunyuan",
      HiAPI: "relay",
      火山Plan: "original-seed",
    }[s.name];
    // Bind the original PCS ID and Keychain account to the exact built-in endpoint.
    // Only one imported seat per route joins the billing picker.
    const ark = protocol === "seed" && bundled.find(p => p.protocol === "seed" &&
      p.baseUrl === baseUrl && !providers.some(existing => existing.arkRoute === p.id));
    if (ark) for (const m of ark.models) ids.add(m.id);
    providers.push({
      id,
      ...(ark ? {arkRoute:ark.id} : {}),
      icon,
      name: s.name,
      protocol,
      baseUrl,
      models: Array.from(ids, model),
      enabled: !!s.enabled,
      creator: !!studio.creatorProviders?.[i],
      creatorModels: studio.creatorModels?.[i]?.filter((x) => ids.has(x)),
      quantity: s.quantity,
      watermark: !!s.watermark,
      slots: studio.slots,
      creatorQuantity: studio.creatorQuantity,
    });
  }
  return { providers, accounts };
}
function load(store) {
  if (process.platform !== "darwin") return false;
  try {
    const read = (f) =>
      JSON.parse(fs.readFileSync(path.join(home, f + ".json"), "utf8"));
    const { providers, accounts } = catalog(
      read("seats"),
      fs.existsSync(path.join(home, "studio-ai.json")) ? read("studio-ai") : {},
    );
    if (!providers.length) return false;
    for (const route of bundled.filter(p => p.protocol === "seed")) {
      if (!providers.some(p => p.arkRoute === route.id)) providers.push(route);
    }
    store.catalog = providers;
    store.pcsAccounts = accounts;
    return true;
  } catch {
    return false;
  }
}
async function credential(store, p, read = false) {
  const a = store.pcsAccounts?.get(p.id);
  if (!a || a.baseUrl !== p.baseUrl) return "";
  const args = [
    "find-generic-password",
    "-s",
    "local.photocraft.studio",
    "-a",
    a.account,
  ];
  if (read) args.push("-w");
  return new Promise((resolve, reject) => {
    execFile("/usr/bin/security", args, { timeout: 45000 }, (e, out) => {
      if (read && e && e.code !== 44) {
        const why = e.killed ? "等待钥匙串授权超时" : "无法读取钥匙串";
        return reject(Error(p.name + " · " + why + "，未发送生成请求。请检查 Mac 上的授权提示后重试。"));
      }
      resolve(e ? "" : read ? out.trim() : "pcs");
    });
  });
}
module.exports = { catalog, load, credential, valid, model };
