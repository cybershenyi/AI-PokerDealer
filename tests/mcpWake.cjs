"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const cp = require("node:child_process");
const { once } = require("node:events");
const { createInterface } = require("node:readline");

// Stand in for LaunchServices. No installed app, Photoshop or real settings.
if (process.argv[2] === "--mcp-stdio") {
  process.execPath = "/tmp/Fixture.app/Contents/MacOS/dealer-node";
  Object.defineProperty(process, "platform", { value: "darwin" });
  cp.execFile = (cmd, args, opts, done) => {
    assert.equal(cmd, "/usr/bin/open");
    assert.ok(args.includes("--mcp-background"));
    fs.appendFileSync(path.join(process.argv[3], "launches"), "1");
    done(null, "");
  };
  require("../src/main/mcpServer").stdio();
  return;
}
const rootDir = fs.mkdtempSync("/tmp/dealer-wake-");
process.env.CODEX_HOME = rootDir;
const launches = path.join(rootDir, "launches");
const { start } = require("../src/main/mcpServer");
const { tools } = require("../src/main/mcpTools").create({});
const opts = {
  store: { rootDir }, tools,
  call: async name => ({ content: [{ type: "text", text: name }] }),
};
const host = start(opts);
const timeout = setTimeout(() => { throw Error("Wake test timed out"); }, 12000);
async function test(wake) {
  const child = cp.spawn(process.execPath, [__filename, "--mcp-stdio", rootDir],
    { stdio: ["pipe", "pipe", "inherit"] });
  const exit = once(child, "exit");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  function send(method, params) {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n");
  }
  async function read() { return JSON.parse((await lines.next()).value); }
  send("initialize", {});
  assert.ok((await read()).result.capabilities);
  send("tools/list");
  assert.deepEqual((await read()).result.tools, tools);
  send("ping");
  assert.deepEqual((await read()).result, {});
  send("tools/call", { name: "set_card" });
  assert.ok((await read()).result.isError);
  assert.ok(!fs.existsSync(launches));
  const call = () => send("tools/call", { name: "get_status" });
  call();
  if (wake) {
    call();
    while (!fs.existsSync(launches)) await new Promise(r => setTimeout(r, 20));
  } else {
    assert.match((await read()).result.content[0].text, /手动打开/);
    assert.ok(!fs.existsSync(launches));
  }
  host.toggle(true);
  if (!wake) call();
  assert.equal((await read()).result.content[0].text, "get_status");
  if (wake) {
    assert.equal((await read()).result.content[0].text, "get_status");
    assert.equal(fs.readFileSync(launches, "utf8"), "1");
  }
  child.stdin.end();
  assert.equal((await exit)[0], 0);
}
(async () => {
  // Simulate quitting while MCP remains enabled, keeping the capability.
  const dir = path.join(rootDir, "mcp");
  fs.mkdirSync(dir, { mode: 0o700 });
  fs.writeFileSync(path.join(dir, "enabled"), "a".repeat(64), { mode: 0o600 });
  await test(false);
  assert.equal(host.status().allowWake, false);
  assert.equal(host.setWake(true).allowWake, true);
  const key = fs.readFileSync(path.join(dir, "enabled"));
  host.toggle(false);
  assert.ok(!fs.existsSync(path.join(dir, "allow-wake")));
  fs.writeFileSync(path.join(dir, "enabled"), key, { mode: 0o600 });
  fs.writeFileSync(path.join(dir, "allow-wake"), "");
  fs.unlinkSync(path.join(dir, "mcp.off"));
  await test(true);
  console.log("Offline discovery, manual start, opt-in wake and concurrent calls passed");
})().finally(() => {
  clearTimeout(timeout);
  host.toggle(false);
  fs.rmSync(rootDir, { recursive: true, force: true });
});
