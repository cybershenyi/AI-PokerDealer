"use strict";
// In-memory completion tests only. No real Photoshop, native host, or model requests.
const assert = require("node:assert/strict");
const { create } = require("../src/main/core/follow");
const { resolveTarget } = require("../src/main/core/target");
const flush = () => new Promise((resolve) => setImmediate(resolve));

const settings = { fusion: { edge: 60, deep: 20 } };
const store = {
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
  return {
    id: batch + "-" + ids[0],
    batchName: "Job " + batch,
    batchId: batch,
    operation: "edit",
    status,
    snapshot: snapshot(docId),
    resultIds: ids,
  };
}

async function main() {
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
  const images = {},
    tasks = {};
  for (const [i, id] of ["a", "b"].entries()) {
    const t = task(id, i + 1, "done", [id]);
    t.seat = i;
    tasks[t.id] = t;
    images[id] = {
      id,
      taskId: t.id,
      batchId: t.batchId,
      seat: i,
      width: 40,
      height: 60,
    };
  }
  store.getTask = (id) => tasks[id];
  store.getGallery = (id) => images[id];
  const pin = { captureToken: snapshot(1).token };
  assert.equal(resolveTarget(store, ["a"]).ok, false);
  assert.equal(resolveTarget(store, ["b"]).ok, true);
  assert.equal(resolveTarget(store, ["a"], pin).host.docId, 1);
  for (const ids of [["b"], ["a", "b"], ["b", "a"], ["a", "a"], []])
    assert.equal(resolveTarget(store, ids, pin).ok, false);
  images.a.width = 239;
  assert.equal(resolveTarget(store, ["a"], pin).ok, false);
  console.log(
    "PASS no mixed documents, stale manual target, mismatched sizes or duplicate candidates",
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

  follow.watch([{ ...task("full", 7), snapshot: snapshot(7, false) }]);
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
