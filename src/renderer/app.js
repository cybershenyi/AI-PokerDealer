"use strict";
const $ = (s) => document.querySelector(s),
  modal = $("dialog"),
  qs = new URLSearchParams(window.dealerRoute || location.search),
  floating = qs.get("float") === "true";
const views = {
  dealer: ["AI 发牌手", "poker-dealer"],
  studio: ["AI 创作台", "ai-studio"],
  tool: ["AI 图像工具", "ai-image-generation"],
};
const esc = (x) =>
  String(x ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;")
    .replaceAll(">", "&gt;");
const btn = (act, title, cls = "", disabled = false) =>
  `<button data-act="${esc(act)}" class="${cls}" ${disabled ? "disabled" : ""}>${title}</button>`;
const art = (p, i) =>
  p.icon ||
  { plan: "original-seed", flux: "flux", hunyuan: "hunyuan", hiapi: "relay" }[
    p.id
  ] ||
  (["openai", "seed", "qwen", "gemini", "grok"].includes(p?.protocol)
    ? p.protocol
    : ["flux", "grok", "deepseek", "kimi"][i % 4]);
const picture = (id, cls = "") =>
  `<img class="${cls}" data-src="${esc(id)}" alt="">`;
const statuses = {
  queued: "排队中",
  generating: "生成中",
  downloading: "接收中",
  done: "已完成",
  failed: "失败",
  stopped: "已停止",
  statusUnknown: "待核对",
};
const running = (t) =>
  ["queued", "generating", "downloading"].includes(t.status);
const tabs = (action, values, active) =>
  '<div class="tabs">' +
  values
    .map((v, i) => btn(action + ":" + i, esc(v), active === i ? "on" : ""))
    .join("") +
  "</div>";
let view = qs.get("view") || "dealer",
  S,
  P,
  D,
  selection = [],
  focusId,
  page = 0,
  busy = false,
  drawer = "",
  timer,
  refresh = 0,
  pending = null,
  writeBusy = false;
const cache = new Map();
function hydrate() {
  for (const img of document.querySelectorAll("[data-src]")) {
    const id = img.dataset.src;
    if (!cache.has(id)) {
      if (cache.size >= 26) cache.delete(cache.keys().next().value);
      cache.set(id, AI.dataUrl(id));
    }
    cache.get(id).then((src) => {
      if (src && img.isConnected) img.src = src;
    });
  }
}
const byId = (id) => P.find((x) => x.id === id);
const keyReads = new Map();
function keySource(id) {
  if (!keyReads.has(id))
    keyReads.set(
      id,
      AI.hasKey(id).catch(() => null),
    );
  return keyReads.get(id);
}
const readyProviders = () => P.filter((p) => p.keySource);
const qty = (n) => (Number.isInteger(n) && n >= 1 && n <= 4 ? n : 1);
function draft() {
  const old = JSON.parse(localStorage.getItem(view) || "{}");
  const dealer = view === "dealer";
  const ready = readyProviders();
  const order = dealer ? [...ready, ...P.filter((p) => !p.keySource)] : P;
  const seats = Array.from({ length: dealer ? 8 : P.length }, (_, i) => {
    const last = dealer
      ? old.seats?.[i]
      : old.seats?.find((s) => s.provider === P[i].id);
    const p = byId(last?.provider) || order[i % order.length];
    const valid =
      last?.provider === p.id && p.models.some((m) => m.id === last.model);
    return {
      extra: dealer
        ? []
        : (valid ? last.extra || [] : (p.creatorModels || []).slice(1)).filter(
            (id) => p.models.some((m) => m.id === id),
          ),
      provider: p.id,
      model: valid
        ? last.model
        : (!dealer && p.creatorModels?.[0]) || p.models[0].id,
      on: last
        ? valid && last.on
        : !!p.keySource &&
          (dealer
            ? i < ready.length && (p.enabled ?? i === 0)
            : (p.creator ?? p === ready[0])),
      count: qty(last?.count ?? p.quantity),
    };
  });
  const slots = old.slots ?? P[0].slots;
  return {
    prompt: "",
    refs: [],
    op: view === "studio" ? 2 : 1,
    ratio: 0,
    count: qty(P[0].creatorQuantity),
    ...old,
    seats,
    slots: [4, 6, 8].includes(slots) ? slots : 4,
  };
}
function save() {
  localStorage.setItem(view, JSON.stringify(D));
}
function notice(msg) {
  const area = modal.open ? $("#alert") : $("output");
  if (!area) return;
  area.textContent = String(msg).replace(
    /^Error invoking remote method .*?Error: /,
    "",
  );
  clearTimeout(timer);
  timer = setTimeout(() => (area.textContent = ""), 4100);
}
function show(type, title, html) {
  drawer = type;
  modal.innerHTML = `<div class="stack"><div class="line"><strong>${esc(title)}</strong>${btn("close", "关闭", "push flat")}</div>${html}<small id="alert" role="status"></small></div>`;
  if (!modal.open) modal.showModal();
  hydrate();
}
function close() {
  drawer = "";
  pending = null;
  modal.close();
}
modal.oncancel = close;
const items = () => S.gallery.filter((g) => !g.deleted);
const job = (g) => S.tasks.find((t) => t.id === g?.taskId);
const chosen = () => items().find((g) => g.id === focusId) || items()[0];
const enabled = () =>
  D.seats
    .slice(0, view === "dealer" ? D.slots : D.seats.length)
    .map((x, i) => ({ ...x, i }))
    .filter((x) => x.on);
const selectedModels = () =>
  view === "dealer"
    ? enabled()
    : enabled()
        .flatMap((s) => [s.model, ...s.extra].map((model) => ({ ...s, model })))
        .map((s, i) => ({ ...s, i }));
const amount = () =>
  selectedModels().reduce(
    (a, s) => a + (view === "dealer" ? s.count : D.count),
    0,
  );
const operation = () => (D.op === 2 ? "create" : "edit");
const info = () =>
  S.host
    ? esc(S.host.docName) +
      " · " +
      (S.host.hasSelection ? "选区 " : "整图 ") +
      S.host.bounds.slice(2).join(" × ")
    : "未取图";
function fusion() {
  const value = S.settings.fusion;
  return [value?.edge, value?.deep].every(
    (v) => Number.isInteger(v) && v >= 0 && v <= 100,
  )
    ? value
    : { edge: 100, deep: 0 };
}
let fusionSave = Promise.resolve(true),
  draggingFusion = false,
  deferredRender = false;
function fusionControls(preset = false) {
  if (!preset && !S.host?.hasSelection) return "";
  const hint =
    preset && D.op === 2
      ? "可预设强度。移除或编辑选区时生效。"
      : S.host?.hasSelection
        ? "边缘作用于智能对象蒙版，深度作用于组蒙版。"
        : S.host
          ? "整图不套蒙版。框选后重新取图即可使用。"
          : "可预设强度。写回 Photoshop 选区时生效。";
  const row = (key, name, mask) => {
    const value = fusion()[key];
    return `<label title="${mask}">${name}
      <input type="range" min="0" max="100" step="1" data-fusion="${key}" style="--amount:${value}%" value="${value}" aria-label="${name} · ${mask}" aria-valuetext="${value}%">
      <span>${value}%</span></label>`;
  };
  return `<div class="fusion">
    ${row("edge", "边缘融合", "智能对象蒙版")}
    ${row("deep", "深度融合", "组蒙版")}
    <small>${hint}</small>
  </div>`;
}
function showFusion(values) {
  for (const el of document.querySelectorAll("[data-fusion]")) {
    const value = values[el.dataset.fusion];
    if (value == null) continue;
    el.value = value;
    el.style.setProperty("--amount", value + "%");
    el.nextElementSibling.textContent = value + "%";
    el.setAttribute("aria-valuetext", value + "%");
  }
}
async function saveFusion(el) {
  const next = { ...fusion(), [el.dataset.fusion]: el.valueAsNumber };
  S.settings.fusion = next;
  showFusion(next);
  try {
    await AI.set("settings.fusion", next);
    return true;
  } catch (e) {
    notice("融合设置保存失败，请重新调整。 " + e.message);
    await sync();
    return false;
  }
}
function source() {
  const h = S.host;
  return `<div class="line"><b>Photoshop</b>${btn("capture", h ? "重新取图" : "从画布取图", "push")}</div>
 <div class="source">${h ? picture(h.sourceFile) : "<small>请先在 Photoshop 中选择区域</small>"}</div>
 <small class="clip" title="${info()}">${info()}</small>${h?.hasSelection ? btn("mask", "查看选区蒙版", "flat") : ""}${fusionControls(true)}`;
}
function refs() {
  return `<div><div class="line"><b>参考图 · ${D.refs.length}</b>${btn("import", "＋ 添加", "push")}${btn("paste", "粘贴")}</div><div class="refs">${D.refs.map((r, i) => btn("unref:" + i, picture(r.file))).join("")}</div></div>`;
}
function instructions() {
  return `<div class="line"><b>提示词</b>${btn("library", "常用提示词", "push flat")}</div><textarea id="prompt" placeholder="${D.op === 0 ? "留空时自动移除选区内容并补全背景" : D.op === 2 ? "描述画面、主体、光线和构图…" : "描述希望修改的内容…"}">${esc(D.prompt)}</textarea>`;
}
function deal() {
  const count = amount();
  return btn(
    "submit",
    busy
      ? "提交中…"
      : (view === "dealer" ? "发牌" : "提交") + " · 付费生成 " + count + " 张",
    "primary",
    !count || busy,
  );
}
function updateDeal() {
  const button = $('main [data-act="submit"]');
  if (button) button.outerHTML = deal();
}
function ratios() {
  return operation() === "create"
    ? tabs("ratio", ["方形 1:1", "横幅 3:2", "竖幅 2:3"], D.ratio)
    : "<small>按原图比例回写，比例不符的结果仅保留在图库。</small>";
}
function modelChoice(p, id, i) {
  return `<select aria-label="${esc(p.name)} 模型" title="${esc(id)}" ${i === undefined ? 'id="pick"' : 'data-model="' + i + '"'}>${p.models.map((m) => `<option ${m.id === id ? "selected" : ""}>${esc(m.id)}</option>`).join("")}</select>`;
}
const expandedProviders = new Set();
function missingProviders(scope = view) {
  const missing = P.filter((p) => !p.keySource);
  if (!missing.length) return "";
  const selected = new Set(enabled().map((s) => s.provider));
  const warning =
    scope !== "settings" && missing.some((p) => selected.has(p.id));
  return `<details class="missingProviders" data-scope="${scope}" ${expandedProviders.has(scope) ? "open" : ""}>
    <summary>未配置 API · ${missing.length} 家${warning ? "<small>已选厂商缺少密钥</small>" : ""}</summary>
    <div>${missing
      .map((p) => {
        const i = P.indexOf(p);
        const checked =
          scope !== "settings" && scope !== "dealer" && selected.has(p.id);
        return `<div class="line">${checked ? `<input data-seat="${i}" type="checkbox" aria-label="${esc(p.name)}" checked>` : ""}
        ${btn("settings:" + i, `<img src="art/${art(p, i)}-junior.webp" alt=""><span class="clip">${esc(p.name)}</span><span class="push">配置</span>`, "flat grow")}</div>`;
      })
      .join("")}</div>
  </details>`;
}
document.addEventListener(
  "toggle",
  (e) => {
    const scope = e.target.dataset.scope;
    if (!scope || !e.target.isConnected) return;
    if (e.target.open) expandedProviders.add(scope);
    else expandedProviders.delete(scope);
  },
  true,
);
function models() {
  const ready = readyProviders();
  const entries = ready
    .map((p) => {
      const i = P.indexOf(p),
        seat = D.seats[i];
      return `<div><label title="${esc(p.name)}"><input data-seat="${i}" type="checkbox" ${seat.on ? "checked" : ""}><img src="art/${art(p, i)}-junior.webp"><span class="clip">${esc(p.name)}</span></label>${seat.on ? modelChoice(p, seat.model, i) + (p.models.length > 1 ? btn("multi:" + i, "多选 · " + (1 + seat.extra.length), "small flat") : "") : ""}</div>`;
    })
    .join("");
  return `<div class="line"><b>已配置 ${ready.length} 家 · 已选 ${selectedModels().length} 个模型</b>${btn("settings", "API 配置", "push")}</div>
    ${entries ? `<div class="models">${entries}</div>` : ""}
    ${missingProviders()}`;
}
function strip() {
  const gs = items(),
    list = gs.slice(page * 12, page * 12 + 12);
  return `<div class="line"><b>候选图 · ${gs.length}</b>${btn("folder", "打开目录", "push flat")}${gs.length > 12 ? btn("prev", "‹", "", page === 0) + btn("next", "›", "", (page + 1) * 12 >= gs.length) : ""}</div>
 <div class="strip">${list.map((g) => btn("pick:" + g.id, picture(g.id), selection.includes(g.id) ? "on" : "")).join("") || "<small>生成后在这里选图，可多选回写</small>"}</div>`;
}
function write() {
  return btn(
    "write",
    "写回原文档" + (selection.length ? " · " + selection.length : ""),
    "primary",
    !selection.length || writeBusy,
  );
}
function result() {
  const g = chosen(),
    t = job(g);
  return `<section><div class="line"><strong>预览</strong><small class="clip">${g ? esc(g.modelId) + " · " + g.width + " × " + g.height : ""}</small>${btn("tasks", "任务记录", "push flat")}</div>
 <div class="stage">${g ? picture(g.id) : `<div class="empty"><svg viewBox="0 0 48 48" fill="none" stroke-width="2"><rect x="4" y="6" width="40" height="36" rx="5"/><circle cx="17" cy="18" r="4"/><path d="M5 36l10-8 6 4 11-12 12 13"/></svg>${S.tasks.some(running) ? "正在处理，完成后自动预览" : "生成的图片会显示在这里"}<small>点击图片放大预览</small></div>`}</div>
 <div class="actions">${btn("export", "导出 PNG", "", !g)}${btn("open", "在 Photoshop 打开", "", !g)}${btn("select", "选中同批", "", !g)}<div class="push"></div>${write()}</div>
 ${strip()}</section>`;
}
function sidebar() {
  return `<aside>${view === "tool" ? `<div class="line"><strong>AI 图像工具</strong>${btn(floating ? "dock" : "detach", floating ? "收回主窗" : "↗ 拆出面板", "push")}${floating ? btn("collapse", "收起", "flat") : ""}</div>` : ""}
 ${tabs("op", ["移除", "编辑", "创建"], D.op)}
 ${D.op !== 2 ? source() : fusionControls(true)}
 ${models()}${instructions()}${refs()}${ratios()}
 <div class="line"><b>每个模型</b><div class="grow">${tabs("count", ["1", "2", "3", "4"], D.count - 1)}</div></div>
 ${deal()}${floating ? strip() + write() : ""}</aside>`;
}
function seatTask(s, i) {
  return S.tasks.findLast(
    (t) =>
      t.originWindow === "dealer" &&
      t.seat === i &&
      t.providerId === s.provider &&
      t.modelId === s.model &&
      t.batchId === D.batch,
  );
}
function card(s, i) {
  const p = byId(s.provider);
  const id = art(p, i);
  const frame =
    id === "original-seed" ? "seed" : id === "relay" ? "relay-C" : id;
  const t = seatTask(s, i);
  const result = t && items().find((g) => g.taskId === t.id);
  const title = esc(p.name + " · " + s.model + " × " + s.count);
  return `<div class="slot">
    <button class="card ${s.on ? "active" : "off"}" data-act="seat:${i}" aria-label="翻牌 · ${title}" aria-pressed="${!!s.on}" title="${title}">
      <span class="turn" aria-hidden="true">
        <img class="portrait" src="art/${id}-junior.webp" alt="" draggable="false">
        <span class="face" data-frame="${frame}">
          <img class="ornament" src="art/front-${frame}.webp" alt="" draggable="false">
          <span class="faceInfo">
            <b>✓ ${esc(p.name)}</b>
            ${result ? picture(result.id, "cardResult") : ""}
            <span class="faceModel">${esc(s.model)}</span>
            <span>${s.count} 张${!p.keySource ? " · 未配置" : t ? " · " + statuses[t.status] : ""}</span>
          </span>
        </span>
      </span>
    </button>
    <button data-act="seat-settings:${i}" class="cardSetup" aria-haspopup="dialog" title="调整厂商、模型和张数">
      <span class="clip">${esc(p.name)}</span> · ${s.count} 张 <span aria-hidden="true">⌄</span>
    </button>
  </div>`;
}
function seatSettings(i) {
  const s = D.seats[i];
  const p = byId(s.provider);
  const last = seatTask(s, i);
  const result = last && items().find((g) => g.taskId === last.id);
  show(
    "seat-settings",
    "第 " + (i + 1) + " 席 · " + esc(p.name),
    `<label>厂商<select data-provider="${i}">${options(p.id)}</select></label>
     <label>模型${modelChoice(p, s.model, i)}</label>
     <b>生成张数</b>${tabs("cards:" + i, ["1", "2", "3", "4"], s.count - 1)}
     ${result ? btn("seat-result:" + result.id, "查看本席候选图") : ""}
     ${last && running(last) ? btn("stop:" + last.id, "停止当前任务") : ""}
     ${p.keySource ? "" : btn("settings:" + P.indexOf(p), "配置 API")}
     <small>${s.on ? "正面朝上，本席参与生成。" : "背面朝上，翻到正面后才参与生成。"}</small>`,
  );
}
function flipSeat(i) {
  const s = D.seats[i];
  s.on = !s.on;
  save();
  // Keep the actual button in place so simultaneous flips and keyboard focus survive.
  const card = $(`[data-act="seat:${i}"]`);
  if (card.classList.contains("turning")) {
    card.classList.remove("turning");
    void card.offsetWidth;
  }
  card.classList.toggle("active", s.on);
  card.classList.toggle("off", !s.on);
  card.setAttribute("aria-pressed", String(s.on));
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    card.classList.add("turning");
    card.onanimationend = () => card.classList.remove("turning");
  }
  $("#seatCount").textContent = enabled().length;
  const missing = $(".rail .missingProviders");
  if (missing) missing.outerHTML = missingProviders();
  updateDeal();
}
function options(curr) {
  return P.map((p, i) =>
    p.keySource || p.id === curr
      ? `<option value="${i}" ${p.id === curr ? "selected" : ""}>${esc(p.name)}${!p.keySource ? " · 未配置" : ""}</option>`
      : "",
  ).join("");
}
function dealer() {
  return `<section>
    <div class="rail">
      <div class="line"><strong>共享输入</strong>${btn("settings", "API 配置", "push flat")}</div>
      ${tabs("op", ["移除", "编辑", "创建"], D.op)}
      ${D.op !== 2 ? source() : fusionControls(true) + ratios()}
      ${missingProviders()}
    </div>
    <div class="table">
      <div class="line">
        ${tabs("slots", ["4 席", "6 席", "8 席"], (D.slots - 4) / 2)}
        <small>点击翻牌，正面参与生成</small>
        ${btn("results", "候选图 · " + items().length, "push flat")}${write()}
      </div>
      <div class="deck n${D.slots}">${D.seats.slice(0, D.slots).map(card).join("")}</div>
    </div>
  </section>
  <aside>${refs()}<textarea id="prompt" placeholder="所有席位共用同一段提示词…">${esc(D.prompt)}</textarea>
    <div class="stack"><div class="line"><b>已选 <span id="seatCount">${enabled().length}</span> 席</b>${btn("library", "常用提示词", "push flat")}</div>${deal()}</div>
  </aside>`;
}
const connections = {
  mcp: { read: AI.mcp, render: mcpControls },
  rail: { read: AI.rail, render: railControls },
  follow: { read: AI.follow, render: followControls },
};
function mcpStatus() {
  const state = connections.mcp.state;
  if (!state) return "未获取状态";
  if (!state.enabled) return "已停用";
  return state.connected ? "已连接" : "等待连接";
}
function mcpButton() {
  const status = mcpStatus();
  return `<button data-act="mcp" class="mcpButton" title="MCP · ${status}" aria-label="MCP · ${status}" aria-haspopup="dialog">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M6 3.5h12A4 4 0 0 1 22 7.5v7a4 4 0 0 1-4 4h-6L7 22v-3.5H6a4 4 0 0 1-4-4v-7a4 4 0 0 1 4-4Z"/>
      <path d="m7 8 3 3-3 3m6 0h4"/>
    </svg>MCP${mcpIndicator()}</button>`;
}
function mcpIndicator() {
  const state = connections.mcp.state;
  const mode = !state?.enabled ? "off" : state.connected ? "live" : "waiting";
  return `<span class="mcpIndicator ${mode}"><span>${mcpStatus()}</span></span>`;
}
function toggle(act, title, checked) {
  return `<button class="switch" role="switch" aria-checked="${!!checked}" aria-label="${esc(title)}" data-act="${act}">
    ${esc(title)}<span aria-hidden="true"></span></button>`;
}
function mcpControls(s) {
  const count = Number(s.clients);
  return `<small>通过 MCP 提交付费任务或写回 Photoshop 前，都会请你确认。</small>
  <div class="connectionBox">
    ${toggle(s.enabled ? "mcp:disable" : "mcp:enable", "启用 MCP 服务", s.enabled)}
    <div class="line" role="status">${mcpIndicator()}${s.enabled && s.connected && count > 0 ? `<small>· ${count} 个客户端</small>` : ""}${btn("mcp:status", "刷新状态", "push flat")}</div>
    <small>服务名　<code>${esc(s.serverName)}</code></small>
  </div>
  <div class="connectionBox">
    <div class="line"><b>Codex</b><small class="push">${s.configured ? "已配置" : "未配置"}</small></div>
    ${btn("mcp:copy-chat", "一键复制到新对话", "primary")}
    ${btn("mcp:configure", s.configured ? "重新检查 Codex 配置" : "一键配置 Codex")}
    ${s.configured && s.enabled && !s.connected ? "<small>若尚未连接，请重新打开 Codex。</small>" : ""}
    ${btn("mcp:copy", "复制其他客户端配置")}
    ${s.enabled ? "" : "<small>配置 Codex 或复制配置时会自动启用 MCP 服务。</small>"}
  </div>`;
}
function railControls(s) {
  if (!s.available)
    return "<small>安装 Mac 版后可启用 Photoshop 右侧图标。</small>";
  return `<div class="connectionBox">
    ${toggle(s.enabled ? "rail:disable" : "rail:enable", "显示 Photoshop 右侧图标", s.enabled)}
    <small>安装联动插件后，开启右侧图标也会让 AI 发牌手随 Photoshop 启动。单击图标可展开或收起工具，拖动可调整位置。</small>
    ${btn("rail:reset", "恢复默认位置", "", !s.enabled)}
    <hr>
    ${toggle(s.login ? "rail:login-off" : "rail:login-on", "登录 Mac 时在后台启动 AI 发牌手", s.login)}
  </div>`;
}
function followControls(s) {
  return `<div class="connectionBox">
    ${toggle(s.enabled ? "follow:off" : "follow:on", "自动获取 Photoshop 选区", s.enabled)}
    ${toggle(s.copy ? "follow:copy-off" : "follow:copy-on", "为选区新建副本文档", s.copy)}
    ${toggle(s.write ? "follow:write-off" : "follow:write-on", "生成后自动写回为智能对象", s.write)}
    ${s.busy ? "<small>正在获取选区…</small>" : ""}
  </div>`;
}
let pluginState,
  pluginVersion,
  pluginBusy = false;
