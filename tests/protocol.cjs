const { providers, request, unpack } = require("../src/main/core/channels");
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
async function main() {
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
  assert(peak <= 3);
  assert.equal(tasks.filter((t) => t.status === "done").length, 6);
  assert.equal(tasks.filter((t) => t.status === "stopped").length, 2);
  tasks[0].status = "generating";
  store.save();
  assert.equal(new Store(dir).getTask(tasks[0].id).status, "statusUnknown");
  console.log(
    "PASS peak",
    peak,
    "cancel waiting and active jobs, no resubmit after restart",
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
