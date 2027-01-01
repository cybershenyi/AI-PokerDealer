"use strict";
const fs = require("node:fs");
const path = require("node:path");
const {candidate} = require("./rounds");

// Keep local paths outside provider requests and renderer-controlled drafts.
function remember(store, ref, original) {
  const dir = path.join(store.rootDir, "ref-origins");
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  fs.writeFileSync(path.join(dir,path.basename(ref)+".txt"),original,{mode:0o600,flag:"wx"});
}
function origin(store, task, seen = new Set()) {
  if (!task || seen.has(task.id)) return;
  seen.add(task.id);
  const original = task.snapshot?.docPath;
  if (original && path.isAbsolute(original)) return original;
  const prior = id => id && origin(store,store.getTask(store.getGallery(id)?.taskId),seen);
  const parent = prior(task.parentId);
  if (parent) return parent;
  for (const ref of task.refs || []) {
    const inherited = prior(ref.candidateId);
    if (inherited) return inherited;
    const file = path.join(store.rootDir,"ref-origins",path.basename(ref.file)+".txt");
    if (fs.existsSync(file)) return fs.readFileSync(file,"utf8");
  }
}
function copyUnique(src,dir,stem,batch) {
  for (let n=1;n<=10000;n++) {
    const file = path.join(dir,stem+(batch ? "-"+String(n).padStart(2,"0") : n===1?"":"-"+n)+".png");
    try {
      fs.copyFileSync(src,file,fs.constants.COPYFILE_EXCL);
      return file;
    } catch (err) { if (err.code!=="EEXIST") throw err; }
  }
  throw Error("同名文件过多，请更换目录");
}
async function saveBeside(store, dialog, ids) {
  const unique = [...new Set(Array.isArray(ids) ? ids : [ids])];
  if (!unique.length) throw Error("请选择候选图");
  const batch = unique.length > 1;
  const jobs = unique.map(id => {
    const {task} = candidate(store,id);
    const original = origin(store,task);
    const stem = original ? Array.from(path.parse(original).name).slice(0,52).join("")+"-AI"
      : batch ? "AI" : "AI-"+id.replace(/[^a-zA-Z0-9_-]/g,"");
    let dir = original && path.dirname(original);
    if (dir) {
      try { fs.accessSync(dir,fs.constants.W_OK | fs.constants.X_OK); }
      catch { dir = null; }
    }
    return {id,stem,dir};
  });
  // Pick the fallback once, before writing anything, so cancellation is atomic.
  let fallback;
  if (jobs.some(job=>!job.dir)) {
    const r = await dialog.showOpenDialog({properties:["openDirectory"]});
    if (r.canceled || !r.filePaths.length) return {canceled:true};
    fallback = r.filePaths[0];
  }
  const files = [], failed = [];
  for (const {id,stem,dir} of jobs) {
    try {
      const {g} = candidate(store,id);
      const file = copyUnique(g.file,dir || fallback,stem,batch);
      files.push(file);
      store.addHistory({action:"export",file,galleryId:id});
    } catch (error) {
      if (!files.length && !batch) throw error;
      failed.push({id,reason:error.message});
    }
  }
  return {ok:!failed.length,file:files[0],files,failed};
}
module.exports = {remember, saveBeside};
