"use strict";
// In-memory completion tests only. No real Photoshop, native host, or model requests.
const assert = require("node:assert/strict");
const { create } = require("../src/main/core/follow");
const { resolveTarget } = require("../src/main/core/target");
const flush = () => new Promise((resolve) => setImmediate(resolve));

const settings = { fusion: { edge: 60, deep: 20 } };
const images = new Map(),
  jobs = new Map();
const store = {
  getGallery: (id) => images.get(id),
  getTask: (id) => jobs.get(id),
  state: { settings, host: null },
  get(key) {
    return settings[key.split(".")[1]];
  },
  set(key, value) {
    settings[key.split(".")[1]] = value;
  },
};
const calls = [],
  events = [];
let busy = false,
  respond = async () => ({ ok: true, verified: true, groupMask: true });
const bridge = {
  platform: {},
  root: __dirname,
  async writeback(...args) {
    const target = resolveTarget(store, args[0], args[3]);
    if (!target.ok) return target;
    calls.push(args);
    return respond(...args);
  },
};
const follow = create({
  store,
  bridge,
  native: false,
  bus: (event) => events.push(event),
  isBusy: () => busy,
  capture: () =>
    assert.fail("completion must never recapture the active canvas"),
});
const results = () => events.filter((event) => event.type === "auto-result");
const snapshot = (docId, hasSelection = true) => ({
  docId,
  token: "1234567890123_1_" + docId,
  sourceLayerId: 3,
  width: 128,
  height: 128,
  hasSelection,
  bounds: hasSelection ? [12, 20, 40, 60] : [0, 0, 128, 128],
  sourceFile: "source-" + docId,
  maskFile: "mask-" + docId,
});
function task(batch, docId, status = "done", ids = [batch + "-1"]) {
  const t = {
    id: batch + "-" + ids[0],
    seat: jobs.size,
    batchName: "Job " + batch,
    batchId: batch,
    operation: "edit",
    status,
    snapshot: snapshot(docId),
    resultIds: ids,
  };
  jobs.set(t.id, t);
  for (const id of ids) {
    images.set(id, {
      id,
      taskId: t.id,
      batchId: t.batchId,
      seat: t.seat,
      width: 40,
      height: 60,
    });
  }
  return t;
}

