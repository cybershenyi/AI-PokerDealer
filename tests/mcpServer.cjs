"use strict";
// No real desktop data, provider calls, Photoshop sessions or client config.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const { once } = require("node:events");
const { createInterface } = require("node:readline");
const { spawn } = require("node:child_process");
const { start } = require("../src/main/mcpServer");
const rootDir = fs.mkdtempSync("/tmp/ai-mcp-");
process.env.CODEX_HOME = path.join(rootDir, "codex");
fs.mkdirSync(process.env.CODEX_HOME);
const config = path.join(process.env.CODEX_HOME, "config.toml");
const original =
  '# keep this\n[mcp_servers.existing]\ncommand = "/usr/bin/true"\n';
fs.writeFileSync(config, original);
const message = (id, method, params) =>
  JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n";
const init = message(0, "initialize", {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "fixture", version: "1" },
});
let count = 0;
const options = {
  store: { rootDir },
  tools: [{ name: "echo", inputSchema: { type: "object" } }],
  call: async (name, args) => {
    count++;
    if (args.error) throw Error("private diagnostic");
    return { content: [{ type: "text", text: args.text }] };
  },
};
const controller = start(options);
function client() {
  const { command, args, env } = controller.status();
  const child = spawn(command, args, { env: { ...process.env, ...env } });
  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  let diagnostic = "";
  child.stderr.on("data", (data) => {
    diagnostic += data;
  });
  child.stdin.on("error", () => {});
  return {
    done: once(child, "exit"),
    send: (data) => child.stdin.write(data),
    end: (data) => child.stdin.end(data),
    read: async () => {
      const next = await lines.next();
      assert.ok(!next.done, "Unexpected termination " + diagnostic);
      return JSON.parse(next.value);
    },
  };
}
async function test() {
  assert.equal(controller.status().enabled, false);
  assert.equal((await client().done)[0], 1);
  assert.equal(fs.readFileSync(config, "utf8"), original);
  const meta = await controller.configure();
  assert.ok(meta.enabled && meta.configured);
  assert.equal(
    fs.statSync(path.join(rootDir, "mcp", "enabled")).mode & 0o777,
    0o600,
  );
  const configured = fs.readFileSync(config, "utf8");
  assert.ok(
    configured.includes(original) &&
      configured.includes("[mcp_servers.ai_fapaishou]"),
  );
  assert.ok(
    !configured.includes(
      fs.readFileSync(path.join(rootDir, "mcp", "enabled"), "utf8"),
    ),
  );
  await controller.configure();
  assert.equal(fs.readFileSync(config, "utf8"), configured);
  const spoof = net.createConnection(path.join(rootDir, "mcp", "app.sock"));
  spoof.write(
    "not-a-capability\n" + init + message(1, "tools/call", { name: "echo" }),
  );
  await once(spoof, "close");
  assert.equal(count, 0);
  assert.equal(controller.status().connected, false);
  const c = client();
  c.send(init);
  const first = await c.read();
  assert.equal(first.result.protocolVersion, "2025-06-18");
  assert.equal(controller.status().clients, 1);
  c.send(
    message(undefined, "notifications/initialized") + message(2, "tools/list"),
  );
  assert.deepEqual((await c.read()).result.tools, options.tools);
  c.send(message(3, "tools/call", { name: "not_registered" }));
  assert.equal((await c.read()).error.code, -32602);
  c.send(
    message(4, "tools/call", { name: "echo", arguments: { error: true } }),
  );
  const failure = await c.read();
  assert.ok(
    failure.result.isError &&
      !JSON.stringify(failure).includes("private diagnostic"),
  );
  const text = "测试图像" + "a".repeat(4 * 1024 * 1024);
  c.send(message("5", "tools/call", { name: "echo", arguments: { text } }));
  const image = await c.read();
  assert.equal(image.result.content[0].text === text, true);
  assert.equal(count, 2);
  assert.equal(controller.toggle(false).enabled, false);
  assert.equal(controller.status().connected, false);
  await c.done;
  assert.equal((await client().done)[0], 1);
  assert.equal(controller.toggle(true).enabled, true);
  const again = client();
  again.end(
    init +
      message(2, "tools/call", {
        name: "echo",
        arguments: { text: "第二次连接" },
      }),
  );
  await again.read();
  assert.equal((await again.read()).result.content[0].text, "第二次连接");
  assert.equal((await again.done)[0], 0);
  controller.toggle(false);
  const conflict =
    original + '[mcp_servers.ai_fapaishou]\ncommand = "/existing/client"\n';
  fs.writeFileSync(config, conflict);
  await assert.rejects(controller.configure(), /同名配置/);
  assert.equal(fs.readFileSync(config, "utf8"), conflict);
  assert.equal(controller.status().enabled, false);
  console.log(
    "MCP stdio, 4 MiB round trip, local access, enable/disable and isolated Codex configuration passed",
  );
}
const deadline = setTimeout(() => {
  throw Error("MCP tests timed out");
}, 15000);
test()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    clearTimeout(deadline);
    controller.toggle(false);
    fs.rmSync(rootDir, { recursive: true, force: true });
  });
