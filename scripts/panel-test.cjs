"use strict";

// Offline UXP fixture. No connection to Photoshop, the desktop app or the network.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const dir = process.argv[2] || path.join(__dirname, "../src/photoshop/uxp");
const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
const ui = {};
for (const [, id] of html.matchAll(/ id="([a-zA-Z]+)"/g)) {
  ui[id] = {
    classList: new Set(),
    addEventListener(name, fn) { this[name] = fn; },
  };
  ui[id].classList.remove = ui[id].classList.delete;
}

let mode = "normal", nextId = 200, duplicates = 0;
const opened = [], cleanup = new Set();
const original = {
  id: 42, title: "画布.psd", width: 720, height: 960,
  activeHistoryState: { id: 66 }, selection: { bounds: null },
  async duplicate(title, merge) {
    assert.equal(app.activeDocument, original);
    assert.equal(merge, false);
    if (mode === "wrongId") return original;
    const copy = {
      ...original, id: nextId++, title,
      async crop(box) {
        assert.equal(app.activeDocument, this);
        assert(cleanup.has(this.id));
        if (mode === "broken") throw new Error("crop failed");
        this.width = box.right - box.left;
        this.height = box.bottom - box.top;
        this.selection = { bounds: { left: 0, top: 0, right: this.width, bottom: this.height } };
      },
      closeWithoutSaving() {
        app.documents = app.documents.filter((d) => d !== this);
        app.activeDocument = original;
      },
    };
    duplicates++;
    app.documents.push(copy);
    app.activeDocument = copy;
    return copy;
  },
};
const app = { documents: [], activeDocument: null };
const core = {
  async executeAsModal(fn) {
    const context = {
      get isCancelled() { return mode === "cancel" && cleanup.size === 1; },
      hostControl: {
        async registerAutoCloseDocument(id) {
          assert.notEqual(id, original.id);
          if (mode === "refused") throw new Error("register failed");
          cleanup.add(id);
        },
        async unregisterAutoCloseDocument(id) { cleanup.delete(id); },
      },
    };
    try { await fn(context); }
    finally {
      for (const id of cleanup) app.documents.find((d) => d.id === id).closeWithoutSaving();
      cleanup.clear();
    }
  },
};
const imports = {
  photoshop: { app, core, action: { async addNotificationListener(events, callback) {
    this.callback = callback;
  } } },
  uxp: { shell: { async openExternal(url) { opened.push(url); return mode === "denied" ? "denied" : ""; } } },
};
for (const file of ["selection.js", "panel.js"]) {
  const context = {
    module: { exports: {} }, setTimeout, clearTimeout,
    document: { getElementById: (id) => ui[id] },
    require: (id) => imports[id],
  };
  vm.runInNewContext(fs.readFileSync(path.join(dir, file), "utf8"), context, { filename: file });
  imports["./" + file] = context.module.exports;
}

(async () => {
  assert.equal(ui.copy.disabled, true);
  app.documents.push(original);
  app.activeDocument = original;
  ui.refresh.click();
  assert.equal(ui.copy.disabled, true);
  for (const id of ["tool", "dealer", "studio"]) await ui[id].click();
  assert.deepEqual(opened, ["aipokerdealer://tool", "aipokerdealer://dealer", "aipokerdealer://studio"]);
  mode = "denied";
  await ui.tool.click();
  assert.equal(ui.status.className, "error");
  assert.equal(ui.tool.disabled, false);
  original.selection.bounds = { left: 32.3, top: -3, right: 960, bottom: 224.2 };
  ui.refresh.click();
  assert.match(ui.bounds.textContent, /688 × 225/);
  assert.equal(ui.copy.disabled, false);
  original.activeHistoryState.id++;
  await ui.copy.click();
  assert.equal(duplicates, 0);
  const initial = JSON.stringify(original);
  for (mode of ["wrongId", "broken", "refused", "cancel"]) {
    await ui.copy.click();
    assert.deepEqual(app.documents, [original]);
    assert.equal(app.activeDocument, original);
    assert.equal(JSON.stringify(original), initial);
  }
  mode = "normal";
  const attempts = duplicates;
  await Promise.all([ui.copy.click(), ui.copy.click()]);
  assert.equal(duplicates, attempts + 1);
  assert.equal(app.documents.length, 2);
  const copy = app.activeDocument;
  assert.equal(copy.width, 688);
  assert.equal(copy.height, 225);
  assert.equal(ui.copy.disabled, true);
  app.activeDocument = original;
  ui.refresh.click();
  await ui.copy.click();
  assert.equal(duplicates, attempts + 1);
  assert.equal(ui.copy.disabled, true);
  copy.closeWithoutSaving();
  imports.photoshop.action.callback("close");
  await new Promise((r) => setTimeout(r, 180));
  assert.equal(ui.copy.disabled, false);
  assert.equal(JSON.stringify(original), initial);
  console.log("UXP routes, permissions denial, selection state, crop, rollback and duplicate guards OK");
})().catch((error) => { console.error(error); process.exitCode = 1; });
