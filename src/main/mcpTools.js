"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const { listModels, capabilityReport } = require("./core/aiProviders");
const { resolveTarget } = require("./core/target");
const { valid: validModel } = require("./core/pcs");
const { version } = require("../../package.json");

const token = {
  type: "string",
  pattern: "^[0-9]{10,16}_[0-9]{1,12}_[0-9]{1,12}$",
};
const id = (prefix) => ({
  type: "string",
  pattern: "^" + prefix + "_[a-z0-9_]{1,80}$",
});
const choice = (...values) => ({ type: "string", enum: values });
const quantity = (maximum) => ({ type: "integer", minimum: 1, maximum });
const array = (items, maxItems) => ({
  type: "array",
  items,
  minItems: 1,
  maxItems,
});
const object = (properties, required = Object.keys(properties)) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

const percent = { type: "integer", minimum: 0, maximum: 100 };
const fusionSchema = {
  ...object({
    edge: { ...percent, description: "边缘融合百分比" },
    deep: { ...percent, description: "深度融合，置入时在单层蒙版内渐变" },
  }, ["edge"]),
  description: "仅用于本次操作。省略时使用应用内设置，无选区时关闭融合。",
};

class ToolError extends Error {
  constructor(message, status = "BLOCKED") {
    super(message);
    this.status = status;
  }
}

function check(condition, message, status) {
  if (!condition) throw new ToolError(message, status);
}

// Validate the same restricted schema that tools/list exposes. MCP clients may
// send JSON directly without running their own schema checks.
function valid(schema, value) {
  switch (schema.type) {
    case "object":
      return (
        value !== null &&
        typeof value === "object" &&
        Object.getPrototypeOf(value) === Object.prototype &&
        schema.required.every((k) => Object.hasOwn(value, k)) &&
        Object.keys(value).every(
          (k) =>
            Object.hasOwn(schema.properties, k) &&
            valid(schema.properties[k], value[k]),
        )
      );
    case "array":
      return (
        Array.isArray(value) &&
        value.length >= schema.minItems &&
        value.length <= schema.maxItems &&
        value.every((x) => valid(schema.items, x))
      );
    case "integer":
      return (
        Number.isInteger(value) &&
        value >= schema.minimum &&
        value <= schema.maximum
      );
    case "string":
      return (
        typeof value === "string" &&
        !!value.trim() &&
        (!schema.enum || schema.enum.includes(value)) &&
        (!schema.maxLength || value.length <= schema.maxLength) &&
        (!schema.pattern || new RegExp(schema.pattern).test(value))
      );
    default:
      return false;
  }
}

function reply(body, image) {
  const content = [{ type: "text", text: JSON.stringify(body) }];
  if (image)
    content.push({
      type: "image",
      mimeType: "image/png",
      data: image.toString("base64"),
    });
  return body.ok ? { content } : { content, isError: true };
}

const running = (task) =>
  ["queued", "generating", "downloading"].includes(task?.status);
const label = (name) =>
  String(name || "")
    .split(/[\\/]/)
    .pop()
    .replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, " ")
    .slice(0, 160);

function hostInfo(h) {
  if (
    !h ||
    !valid(token, h.token) ||
    ![h.docId, h.sourceLayerId, h.width, h.height].every(
      Number.isSafeInteger,
    ) ||
    !Array.isArray(h.bounds) ||
    h.bounds.length !== 4 ||
    !h.bounds.every(Number.isSafeInteger)
  )
    return null;
  return {
    token: h.token,
    docId: h.docId,
    docName: label(h.docName),
    width: h.width,
    height: h.height,
    sourceLayerId: h.sourceLayerId,
    hasSelection: !!h.hasSelection,
    bounds: h.bounds,
  };
}

function describe(h) {
  return `《${label(h.docName)}》（文档 ${h.docId}）${h.hasSelection ? "选区" : "整图"} ${h.bounds[2]} × ${h.bounds[3]}，位置 (${h.bounds[0]}, ${h.bounds[1]})`;
}