function pluginEntry() {
  if (!pluginState?.available) return "";
  const status = pluginState.restartRequired
    ? "等待重启"
    : pluginState.installed
      ? "已安装"
      : "未安装";
  return btn("plugin:show", "Photoshop 联动插件 · " + status);
}
function pluginSetup() {
  const { versions = [], installed, restartRequired, message } = pluginState;
  const ps = versions.find((item) => item.id === pluginVersion);
  const status = restartRequired ? "等待重启" : installed ? "已安装" : "未安装";
  const list = versions
    .map(
      (item, i) =>
        `<option value="${i}" ${ps === item ? "selected" : ""}>${esc(item.name)} · ${esc(item.version)}${item.running ? " · 运行中" : ""}</option>`,
    )
    .join("");
  show(
    "plugin",
    "Photoshop 联动插件",
    `
    <div class="connectionBox">
      <div class="line"><b>Photoshop 版本</b><span class="push">${status}</span></div>
      ${ps ? `<select id="pluginVersion" aria-label="Photoshop 版本">${list}</select>` : "<small>未检测到 Photoshop。安装后可重新检测。</small>"}
      <span>文件 → 自动 → AI 发牌手 · 牌桌 / 图像工具</span>
      <small>授权安装后，插件会在「脚本事件管理器」中注册启动和选区事件。开启「显示 Photoshop 右侧图标」即可随 Photoshop 启动。</small>
      ${message ? `<span role="status">${esc(message)}</span>` : ""}
      ${ps?.running && restartRequired ? "<small>重启时 Photoshop 会提示保存未保存的文档。</small>" : ""}
      <div class="line">
        ${ps ? btn("plugin:install", installed ? "修复插件" : "安装插件", restartRequired ? "" : "primary") : ""}
        ${ps?.running && restartRequired ? btn("plugin:restart", "重启 Photoshop", "primary") : ""}
        ${btn("plugin:status", "重新检测", "flat")}
      </div>
    </div>
    <div class="connectionBox">
      <b>可选停靠面板</b>
      <small>通过 Creative Cloud Desktop 打开 CCX 安装包，在 Photoshop 内停靠面板。</small>
      ${btn("plugin:uxp", "打开停靠版安装包", "", !ps)}
    </div>
    <div class="line"><b>云端 API</b><small>已配置 ${readyProviders().length} 家</small>${btn("settings", "API 配置", "push flat")}</div>
    ${installed && !restartRequired ? "" : btn("plugin:later", "稍后", "flat")}
  `,
  );
}
async function pluginAction(command, startup = false) {
  if (pluginBusy || !AI.plugin) return;
  if (command === "show") {
    if (pluginState?.available) pluginSetup();
    command = "status";
  }
  pluginBusy = true;
  const controls =
    drawer === "plugin"
      ? modal.querySelectorAll(
          'button:enabled:not([data-act="close"]),select:enabled',
        )
      : [];
  if (drawer === "plugin") {
    for (const control of controls) control.disabled = true;
    if (command !== "status") $("#alert").textContent = "正在处理…";
  }
  try {
    const state = await AI.plugin(command, pluginVersion || "");
    if (!state?.available) return;
    pluginState = state;
    const versions = state.versions || [];
    if (!versions.some((item) => item.id === pluginVersion))
      pluginVersion = (versions.find((item) => item.running) || versions[0])
        ?.id;
    if (drawer === "settings" && $("#pluginEntry"))
      $("#pluginEntry").innerHTML = pluginEntry();
    if (command === "later") {
      if (drawer === "plugin") close();
    } else if (
      drawer === "plugin" ||
      (startup && state.showSetup && !modal.open)
    ) {
      pluginSetup();
    }
  } catch (error) {
    if (!startup) notice(error.message);
  } finally {
    pluginBusy = false;
    for (const control of controls) control.disabled = false;
  }
}
function showConnection(kind) {
  const c = connections[kind];
  if (kind === "mcp") {
    const button = $("header .mcpButton");
    if (button) {
      button.title = button.ariaLabel = "MCP · " + mcpStatus();
      button.querySelector(".mcpIndicator").outerHTML = mcpIndicator();
    }
  }
  const block = $("#" + kind + "Controls");
  if (!block) return;
  const selected = [...block.querySelectorAll("button")].indexOf(
    document.activeElement,
  );
  block.innerHTML =
    (c.state
      ? c.render(c.state)
      : c.error
        ? btn(kind + ":status", "重新获取状态")
        : "<small>正在读取状态…</small>") +
    (c.error ? `<small role="alert">${esc(c.error)}</small>` : "");
  block.setAttribute("aria-busy", String(!!c.busy));
  if (selected >= 0)
    block.querySelectorAll("button")[selected]?.focus({ preventScroll: true });
}
async function connection(kind, cmd = "status") {
  const c = connections[kind];
  if (c.busy) return;
  const request = Symbol();
  c.request = request;
  c.busy = cmd !== "status";
  const block = $("#" + kind + "Controls");
  if (block) block.setAttribute("aria-busy", String(c.busy));
  try {
    const state = await c.read(cmd);
    if (c.request !== request) return;
    c.state = state;
    c.error = state.error;
    if (!c.error) {
      const message = {
        configure: "已确认 Codex 配置。",
        copy: "已复制配置，可粘贴到其他客户端的 MCP 设置中。",
        "copy-chat": "已复制，可粘贴到 Codex 新对话",
        reset: "图标已恢复到默认位置。",
      }[cmd];
      if (message) notice(message);
    }
  } catch (e) {
    if (c.request !== request) return;
    c.error = e.message.replace(/^Error invoking remote method .*?Error: /, "");
    if (cmd === "status") c.state = null;
  } finally {
    if (c.request === request) {
      c.busy = false;
      showConnection(kind);
    }
  }
}
function render() {
  if (draggingFusion) {
    deferredRender = true;
    return;
  }
  const railScroll = $(".rail")?.scrollTop || 0;
  const scroll = $("aside")?.scrollTop || 0,
    el = $("#prompt"),
    active = el && el === document.activeElement,
    start = el?.selectionStart,
    end = el?.selectionEnd;
  document.documentElement.className =
    (floating ? "float " : "") + S.settings.theme;
  const count = S.tasks.filter(running).length;
  $("header").innerHTML =
    (floating
      ? btn(
          "pin",
          S.settings.alwaysOnTop ? "已置顶" : "置顶",
          S.settings.alwaysOnTop ? "on" : "",
        )
      : `<nav>${Object.entries(views)
          .map(([k, [name, icon]]) =>
            btn(
              "view:" + k,
              '<img src="art/' +
                icon +
                '.png">' +
                name +
                (k === "tool" && S.detached ? " ↗" : ""),
              k === view ? "on" : "",
            ),
          )
          .join("")}</nav>`) +
    (floating ? btn("settings", "设置", "flat push") : "") +
    btn("tasks", "任务 " + count, floating ? "" : "push") +
    mcpButton() +
    btn("theme", S.settings.theme === "dark" ? "浅色" : "深色", "flat") +
    (floating ? "" : btn("settings", "设置"));
  $("main").className = view;
  $("main").innerHTML =
    view === "dealer" ? dealer() : sidebar() + (floating ? "" : result());
  if (active && $("#prompt")) {
    $("#prompt").focus({ preventScroll: true });
    $("#prompt").setSelectionRange(start, end);
  }
  $("aside").scrollTop = scroll;
  if ($(".rail")) $(".rail").scrollTop = railScroll;
  if (drawer === "tasks") tasks();
  if (drawer === "results") results();
  hydrate();
}

