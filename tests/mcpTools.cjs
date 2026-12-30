"use strict";
// Exercise the real store, engine and fixed JSX generator. Nothing leaves the
// temporary workspace; mock every desktop, image decoder and network boundary.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PNG } = require("pngjs");
const { Store } = require("../src/main/core/store");
const { PhotoshopBridge } = require("../src/main/core/bridge");
const { ProviderEngine } = require("../src/main/core/aiProviders");
const { create } = require("../src/main/mcpTools");
const ad = require("../src/main/platform").platform();
const ops = require("../src/main/core/imageOps");
const dir = fs.mkdtempSync(path.resolve("tests/mcp-fixture-"));
const secret = "secret-value-never-echo";
const token = "1234567891234_12_34";
const other = "1234567891234_12_35";
const requests = [],
  dialogs = [],
  submitted = [],
  commands = [],
  views = [];
let decision = () => false,
  writeStatus = "OK",
  captureError = "";

function nativeImage(pic) {
  const { width, height } = pic;
  return {
    isEmpty: () => false,
    getSize: () => ({ width, height }),
    toPNG: () => PNG.sync.write(pic),
    resize: ({ width: w, height: h }) =>
      nativeImage(
        ops.resizeBilinear(
          pic,
          w || Math.round((h * width) / height),
          h || Math.round((w * height) / width),
        ),
      ),
  };
}
// Only replace the tools module's lazy Electron import, so this suite also
// runs with just the production pngjs dependency installed.
const toolModule = require.cache[require.resolve("../src/main/mcpTools")];
const load = toolModule.require.bind(toolModule);
toolModule.require = (name) =>
  name === "electron"
    ? {
        nativeImage: {
          createFromPath: (file) => nativeImage(ops.readPng(file)),
        },
      }
    : load(name);

ad.taskRoot = () => path.join(dir, "bridge");
ad.findPhotoshopVersions = () => [
  { id: dir, name: "Photoshop", version: "test", appPath: dir },
];
ad.triggerPhotoshopJsx = async (_, file) => {
  const cmd = JSON.parse(
    fs.readFileSync(file, "utf8").match(/var __AIFP_CMD = (.*);/)[1],
  );
  commands.push(cmd);
  if (writeStatus === "throw") throw Error(secret);
  fs.writeFileSync(
    file.replace(/\.jsx$/, ".result.json"),
    JSON.stringify({
      status: writeStatus,
      docId: cmd.docId,
      detail: secret,
      commandId: cmd.commandId,
      verified: true,
      groupId: null,
      groupMask: !!cmd.deepMaskFile,
      createdLayers: cmd.layers.map((l, i) => ({
        name: l.name,
        path: l.file,
        id: 201 + i,
        smartObject: true,
        edgeMask: true,
          maxCornerDelta: 0,
        visible: l.visible,
      })),
    }),
  );
  return { ok: true };
};

const store = new Store(dir),
  engine = new ProviderEngine(store),
  bridge = new PhotoshopBridge(store);
