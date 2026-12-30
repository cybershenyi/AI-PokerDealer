"use strict";
(() => {
  const { contextBridge, ipcRenderer } = globalThis.webkit?.messageHandlers
    ?.dealer
    ? {
        contextBridge: {
          exposeInMainWorld: (key, value) =>
            Object.defineProperty(window, key, { value: Object.freeze(value) }),
        },
        ipcRenderer: {
          invoke: (channel, ...args) =>
            window.webkit.messageHandlers.dealer.postMessage({ channel, args }),
          on: (name, fn) =>
            window.addEventListener(name, (e) => fn(null, e.detail)),
        },
      }
    : require("electron");

  const call = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

  contextBridge.exposeInMainWorld("AI", {
    layout: (mode) => call("ui:layout", mode),
    mcp: (action) => call("ui:mcp", action),
    follow: (action) => call("ui:follow", action),
    plugin: (action, id) => call("ui:plugin", action, id ?? ""),
    rail: (action) => call("ui:rail", action),
    capture: () => call("ui:capture"),
    paste: () => call("ui:paste"),
    reload: () => call("ui:sync"),
    addModel: (id, m) => call("ui:model", id, m),
    provider: (cfg) => call("ui:provider", cfg),
    state: () => call("core:state"),
    set: (k, v) => call("core:set", k, v),
    models: () => call("core:models"),
    psCanWriteBack: (id) => call("ps:canWriteBack", id),
    psWriteback: (ids, name) => call("ps:writeback", ids, name),
    psOpenResultInPhotoshop: (id) => call("ps:openResultInPhotoshop", id),
    submit: (specs) => call("tasks:submit", specs),
    stopTask: (id) => call("tasks:stop", id),
    stopBatch: (id) => call("tasks:stopBatch", id),
    retryTask: (id) => call("tasks:retry", id),
    exportImage: (id) => call("gallery:export", id),
    openFolder: (id) => call("gallery:openFolder", id),
    deleteFile: (id) => call("gallery:deleteFile", id),
    deleteRecord: (id) => call("gallery:deleteRecord", id),
    clearGalleryView: () => call("gallery:clearView"),
    importFile: () => call("gallery:importFile"),
    dataUrl: (f) => call("gallery:readDataUrl", f),
    saveKey: (p, k) => call("settings:saveKey", p, k),
    hasKey: (p) => call("settings:hasKey", p),
    openGalleryFolder: () => call("settings:openFolder"),
    onEvent: (fn) => ipcRenderer.on("core-event", (_e, data) => fn(data)),
  });
})();
