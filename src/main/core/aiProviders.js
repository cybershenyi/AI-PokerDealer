"use strict";
/**
 * Cross-platform AI provider clients & queue.
 * Supports OpenAI-compatible images endpoints and user-defined endpoints/models/keys.
 * Secrets are fetched from the OS credential store only at dispatch time.
 */
const fs = require("fs");
const path = require("path");
const { platform } = require("../platform");
const pcs = require("./pcs");
const { candidate, baseImage } = require("./rounds");
const channels = require("./channels"),
  BUILTIN_PROVIDERS = channels.providers;
function listModels(store) {
  const customs = store.state.settings.customProviders || [];
  return [...(store.catalog || BUILTIN_PROVIDERS), ...customs].map((p) => ({
    ...p,
    models: [
      ...(p.models || []),
      ...(store.state.settings.extraModels?.[p.id] || [])
        .filter((id) => !p.models.some((m) => m.id === id))
        .map(pcs.model),
    ].map((m) => ({
      ...m,
      caps: m.caps || ["textToImage"],
    })),
  }));
}
function findModel(store, providerId, modelId) {
  for (const p of listModels(store)) {
    if (p.id !== providerId) continue;
    const m = (p.models || []).find((x) => x.id === modelId);
    if (m) return { provider: p, model: m };
  }
  return null;
}
function capabilityReport(store, task) {
  const found = findModel(store, task.providerId, task.modelId);
  if (!found) return { ok: false, reason: "未找到所选服务商/模型配置" };
  const caps = found.model.caps || [];
  const needed = [];
  if (task.operation === "create" || task.operation === "generate")
    needed.push("textToImage");
  else needed.push("imageEdit");
  if (task.maskRequired && !caps.includes("mask")) needed.push("mask");
  if (task.refs && task.refs.length && !caps.includes("reference"))
    needed.push("reference");
  const missing = needed.filter((c) => !caps.includes(c));
  if (missing.length)
    return {
      ok: false,
      provider: found.provider,
      model: found.model,
      reason:
        "模型缺少能力：" + missing.join("、") + "；已阻止静默改为整图生成",
    };
  return { ok: true, provider: found.provider, model: found.model };
}

class ProviderEngine {
  constructor(store, bus) {
    this.store = store;
    this.bus = bus || (() => {});
    this.controllers = new Map();
    this.platform = platform();
  }

  _emit(type, payload) {
    try {
      this.bus({ type, ...payload });
    } catch (_) {}
  }

  enqueue(tasks) {
    for (const task of tasks) {
      if (task.status === "queued")
        this.dispatch(task).finally(() => this._emit("update", {}));
    }
  }
  /** Dispatch one immutable task snapshot; returns array of gallery entries. */
  async dispatch(task) {
    if (task.status !== "queued" || !task.id || this.controllers.has(task.id))
      return [];
    const abort = new AbortController();
    this.controllers.set(task.id, abort);
    this.store.updateTask(task.id, { status: "generating" });
    this._emit("started", {});
    try {
      const outputs = await this._remoteOutputs(
        task,
        AbortSignal.any([abort.signal, AbortSignal.timeout(600000)]),
      );
      // Late result after cancellation must not write back or enter gallery
      if (task.status === "stopped" || task.status === "cancelled") return [];
      if (task.status === "statusUnknown") return [];
      if (!outputs.length) throw new Error("未收到可用图片");
      const entries = [];
      for (let i = 0; i < outputs.length; i++) {
        const o = outputs[i];
        const file = path.join(
          this.store.state.settings.galleryDir,
          `${task.batchId}_${task.seat}_${task.index}_${i + 1}.png`,
        );
        fs.writeFileSync(file, o.buffer);
        let writebackFile;
        if (o.full) {
          writebackFile = file.replace(/\.png$/, "_full.png");
          fs.writeFileSync(writebackFile, o.full);
        }
        const g = this.store.addGallery({
          writebackFile,
          file,
          width: o.width,
          height: o.height,
          source: "provider",
          providerId: task.providerId,
          modelId: task.modelId,
          batchId: task.batchId,
          seat: task.seat,
          subIndex: i + 1,
          taskId: task.id,
          parentId: task.parentId ?? null,
          round: task.round || 1,
          crop: task.snapshot ? task.snapshot.crop : null,
        });
        entries.push(g);
      }
      this.store.updateTask(task.id, {
        status: "done",
        finishedAt: Date.now(),
        resultIds: entries.map((e) => e.id),
        costSource: task.costSource || "unknown",
      });
      this._emit("task-done", { taskId: task.id, entries });
      return entries;
    } catch (e) {
      if (abort.signal.aborted || task.status === "stopped") {
        this.store.updateTask(task.id, {
          status: "stopped",
          finishedAt: Date.now(),
        });
        return [];
      }
      this.store.updateTask(task.id, {
        status: task.requestedAt && !e.definite ? "statusUnknown" : "failed",
        error: String(e.message || e).slice(0, 300),
        finishedAt: Date.now(),
      });
      this._emit("task-error", {
        taskId: task.id,
        error: String(e.message || e),
      });
      return [];
    } finally {
      this.controllers.delete(task.id);
    }
  }

