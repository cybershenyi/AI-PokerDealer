"use strict";
// Isolated WebKit test profile. No cloud calls, personal files or credentials.
const fs = require("node:fs");
const path = require("node:path");
const { Store } = require("../src/main/core/store");
const { appSupportDir } = require("../src/main/platform/darwin");
const { makePng, writePng } = require("../src/main/core/imageOps");
if (
  !process.env.DEALER_QA ||
  process.env.DEALER_QA !== process.env.HOME ||
  !process.env.HOME.startsWith(path.resolve("build/mac-native.")) ||
  fs.existsSync(appSupportDir())
)
  throw Error("Expected a new test profile");
const store = new Store();
if (process.env.DEALER_OVERLAY === "1") store.state.settings.alwaysOnTop = false;
const token = "comparison";
const dir = path.join(appSupportDir(), "bridge", "jobs", token);
fs.mkdirSync(dir, {recursive:true});
const sourceFile = path.join(dir,"source.png");
writePng(sourceFile, makePng(360, 240, [20, 100, 152, 255]));
store.state.host = { token, sourceFile, docId: 7, width: 360, height: 240, bounds: [0,0,360,240] };
if(process.env.DEALER_RELEASE_SHOTS) Object.assign(store.state.host,{width:549,height:768,bounds:[0,0,549,768]});
const {
  tasks: [task],
} = store.submitBatch({
  batchName: "测试图片",
  originWindow: "dealer",
  tasks: [
    {
      operation: "edit",
      snapshot: store.state.host,
      modelId: "qwen-image-3.5",
      seat: 0,
      count: 1,
      index: 0,
    },
  ],
});
store.state.host = null; // Changing the foreground document must not invalidate the comparison.
const file = path.join(store.state.settings.galleryDir, "test.png");
writePng(file, makePng(360, 240, [162, 91, 63, 255]));
for (const [seat, modelId] of [[7,"flux"],[6,"hy-image"],[5,"gemini"],[4,"seedream"],[3,"grok"],[2,"doubao-seedream-5.5"],[1,"gpt-image-2.6-sunburst"]]) {
  const id = "img_peer" + seat;
  const peer = {...task, id:"task_peer"+seat, seat, modelId, status:"done",resultIds:[id]};
  store.state.tasks.push(peer);
  store.addGallery({id, file, width:360,height:240, source:"provider",taskId:peer.id,batchId:task.batchId,modelId,seat});
}
const g = store.addGallery({
  file,
  width: 360,
  height: 240,
  source: "provider",
  id: "img_round",
  taskId: task.id,
  batchId: task.batchId,
  modelId: task.modelId,
  round: 1,
  seat: 0,
});
if (process.env.DEALER_RELEASE_SHOTS) {
  for (const [name,target] of [["original-seed",sourceFile],["seed",file]]) {
    require("node:child_process").execFileSync("sips",["-s","format","png","build/slim-art/"+name+"-junior.webp","--out",target]);
  }
  for(const img of store.state.gallery) Object.assign(img,{width:549,height:768});
}
store.updateTask(task.id, {
  status: "done",
  resultIds: [g.id],
  finishedAt: Date.now(),
});
