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
    fitSettings: height => globalThis.webkit?.messageHandlers?.dealer ? call("ui:fitSettings",height) : Promise.resolve(),
    appearance: (dark,title,lang,rgb) => globalThis.webkit?.messageHandlers?.dealer ? call("ui:appearance",dark,title,lang,rgb) : Promise.resolve(),
    uiReply: (id, ok) => call("ui:reply", id, ok),
    layout: (mode) => call("ui:layout", mode),
    mcp: (action) => call("ui:mcp", action),
    follow: (action) => call("ui:follow", action),
    plugin: (action, id) => call("ui:plugin", action, id ?? ""),
    rail: (action) => call("ui:rail", action),
    capture: () => call("ui:capture"),
    previousSelection: (token) => call("ui:previousSelection", token),
    nextSelection: (token) => call("ui:nextSelection", token),
    expandDialog: (on) => call("ui:expandDialog", on),
    paste: () => call("ui:paste"),
    feather: (value, final, key) => call("ps:feather", value, final, key),
    layerState: () => call("ps:layer"),
    openRelease: () => call("ui:releasePage"),
    openPCS: () => call("ui:pcs"),
    reload: globalThis.chrome?.webview ? undefined : () => call("ui:sync"),
    discover: globalThis.chrome?.webview ? undefined : id => call("ui:discover", id),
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
    candidateRef: (id) => call("gallery:candidateRef", id),
    saveBeside: globalThis.chrome?.webview ? undefined : (id) => call("gallery:saveBeside",id),
    exportImage: (id) => call("gallery:export", id),
    openFolder: (id) => call("gallery:openFolder", id),
    deleteFile: (id) => call("gallery:deleteFile", id),
    deleteRecord: (id) => call("gallery:deleteRecord", id),
    clearGalleryView: () => call("gallery:clearView"),
    importFile: () => call("gallery:importFile"),
    dataUrl: (f) => call("gallery:readDataUrl", f),
    pickComparison: () => call("gallery:pickComparison"),
    saveKey: (p, k) => call("settings:saveKey", p, k),
    readSavedKey: (p, action) => call("settings:readSavedKey", p, action),
    keyLength: (p) => call("settings:keyLength", p),
    hasKey: (p) => call("settings:hasKey", p),
    openGalleryFolder: () => call("settings:openFolder"),
    onEvent: (fn) => ipcRenderer.on("core-event", (_e, data) => fn(data)),
  });
})();
