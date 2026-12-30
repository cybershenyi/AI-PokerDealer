"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PNG } = require("pngjs");
const { Store } = require("../src/main/core/store");
const {
  prepare,
  candidateRef,
  checkRemovable,
} = require("../src/main/core/rounds");

const root = fs.mkdtempSync(path.join(__dirname, "fixture-"));
try {
  const store = new Store(root);
  const dir = store.state.settings.galleryDir;
  function image(file, width = 12, height = 8) {
    const pic = new PNG({ width, height });
    pic.data.fill(255);
    fs.writeFileSync(file, PNG.sync.write(pic));
    return file;
  }
  // Save synthetic results through the same task/gallery records as provider output.
  function result(spec, width = 12, height = 8) {
    const task = {
      ...structuredClone(spec),
      id: store.newId("task"),
      batchId: store.newId("batch"),
      status: "done",
    };
    store.state.tasks.push(task);
    const item = store.addGallery({
      file: image(path.join(dir, task.batchId + ".png"), width, height),
      width,
      height,
      source: "provider",
      taskId: task.id,
      batchId: task.batchId,
      seat: task.seat,
      modelId: task.modelId,
      parentId: task.parentId,
      round: task.round,
    });
    store.updateTask(task.id, { resultIds: [item.id] });
    return item;
  }

  const original = {
    token: "capture-a",
    docId: 11,
    sourceLayerId: 21,
    historyId: 31,
    signature: "start",
    width: 100,
    height: 80,
    bounds: [7, 3, 12, 8],
    sourceFile: image(path.join(root, "source.png")),
    maskFile: image(path.join(root, "mask.png")),
    hasSelection: true,
  };
  const other = { ...original, token: "capture-b", docId: 12 };
  const spec = {
    seat: 0,
    modelId: "first",
    operation: "edit",
    snapshot: original,
  };
  const first = prepare(store, {
    ...spec,
    baseFile: original.maskFile,
    round: 99,
  });
  assert.equal(first.round, 1);
  assert(!("baseFile" in first));
  const a = result(first);
  store.set("host", other);
  const next = (parentId) =>
    prepare(store, {
      parentId,
      modelId: "other",
      seat: 2,
      operation: "create",
      snapshot: other,
      baseFile: original.maskFile,
      round: 99,
      maskRequired: false,
    });
  const second = next(a.id);
  assert.equal(second.operation, "edit");
  assert.equal(second.modelId, "other");
  assert.equal(second.baseFile, a.file);
  assert.equal(second.round, 2);
  assert.equal(second.maskRequired, true);
  assert.deepEqual(second.snapshot, original);
  assert.notEqual(
    second.snapshot.bounds,
    store.getTask(a.taskId).snapshot.bounds,
  );
  // The editor needs the original provider output before feather coverage.
  const soft = result(first);
  soft.writebackFile = soft.file.replace(/\.png$/, "_full.png");
  assert.throws(() => next(soft.id));
  fs.symlinkSync(soft.file, soft.writebackFile);
  assert.throws(() => next(soft.id));
  fs.unlinkSync(soft.writebackFile);
  image(soft.writebackFile);
  assert.equal(next(soft.id).baseFile, soft.writebackFile);
  const b = result(second);
  const written = {
    action: "writeback",
    verified: true,
    status: "OK",
    captureToken: original.token,
    docId: original.docId,
    postHistoryId: 32,
    postSignature: "after-b",
    groupId: 42,
  };
  store.addHistory({ ...written, postHistoryId: 30, postSignature: "old" });
  store.addHistory(written);
  for (const changes of [
    { verified: false },
    { status: "FAILED" },
    { action: "export" },
    { docId: other.docId },
    { captureToken: other.token },
  ])
    store.addHistory({
      ...written,
      postHistoryId: 999,
      groupId: 999,
      ...changes,
    });
  const third = next(b.id);
  assert.equal(third.round, 3);
  assert.equal(third.baseFile, b.file);
  assert.deepEqual(third.snapshot, {
    ...original,
    historyId: 32,
    signature: "after-b",
    previousGroupId: 42,
  });
  assert.deepEqual(store.getTask(b.taskId).snapshot, original);
  const c = result(third);
  store.addHistory({
    ...written,
    postHistoryId: 33,
    postSignature: "after-c",
    groupId: 43,
  });
  const branch = next(a.id);
  assert.equal(branch.baseFile, a.file);
  assert.equal(branch.round, 2);
  assert.equal(branch.snapshot.historyId, 33);
  assert.equal(branch.snapshot.previousGroupId, 43);
  assert.deepEqual(store.state.host, other);
  assert.equal(next(c.id).round, 4);
  store.addHistory({ ...written, groupId: -1 });
  assert.equal(next(c.id).snapshot.previousGroupId, undefined);
  console.log(
    "PASS rounds: pinned capture, switched model/document, verified writebacks and branching",
  );

  const free = result({ operation: "create", seat: 0, modelId: "legacy" });
  const mismatched = result(first, 12, 9);
  const missing = result({
    ...first,
    snapshot: { ...original, maskFile: path.join(root, "gone.png") },
  });
  for (const g of [free, mismatched, missing]) {
    const independent = next(g.id);
    assert.equal(independent.baseFile, g.file);
    assert.equal(independent.round, 2);
    assert.equal(independent.snapshot, null);
    assert.equal(independent.maskRequired, false);
    assert.equal(next(result(independent).id).snapshot, null);
  }
  const active = { parentId: b.id };
  store.state.tasks.push(active);
  for (active.status of ["queued", "generating", "downloading"]) {
    assert.throws(() => checkRemovable(store, b.id));
    checkRemovable(store, a.id);
  }
  active.status = "done";
  checkRemovable(store, b.id);
  console.log(
    "PASS standalone results, dimension mismatch, missing mask and active-input removal guard",
  );

  const task = store.getTask(a.taskId);
  const reject = (id) => {
    assert.throws(() => next(id));
    assert.throws(() => candidateRef(store, id));
  };
  reject("../source.png");
  const link = path.join(dir, "linked.png");
  fs.symlinkSync(a.file, link);
  const wrongExtension = image(path.join(dir, "wrong.jpg"));
  for (const [obj, key, value] of [
    [a, "source", "upload"],
    [a, "taskId", "missing"],
    [a, "batchId", b.batchId],
    [a, "seat", 7],
    [task, "status", "failed"],
    [task, "resultIds", [b.id]],
    [task, "resultIds", a.id],
    [a, "file", link],
    [a, "file", wrongExtension],
    [a, "file", dir + "/../source.png"],
    [a, "file", "relative.png"],
    [a, "file", path.join(dir, "gone.png")],
  ]) {
    const saved = obj[key];
    obj[key] = value;
    reject(a.id);
    obj[key] = saved;
  }
  const bytes = fs.readFileSync(a.file);
  const ref = candidateRef(store, a.id);
  assert.equal(ref.candidateId, a.id);
  assert.match(ref.id, /^ref_/);
  assert.equal(ref.file, path.join(dir, ref.id + ".png"));
  assert.notEqual(ref.file, a.file);
  store.markGalleryDeleted(a.id);
  reject(a.id);
  fs.unlinkSync(a.file);
  assert.deepEqual(fs.readFileSync(ref.file), bytes);
  console.log(
    "PASS candidate provenance, path containment, removal and independent reference copies",
  );
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