  async _remoteOutputs(task, signal) {
    const cap = task.channel
      ? { ok: true, provider: task.channel }
      : capabilityReport(this.store, task);
    if (!cap.ok) throw new Error(cap.reason);

    const input = task.parentId
      ? baseImage(candidate(this.store, task.parentId).g, task.snapshot)
      : task.snapshot?.sourceFile;
    if (
      ((task.parentId || task.baseFile) && task.baseFile !== input) ||
      (task.operation === "edit" && (!input || !fs.existsSync(input))) ||
      (task.snapshot && !fs.existsSync(task.snapshot.sourceFile))
    )
      throw new Error("编辑源图丢失，已阻止提交");
    if (
      task.maskRequired &&
      (!task.snapshot?.maskFile || !fs.existsSync(task.snapshot.maskFile))
    )
      throw new Error("选区蒙版丢失，已阻止提交");
    const current = listModels(this.store).find(
      (p) => p.id === task.providerId,
    );
    if (
      !current ||
      cap.provider.baseUrl !== current.baseUrl ||
      current.protocol !== cap.provider.protocol
    )
      throw Error("配置已变更，请重新确认接口");
    const apiKey =
      (await this.store.getApiKey(task.providerId)) ||
      (await pcs.credential(this.store, current, true));
    if (!apiKey)
      throw new Error(
        "该服务商尚未填写密钥：请在设置中填写（仅存系统凭据存储）",
      );
    signal.throwIfAborted();
    const baseUrl = (cap.provider.baseUrl || "").replace(/\/+$/, "");

    const req = channels.request(task, cap.provider, apiKey);
    signal.throwIfAborted();
    this.store.updateTask(task.id, {
      requestedAt: Date.now(),
      providerEndpoint: baseUrl,
    });
    let data;
    if (req.asyncTask) {
      data = await channels.hiapi(req, signal, (id) =>
        this.store.updateTask(task.id, { providerTaskId: id }),
      );
    } else {
      const r = await fetch(req.url, { ...req.options, signal });
      data = await r.json().catch(() => ({}));
      signal.throwIfAborted();
      if (!r.ok)
        throw Object.assign(
          Error(
            "服务商 HTTP " +
              r.status +
              " " +
              String(data.error?.message || data.message || "")
                .replaceAll(apiKey, "***")
                .slice(0, 160),
          ),
          { definite: r.status >= 400 && r.status < 500 && r.status !== 408 },
        );
    }
    this.store.updateTask(task.id, {
      status: "downloading",
      providerTaskId:
        data.id ||
        data.request_id ||
        data.responseId ||
        data.output?.task_id ||
        null,
    });
    this._emit("downloading", {});
    const items = channels.unpack(data);
    if (!items.length) {
      this.store.updateTask(task.id, {
        status: "statusUnknown",
        error: "服务商没有返回图片。",
      });
      this._emit("task-pending", { taskId: task.id });
      return [];
    }
    const outputs = [];
    for (const it of items.slice(0, task.count || 1)) {
      let buf;
      if (it.b64_json) buf = Buffer.from(it.b64_json, "base64");
      else if (it.url) {
        if (new URL(it.url).protocol !== "https:")
          throw Error("结果地址需要 HTTPS");
        const resp = await fetch(it.url, { signal, redirect: "error" });
        if (!resp.ok) throw new Error("结果下载失败：HTTP " + resp.status);
        buf = Buffer.from(await resp.arrayBuffer());
      } else continue;
      signal.throwIfAborted();
      outputs.push(channels.output(task, buf));
    }
    if (data.usage && typeof data.usage.total_cost === "number") {
      this.store.updateTask(task.id, {
        cost: data.usage.total_cost,
        costSource: "actual",
      });
      this.store.addCost({
        providerId: task.providerId,
        modelId: task.modelId,
        amount: data.usage.total_cost,
        source: "actual",
      });
    }
    return outputs;
  }

  stop(taskId) {
    if (
      !["queued", "generating", "downloading"].includes(
        this.store.getTask(taskId)?.status,
      )
    )
      return;
    const c = this.controllers.get(taskId);
    if (c) c.abort();
    this.store.updateTask(taskId, {
      status: "stopped",
      finishedAt: Date.now(),
    });
    this._emit("task-stopped", { taskId });
  }
  stopBatch(batchId) {
    for (const t of this.store.tasksByBatch(batchId)) this.stop(t.id);
  }
}

module.exports = {
  ProviderEngine,
  BUILTIN_PROVIDERS,
  listModels,
  findModel,
  capabilityReport,
};
