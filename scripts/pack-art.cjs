"use strict";

const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const art = path.resolve(__dirname, "../src/renderer/art");
const output = path.resolve(__dirname, "../build/slim-art");
fs.mkdirSync(output, { recursive: true });
const profile = fs.mkdtempSync(path.join(output, ".chromium-"));
app.setPath("userData", profile);
app.setPath("sessionData", profile);
app.commandLine.appendSwitch("disable-background-networking");
app.disableHardwareAcceleration();
if (process.platform === "darwin") {
  app.setActivationPolicy("prohibited");
  app.dock.hide();
}
app.on("quit", () => fs.rmSync(profile, { recursive: true, force: true }));

// Runs in the isolated renderer. Both the source and the result are local data URLs.
async function resize(url) {
  function decode(data) {
    const bytes = Uint8Array.from(atob(data.split(",")[1]), (ch) =>
      ch.charCodeAt(0),
    );
    return createImageBitmap(new Blob([bytes], { type: "image/webp" }));
  }
  const source = await decode(url);
  const scale = Math.min(1, 768 / Math.max(source.width, source.height));
  const canvas = document.createElement("canvas");
  const w = (canvas.width = Math.max(1, Math.round(source.width * scale)));
  const h = (canvas.height = Math.max(1, Math.round(source.height * scale)));
  const ctx = canvas.getContext("2d", {
    alpha: true,
    willReadFrequently: true,
  });
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, w, h);
  source.close();
  const encoded = canvas.toDataURL("image/webp", 0.86);
  if (!encoded.startsWith("data:image/webp;base64,"))
    throw Error("WebP 编码失败");
  const result = await decode(encoded);
  if (result.width !== w || result.height !== h) throw Error("压缩后尺寸不符");
  const before = ctx.getImageData(0, 0, w, h).data;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(result, 0, 0);
  result.close();
  const after = ctx.getImageData(0, 0, w, h).data;
  for (let i = 3; i < before.length; i += 4) {
    if (before[i] !== after[i]) throw Error("透明通道发生变化");
  }
  return { w, h, base64: encoded.split(",")[1] };
}

async function pack() {
  const view = new BrowserWindow({
    show: false,
    webPreferences: {
      offscreen: true,
      sandbox: true,
      partition: "pack-art",
      backgroundThrottling: false,
    },
  });
  const { webContents } = view;
  webContents.session.webRequest.onBeforeRequest(
    { urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] },
    (_, callback) => callback({ cancel: true }),
  );
  await webContents.loadURL(
    "data:text/html;charset=utf-8,%3C!doctype%20html%3E",
  );
  console.log("离线画布已就绪");
  const files = fs
    .readdirSync(art)
    .filter(
      (name) =>
        name.endsWith("-junior.webp") ||
        (name.startsWith("front-") && name.endsWith(".webp")),
    )
    .sort();
  if (!files.length) throw Error("未找到角色素材");
  let original = 0,
    packed = 0;
  for (const name of files) {
    const input = fs.readFileSync(path.join(art, name));
    const url = "data:image/webp;base64," + input.toString("base64");
    const { w, h, base64 } = await webContents.executeJavaScript(
      `(${resize.toString()})(${JSON.stringify(url)})`,
    );
    const bytes = Buffer.from(base64, "base64");
    const chosen = bytes.length <= input.length ? bytes : input;
    fs.writeFileSync(path.join(output, name), chosen);
    original += input.length;
    packed += chosen.length;
    console.log(
      name,
      chosen === input ? "原图" : `${w}×${h}`,
      input.length,
      "→",
      chosen.length,
    );
  }
  console.log(
    `${files.length} 张合计 ${original} → ${packed} 字节，减少 ${((1 - packed / original) * 100).toFixed(1)}%`,
  );
  view.destroy();
}

const timeout = setTimeout(() => {
  console.error("压缩角色素材超时");
  app.exit(1);
}, 60000);
app
  .whenReady()
  .then(pack)
  .then(() => {
    clearTimeout(timeout);
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
