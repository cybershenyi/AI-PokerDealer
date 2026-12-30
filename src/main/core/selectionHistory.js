"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { PNG } = require("pngjs");

// Only retain metadata for the current app process. Photoshop may reuse document
// IDs after a restart. Never accept paths, coordinates or masks from a web view.
class SelectionHistory {
  constructor(root) {
    this.jobs = path.join(root, "jobs");
    this.docs = new Map();
  }
  focus(pid, doc) {
    const key = pid && doc ? pid + ":" + doc : null;
    const changed = key !== this.key;
    this.key = key;
    if (changed) this.active = false;
    return changed;
  }
  clearSelection(pid, doc) {
    const changed = this.focus(pid, doc) || this.active;
    this.active = false;
    return changed;
  }
  mask(h) {
    const file = path.join(this.jobs, h.token, "mask.png");
    if (!/^\d+_\d+_\d+$/.test(h.token) || path.resolve(h.maskFile) !== file ||
        fs.realpathSync(file) !== path.join(fs.realpathSync(this.jobs),h.token,"mask.png"))
      throw Error("选区蒙版路径无效");
    const mask = PNG.sync.read(fs.readFileSync(file));
    if (mask.width !== h.bounds[2] || mask.height !== h.bounds[3]) throw Error("选区蒙版尺寸不符");
    return mask.data;
  }
  record(h, restored) {
    this.focus(h.psSession, h.docId);
    if (!this.key) return;
    const signature = JSON.stringify([h.docName, h.width, h.height]);
    let group = this.docs.get(this.key);
    if (group?.signature !== signature) {
      group = { signature, list: [], index: -1 };
      this.docs.set(this.key, group);
    }
    this.active = !!h.hasSelection;
    if (!this.active) return;
    const {list,index} = group;
    const current = list[index];
    const at = restored ? list.findIndex(x => x.token === restored.token) : -1;
    let same = false;
    if (at < 0 && current && current.bounds.join() === h.bounds.join()) {
      try { same = this.mask(current).equals(this.mask(h)); } catch {}
    }
    if (at >= 0) group.index = at;
    else if (!same) {
      list.splice(index + 1);
      if (list.length >= 12) list.shift();
      group.index = list.length;
    }
    const {docId,docName,width,height,bounds,token,maskFile,psSession} = h;
    list[group.index] = {docId,docName,width,height,bounds,token,maskFile,psSession};
  }
  target(step) {
    const g = this.docs.get(this.key);
    const n = g?.list.length || 0;
    if (!n || (this.active && n === 1)) return null;
    return g.list[this.active ? (g.index + step + n) % n : g.index];
  }
  nav() {
    const g = this.docs.get(this.key);
    const summary = h => h && ({token:h.token,bounds:h.bounds});
    return {previousSelection:summary(this.target(-1)), nextSelection:summary(this.target(1)),
      selectionNumber:this.active && g ? g.index + 1 : 0, selectionCount:g?.list.length || 0};
  }
  restore(step, token, pid) {
    const h = this.target(step);
    if (!h || h.token !== token || !pid || pid !== h.psSession) throw Error("文档或选区记录已变化，请重新取图");
    return {...h,rectangle:this.mask(h).every(v=>v===255)};
  }
}
module.exports = {SelectionHistory};