// No path is accepted from the caller. Even stored images must resolve to the
// exact files created by the bridge or gallery, including through symlinks.
function imageFile(dir, file, relative) {
  let allowed = false;
  try {
    allowed =
      path.resolve(file) === path.resolve(dir, relative) &&
      fs.realpathSync(file) === path.join(fs.realpathSync(dir), relative) &&
      fs.lstatSync(file).isFile();
  } catch {}
  check(allowed, "图像文件缺失或路径不符合应用记录，请重新取图或生成。");
  return file;
}

function preview(file, info) {
  if (process.env.DEALER_APP && !process.versions.electron) {
    const data = require("../mac/png")(fs.readFileSync(file), 640);
    return reply(
      {
        ok: true,
        ...info,
        width: data.readUInt32BE(16),
        height: data.readUInt32BE(20),
      },
      data,
    );
  }
  let img = require("electron").nativeImage.createFromPath(file);
  check(!img.isEmpty(), "无法打开预览图。");
  const { width, height } = img.getSize();
  if (Math.max(width, height) > 640)
    img = img.resize(width > height ? { width: 640 } : { height: 640 });
  return reply({ ok: true, ...info, ...img.getSize() }, img.toPNG());
}

function fusionText(host, fusion) {
  return `边缘融合 ${fusion.edge}%${host.hasSelection ? ` · 深度融合 ${fusion.deep}%` : "（无选区，已关闭融合）"}`;
}

function writeResult(result, host, count, fusion) {
  const errors = {
    DOC_NOT_FOUND: "原文档已关闭或会话已更换。",
    CANVAS_CHANGED: "画布尺寸已变化。",
    SOURCE_LAYER_MISSING: "来源图层已删除。",
    SOURCE_CHANGED: "原文档已被编辑，请重新取图。",
    NO_PHOTOSHOP: "未找到 Photoshop。",
    DISPATCH_FAILED: "无法唤起 Photoshop。",
    TIMEOUT: "置入超时，请在 Photoshop 核对图层后再决定是否重试。",
  };
  if (!result?.ok) {
    if (Object.hasOwn(errors, result?.status))
      throw new ToolError(errors[result.status], result.status);
    throw new ToolError(
      "置入未获确认，请在 Photoshop 核对结果。",
      "WRITE_FAILED",
    );
  }
  check(
    result.status === "OK" &&
      result.docId === host.docId &&
      result.createdLayers?.length === count,
    "置入结果与目标不一致，请核对图层，勿直接重试。",
    "UNKNOWN_RESULT",
  );
  return reply({
    ok: true,
    status: "OK",
    docId: host.docId,
    fusion,
    createdLayers: result.createdLayers.map((l) => ({ name: label(l.name) })),
  });
}

