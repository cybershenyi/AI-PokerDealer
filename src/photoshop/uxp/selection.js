"use strict";

const { app, core } = require("photoshop");
const copies = new Map();

function currentSelection() {
  if (!app.documents.length) return null;
  const source = app.activeDocument;
  const { id, width, height, title } = source;
  const snapshot = { id, width, height, title };
  const bounds = source.selection.bounds;
  if (!bounds) return snapshot;

  // A selection can extend beyond an artboard or canvas.
  const left = Math.max(0, Math.floor(bounds.left));
  const top = Math.max(0, Math.floor(bounds.top));
  const right = Math.min(width, Math.ceil(bounds.right));
  const bottom = Math.min(height, Math.ceil(bounds.bottom));
  if (!(right > left && bottom > top)) return snapshot;

  snapshot.box = { left, top, right, bottom };
  snapshot.key = [id, source.activeHistoryState.id, left, top, right, bottom].join("/");
  // Do not duplicate an unchanged selection again while its copy is open.
  if (copies.size) {
    const open = new Set(Array.from(app.documents, (doc) => doc.id));
    for (const [key, copyId] of copies) {
      if (!open.has(copyId)) copies.delete(key);
    }
  }
  snapshot.copied = copies.has(snapshot.key);
  return snapshot;
}

async function copySelection(snapshot) {
  if (!snapshot || !snapshot.box || snapshot.copied) return false;
  let created = false;
  await core.executeAsModal(async (context) => {
    const now = currentSelection();
    if (!now || now.key !== snapshot.key || now.copied || context.isCancelled) return;
    const source = app.activeDocument;
    const { left, top, right, bottom } = now.box;
    const title = source.title.replace(/\.[^.]+$/, "") + " · 选区";
    const prior = new Set(Array.from(app.documents, (doc) => doc.id));
    const copy = await source.duplicate(title, false);
    if (!copy || !Number.isInteger(copy.id) || prior.has(copy.id)) throw new Error("未能创建独立副本");

    // Register only the fresh document. Photoshop discards it automatically
    // if the crop fails or the modal operation is cancelled.
    const control = context.hostControl;
    try {
      await control.registerAutoCloseDocument(copy.id);
    } catch (error) {
      await copy.closeWithoutSaving();
      throw error;
    }
    if (context.isCancelled || app.activeDocument.id !== copy.id) return;
    await copy.crop({ left, top, right, bottom });
    if (context.isCancelled || app.activeDocument.id !== copy.id) return;
    if (copy.width !== right - left || copy.height !== bottom - top) {
      throw new Error("副本尺寸与选区不符");
    }
    const result = currentSelection();
    await control.unregisterAutoCloseDocument(copy.id);
    copies.set(snapshot.key, copy.id);
    if (result && result.key) copies.set(result.key, copy.id);
    created = true;
  }, { commandName: "按选区外框新建文档" });
  return created;
}

module.exports = { currentSelection, copySelection };