function tasks() {
  const rows = S.tasks
    .slice()
    .reverse()
    .map(
      (
        t,
      ) => `<div class="job"><div class="line"><b>${esc(t.channel?.name)} · ${t.seat + 1} 席</b>${statuses[t.status]}<small>${esc(t.modelId)}</small>
 ${running(t) ? btn("stop:" + t.id, "停止", "push") + btn("cancel:" + t.batchId, "停止整批") : ["failed", "stopped"].includes(t.status) ? btn("retry:" + t.id, "重试", "push") : t.status === "done" ? btn("batch:" + t.id, "查看本批", "push") : ""}</div>
 <small>${new Date(t.createdAt).toLocaleString()} · ${esc(t.prompt)} · ${t.resultIds?.length || 0}/${t.count} 张</small>
 <small>${esc(t.snapshot?.docName || "独立创建")}　${esc(t.error || "")} ${esc(t.providerTaskId || "")}${t.status === "statusUnknown" ? " 请到服务商核对，未自动重发。" : ""}</small></div>`,
    );
  const top = modal.scrollTop;
  show(
    "tasks",
    "任务记录",
    rows.join("") || '<div class="empty">暂无任务</div>',
  );
  modal.scrollTop = top;
}
function results() {
  show(
    "results",
    "候选图",
    strip() +
      `<div class="stage">${chosen() ? picture(chosen().id) : ""}</div>${job(chosen())?.snapshot?.token === S.host?.token ? fusionControls() : ""}<div class="actions">${btn("select", "选中同批", "", !chosen())}${btn("export", "导出 PNG", "", !chosen())}${write()}</div>`,
  );
}
function keyStatus(has) {
  return has === "pcs"
    ? "使用 PCS 钥匙串"
    : has
      ? "使用独立密钥"
      : has === null
        ? "读取失败，请重试"
        : "尚未配置";
}
function keyPlaceholder(has) {
  return has ? "输入新密钥可覆盖本应用配置" : "请填写 API Key";
}
function refreshKeyControls() {
  const service = $("#service");
  if (!service || drawer !== "settings") return;
  const i = Number(service.value),
    p = P[i];
  if (!p) return;
  service.innerHTML = options(p.id);
  $("#missingSettings").innerHTML = missingProviders("settings");
  $("#keySource").textContent = keyStatus(p.keySource);
  $("#key").placeholder = keyPlaceholder(p.keySource);
  $(`[data-act="clear:${i}"]`).disabled = p.keySource !== "own";
}
async function settings(i = P.findIndex((p) => p.keySource), warning = "") {
  if (!P[i]) i = 0;
  const p = P[i],
    has = p.keySource;
  const current =
    D.seats.find((x) => x.provider === p.id)?.model || p.models[0].id;
  show(
    "settings",
    "设置",
    `${warning ? `<small role="alert">${esc(warning)}</small>` : ""}
 <div id="pluginEntry">${pluginEntry()}</div>
 <div class="line"><b>厂商 · ${P.length}</b>${btn("reload", "从 PCS 刷新", "push")}${btn("new", "＋ 新增接口")}</div>
 <select id="service">${options(p.id)}</select><small>${esc(p.baseUrl)}</small>
 <div id="missingSettings">${missingProviders("settings")}</div>
 <b>模型 · ${p.models.length}</b>${modelChoice(p, current)}
 <div class="line"><input class="grow" id="customId" value="${esc(current)}" placeholder="输入模型 ID">${btn("use:" + i, "使用模型")}</div>
 <hr><b>API Key · <span id="keySource">${keyStatus(has)}</span></b>
 <input id="key" type="password" autocomplete="off" placeholder="${keyPlaceholder(has)}">
 <div class="line">${btn("key:" + i, "保存密钥", "primary")}${btn("clear:" + i, "移除独立密钥", "", has !== "own")}</div>
 <small>密钥仅在本机使用。刷新会同步 PCS 的厂商和模型，保留手填配置。生成按服务商标准计费。</small><hr>
 <b>Photoshop 联动</b>
 <fieldset id="followControls" class="stack" aria-label="选区与写回"></fieldset>
 <fieldset id="railControls" class="stack" aria-label="悬浮入口与启动"></fieldset>`,
  );
  showConnection("rail");
  showConnection("follow");
  return Promise.all([connection("rail"), connection("follow")]);
}
function pickBatch(batch) {
  const list = items().filter((g) => g.batchId === batch);
  selection = list.map((g) => g.id);
  focusId = selection[0];
  page = Math.max(0, Math.floor(items().indexOf(list[0]) / 12));
}
function confirmAction(text, fn) {
  pending = fn;
  show(
    "confirm",
    "确认操作",
    "<div>" + text + "</div>" + btn("confirm", "确认继续", "primary"),
  );
}
async function submit() {
  if (busy || !amount()) return;
  const prompt =
    D.prompt.trim() ||
    (D.op === 0 ? "移除选区中的主体并自然补全背景，保持光影和纹理一致。" : "");
  if (!prompt) return notice("请先输入提示词");
  // Block repeat clicks before the first asynchronous credential or selection check.
  busy = true;
  updateDeal();
  const original = D;
  const signature = () =>
    JSON.stringify([
      view,
      D.op,
      D.prompt,
      D.refs,
      D.ratio,
      D.count,
      selectedModels(),
    ]);
  const submitted = signature();
  let sent = false;
  try {
    const models = selectedModels();
    for (const id of new Set(models.map((s) => s.provider))) {
      if (!(await AI.hasKey(id))) {
        const name = byId(id)?.name || "该厂商";
        keyReads.delete(id);
        await sync();
        return settings(
          P.findIndex((item) => item.id === id),
          name + " 缺少密钥，本批未提交。",
        );
      }
    }
    let snapshot = null;
    if (operation() === "edit") {
      if (!(await fusionSave)) return notice("请重新调整融合设置后再提交。");
      const state = await AI.follow("refresh");
      if (state.error) return notice(state.error);
      snapshot = state.host;
      if (!snapshot) return notice("请先从 Photoshop 取图，或切换到创建");
    }
    if (D !== original || signature() !== submitted)
      return notice("输入或选牌已改变，本次未提交。");
    const batchName = views[view][0] + " · " + new Date().toLocaleTimeString();
    const specs = models.map((s) => ({
      originWindow: view,
      batchName,
      seat: s.i,
      operation: operation(),
      snapshot,
      maskRequired: !!snapshot?.hasSelection,
      refs: D.refs,
      providerId: s.provider,
      modelId: s.model,
      count: view === "dealer" ? s.count : D.count,
      prompt:
        D.op === 0 && D.prompt.trim() ? "移除并补全背景：" + prompt : prompt,
      size: ["1024x1024", "1536x1024", "1024x1536"][D.ratio],
    }));
    sent = true;
    const [t] = await AI.submit(specs);
    if (D === original) {
      D.batch = t.batchId;
      save();
      selection = [];
      page = 0;
    }
    notice("已加入任务队列");
    await sync();
  } finally {
    // A quick local enqueue can finish between the two clicks of a double-click.
    const unlock = () => {
      busy = false;
      updateDeal();
    };
    if (sent) setTimeout(unlock, 650);
    else unlock();
  }
}
async function action(key) {
  const [k, v, n] = key.split(":"),
    i = Number(v);
  switch (k) {
    case "close":
      return close();
    case "confirm": {
      const fn = pending;
      close();
      return fn?.();
    }
    case "view":
      if (v === "tool" && S.detached) return AI.layout("focus");
      if (v === view) return;
      view = v;
      D = draft();
      render();
      return;
    case "pin":
    case "collapse":
    case "dock":
    case "detach":
      return AI.layout(k);
    case "capture":
      notice("正在从 Photoshop 取图…");
      await AI.capture();
      return notice("取图完成");
    case "theme":
      return AI.set(
        "settings.theme",
        S.settings.theme === "dark" ? "light" : "dark",
      );
    case "op":
      D.op = i;
      break;
    case "ratio":
      D.ratio = i;
      break;
    case "count":
      D.count = i + 1;
      break;
    case "slots":
      D.slots = 4 + i * 2;
      for (const seat of D.seats.slice(D.slots)) seat.on = false;
      break;
    case "seat-settings":
      return seatSettings(i);
    case "seat-result":
      focusId = v;
      selection = [v];
      return results();
    case "cards":
      D.seats[i].count = Number(n) + 1;
      seatSettings(i);
      break;
    case "seat":
      return flipSeat(i);
    case "import":
    case "paste": {
      const added = await (k === "import" ? AI.importFile() : AI.paste());
      if (added.length + D.refs.length > 8) return notice("最多 8 张参考图");
      D.refs.push(...added);
      break;
    }
    case "unref":
      D.refs.splice(i, 1);
      break;
    case "folder":
      return AI.openGalleryFolder();
    case "submit":
      return submit();
    case "results":
      return results();
    case "tasks":
      return tasks();
    case "stop":
      return AI.stopTask(v);
    case "cancel":
      return AI.stopBatch(v);
    case "retry":
      return confirmAction("按原参数重试。云端任务可能再次收费。", () =>
        AI.retryTask(v),
      );
    case "batch":
      pickBatch(S.tasks.find((t) => t.id === v).batchId);
      close();
      render();
      return results();
    case "library":
      return show(
        "library",
        "常用提示词",
        S.prompts
          .map((p, i) => btn("prompt:" + i, esc(p.text), "clip"))
          .join("") +
          btn("remember", "＋ 收藏当前提示词", "", !D.prompt.trim()),
      );
    case "remember":
      await AI.set("prompts", [{ text: D.prompt }, ...S.prompts]);
      close();
      return notice("已收藏");
    case "prompt":
      D.prompt = S.prompts[i].text;
      close();
      break;
    case "pick":
      focusId = v;
      selection = selection.includes(v)
        ? selection.filter((id) => id !== v)
        : [...selection, v];
      break;
    case "select":
      pickBatch(chosen().batchId);
      break;
    case "next":
      page++;
      break;
    case "prev":
      page--;
      break;
    case "mask":
      return show("zoom", "选区蒙版", picture(S.host.maskFile, "zoom"));
    case "export": {
      const r = await AI.exportImage(chosen().id);
      if (!r.canceled) notice(r.ok ? "已导出 PNG" : r.reason);
      return;
    }
    case "open": {
      const r = await AI.psOpenResultInPhotoshop(chosen().id);
      if (!r.ok) notice(r.reason || "无法打开");
      return;
    }
    case "write": {
      if (!selection.length || writeBusy) return;
      const ids = selection.slice(),
        check = await AI.psCanWriteBack(ids[0]);
      if (!check.ok) return notice(check.reason);
      return confirmAction(
        "将 " +
          ids.length +
          (S.host?.hasSelection
            ? " 张候选图作为独立智能对象写回 "
            : " 张候选图作为独立图层写回 ") +
          info() +
          "，可一次撤销。" +
          fusionControls(),
        async () => {
          if (S.host?.hasSelection && !(await fusionSave))
            return notice("请重新调整融合设置后再写回。");
          writeBusy = true;
          render();
          try {
            const r = await AI.psWriteback(
              ids,
              "AI 发牌手 · " + ids.length + " 张",
            );
            notice(
              r.ok
                ? "写回成功 · " + ids.length + " 个图层"
                : r.detail || "写回失败",
            );
          } finally {
            writeBusy = false;
            render();
          }
        },
      );
    }
    case "settings":
      if (v === undefined) return settings();
      expandedProviders.delete("settings");
      await settings(i);
      $("#key")?.focus();
      return;
    case "multi": {
      const s = D.seats[i],
        p = byId(s.provider);
      return show(
        "multi",
        esc(p.name) + " · 选择模型",
        `<div class="choices">${p.models.map((m) => `<label><input name="chosen" type="checkbox" value="${esc(m.id)}" ${[s.model, ...s.extra].includes(m.id) ? "checked" : ""}>${esc(m.id)}</label>`).join("")}</div>${btn("apply:" + i, "确定", "primary")}`,
      );
    }
    case "apply": {
      const [model, ...extra] = Array.from(
        modal.querySelectorAll('input[name="chosen"]:checked'),
        (el) => el.value,
      );
      if (!model) return notice("请至少选择一个模型");
      Object.assign(D.seats[i], { model, extra });
      close();
      break;
    }
    case "mcp":
      if (!v) {
        show(
          "mcp",
          "MCP 连接",
          '<fieldset id="mcpControls" class="stack" aria-label="MCP 连接设置"></fieldset>',
        );
        showConnection("mcp");
      }
      return connection(k, v);
    case "rail":
    case "follow":
      return connection(k, v);
    case "plugin":
      return pluginAction(v);
    case "reload":
      await AI.reload();
      await sync({ type: "models" });
      await settings();
      return notice("已同步 PCS 厂商和模型");
    case "use": {
      const p = P[i],
        model = $("#customId").value.trim();
      if (!p.models.some((m) => m.id === model)) {
        await AI.addModel(p.id, model);
        await sync({ type: "models" });
      }
      const seat = D.seats.find(
        (s, j) => s.provider === p.id && (view !== "dealer" || j < D.slots),
      );
      if (!seat) return notice("模型已保存，请在牌桌选择该厂商");
      seat.model = model;
      seat.extra = [];
      save();
      render();
      close();
      return notice("已选择 " + model);
    }
    case "key":
    case "clear": {
      const secret = k === "key" ? $("#key").value.trim() : "";
      if (k === "key" && !secret) return notice("请填写密钥");
      const id = P[i].id,
        before = keyReads.get(id);
      await AI.saveKey(id, secret);
      if (keyReads.get(id) === before) keyReads.delete(id);
      await sync();
      await settings(i);
      return notice(secret ? "已加密保存" : "已移除");
    }
    case "new":
      return show(
        "new",
        "新增模型接口",
        '<input id="name" placeholder="名称"><select id="protocol"><option value="openai">OpenAI Images 兼容</option><option value="seed">火山方舟</option><option value="gemini">Gemini</option><option value="qwen">百炼</option><option value="grok">Grok</option><option value="router">OpenRouter</option><option value="hiapi">HiAPI</option></select><input id="base" placeholder="HTTPS 根地址，含版本路径"><input id="model" placeholder="模型 ID">' +
          btn("add", "添加", "primary"),
      );
    case "add": {
      const id = await AI.provider({
        name: $("#name").value,
        protocol: $("#protocol").value,
        baseUrl: $("#base").value,
        model: $("#model").value,
      });
      await sync({ type: "models" });
      return settings(P.findIndex((p) => p.id === id));
    }
  }
  save();
  render();
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b) return action(b.dataset.act).catch((err) => notice(err.message));
  if (e.target.dataset.src) {
    const id = e.target.dataset.src;
    if (e.target.classList.contains("cardResult")) {
      selection = [id];
      focusId = id;
      render();
      return results();
    }
    show("zoom", "图像预览", picture(id, "zoom"));
  }
});
document.addEventListener("pointerdown", (e) => {
  if (e.target.dataset.fusion) draggingFusion = true;
});
function finishFusionDrag() {
  if (!draggingFusion) return;
  draggingFusion = false;
  if (deferredRender) {
    deferredRender = false;
    requestAnimationFrame(render);
  }
}
document.addEventListener("pointerup", finishFusionDrag);
document.addEventListener("pointercancel", finishFusionDrag);
window.addEventListener("blur", finishFusionDrag);
document.oninput = (e) => {
  if (e.target.dataset.fusion) {
    return showFusion({ [e.target.dataset.fusion]: e.target.valueAsNumber });
  }
  if (e.target.id === "prompt") {
    D.prompt = e.target.value;
    save();
  }
};
document.onchange = (e) => {
  const el = e.target;
  if (el.dataset.fusion) {
    fusionSave = saveFusion(el);
    return;
  }
  if (el.id === "service") return settings(Number(el.value));
  if (el.id === "pluginVersion") {
    pluginVersion = pluginState.versions[Number(el.value)].id;
    return pluginAction("status");
  }
  if (el.id === "pick") return ($("#customId").value = el.value);
  if (el.dataset.provider !== undefined) {
    const p = P[Number(el.value)],
      seat = D.seats[el.dataset.provider];
    seat.provider = p.id;
    seat.model = p.models[0].id;
  } else if (el.dataset.model !== undefined)
    Object.assign(D.seats[el.dataset.model], { model: el.value, extra: [] });
  else if (el.dataset.seat !== undefined)
    D.seats[el.dataset.seat].on = el.checked;
  else return;
  if (drawer === "seat-settings")
    seatSettings(Number(el.dataset.provider ?? el.dataset.model));
  save();
  render();
};
document.onkeydown = (e) => {
  if (modal.open) return;
  if (e.metaKey && e.key === "Enter") {
    e.preventDefault();
    action(e.shiftKey ? "write" : "submit").catch((err) => notice(err.message));
  }
};
document.onpaste = (e) => {
  if (!modal.open && e.clipboardData.files.length) {
    e.preventDefault();
    action("paste").catch((err) => notice(err.message));
  }
};
async function sync(event = {}) {
  const token = ++refresh;
  if (event.type === "credentials") keyReads.delete(event.providerId);
  if (event.type === "models") keyReads.clear();
  const [s, p] = await Promise.all([AI.state(), AI.models()]);
  if (token !== refresh) return;
  const providers = await Promise.all(
    p.map(async (provider) => ({
      ...provider,
      keySource: await keySource(provider.id),
    })),
  );
  if (token !== refresh) return;
  const old = S;
  S = s;
  P = providers;
  if (
    !D ||
    event.type === "models" ||
    D.seats.some((x) => !byId(x.provider)) ||
    (view !== "dealer" && D.seats.length !== P.length)
  )
    D = draft();
  if (event.type === "handoff" && event.result?.ok && view === "tool") {
    D.op = 1;
    save();
  }
  if (!floating && view === "tool" && S.detached) {
    view = "dealer";
    D = draft();
  }
  if (old && old.host?.token !== S.host?.token) {
    selection = [];
  }
  if (old && old.gallery[0]?.id !== S.gallery[0]?.id && !selection.length) {
    page = 0;
    focusId = S.gallery[0]?.id;
  }
  render();
  if (!old) pluginAction("status", !floating);
  if (event.type === "credentials") refreshKeyControls();
  if (event.type === "task-error") notice(event.error);
  if (event.type === "handoff" && !event.result.ok) notice(event.result.reason);
}
AI.onEvent((e) => {
  if (e.type === "settings" && e.key === "settings.fusion" && S) {
    return AI.state().then((s) => {
      S.settings.fusion = s.settings.fusion;
      if (!draggingFusion) showFusion(fusion());
    });
  }
  if (e.type === "mcp" || e.type === "rail") return connection(e.type);
  if (e.type === "auto-result") return notice(e.message);
  if (e.type === "follow") {
    if (drawer === "settings") connection("follow");
    return sync(e);
  }
  if (e.type === "route" && !floating) {
    close();
    view = e.view;
    if (P) D = draft();
  }
  sync(e);
});
window.addEventListener("focus", () => {
  if (drawer === "settings") {
    connection("rail");
    connection("follow");
  }
});
sync();
connection("mcp");
