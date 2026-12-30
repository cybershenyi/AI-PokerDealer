const fs = require("fs"),
  path = require("path"),
  assert = require("node:assert/strict");
const load = require("module").createRequire(path.resolve("package.json"));
const { PNG } = load("pngjs");
const root = fs.mkdtempSync(path.resolve("tests/fixture-"));
const { Store } = load("./src/main/core/store"),
  { ProviderEngine } = load("./src/main/core/aiProviders"),
  { PhotoshopBridge } = load("./src/main/core/bridge");
const store = new Store(root);
const platform = load("./src/main/platform").platform();
platform.taskRoot = () => root;
platform.findPhotoshopVersions = () => [{ id: "test" }];
const sent = [];
platform.triggerPhotoshopJsx = async (_, file) => {
  sent.push(
    JSON.parse(
      fs.readFileSync(file, "utf8").match(/var __AIFP_CMD = (.*);/)[1],
    ),
  );
  return { ok: false, stderr: "intercepted" };
};
const engine = new ProviderEngine(store),
  bridge = new PhotoshopBridge(store);
const img = new PNG({ width: 12, height: 12 });
img.data.fill(255);
const buf = PNG.sync.write(img),
  file = path.join(root, "test.png");
fs.writeFileSync(file, buf);
const a = {
  docId: 11,
  bounds: [1, 1, 12, 12],
  width: 80,
  height: 80,
  sourceFile: file,
  maskFile: file,
  sourceLayerId: 1,
  signature: "test",
  signaturePoints: [],
  token: "1111111111111_1_1",
};
const spec = {
  seat: 0,
  index: 0,
  operation: "edit",
  snapshot: a,
  providerId: "openai",
  modelId: "gpt-image-1",
  originWindow: "dealer",
  count: 1,
};
async function main() {
  store.getApiKey = async () => "test";
  global.fetch = async (_, o) => ({
    ok: true,
    json: async () => ({
      data: Array.from({ length: Number(o.body.get("n")) }, () => ({
        b64_json: buf.toString("base64"),
      })),
    }),
  });
  store.set("host", a);
  const { tasks } = store.submitBatch({
    tasks: [spec, { ...spec, seat: 1, count: 3 }],
  });
  await Promise.all(tasks.map((t) => engine.dispatch(t)));
  assert.ok(tasks.every((t) => t.id && t.status === "done"));
  assert.notEqual(tasks[0].id, tasks[1].id);
  assert.deepEqual(
    tasks.map((t) => t.resultIds.length),
    [1, 3],
  );
  engine.stopBatch(tasks[0].batchId);
  assert.ok(tasks.every((t) => t.status === "done"));
  const ids = store.state.gallery.map((g) => g.id);
  await bridge.writeback(ids, "test");
  assert.equal(sent[0].docId, 11);
  assert.ok(sent[0].layers.every((l) => l.file.endsWith("_full.png")));
  console.log(
    "PASS independent IDs, 1+3 results, stop after completion, captured writeback",
  );
  const block = async (ids) =>
    assert.equal((await bridge.writeback(ids, "blocked")).status, "BLOCKED");
  await block([]);
  await block([ids[0], ids[0]]);
  store.set("host", { ...a, token: "2222222222222_1_1" });
  await block(ids);
  store.set("host", { ...a, docId: 22 });
  await block(ids);
  store.set("host", a);
  const g = store.getGallery(ids[0]);
  g.width = 19;
  await block(ids);
  g.width = 12;
  await block([...ids, "missing"]);
  assert.equal(sent.length, 1);
  console.log(
    "PASS empty, duplicate, recapture, different document, size mismatch, partial batch",
  );

  store.getApiKey = async () => "dummy";
  let requests = 0;
  global.fetch = async () => {
    requests++;
    return {
      ok: true,
      json: async () => ({
        id: "fixture",
        data: requests <= 2 ? [{ b64_json: buf.toString("base64") }] : [],
      }),
    };
  };
  const create = (refs) =>
    store.submitBatch({
      tasks: [{ ...spec, operation: "create", snapshot: null, refs }],
    }).tasks[0];
  const ref = create([{ file }]);
  await engine.dispatch(ref);
  assert.equal(requests, 1);
  assert.equal(ref.status, "done");
  const t = create([]);
  const entries = await engine.dispatch(t);
  assert.equal(entries.length, 1);
  assert.equal(t.status, "done");
  await block([entries[0].id]);
  const pending = create([]);
  await engine.dispatch(pending);
  assert.equal(pending.status, "statusUnknown");
  console.log(
    "PASS reference submitted, image+id kept, creation not editable, id-only pending",
  );
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(root, { recursive: true, force: true }));
