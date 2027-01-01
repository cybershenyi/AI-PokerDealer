// Appended to the isolated test runtime, never copied into the application.
(async () => {
  const check = (ok, reason) => {
    if (!ok) throw Error(reason);
  };
  const report = (s) => process.stdout.write(s + "\n");
  const folder = fs.mkdtempSync(config.home + "/native-");
  try {
    const text = "原图-😀";
    check(
      Buffer.from(Buffer.from(text).toString("base64"), "base64").toString() ===
        text,
      "base64",
    );
    const p = new PNG({ width: 4284, height: 4346 });
    p.data.fill(255);
    p.data[0] = 9;
    p.data[1] = 81;
    p.data[2] = 203;
    const encoded = PNG.sync.write(p),
      file = folder + "/原图.png";
    fs.writeFileSync(file, encoded);
    const recovered = PNG.sync.read(fs.readFileSync(file));
    check(
      recovered.width === 4284 &&
        recovered.height === 4346 &&
        recovered.data[0] === 9 &&
        recovered.data[2] === 203,
      "pixels",
    );
    check(encoded[25] === 6, "RGBA PNG");
    check(PNG.sync.write(p, { colorType: 2 })[25] === 2, "RGB PNG");
    const thumb = load("./src/mac/png")(encoded, 512);
    check(thumb.readUInt32BE(20) === 512, "preview");
    report("PASS 18.62MP PNG, Unicode, thumbnail");
    const other = folder + "/copy.png";
    fs.copyFileSync(file, other, 1);
    let code;
    try {
      fs.copyFileSync(file, other, 1);
    } catch (e) {
      code = e.code;
    }
    check(code === "EEXIST", "exclusive copy " + code);
    fs.writeFileSync(file, thumb);
    check(fs.readFileSync(other).equals(encoded), "overwrite");
    const channels = load("./src/main/core/channels");
    for (const provider of channels.providers) {
      if (provider.protocol === "hiapi") continue;
      const t = {
        modelId: provider.models[0].id,
        prompt: "test",
        count: 1,
        baseFile: file,
      };
      const req = channels.request(t, provider, "test");
      check(req.url && req.options.body, "request " + provider.id);
      if (provider.id === "openai")
        check(req.options.body instanceof FormData, "multipart");
    }
    const out = channels.output(
      { snapshot: { sourceFile: file, maskFile: file } },
      thumb,
    );
    check(out.full && out.height === 512, "blend");
    report("PASS offline provider payloads, blending and exclusive copy");
    const controller = new AbortController();
    controller.abort();
    let canceled = false;
    try {
      await fetch("https://example.invalid", { signal: controller.signal });
    } catch (e) {
      canceled = e.message === "操作已取消";
    }
    check(canceled, "cancel");
    const active = new AbortController();
    const pending = fetch("https://api.github.com/", { signal: active.signal });
    active.abort();
    check(
      await pending.then(
        () => false,
        (e) => e.message === "操作已取消",
      ),
      "active cancel",
    );
    report("PASS cancellation");
    const info = await fetch(
      "https://api.github.com/repos/cybershenyi/AI-PokerDealer/releases/latest",
      {
        signal: AbortSignal.timeout(15000),
        headers: { "User-Agent": "AI-Dealer-Release-Test" },
      },
    );
    check(info.ok && (await info.json()).tag_name, "HTTP " + info.status);
    report("PASS URLSession release query");
  } finally {
    fs.rmSync(folder, { recursive: true });
  }
  process.exit(0);
})().catch((e) => {
  process.stdout.write(e.message + " " + e.stack + "\n");
  process.exit(1);
});
