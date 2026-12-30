"use strict";

const fs = require("node:fs");
const path = require("node:path");

function candidate(store, id) {
  const g = store.getGallery(id);
  const task = g && store.getTask(g.taskId);
  if (
    !g ||
    typeof id !== "string" ||
    !id ||
    g.deleted ||
    g.source !== "provider" ||
    task?.status !== "done" ||
    !Array.isArray(task.resultIds) ||
    !task.resultIds.includes(id) ||
    task.batchId !== g.batchId ||
    task.seat !== g.seat ||
    typeof g.file !== "string" ||
    !path.isAbsolute(g.file) ||
    path.dirname(g.file) !== store.state.settings.galleryDir ||
    !g.file.endsWith(".png") ||
    !fs.lstatSync(g.file, { throwIfNoEntry: false })?.isFile()
  )
    throw Error("候选图已移除或来源不可验证，请重新选择");
  return { g, task };
}

function candidateRef(store, id) {
  const { g } = candidate(store, id);
  const key = store.newId("ref");
  const file = path.join(store.state.settings.galleryDir, key + ".png");
  fs.copyFileSync(g.file, file, fs.constants.COPYFILE_EXCL);
  return {
    id: key,
    file,
    name: `第${g.round || 1}轮 · ${g.modelId}`,
    candidateId: g.id,
  };
}

// A continuation follows the chosen branch's original capture, never the
// foreground document or a new selection made while the prompt is edited.
function target(store, g, task) {
  const host = task.snapshot;
  if (
    !host?.token ||
    host.bounds?.[2] !== g.width ||
    host.bounds?.[3] !== g.height ||
    !fs.existsSync(host.sourceFile) ||
    !fs.existsSync(host.maskFile)
  )
    return null;
  const snapshot = structuredClone(host);
  delete snapshot.previousGroupId;
  delete snapshot.previousLayerIds;
  const last = store.state.history.find(
    (h) =>
      h.action === "writeback" &&
      h.verified === true &&
      h.status === "OK" &&
      h.captureToken === host.token &&
      h.docId === host.docId,
  );
  if (Number.isSafeInteger(last?.postHistoryId) && last.postSignature != null) {
    snapshot.historyId = last.postHistoryId;
    snapshot.signature = last.postSignature;
    if (Number.isSafeInteger(last.groupId) && last.groupId > 0)
      snapshot.previousGroupId = last.groupId;
    else if (last.groupId == null && last.layers?.length)
      snapshot.previousLayerIds = last.layers.map((layer) => layer.id);
  }
  return snapshot;
}

// A preview already has selection coverage applied. Sending it through the
// same mask again would halve 50% feather coverage on every identical edit.
function baseImage(g, snapshot) {
  if (!snapshot || !g.writebackFile) return g.file;
  if (
    g.writebackFile !== g.file.replace(/\.png$/, "_full.png") ||
    !fs.lstatSync(g.writebackFile, { throwIfNoEntry: false })?.isFile()
  )
    throw Error("上一轮的未融合底图不可用，未提交生成");
  return g.writebackFile;
}

function prepare(store, spec) {
  const t = { ...spec, round: 1 };
  delete t.baseFile;
  if (t.parentId == null) return t;
  const { g, task } = candidate(store, t.parentId);
  const snapshot = target(store, g, task);
  return {
    ...t,
    operation: "edit",
    baseFile: baseImage(g, snapshot),
    snapshot,
    maskRequired: !!snapshot?.hasSelection,
    round: (g.round || 1) + 1,
  };
}

function checkRemovable(store, id) {
  if (
    store.state.tasks.some(
      (t) =>
        t.parentId === id &&
        ["queued", "generating", "downloading"].includes(t.status),
    )
  )
    throw Error("正在用这张图继续编辑，请等本轮结束后再移除");
}
module.exports = {
  prepare,
  candidate,
  baseImage,
  candidateRef,
  checkRemovable,
};