store.getApiKey = async () => secret;
const folder = path.join(bridge.root, "jobs", token);
fs.mkdirSync(folder);
const host = {
  token,
  docId: 47,
  docName: "example.psd",
  sourceLayerId: 12,
  bounds: [30, 42, 800, 80],
  width: 1024,
  height: 512,
  hasSelection: true,
  sourceFile: path.join(folder, "source.png"),
  maskFile: path.join(folder, "mask.png"),
  signature: secret,
  historyId: 123,
  signaturePoints: [[30, 42]],
};
const bytes = PNG.sync.write(ops.makePng(800, 80, [60, 120, 90, 255]));
fs.writeFileSync(host.sourceFile, bytes);
ops.writePng(host.maskFile, ops.makePng(800, 80, [200, 200, 200, 255]));
global.fetch = async (url) => {
  requests.push(url);
  return {
    ok: true,
    json: async () => ({ data: [{ b64_json: bytes.toString("base64") }] }),
  };
};
const { tools, call } = create({
  store,
  bridge,
  engine,
  capture: async () => {
    if (captureError) throw Error(captureError);
    store.set("host", structuredClone(host));
    return store.state.host;
  },
  submit: async (specs) => {
    submitted.push(specs);
    return store.submitBatch({ tasks: specs.map((t) => ({ ...t, index: 0 })) })
      .tasks;
  },
  control: async cmd => cmd.moveTo===3 || ["updates","slots","compare","selection","place_confirm"].includes(cmd.op) || cmd.style === "art" || cmd.value === "zh-Hant",
  approve: async (title, detail) => {
    dialogs.push({ title, detail });
    return decision();
  },
  show: (view) => {
    views.push(view);
    return { secret };
  },
});
const model = { providerId: "openai", modelId: "gpt-image-1" };
const edit = {
  operation: "edit",
  token,
  prompt: "移除桌面的书本",
  models: [
    model,
    { providerId: "gemini", modelId: "gemini-2.5-flash-image", count: 2 },
  ],
};
const duplicate = "photoshop_duplicate_selection";
async function invoke(name, args = {}, expected = true) {
  const response = await call(name, args);
  const text = response.content[0].text;
  assert(
    !text.includes(dir) && !text.includes(secret) && !text.includes("https://"),
    "exposed sensitive application data",
  );
  const obj = JSON.parse(text);
  assert.equal(!!response.isError, !expected, name + " " + text);
  assert.equal(obj.ok, expected);
  if (response.content[1]) {
    const image = response.content[1];
    assert.equal(image.type, "image");
    assert.equal(image.mimeType, "image/png");
    obj.image = PNG.sync.read(Buffer.from(image.data, "base64"));
  }
  return obj;
}
const reject = (name, args) => invoke(name, args, false);
async function test() {
  assert.equal(new Set(tools.map((t) => t.name)).size, 13);
  assert((await invoke("set_card",{seat:1,style:"art"})).ok);
  assert((await invoke("set_interface",{op:"language",value:"zh-Hant"})).ok);
  assert((await invoke("set_card",{seat:1,moveTo:3,style:"seed"})).ok);
  for(const [op,value] of Object.entries({updates:"notes",slots:"8",compare:"wipe",selection:"next",place_confirm:"off"}))
    assert((await invoke("set_interface",{op,value})).ok);
  assert.equal((await reject("set_interface",{op:"slots",value:"7"})).status,"INVALID_ARGUMENTS");
  assert.equal((await reject("set_card",{seat:9,face:"front"})).status,"INVALID_ARGUMENTS");
  assert.equal((await reject("set_interface",{op:"language",value:"fr"})).status,"INVALID_ARGUMENTS");
  assert(tools.every((t) => t.inputSchema.additionalProperties === false));
  assert.equal((await invoke("get_status")).host, null);
  assert(
    (await invoke("list_models")).providers.some(
      (p) => p.id === model.providerId,
    ),
  );
  await invoke("show_window", { view: "dealer" });
  await reject("show_window", { view: "javascript:bad" });
  assert.deepEqual(views, ["dealer"]);
  await reject("eval", {});
  await reject("get_status", JSON.parse('{"__proto__":{}}'));
  await reject("photoshop_capture", { path: dir });
  assert.equal(dialogs.length, 0);
  assert.equal((await reject("photoshop_capture")).status, "DECLINED");
  decision = () => true;
  captureError = "请先在 Photoshop 打开文档";
  assert.equal((await reject("photoshop_capture")).message, captureError);
  captureError = secret;
  await reject("photoshop_capture");
  captureError = "";
  assert.equal((await invoke("photoshop_capture")).host.token, token);
  await reject("photoshop_capture");
  await reject("photoshop_preview", { token: other });
  await reject("photoshop_preview", { token, sourceFile: host.sourceFile });
  await reject("candidate_preview", { galleryId: host.sourceFile });
  const preview = await invoke("photoshop_preview", { token });
  assert.equal(preview.image.width, 640);
  assert.equal(preview.image.height, 64);
  assert.equal(preview.image.data[0], 60);
  assert.equal(
    (await invoke("photoshop_preview", { token, kind: "mask" })).image.data[0],
    200,
  );
  const backup = host.sourceFile + ".bak";
  fs.renameSync(host.sourceFile, backup);
  fs.symlinkSync(backup, host.sourceFile);
  await reject("photoshop_preview", { token });
  await reject(duplicate, { token });
  fs.unlinkSync(host.sourceFile);
  fs.renameSync(backup, host.sourceFile);
  console.log(
    "PASS schema, metadata, window, capture, token-bound previews and symlink rejection",
  );

  store.state.host.hasSelection = false;
  await reject(duplicate, { token });
  store.state.host.hasSelection = true;
  for (const file of ["mask_ps.png", "deep_ps.png"]) {
    const maskOut = path.join(folder, file);
    fs.symlinkSync(host.sourceFile, maskOut);
    await reject(duplicate, { token });
    fs.unlinkSync(maskOut);
  }
  assert.equal(dialogs.filter(d => d.title.includes("复制")).length, 0);
  decision = () => false;
  assert.equal((await reject(duplicate, { token })).status, "DECLINED");
  decision = () => {
    store.state.host.token = other;
    return true;
  };
  await reject(duplicate, { token });
  store.state.host.token = token;
  assert.equal(commands.length, 0);
  let resolve;
  decision = () => new Promise((done) => (resolve = done));
  delete store.state.settings.fusion;
  const first = invoke(duplicate, { token });
  assert.match(dialogs.at(-1).detail, /边缘融合 100%/);
  assert.equal((await reject(duplicate, { token })).status, "BUSY");
  await reject("photoshop_capture");
  await invoke("get_status");
  resolve(true);
  assert.equal((await first).createdLayers.length, 1);
  assert.equal(commands.length, 1);
  assert.equal(commands[0].layers[0].file, host.sourceFile);
  assert.equal(commands[0].maskFile, path.join(folder, "mask_ps.png"));
  assert.equal(commands[0].deepMaskFile, undefined);
  assert.deepEqual(commands[0].fusion, { edge: 100, deep: 0 });
  assert.deepEqual(commands[0].crop, { x: 30, y: 42, w: 800, h: 80 });
  assert.equal(commands[0].historyId, host.historyId);
  assert.equal(commands[0].signature, host.signature);
  assert.equal(
    store.state.tasks.length + store.state.gallery.length + requests.length,
    0,
  );
  decision = () => true;
  writeStatus = "SOURCE_CHANGED";
  assert.equal((await reject(duplicate, { token })).status, "SOURCE_CHANGED");
  writeStatus = "throw";
  await reject(duplicate, { token });
  assert.equal(bridge.writing, false);
  writeStatus = "OK";
  console.log(
    "PASS selection duplication, native confirmation, busy guard, history checks and failure cleanup",
  );

  const before = dialogs.length;
  for (const invalid of [
    { token: other },
    { operation: "create" },
    { size: "1536x1024" },
    { prompt: " " },
    { refs: [] },
    { models: [model, model] },
    { models: [] },
    { models: [{ ...model, count: 5 }] },
    { models: [{ ...model, count: 1.25 }] },
    { models: [{ ...model, baseUrl: "https://invalid.example" }] },
    { models: [{ ...model, modelId: "unknown" }] },
  ])
    await reject("submit_jobs", { ...edit, ...invalid });
  assert.equal(dialogs.length, before);
  decision = () => false;
  await reject("submit_jobs", edit);
  decision = () => {
    store.state.host.docId++;
    return true;
  };
  await reject("submit_jobs", edit);
  store.state.host.docId = host.docId;
  store.catalog = structuredClone(
    require("../src/main/core/channels").providers,
  );
  decision = () => {
    store.catalog[0].baseUrl = "https://changed.invalid";
    return true;
  };
  await reject("submit_jobs", edit);
  delete store.catalog;
  assert.equal(submitted.length, 0);
  decision = () => true;
  const { tasks, batchId } = await invoke("submit_jobs", edit);
  assert.equal(tasks.length, 2);
  assert.equal(submitted[0][1].seat, 1);
  assert(
    submitted[0].every(
      (s) =>
        s.maskRequired && s.snapshot.token === token && s.refs.length === 0,
    ),
  );
  assert.match(dialogs.at(-1).detail, /共 3 张/);
  assert.match(dialogs.at(-1).detail, /api\.openai\.com/);
  assert.equal((await invoke("get_status")).running, 2);
  assert.equal(
    (await invoke("cancel_job", { taskId: tasks[1].id })).task.status,
    "stopped",
  );
  await reject("cancel_job", { taskId: tasks[1].id });
  const [image] = await engine.dispatch(store.getTask(tasks[0].id));
  assert.equal(requests.length, 1);
  store.getTask(tasks[0].id).error = secret;
  const list = await invoke("list_jobs", { batchId });
  assert.equal(list.tasks.length, 2);
  assert.deepEqual(list.tasks[1].resultIds, [image.id]);
  assert(!JSON.stringify(list).includes(edit.prompt));
  assert.equal(
    (await invoke("candidate_preview", { galleryId: image.id })).image.width,
    640,
  );
  const created = await invoke("submit_jobs", {
    operation: "create",
    prompt: "一座小屋",
    models: [model],
    size: "1536x1024",
  });
  assert.equal(submitted[1][0].snapshot, null);
  assert.equal(submitted[1][0].size, "1536x1024");
  assert.equal(
    (await invoke("list_jobs", { taskId: created.tasks[0].id })).tasks.length,
    1,
  );
  console.log(
    "PASS approval, input limits, model capabilities, edit and create, list, stop, candidate preview",
  );

  const ids = { galleryIds: [image.id] };
  const write = "photoshop_writeback";
  await reject(write, { galleryIds: [image.id, image.id] });
  await reject(write, { galleryIds: [] });
  const full = image.writebackFile;
  image.writebackFile = host.sourceFile;
  await reject(write, ids);
  image.writebackFile = full;
  decision = () => false;
  await reject(write, ids);
  decision = () => {
    image.deleted = true;
    return true;
  };
  await reject(write, ids);
  await reject("candidate_preview", { galleryId: image.id });
  image.deleted = false;
  store.state.settings.fusion = { edge: 67, deep: 34 };
  decision = () => {
    store.state.settings.fusion.edge = 1; // Mutating the setting cannot change confirmed values.
    return true;
  };
  const result = await invoke(write, ids);
  assert.match(dialogs.at(-1).detail, /边缘融合 67%/);
  assert.deepEqual(result.fusion, { edge: 67, deep: 34 });
  assert.deepEqual(commands.at(-1).fusion, result.fusion);
  assert.equal(commands.at(-1).deepMaskFile, undefined);
  assert.equal(result.docId, host.docId);
  assert.equal(commands.at(-1).layers[0].file, full);
  assert.equal(store.getTask(tasks[0].id).writeback.length, 1);
  store.state.host.token = other;
  await reject(write, ids);
  assert.equal(commands.length, 4);
  console.log(
    "PASS verified candidate provenance, stale capture and deletion guards, masked writeback",
  );

  store.state.host.token = token;
  decision = () => true;
  const approvals = dialogs.length;
  for (const fusion of [
    null,
    {},
    { deep: 3 },
    { edge: -1, deep: 0 },
    { edge: 0, deep: 101 },
    { edge: 2.5, deep: 0 },
    { edge: "0", deep: 0 },
    { edge: 0, deep: 0, file: dir },
  ]) {
    assert.equal(
      (await reject(duplicate, { token, fusion })).status,
      "INVALID_ARGUMENTS",
    );
    assert.equal(
      (await reject(write, { ...ids, fusion })).status,
      "INVALID_ARGUMENTS",
    );
  }
  assert.equal(dialogs.length, approvals);
  const off = { edge: 0, deep: 0 };
  await invoke(duplicate, { token, fusion: off });
  assert.deepEqual(commands.at(-1).fusion, off);
  assert.match(dialogs.at(-1).detail, /边缘融合 0%/);
  const deep = { edge: 0, deep: 100 };
  await invoke(write, { ...ids, fusion: deep });
  assert.deepEqual(commands.at(-1).fusion, deep);
  assert.match(dialogs.at(-1).detail, /边缘融合 0%/);
  assert.deepEqual(store.state.settings.fusion, { edge: 1, deep: 34 });
  for (const h of [store.state.host, store.getTask(image.taskId).snapshot]) {
    Object.assign(h, {
      hasSelection: false,
      width: 800,
      height: 80,
      bounds: [0, 0, 800, 80],
    });
  }
  const whole = await invoke(write, { ...ids, fusion: deep });
  assert.deepEqual(whole.fusion, off);
  assert.deepEqual(commands.at(-1).fusion, off);
  assert.equal(commands.at(-1).deepMaskFile, undefined);
  assert.match(
    dialogs.at(-1).detail,
    /边缘融合 0%（无选区，已关闭融合）/,
  );
  console.log(
    "PASS fusion defaults, validation, confirmed values, overrides, zeroes and selection-free writeback",
  );
}
test()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(dir, { recursive: true, force: true }));