async function main() {
  assert.equal((await follow.act("status")).copy, false);
  assert.equal((await follow.act("copy-on")).copy, true);
  assert.equal((await follow.act("copy-off")).copy, false);
  const first = task("A", 1, "generating", ["a1", "a2"]);
  const second = task("A", 1, "queued", ["a3"]);
  follow.watch([first, second]);
  first.status = "done";
  second.status = "downloading";
  follow.check();
  await flush();
  assert.equal(calls.length, 0);
  // An unrelated capture and slider change must not retarget batch A.
  store.state.host = snapshot(2);
  settings.fusion.edge = 95;
  follow.watch([task("B", 2)]);
  second.status = "done";
  follow.check();
  follow.check();
  await flush();
  assert.deepEqual(calls, [
    [
      ["B-1"],
      "Job B",
      { edge: 95, deep: 20 },
      { captureToken: snapshot(2).token },
    ],
    [
      ["a1", "a2", "a3"],
      "Job A",
      { edge: 60, deep: 20 },
      { captureToken: first.snapshot.token },
    ],
  ]);
  assert.equal(results().length, 2);
  assert(results().every((event) => event.ok));
  console.log(
    "PASS out-of-order batches, single write per batch, original token and frozen fusion",
  );

  // Manual UI / MCP still require the current capture. For automatic writes,
  // a pinned token allows exactly one source document, even with mixed IDs.
  task("a", 1, "done", ["a"]);
  task("b", 2, "done", ["b"]);
  const pin = { captureToken: snapshot(1).token };
  assert.equal(resolveTarget(store, ["a"]).ok, false);
  assert.equal(resolveTarget(store, ["b"]).ok, true);
  assert.equal(resolveTarget(store, ["a"], pin).host.docId, 1);
  for (const ids of [["b"], ["a", "b"], ["b", "a"], ["a", "a"], []])
    assert.equal(resolveTarget(store, ids, pin).ok, false);
  images.get("a").width = 239;
  assert.equal(resolveTarget(store, ["a"], pin).ok, false);
  console.log(
    "PASS no mixed documents, stale manual target, mismatched sizes or duplicate candidates",
  );

  // A provider may return multiple sizes within one response. Auto writeback
  // keeps every compatible result together, while a manual selection stays atomic.
  const mixed = task("mixed", 1, "done", ["wide", "fit1"]);
  const other = task("mixed", 1, "done", ["fit2", "tall"]);
  images.get("wide").width = 100;
  images.get("tall").height = 120;
  const before = calls.length;
  follow.watch([mixed, other]);
  await flush();
  assert.equal(calls.length, before + 1);
  assert.deepEqual(calls.at(-1)[0], ["fit1", "fit2"]);
  assert(results().at(-1).ok);
  assert.match(results().at(-1).message, /2 张.*尺寸.*图库/);
  assert.deepEqual(mixed.resultIds, ["wide", "fit1"]);
  assert.deepEqual(other.resultIds, ["fit2", "tall"]);
  assert.equal(resolveTarget(store, ["wide", "fit1"], pin).ok, false);
  store.state.host = mixed.snapshot;
  assert.equal(resolveTarget(store, ["wide", "fit1"]).ok, false);

  const mismatch = task("mismatch", 1);
  images.get("mismatch-1").height = 125;
  follow.watch([mismatch]);
  await flush();
  assert(!results().at(-1).ok);
  assert.match(results().at(-1).message, /1 张.*尺寸.*图库/);
  assert.equal(calls.length, before + 1);

  // A size mismatch must not hide a stale, missing or unrelated candidate.
  for (const [reason, change] of [
    ["deleted", (g) => Object.assign(g, { deleted: true })],
    ["unrelated", (g) => Object.assign(g, { taskId: mixed.id })],
    [
      "other-batch",
      (g, t) => {
        g.batchId = t.batchId = "other";
      },
    ],
    ["wrong-doc", (_, t) => Object.assign(t, { snapshot: snapshot(3) })],
    ["missing", (g) => images.delete(g.id)],
    ["invalid-size", (g) => Object.assign(g, { width: 0 })],
    ["duplicate", (g, t) => t.resultIds.push(g.id)],
  ]) {
    const pair = [
      task(reason, 1, "done", ["normal"]),
      task(reason, 1, "done", ["odd"]),
    ];
    const odd = images.get("odd");
    odd.width = 111;
    change(odd, pair[1]);
    follow.watch(pair);
    await flush();
    assert(!results().at(-1).ok, reason);
    assert.equal(calls.length, before + 1, reason);
  }
  console.log(
    "PASS mixed-size auto writeback, all skipped, manual and source checks",
  );
  const prior = calls.length;
  const waiting = task("pending", 1, "queued");
  follow.watch([waiting]);
  await follow.act("write-off");
  waiting.status = "done";
  follow.check();
  follow.watch([task("off", 3)]);
  await flush();
  await follow.act("write-on");
  follow.watch([{ ...task("create", 4), operation: "create" }]);
  follow.watch([{ ...task("no-capture", 5), snapshot: null }]);
  follow.watch([task("stopped", 2), task("stopped", 2, "stopped", [])]);
  follow.watch([task("failed", 4, "failed", [])]);
  follow.watch([task("empty", 4, "done", [])]);
  follow.check();
  await flush();
  assert.equal(calls.length, prior);
  console.log(
    "PASS unselected automatic writeback, disabled while waiting, unbound and stopped tasks",
  );

  const full = task("full", 7);
  full.snapshot = snapshot(7, false);
  Object.assign(images.get("full-1"), { width: 128, height: 128 });
  follow.watch([full]);
  follow.watch([task("partial", 8), task("partial", 8, "failed", [])]);
  await flush();
  assert.deepEqual(
    calls.slice(prior).map((entry) => entry[0]),
    [["full-1"], ["partial-1"]],
  );

  busy = true;
  const count = calls.length;
  follow.watch([task("busy", 1)]);
  await flush();
  assert.equal(calls.length, count);
  assert.equal(results().at(-1).ok, false);
  busy = false;
  respond = async () => ({ ok: true, verified: false });
  follow.watch([task("unverified", 3)]);
  await flush();
  assert.equal(results().at(-1).ok, false);
  respond = async () => {
    throw Error("fixture transport failure");
  };
  follow.watch([task("error", 3)]);
  await flush();
  assert.equal(results().at(-1).ok, false);
  respond = async () => ({ ok: true, verified: true });
  follow.watch([task("next", 3)]);
  await flush();
  assert.equal(results().at(-1).ok, true);
  assert.equal(calls.length, count + 3);
  console.log(
    "PASS explicit full canvas, partial success, busy, unverified, exception and next batch",
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
