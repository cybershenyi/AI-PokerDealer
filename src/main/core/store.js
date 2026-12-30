'use strict';
/** Single shared data store for all three windows; atomic persistence + task snapshot isolation. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { platform } = require('../platform');

const SERVICE = 'AI发牌手';

function defaultState(rootDir) {
  return {
    version: 1,
    settings: {
      theme: 'light',
      galleryDir: path.join(rootDir, 'gallery'),
      selectedPhotoshopId: '',
      alwaysOnTop: true,
      showAnimations: true,
      customProviders: [],
    },
    windows: {
      tool: { x: 40, y: 120, width: 340, height: 720, open: false, alwaysOnTop: false },
      dealer: { x: 420, y: 80, width: 1180, height: 800, open: false },
      studio: { x: 80, y: 60, width: 1280, height: 860, open: false },
    },
    drafts: {
      tool: { mode: 'edit', source: 'currentLayer', prompt: '', models: [], params: {}, refs: [], expanded: 0 },
      dealer: { prompt: '', seats: [], refs: [] },
      studio: { prompt: '', models: [], ratio: '1:1', size: '1024x1024', quality: 'standard', perModel: 1, refs: [], useCurrent: false },
    },
    filters: { tool: 'all', dealer: 'all', studio: 'all' },
    selectedCandidates: [],
    prompts: [
      { id: 'p1', title: '暗红帆布', text: '把白帆改成暗红色帆布，保留褶皱和缆绳' },
      { id: 'p2', title: '去除杂物', text: '移除选区中的杂物，保持背景纹理与光照一致' },
    ],
    tasks: [],          // immutable snapshots submitted at click time
    batches: [],        // batch metadata
    gallery: [],        // { id, file, thumb, width, height, source, batchId, seat, index, createdAt, deleted }
    history: [],        // writeback / export / cost audit
    costs: [],          // { provider, model, amount, source: 'actual'|'estimated'|'unknown' }
    host: null,         // last Photoshop handoff target info (never guessed)
  };
}

class Store {
  constructor(rootDir) {
    this.platform = platform();
    this.rootDir = rootDir || this.platform.appSupportDir();
    fs.mkdirSync(this.rootDir, { recursive: true, mode: 0o700 });
    this.file = path.join(this.rootDir, 'state.json');
    this.state = this._load();
    for (const t of this.state.tasks) {
      if (['queued','generating','downloading'].includes(t.status)) {
        t.status = 'statusUnknown';
        t.error = '运行中断，请核对状态，未重新提交';
      }
    }
    fs.mkdirSync(this.state.settings.galleryDir, { recursive: true });
  }

  _load() {
    const base = defaultState(this.rootDir);
    if (!fs.existsSync(this.file)) return base;
    try {
      const disk = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return {
        ...base, ...disk,
        settings: { ...base.settings, ...(disk.settings || {}) },
        windows: { ...base.windows, ...(disk.windows || {}) },
        drafts: { ...base.drafts, ...(disk.drafts || {}) },
        filters: { ...base.filters, ...(disk.filters || {}) },
      };
    } catch (_) { return base; }
  }

  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  get(pathStr) {
    return pathStr.split('.').reduce((o, k) => (o ? o[k] : undefined), this.state);
  }
  set(pathStr, value) {
    const keys = pathStr.split('.');
    let o = this.state;
    for (let i = 0; i < keys.length - 1; i++) {
      if (!o[keys[i]]) o[keys[i]] = {};
      o = o[keys[i]];
    }
    o[keys[keys.length - 1]] = value;
    this.save();
  }
  patch(pathStr, obj) {
    const cur = this.get(pathStr) || {};
    this.set(pathStr, { ...cur, ...obj });
  }

  // Credentials: secret values NEVER enter state.json or logs
  async setApiKey(providerId, key) {
    if (!key) return this.platform.deleteSecret(SERVICE, 'apikey:' + providerId);
    return this.platform.setSecret(SERVICE, 'apikey:' + providerId, key);
  }
  async getApiKey(providerId) { return this.platform.getSecret(SERVICE, 'apikey:' + providerId); }
  hasApiKeyRef(providerId) { return (this.state.settings.customProviders || []).some(p => p.id === providerId); }

  newId(prefix = 'id') {
    return prefix + '_' + Date.now().toString(36) + '_' + crypto.randomBytes(4).toString('hex');
  }

  /** Submit a batch: deep-freeze input snapshot so later UI edits cannot alter queued tasks. */
  submitBatch({ tasks, batchName, originWindow }) {
    const batchId = this.newId('batch');
    const {sameCapture} = require('./target');
    const {prepare} = require('./rounds');
    const frozen = JSON.parse(JSON.stringify(tasks)).map(t => prepare(this, t));
    for (const t of frozen) {
      t.id = this.newId('task');
      if (t.snapshot) t.fusion = structuredClone(this.state.settings.fusion || {edge:100,deep:0});
      if (!t.parentId && t.snapshot) {
        if (!sameCapture(t.snapshot, this.state.host)) throw new Error('取图目标已变化，请刷新');
        t.snapshot = structuredClone(this.state.host);
      }
      t.batchId = batchId;
      t.status = 'queued';
      t.createdAt = Date.now();
      t.requestedAt = null;
      t.finishedAt = null;
      t.costSource = 'unknown';
      t.cost = null;
      t.writeback = [];
    }
    this.state.tasks.push(...frozen);
    this.state.batches.unshift({ id: batchId, name: batchName, originWindow, createdAt: Date.now(), taskIds: frozen.map(t => t.id) });
    this.save();
    return { batchId, tasks: frozen };
  }

  updateTask(id, patch) {
    const t = this.state.tasks.find(x => x.id === id);
    if (!t) return null;
    Object.assign(t, patch);
    this.save();
    return t;
  }

  getTask(id) { return this.state.tasks.find(x => x.id === id) || null; }
  getBatch(id) { return this.state.batches.find(x => x.id === id) || null; }
  tasksByBatch(batchId) { return this.state.tasks.filter(t => t.batchId === batchId); }

  addGallery(item) {
    const entry = { id: this.newId('img'), createdAt: Date.now(), deleted: false, ...item };
    this.state.gallery.unshift(entry);
    this.save();
    return entry;
  }
  getGallery(id) { return this.state.gallery.find(g => g.id === id) || null; }
  markGalleryDeleted(id) { const g = this.getGallery(id); if (g) { g.deleted = true; this.save(); } }
  clearGalleryView() { this.state.selectedCandidates = []; this.save(); }

  addHistory(entry) {
    this.state.history.unshift({ id: this.newId('hist'), createdAt: Date.now(), ...entry });
    if (this.state.history.length > 500) this.state.history.length = 500;
    this.save();
  }
  addCost(entry) { this.state.costs.push({ createdAt: Date.now(), ...entry }); this.save(); }
}

module.exports = { Store, SERVICE };
