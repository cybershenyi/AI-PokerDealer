const { providers, request, unpack } = require("../src/main/core/channels");
const ops = require("../src/main/core/imageOps");
const { catalog } = require("../src/main/core/pcs");
const { Store } = require("../src/main/core/store");
const { ProviderEngine } = require("../src/main/core/aiProviders");
const fs = require("fs"),
  path = require("path"),
  assert = require("node:assert/strict"),
  { PNG } = require("pngjs");
const dir = fs.mkdtempSync(path.resolve("build/proto-")),
  store = new Store(dir);
const file = path.join(dir, "sample.png"),
  png = new PNG({ width: 8, height: 8 });
png.data.fill(255);
png.data[0] = 0;
const buf = PNG.sync.write(png),
  encoded = buf.toString("base64");
fs.writeFileSync(file, buf);
function sample(width, height, alpha = 255) {
  const pic = new PNG({ width, height });
  pic.data.fill(255);
  pic.data[0] = 33;
  pic.data[pic.data.length - 1] = alpha;
  const name = path.join(dir, `${width}-${height}-${alpha}.png`);
  fs.writeFileSync(name, PNG.sync.write(pic));
  return name;
}
function readInput(uri) {
  return PNG.sync.read(Buffer.from(uri.split(",")[1], "base64"));
}
async function checkContinuation() {
  const provider = (id) => providers.find((p) => p.id === id);
  const baseFile = sample(1280, 720);
  const alphaFile = sample(85, 125, 128);
  const snapshot = { sourceFile: file, maskFile: file, hasSelection: true };
  const refs = [{ file }, { file: alphaFile }];
  function edit(id, changes = {}) {
    const p = provider(id);
    return request(
      {
        modelId: p.models[0].id,
        operation: "edit",
        prompt: "only change the cup",
        baseFile,
        ...changes,
      },
      p,
      "test-key",
    );
  }
  const json = (id, changes) => JSON.parse(edit(id, changes).options.body);
  const single = edit("openai");
  assert(single.url.endsWith("/images/edits"));
  assert.equal(single.options.body.get("size"), "auto");
  assert.equal(single.options.body.getAll("image").length, 1);
  assert(!single.options.body.has("mask"));
  const full = new PNG({width:8,height:8});
  full.data.fill(255);
  const fullPath = path.join(dir,"all-white.png");
  fs.writeFileSync(fullPath, PNG.sync.write(full));
  const rect = edit("openai", {snapshot:{...snapshot,maskFile:fullPath},baseFile:null}).options.body;
  assert(!rect.has("mask"));
  assert.deepEqual(PNG.sync.read(Buffer.from(await rect.get("image").arrayBuffer())).data,png.data);
  const masked = edit("openai", { snapshot, baseFile: sample(8, 8), refs })
    .options.body;
  const inputs = masked.getAll("image[]");
  assert.equal(inputs.length, 3);
  const decodeBlob = async (b) =>
    PNG.sync.read(Buffer.from(await b.arrayBuffer()));
  assert.equal((await decodeBlob(inputs[0])).data[0], 33);
  assert.equal((await decodeBlob(inputs[1])).data[0], 0);
  assert.equal((await decodeBlob(inputs[2])).data.at(-1), 128);
  assert.equal((await decodeBlob(masked.get("mask"))).data[3], 255);
  assert.throws(
    () => edit("openai", { baseFile: "relative.png", snapshot }),
    /路径/,
  );
  assert.throws(
    () => edit("openai", { baseFile: path.join(dir, "missing.png"), snapshot }),
    /ENOENT/,
  );

  const seed = json("doubao", { refs });
  assert.equal(seed.size, "1280x720");
  assert.equal(seed.background, "opaque");
  assert.equal(seed.image.length, 3);
  assert.equal(readInput(seed.image[0]).colorType, 2);
  assert.equal(readInput(seed.image[1]).data[0], 0);
  assert.equal(readInput(seed.image[2]).data.at(-1), 128);
  const alpha = json("plan", { baseFile: alphaFile });
  assert.equal(alpha.background, "transparent");
  assert.equal(readInput(alpha.image).data.at(-1), 128);
  for (const [w, h] of [
    [506, 849],
    [1024, 64],
    [43, 31],
    [4096, 2048],
  ]) {
    const [x, y] = json("plan", { baseFile: sample(w, h) })
      .size.split("x")
      .map(Number);
    assert(x * y >= 921600 && x * y <= 8294400 && x <= 16 * y && y <= 16 * x);
    assert(Math.abs((x * h) / (y * w) - 1) < 0.001);
  }
  assert.throws(() => edit("plan", { baseFile: sample(257, 16) }), /长宽比/);
  const old = json("plan", { modelId: "doubao-seedream-5.0-flash" });
  assert.equal(old.size, "2K");
  assert(!("background" in old));
  const create = json("plan", { baseFile: null, operation: "create" });
  assert(!("background" in create || "image" in create));

  const modelId = "qwen-image-3.5";
  const qwen = provider("qwen");
  const ids = (p) => p.models.map((m) => m.id);
  assert.deepEqual(ids(qwen), ["qwen-image-2.1-turbo", modelId, "qwen-image-2.0-pro", "qwen-image-2.0"]);
  for (const alternatives of [[], [modelId]]) {
    const seat = {
      name: "千问",
      protocol: 2,
      model: "qwen-image-2.1-pro",
      base: qwen.baseUrl,
      alternatives,
    };
    assert.deepEqual(ids(catalog([seat]).providers[0]), [...new Set([seat.model,...alternatives,...ids(qwen)])]);
  }
  const q = json("qwen", { modelId });
  assert.equal(q.parameters.consistent_edit, true);
  assert.equal(q.parameters.size, "1280*720");
  assert(!("size" in json("qwen").parameters));
  assert.equal(readInput(q.input.messages[0].content[0].image).colorType, 2);
  const multi = json("qwen", { modelId, refs });
  assert.deepEqual(
    multi.input.messages[0].content
      .filter((c) => c.image)
      .map((c) => readInput(c.image).width),
    [1280, 8, 85],
  );
  const rgba = json("qwen", { modelId, baseFile: alphaFile });
  assert.equal(rgba.parameters.force_rgba, true);
  assert.equal(
    readInput(rgba.input.messages[0].content[0].image).data.at(-1),
    128,
  );
  for (const b of [
    multi,
    rgba,
    json("qwen"),
    json("qwen", { modelId, baseFile: null, operation: "create" }),
  ])
    assert(!("consistent_edit" in b.parameters));
  for (const [p, model] of [
    ["qwen", modelId],
    ["plan", provider("plan").models[0].id],
  ])
    assert.throws(
      () => edit(p, { modelId: model, refs: Array(10).fill({ file }) }),
      /10 张/,
    );
  console.log(
    "PASS continuation base precedence, mask, RGB/alpha, Seedream size and Qwen 3.5",
  );
}
function checkCompatibleQwen() {
  const p = {
    protocol: "openai",
    baseUrl: "https://example.invalid/compatible-mode/v1/",
    watermark: true,
  };
  const modelId = "qwen-image-3.5",
    prompt = "Edit only the cup";
  const call = (changes = {}) => {
    const { url, options } = request(
      { modelId, prompt, ...changes },
      p,
      "test-key",
    );
    assert.equal(url, p.baseUrl + "images/generations");
    assert.equal(options.method, "POST");
    assert.deepEqual(options.headers, {
      Authorization: "Bearer test-key",
      "Content-Type": "application/json",
    });
    const b = JSON.parse(options.body);
    assert(
      !("mask" in b || "input" in b || "parameters" in b || "stream" in b),
    );
    assert(!(b.consistent_edit && b.force_rgba));
    return b;
  };
  const snapshot = {
    sourceFile: file,
    maskFile: path.join(dir, "missing-mask.png"),
    hasSelection: true,
  };
  const baseFile = sample(72, 48);
  const rgb = call({ baseFile, snapshot });
  assert.equal(rgb.model, modelId);
  assert.equal(rgb.prompt, prompt);
  assert.equal(rgb.size, "648x432");
  assert.equal(rgb.n, 1);
  assert.equal(rgb.watermark, true);
  assert.equal(rgb.consistent_edit, true);
  assert.match(rgb.image, /^data:image\/png;base64,/);
  assert.equal(readInput(rgb.image).width, 72);
  assert.equal(readInput(rgb.image).colorType, 2);
  assert.equal(call({ baseFile, force_rgba: true }).force_rgba, true);
  const alphaFile = sample(24, 18, 128);
  const alpha = call({ baseFile: alphaFile });
  assert.equal(alpha.force_rgba, true);
  assert.equal(readInput(alpha.image).data.at(-1), 128);
  const multi = call({
    baseFile,
    snapshot,
    refs: [{ file }, { file: alphaFile }],
    count: 6,
  });
  assert.equal(multi.n, 6);
  assert.notEqual(multi.response_format, "b64_json");
  assert.deepEqual(
    multi.image.map((s) => readInput(s).width),
    [72, 8, 24],
  );
  assert(!("consistent_edit" in multi));
  for (const size of ["auto", "512x512", "4096x1024", "256x2048"]) {
    const b = call({ size });
    assert.equal(b.size, size);
    assert(!("image" in b || "consistent_edit" in b || "force_rgba" in b));
  }
  assert.equal(call({ size: "1024*1536" }).size, "1024x1536");
  for (const size of ["1K", "512x511", "2049x2048", "2049x256"])
    assert.throws(() => call({ size }), /输出/);
  for (const count of ["1", 0, 1.5, 7])
    assert.throws(() => call({ count }), /整数/);
  assert.throws(() => call({ prompt: " " }), /提示词/);
  assert.throws(
    () => call({ baseFile, refs: Array(10).fill({ file }) }),
    /10 张/,
  );
  assert.throws(() => call({ baseFile: sample(101, 10) }), /10:1/);
  console.log(
    "PASS Qwen 3.5 OpenAI-compatible JSON, masks excluded, RGB/RGBA and size limits",
  );
}
function checkQwenSizes() {
  const modelId = "qwen-image-3.5";
  const tiny = sample(17, 136),
    large = sample(3107, 1461);
  const alphaFile = sample(54, 32, 128);
  for (const protocol of ["openai", "qwen"]) {
    const native = protocol === "qwen";
    const provider = { protocol, baseUrl: "https://example.invalid" };
    const call = (changes) => {
      const { options } = request(
        { modelId, prompt: "edit", ...changes },
        provider,
        "test",
      );
      const body = JSON.parse(options.body);
      const params = native ? body.parameters : body;
      assert(!(params.consistent_edit && params.force_rgba));
      return params;
    };
    const sep = native ? "*" : "x";
    for (const [baseFile, w, h] of [
      [tiny, 17, 136],
      [large, 3107, 1461],
    ]) {
      const { size } = call({ baseFile });
      const [width, height] = size.split(sep).map(Number);
      assert(width * height >= 512 ** 2 && width * height <= 2048 ** 2);
      assert(width <= 8 * height && height <= 8 * width);
      assert(Math.abs((width * h) / (height * w) - 1) < 0.001);
    }
    assert.equal(call({ size: "1024x1536" }).size, "1024" + sep + "1536");
    assert.equal(call({ size: "auto" }).size, native ? undefined : "auto");
    assert.equal(call({ baseFile: tiny, force_rgba: true }).force_rgba, true);
    assert.equal(call({ baseFile: alphaFile }).force_rgba, true);
    assert.equal(call({ refs: [{ file }] }).consistent_edit, undefined);
    assert.equal(
      call({ baseFile: tiny, refs: [{ file: sample(9, 1) }] }).consistent_edit,
      undefined,
    );
    assert.throws(() => call({ size: "4096x4096" }), /输出/);
    assert.throws(() => call({ count: "1" }), /整数/);
    assert.throws(() => call({ baseFile: sample(9, 1) }), /8:1/);
    assert.throws(() => call({ refs: [{ file: sample(1, 11) }] }), /10:1/);
    assert.throws(() => call({ refs: [{ file: sample(8001, 1) }] }), /8000/);
  }
  console.log(
    "PASS both Qwen protocols: aspect-preserving edit size, input limits and alpha modes",
  );
}
function checkAlphaResize() {
  // RGB hidden under zero alpha must not bleed into a visible edge.
  const edge = ops.makePng(2, 1, [0, 0, 255, 0]);
  ops.setPixel(edge, 0, 0, [255, 0, 0, 255]);
  const enlarged = ops.resizeBilinear(edge, 3, 1);
  assert.deepEqual(ops.getPixel(enlarged, 0, 0), [255, 0, 0, 255]);
  assert.deepEqual(ops.getPixel(enlarged, 1, 0), [255, 0, 0, 128]);
  assert.deepEqual(ops.getPixel(enlarged, 2, 0), [0, 0, 0, 0]);
  const mixed = ops.makePng(2, 2, [0, 255, 0, 0]);
  ops.setPixel(mixed, 0, 0, [255, 0, 0, 192]);
  ops.setPixel(mixed, 1, 1, [0, 0, 255, 64]);
  assert.deepEqual(
    ops.getPixel(ops.resizeBilinear(mixed, 1, 1), 0, 0),
    [191, 0, 64, 64],
  );
  ops.setPixel(edge, 1, 0, [0, 0, 255, 255]);
  assert.deepEqual(
    ops.getPixel(ops.resizeBilinear(edge, 1, 1), 0, 0),
    [128, 0, 128, 255],
  );
  console.log(
    "PASS premultiplied alpha edges, partial transparency and opaque resize",
  );
}
async function main() {
  await checkContinuation();
  checkCompatibleQwen();
  checkQwenSizes();
  checkAlphaResize();
  store.getApiKey = async () => "test-key";
  for (const p of providers) {
    const spec = {
      providerId: p.id,
      modelId: p.models[0].id,
      prompt: "demo",
      size: "1024x1024",
      count: 1,
      seat: 0,
      index: 0,
      operation: "create",
    };
    const req = request(
      {
        ...spec,
        snapshot: { sourceFile: file, maskFile: file, hasSelection: true },
        refs: [{ file }],
      },
      p,
      "test-key",
    );
    if (p.protocol === "hiapi") {
      assert.equal(req.imgs.length, 2);
      global.fetch = async (url) => ({
        ok: true,
        json: async () =>
          url.endsWith("/uploads")
            ? { url: "https://example.org/input" }
            : url.endsWith("/tasks")
              ? { data: { taskId: "abc" } }
              : {
                  data: {
                    status: "success",
                    output: [{ url: "https://example.org/out" }],
                  },
                },
      });
      const d = await require("../src/main/core/channels").hiapi(
        req,
        AbortSignal.timeout(5000),
        (id) => assert.equal(id, "abc"),
      );
      assert.equal(d.data.length, 1);
      console.log("PASS HiAPI");
      continue;
    }
    const { options } = req;
    if (p.protocol === "openai") {
      assert.equal(options.body.getAll("image[]").length, 2);
      const mask = PNG.sync.read(
        Buffer.from(await options.body.get("mask").arrayBuffer()),
      );
      assert.equal(mask.data[3], 255);
      assert.equal(mask.data[7], 0);
    } else if (p.protocol === "seed") {
      const { image } = JSON.parse(options.body);
      assert.equal(image.length, 2);
      for (const uri of image) assert.deepEqual(readInput(uri).data, png.data);
    } else assert.equal(options.body.split(encoded).length, 3);
    const data = {
      gemini: {
        candidates: [
          { content: { parts: [{ inlineData: { data: encoded } }] } },
        ],
      },
      qwen: {
        output: {
          choices: [
            {
              message: {
                content: [{ image: "https://example.invalid/image.png" }],
              },
            },
          ],
        },
      },
    }[p.protocol] || { id: "test", data: [{ b64_json: encoded }] };
    global.fetch = async (url, opts) =>
      opts.method === "POST"
        ? { ok: true, json: async () => data }
        : { ok: true, arrayBuffer: async () => buf };
    const [t] = store.submitBatch({ tasks: [spec] }).tasks;
    const [result] = await new ProviderEngine(store).dispatch(t);
    assert.equal(result.width, 8);
    assert.equal(t.status, "done");
    console.log(
      "PASS",
      p.name,
      "synthetic edit + reference payload, mocked create + response",
    );
  }
  const e = new ProviderEngine(store);
  let current = 0,
    peak = 0;
  global.fetch = async () => {
    current++;
    peak = Math.max(current, peak);
    await new Promise((r) => setTimeout(r, 35));
    current--;
    return { ok: true, json: async () => ({ data: [{ b64_json: encoded }] }) };
  };
  const { tasks } = store.submitBatch({
    tasks: Array.from({ length: 8 }, (_, seat) => ({
      providerId: "openai",
      modelId: "gpt-image-1",
      operation: "create",
      seat,
      index: 0,
      prompt: "demo",
    })),
  });
  e.enqueue(tasks);
  assert.equal(e.controllers.size, 8);
  await new Promise(r => setImmediate(r));
  e.stop(tasks[0].id);
  e.stop(tasks[6].id);
  for (
    let i = 0;
    i < 100 &&
    tasks.some((t) =>
      ["queued", "generating", "downloading"].includes(t.status),
    );
    i++
  )
    await new Promise((r) => setTimeout(r, 20));
  assert.equal(peak, 8);
  assert.equal(tasks.filter((t) => t.status === "done").length, 6);
  assert.equal(tasks.filter((t) => t.status === "stopped").length, 2);
  tasks[0].status = "generating";
  store.save();
  assert.equal(new Store(dir).getTask(tasks[0].id).status, "statusUnknown");
  console.log(
    "PASS peak",
    peak,
    "cancel active jobs, no resubmit after restart",
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