function create({ store, engine, bridge, capture, submit, approve, show, control }) {
  const handlers = new Map();
  const tools = [];
  let busy = false;

  function tool(name, description, inputSchema, run, readOnly = false) {
    const annotations = {
      readOnlyHint: readOnly,
      openWorldHint: name === "submit_jobs",
      destructiveHint: name === "cancel_job",
    };
    tools.push({ name, description, inputSchema, annotations });
    handlers.set(name, { inputSchema, run, readOnly });
  }

  async function call(name, args = {}) {
    try {
      const entry = handlers.get(name);
      check(entry, "未知工具。", "UNKNOWN_TOOL");
      check(
        valid(entry.inputSchema, args),
        "参数不符合工具定义，请检查字段、类型和取值范围。",
        "INVALID_ARGUMENTS",
      );
      if (entry.readOnly) return await entry.run(args);
      check(!busy, "上一项操作尚未完成。", "BUSY");
      busy = true;
      try {
        return await entry.run(structuredClone(args));
      } finally {
        busy = false;
      }
    } catch (error) {
      // Raw Electron, filesystem, JSX and provider errors may contain secrets.
      const safe =
        error instanceof ToolError
          ? error
          : new ToolError(
              "操作未获确认，请在 AI发牌手 中核对状态后再试。",
              "ERROR",
            );
      return reply({ ok: false, status: safe.status, message: safe.message });
    }
  }

  async function confirm(title, detail) {
    check(
      (await approve(title, detail)) === true,
      "用户未批准，本次操作已取消。",
      "DECLINED",
    );
  }

  function current(expected) {
    const h = store.state.host;
    check(
      h && valid(token, expected) && expected === h.token,
      "取图已更换或不存在，请重新调用 photoshop_capture。",
      "STALE_CAPTURE",
    );
    check(
      hostInfo(h) &&
        h.bounds[0] >= 0 &&
        h.bounds[1] >= 0 &&
        h.bounds[2] > 0 &&
        h.bounds[3] > 0 &&
        h.bounds[0] + h.bounds[2] <= h.width &&
        h.bounds[1] + h.bounds[3] <= h.height,
      "取图范围无效，请重新取图。",
    );
    const folder = path.join("jobs", expected);
    imageFile(bridge.root, h.sourceFile, path.join(folder, "source.png"));
    imageFile(bridge.root, h.maskFile, path.join(folder, "mask.png"));
    return h;
  }

  function writeTarget(expected) {
    check(!bridge.writing, "正在置入 Photoshop。", "BUSY");
    const h = current(expected);
    // The bridge writes compensated masks beside the original mask.
    for (const file of ["mask_ps.png", "deep_ps.png"]) {
      const dest = path.join(path.dirname(h.maskFile), file);
      const prior = fs.lstatSync(dest, { throwIfNoEntry: false });
      check(
        !prior || (prior.isFile() && prior.nlink === 1),
        "蒙版输出路径异常，请重新取图。",
      );
    }
    return h;
  }

  function fusionFor(host, requested) {
    if (!host.hasSelection) return { edge: 0, deep: 0 };
    const settings = requested ?? store.state.settings.fusion;
    // Bind the write to the values shown in the confirmation dialog, even if
    // the app's settings change while the dialog is open.
    return valid(fusionSchema, settings)
      ? { edge: settings.edge, deep: settings.deep ?? 0 }
      : { edge: 100, deep: 0 };
  }

  function candidate(galleryId) {
    const g = store.getGallery(galleryId);
    const t = g && store.getTask(g.taskId);
    check(
      g &&
        !g.deleted &&
        t?.status === "done" &&
        t.resultIds?.includes(galleryId) &&
        t.batchId === g.batchId &&
        t.seat === g.seat &&
        valid(id("batch"), g.batchId) &&
        [g.seat, t.index, g.subIndex].every(Number.isSafeInteger),
      "候选图已删除或来源无法核实。",
    );
    const dir = store.state.settings.galleryDir;
    const stem = `${g.batchId}_${g.seat}_${t.index}_${g.subIndex}`;
    imageFile(dir, g.file, stem + ".png");
    if (g.writebackFile) imageFile(dir, g.writebackFile, stem + "_full.png");
    return g;
  }

  function job(t) {
    const resultIds = (t.resultIds || []).filter((gid) => {
      const g = store.getGallery(gid);
      return g && !g.deleted && g.taskId === t.id;
    });
    return {
      id: t.id,
      batchId: t.batchId,
      providerId: t.providerId,
      modelId: t.modelId,
      operation: t.operation,
      count: t.count,
      status: t.status,
      resultIds,
      ...(t.status === "statusUnknown"
        ? { message: "没有收到完整结果，无法确认是否扣费。请先查看服务商的用量记录，再决定是否重试。" }
        : {}),
      ...(t.status === "failed"
        ? { message: "请在应用任务记录中检查失败原因。" }
        : {}),
    };
  }

  async function applyControl(command) {
    check(control && await control(command), "未执行。请检查窗口、弹窗和席位编号。", "UNAVAILABLE");
    return reply({ok:true});
  }
  tool("set_card", "设置牌桌席位，编号从 1 开始。front 参与生成，back 翻回背面。moveTo 将整张卡移到指定席。providerId 和 modelId 来自 list_models。豆姐用 seed，Seed 用 original-seed。upload 仅打开本机选图器。",
    object({seat:quantity(8), face:choice("front","back"), units:quantity(4),
      moveTo:quantity(8),providerId:{type:"string",maxLength:100},modelId:{type:"string",maxLength:160},
      style:choice("auto","icon","art","character","upload","seed","original-seed")}, ["seat"]),
    args => {
      check(Object.keys(args).length>1, "请指定卡面、朝向或张数。");
      return applyControl({op:"card", ...args});
    });
  tool("set_interface", "设置主题、语言、融合或小面板。scale 为百分比，指定 main 或 panel。settings 打开设置。updates 配合 check 或 notes 检查更新或查看日志。slots 切换席数，selection 切换文档内选区，compare 设置对比，place_confirm 仅控制手动置入。",
    object({op:choice("updates","slots","compare","selection","place_confirm","theme","language","scale","panel","settings","quit_with_photoshop","fusion"),
      value:{type:"string",maxLength:24},window:choice("main","panel"), fusion:fusionSchema}, ["op"]),
    args => {
      const options = {updates:["check","notes"],slots:["2","4","6","8"],compare:["pair","wipe"],selection:["previous","next"],place_confirm:["on","off"],theme:["light","dark"],language:["zh-CN","zh-Hant","en","ja","ko"],
        scale:["50","60","70","80","90","100","110","120","130","140","150"],panel:["detach","dock","collapse","focus","pin"],
        quit_with_photoshop:["on","off"]};
      check(args.op === "settings" || (args.op === "fusion" ? !!args.fusion : options[args.op]?.includes(args.value)), "参数与操作不匹配。","INVALID_ARGUMENTS");
      return applyControl(args);
    });
  tool(
    "get_status",
    "查看版本、安装的 Photoshop、上次取图和运行中任务数。上次取图不代表当前活动文档。",
    object({}),
    () => {
      const ps = bridge.selectedPhotoshop();
      return reply({
        ok: true,
        version,
        photoshop: ps ? { name: label(ps.name), version: ps.version } : null,
        host: hostInfo(store.state.host),
        running: store.state.tasks.filter(running).length,
      });
    },
    true,
  );

  tool(
    "list_models",
    "列出应用中的服务商、模型 ID 和能力，不读取密钥。",
    object({}),
    () => {
      const providers = listModels(store).map((p) => ({
        id: p.id,
        name: label(p.name),
        models: p.models
          .filter((m) => validModel(m.id))
          .map((m) => ({ id: m.id, caps: m.caps })),
      }));
      return reply({ ok: true, providers });
    },
    true,
  );

  tool(
    "show_window",
    "打开贴边面板 tool、发牌手 dealer 或创作台 studio。",
    object({ view: choice("tool", "dealer", "studio") }),
    async ({ view }) => {
      await show(view);
      return reply({ ok: true, view });
    },
  );

  tool(
    "photoshop_capture",
    "从 Photoshop 的 RGB 8 位文档取选区及蒙版，无选区时取整图。仅返回信息和 host.token，不调用模型。",
    object({}),
    async () => {
      check(!bridge.writing, "正在置入 Photoshop。", "BUSY");
      await confirm("允许 MCP 从 Photoshop 取图？", "将读取当前选区，无选区时读取整张画布。");
      const previous = store.state.host?.token;
      let h;
      try {
        h = await capture();
      } catch (error) {
        // Echo only known, fixed application messages, never JSX diagnostics.
        const allowed = [
          "请先在 Photoshop 打开文档",
          "请先使用 RGB 8 位文档副本",
          "没有找到 Photoshop",
          "请等待 Photoshop 完成当前操作",
          "未能唤起 Photoshop",
        ];
        throw new ToolError(
          allowed.includes(error?.message)
            ? error.message
            : "未能取图，请检查 Photoshop 自动化权限，确认已打开 RGB 8 位文档。",
          "CAPTURE_FAILED",
        );
      }
      check(
        h?.token && h.token !== previous,
        "没有收到新的取图，请检查 Photoshop 文档或脚本权限。",
      );
      return reply({ ok: true, host: hostInfo(current(h.token)) });
    },
  );

  tool(
    "photoshop_preview",
    "返回该 token 对应的最新取图缩略图。source 为选区外接矩形或整图，mask 为蒙版。最长边 640 像素。",
    object({ token, kind: choice("source", "mask") }, ["token"]),
    async ({ token, kind = "source" }) => {
      current(token);
      await confirm("允许 MCP 读取缩略图？", kind === "mask" ? "Photoshop 选区蒙版" : "Photoshop 取图");
      const h = current(token);
      return preview(kind === "mask" ? h.maskFile : h.sourceFile, {
        token,
        kind,
      });
    },
    true,
  );

  tool(
    "photoshop_duplicate_selection",
    "本机确认后，将本次选区的合成像素和蒙版在原文档原位复制为新图层。需要有效选区，不调用模型。",
    object({ token, fusion: fusionSchema }, ["token"]),
    async ({ token, fusion }) => {
      const h = structuredClone(writeTarget(token));
      check(
        h.hasSelection === true,
        "没有有效选区，请先在 Photoshop 创建选区并重新取图。",
      );
      const applied = fusionFor(h, fusion);
      await confirm(
        "确认复制 Photoshop 选区",
        `${describe(h)}\n${fusionText(h, applied)}\n在原文档新建一个带蒙版的选区副本，可撤销。仅在本机处理，不调用模型。`,
      );
      check(
        isDeepStrictEqual(writeTarget(token), h),
        "取图已变化，请重新取图。",
      );
      // Use the bridge's document/history/signature checks and shared write
      // lock without inventing a gallery result or a paid generation task.
      bridge.writing = true;
      try {
        const result = await bridge._writeValidated(
          { host: h, items: [{ file: h.sourceFile, modelId: "选区副本" }] },
          "AI发牌手 · 复制选区",
          applied,
        );
        return writeResult(result, h, 1, applied);
      } finally {
        bridge.writing = false;
      }
    },
  );

  const model = object(
    {
      providerId: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,100}$" },
      modelId: { type: "string", maxLength: 160 },
      count: quantity(4),
    },
    ["providerId", "modelId"],
  );
  tool(
    "submit_jobs",
    "提交 1–8 个模型，每个 1–4 张，需本机确认，可能计费。edit 必填取图 token，将发送选区外接矩形或整图。create 只发送文本，可选 size。返回 batchId 和 tasks，随后用 list_jobs 查询。",
    object(
      {
        operation: choice("edit", "create"),
        prompt: { type: "string", maxLength: 4000 },
        models: array(model, 8),
        token,
        size: choice("1024x1024", "1536x1024", "1024x1536"),
      },
      ["operation", "prompt", "models"],
    ),
    async ({ operation, prompt, models, token, size }) => {
      const edit = operation === "edit";
      check(
        edit ? token && !size : !token,
        "编辑需提供 token 且无需 size，创作请省略 token。",
      );
      const snapshot = edit ? structuredClone(current(token)) : null;
      const specs = models.map(({ providerId, modelId, count = 1 }, seat) => ({
        providerId,
        modelId,
        count,
        seat,
        operation,
        prompt: prompt.trim(),
        snapshot,
        maskRequired: !!snapshot?.hasSelection,
        refs: [],
        size: size || "1024x1024",
        originWindow: edit ? "tool" : "studio",
        batchName: "AI发牌手 · MCP",
      }));
      check(
        new Set(specs.map((t) => JSON.stringify([t.providerId, t.modelId])))
          .size === specs.length,
        "请勿重复选择同一模型。",
      );
      function channels() {
        return specs.map((t) => {
          const c = capabilityReport(store, t);
          check(
            validModel(t.modelId) && c.ok,
            "模型不存在或不支持本次操作，请用 list_models 核对。",
          );
          const url = new URL(c.provider.baseUrl);
          check(
            url.protocol === "https:" &&
              !url.username &&
              !url.password &&
              !url.search &&
              !url.hash,
            "请在应用中核对服务商接口。",
          );
          return c.provider;
        });
      }
      const destinations = channels();
      const total = specs.reduce((sum, t) => sum + t.count, 0);
      const lines = specs.map(
        (t, i) =>
          `${label(destinations[i].name)}（${new URL(destinations[i].baseUrl).host}） · ${t.modelId} × ${t.count}`,
      );
      const source = snapshot
        ? `发送${describe(snapshot)}的像素，包含选区外接矩形内的内容。`
        : `仅发送文本，目标尺寸 ${specs[0].size}。`;
      await confirm(
        "确认提交 AI 生成任务",
        `共 ${total} 张，按服务商标准计费。\n${lines.join("\n")}\n${source}\n提示词 ${JSON.stringify(specs[0].prompt)}`,
      );
      if (snapshot)
        check(
          isDeepStrictEqual(current(token), snapshot),
          "取图已更换，请重新确认。",
        );
      check(
        isDeepStrictEqual(destinations, channels()),
        "服务商配置已变化，请重新确认。",
      );
      const tasks = await submit(specs);
      return reply({
        ok: true,
        batchId: tasks[0].batchId,
        tasks: tasks.map(job),
      });
    },
  );

  tool(
    "list_jobs",
    "按时间从新到旧列出任务及可用候选图 resultIds。可按 batchId 或 taskId 筛选，默认 32 条。",
    object(
      { batchId: id("batch"), taskId: id("task"), limit: quantity(100) },
      [],
    ),
    ({ batchId, taskId, limit = 32 }) => {
      const tasks = store.state.tasks.filter(
        (t) =>
          (!batchId || t.batchId === batchId) && (!taskId || t.id === taskId),
      );
      return reply({ ok: true, tasks: tasks.slice(-limit).reverse().map(job) });
    },
    true,
  );

  tool(
    "cancel_job",
    "停止指定的排队或运行中任务，已发出的请求仍可能计费。",
    object({ taskId: id("task") }),
    async ({ taskId }) => {
      const task = store.getTask(taskId);
      check(running(task), "任务不存在或已结束。");
      await confirm("允许 MCP 停止任务？", "已发出的请求仍可能计费。");
      check(running(store.getTask(taskId)), "任务不存在或已结束。");
      await engine.stop(taskId);
      return reply({ ok: true, task: job(store.getTask(taskId)) });
    },
  );

  tool(
    "candidate_preview",
    "按 list_jobs 返回的候选图 ID 获取最长边 640 像素的缩略图。",
    object({ galleryId: id("img") }),
    async ({ galleryId }) => {
      candidate(galleryId);
      await confirm("允许 MCP 读取缩略图？", "将返回所选候选图的缩略图。");
      return preview(candidate(galleryId).file, { galleryId });
    },
    true,
  );

  tool(
    "photoshop_writeback",
    "本机确认后，将同一次取图的候选图置入原 Photoshop 文档为新图层，首层可见。传入 list_jobs 中的 resultIds。",
    object({ galleryIds: array(id("img"), 32), fusion: fusionSchema }, [
      "galleryIds",
    ]),
    async ({ galleryIds, fusion }) => {
      function target() {
        const result = resolveTarget(store, galleryIds);
        check(result.ok, "候选图不可置入，请核对同次取图、尺寸及候选图状态。");
        check(
          isDeepStrictEqual(writeTarget(result.host.token), result.host),
          "取图已更换，请重新核对目标。",
        );
        galleryIds.forEach(candidate);
        return result;
      }
      const before = structuredClone(target());
      const applied = fusionFor(before.host, fusion);
      await confirm(
        "确认置入 Photoshop",
        `${describe(before.host)}\n${fusionText(before.host, applied)}\n新增 ${galleryIds.length} 个带蒙版的图层，首层可见，可撤销。\n${before.items.map((g) => g.modelId + " · " + g.id).join("\n")}`,
      );
      check(isDeepStrictEqual(before, target()), "目标已变化，请重新确认。");
      return writeResult(
        await bridge.writeback(galleryIds, "AI发牌手 · MCP", applied),
        before.host,
        galleryIds.length,
        applied,
      );
    },
  );

  return { tools, call };
}

module.exports = { create, valid };
