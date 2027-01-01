"use strict";
const $ = (s) => document.querySelector(s),
  modal = $("dialog"),
  qs = new URLSearchParams(window.dealerRoute || location.search),
  floating = qs.get("float") === "true";
const views = () => ({
  dealer: [tr("AI 发牌手"), "poker-dealer"],
  studio: [tr("AI 创作台"), "ai-studio"],
  tool: [tr("AI 贴边面板"), "ai-image-generation"],
});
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
    : ["flux", "grok", "deepseek", "kimi"][(D.seats[i].cardId ?? i) % 4]);
function brandId(p) {
  if (isArk(p)) return "plan";
  let host;
  try { host = new URL(p.baseUrl).hostname; } catch { host = ""; }
  const id = {
    "api.openai.com": "openai", "api.hiapi.sh": "hiapi",
    "ark.cn-beijing.volces.com": p.icon === "original-seed" || p.baseUrl.includes("/plan/") ? "plan" : "seed",
    "generativelanguage.googleapis.com": "gemini", "api.x.ai": "grok",
    "dashscope.aliyuncs.com": "qwen", "dashscope-intl.aliyuncs.com": "qwen",
    "openrouter.ai": p.icon || p.id,
  }[host];
  return ["openai","hiapi","plan","seed","gemini","grok","qwen","flux","hunyuan"].includes(id)
    ? id : null;
}
const presetIcons = ["openai","gemini","plan","seed","qwen","hiapi","flux","grok","hunyuan","deepseek","kimi","claude","glm","baidu","minimax","mimo"];
const profileKey = p => isArk(p) ? P.find(isArk).id : p.id;
const profileFor = p => S.settings.providerProfiles?.[profileKey(p)] || {};
function brand(p, icon = profileFor(p).icon) {
  if (icon?.startsWith("data:image/png;base64,")) return `<img class="serviceIcon" src="${esc(icon)}" alt="" draggable="false">`;
  const id = presetIcons.includes(icon) ? icon : brandId(p);
  return id ? `<img class="serviceIcon" src="art/brand-${id}.png" alt="" draggable="false">`
    : `<span class="serviceLetter">${esc(p.name.slice(0,1))}</span>`;
}
// Beta 5 persisted "character" even when the user never picked a cover.
function savedCover(last) {
  return last?.style === "character" && !last.manualStyle ? "auto" : last?.style || "auto";
}
function cardBack(p,i,id,style) {
  if (style === "auto") style = p.keySource ? "character" : "icon";
  const key = brandId(p) || "custom";
  if (style === "character") return `<img class="portrait" src="art/${id}-junior.webp" alt="" draggable="false">`;
  if (style === "custom") {
    const data = localStorage.getItem("customCard:"+(D.seats[i].cardId ?? i));
    if (data?.startsWith("data:image/")) return `<img class="portrait uploaded" src="${esc(data)}" alt="">`;
  }
  return `<span class="portrait branded ${style === "art" ? "illustrated" : ""}" data-brand="${key}">
    <span class="seal">${brand(p)}</span><span class="brandName">${esc(p.name)}</span></span>`;
}
async function uploadCard(i) {
  const file = await AI.pickComparison();
  if (!file) return false;
  const img = new Image();
  img.src = file.url;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = 500;
  canvas.height = 700;
  const scale = Math.max(500/img.naturalWidth,700/img.naturalHeight);
  const w = img.naturalWidth*scale, h = img.naturalHeight*scale;
  canvas.getContext("2d").drawImage(img,(500-w)/2,(700-h)/2,w,h);
  localStorage.setItem("customCard:"+(D.seats[i].cardId ?? i),canvas.toDataURL("image/jpeg",.86));
  return true;
}
const picture = (id, cls = "") =>
  `<img class="${cls}" data-src="${esc(id)}" alt="">`;
const statuses = () => ({
  queued: tr("排队中"),
  generating: tr("生成中"),
  downloading: tr("接收中"),
  done: tr("已完成"),
  failed: tr("失败"),
  stopped: tr("已停止"),
  statusUnknown: tr("未收到结果"),
});
const running = (t) =>
  ["queued", "generating", "downloading"].includes(t.status);
const tabs = (action, values, active) =>
  '<div class="tabs">' +
  values
    .map((v, i) => btn(action + ":" + i, esc(v), active === i ? "on" : ""))
    .join("") +
  "</div>";
let savingBeside = false;
let inspecting = qs.get("view") === "studio",
  view = inspecting ? "dealer" : qs.get("view") || "dealer",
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
function hydrate(root = document) {
  for (const img of root.querySelectorAll("[data-src]")) {
    const id = img.dataset.src;
    if (!cache.has(id)) {
      if (cache.size >= 26) cache.delete(cache.keys().next().value);
      cache.set(id, AI.dataUrl(id));
    }
    cache.get(id).then((src) => {
      if (src && img.isConnected) {
        if (img.classList.contains("cardResult")) {
          img.onload = () => img.style.setProperty("--ratio", img.naturalWidth / img.naturalHeight);
        }
        img.src = src;
      }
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
function defaultModel(p) {
  const preferred=localStorage.getItem("defaultModel:"+p.id);
  return p.models.find(m=>m.id===preferred)?.id || p.models[0].id;
}
const readyProviders = () => P.filter((p) => p.keySource);
// Group only the bundled Ark routes. Keep the original IDs in saved seats,
// key storage, task payloads and history. Never infer billing from a hostname.
const isArk = (p) => p?.protocol === "seed" && ["doubao", "plan"].includes(p.arkRoute || p.id);
const billingName = (p) => (p.arkRoute || p.id) === "plan" ? "Agent Plan" : tr("按量付费");
const serviceName = (p) => profileFor(p).name || (isArk(p) ? tr("火山方舟") : p.originalName || p.name);
function services(list, current) {
  const routes = list.filter(isArk);
  const chosen = routes.find(p => p.id === current) || routes.find(p => p.keySource) || routes[0];
  return list.filter(p => !isArk(p) || p === routes[0]).map(p => isArk(p) ? chosen : p);
}
function billingPicker(p, seat) {
  if (!isArk(p)) return "";
  const buttons = P.filter(isArk).map(route => {
    const index = P.indexOf(route);
    const act = seat === undefined ? "settings:" + index : "billing:" + seat + ":" + index;
    return `<button data-act="${act}" class="${p === route ? "on" : ""}" aria-pressed="${p === route}">${billingName(route)}</button>`;
  });
  const hint = (p.arkRoute || p.id) === "plan" ? tr("请使用 Agent Plan 专属密钥") : tr("请使用火山方舟按量付费密钥");
  return `<div class="arkBilling"><b>${tr("计费方式")}</b>
    <div class="tabs" role="group" aria-label="${tr("计费方式")}">${buttons.join("")}</div>
    ${seat === undefined ? `<small>${hint}</small>` : ""}</div>`;
}
const qty = (n) => (Number.isInteger(n) && n >= 1 && n <= 4 ? n : 1);
// Continuations are temporary, per-workspace drafts. Never restore a paid
// instruction without the image it belongs to after relaunch.
const continuations = new Map();
const toolDraftKey = "round:tool";
function continuationDraft() {
  if (view !== "tool" || !S.sessionId) return continuations.get(view);
  // The tool can move to another WebView. Match its current app process,
  // never merely an old gallery ID from an earlier launch.
  const raw = localStorage.getItem(toolDraftKey);
  if (!raw) return;
  const { sessionId, draft } = JSON.parse(raw);
  if (sessionId === S.sessionId) return draft;
  localStorage.removeItem(toolDraftKey);
}
function draft() {
  const old = JSON.parse(localStorage.getItem(view) || "{}");
  const dealer = view === "dealer";
  const ready = readyProviders();
  const configured = services(ready);
  const order = dealer ? services([...configured, ...P.filter((p) => !p.keySource)]) : P;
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
      cardId: last?.cardId ?? i,
      batchSeat: last?.batchSeat ?? i,
      style: savedCover(last),
      manualStyle: !!last?.manualStyle,
      arkPortrait: last?.arkPortrait,
      provider: p.id,
      model: valid
        ? last.model
        : (!dealer && p.creatorModels?.[0]) || defaultModel(p),
      on: last
        ? valid && last.on
        : !!p.keySource &&
          (dealer
            ? i < configured.length && (p.enabled ?? i === 0)
            : (p.creator ?? p === ready[0])),
      count: qty(last?.count ?? p.quantity),
    };
  });
  const slots = old.slots ?? 6;
  return {
    prompt: "",
    refs: [],
    op: view === "studio" ? 2 : 1,
    ratio: 0,
    count: qty(P[0].creatorQuantity),
    ...old,
    ...continuationDraft(),
    seats,
    slots: [2, 4, 6, 8].includes(slots) ? slots : dealer ? 6 : 4,
  };
}
function save() {
  const { continuation, ...saved } = D;
  if (continuation) {
    continuations.set(view, {
      continuation,
      prompt: D.prompt,
      refs: D.refs,
      op: 1,
    });
    Object.assign(saved, continuation.original);
  } else continuations.delete(view);
  localStorage.setItem(view, JSON.stringify(saved));
  if (view === "tool" && S.sessionId) {
    if (continuation)
      localStorage.setItem(
        toolDraftKey,
        JSON.stringify({
          sessionId: S.sessionId,
          draft: continuations.get(view),
        }),
      );
    else localStorage.removeItem(toolDraftKey);
  }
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
const dialogSizes = new Map();
const dialogPositions = new Map();
function positionDialog() {
  const point = dialogPositions.get(drawer);
  if (!modal.open || !point || modal.classList.contains("maximized")) {
    modal.style.inset = "";
    return;
  }
  const mx = Math.max(0, (innerWidth-modal.offsetWidth)/2);
  const my = Math.max(0, (innerHeight-modal.offsetHeight)/2);
  const dx = Math.max(-mx,Math.min(mx,point.x-mx));
  const dy = Math.max(-my,Math.min(my,point.y-my));
  modal.style.inset = [dy,-dx,-dy,dx].map(n=>n+"px").join(" ");
}
new ResizeObserver(positionDialog).observe(modal);
window.addEventListener("resize",positionDialog);
function sizeDialog() {
  const size = dialogSizes.get(drawer);
  const large = !!size?.full;
  modal.style.width = large ? "100vw" : size?.width ? size.width + "px" : "";
  modal.style.height = large ? "100vh" : size?.height ? size.height + "px" : "";
  modal.classList.toggle("maximized", large);
  positionDialog();
  const button = modal.querySelector("[data-act=resize]");
  if (button) button.textContent = large ? tr("还原") : tr("最大化");
}
let expandedDialog = false, releaseZoom;
function expandWindow(on) {
  if (expandedDialog === on) return;
  expandedDialog = on;
  if (window.chrome?.webview || window.webkit?.messageHandlers?.dealer) AI.expandDialog(on).catch(() => {});
}
function toggleDialogSize() {
  const size = dialogSizes.get(drawer) || {};
  if (modal.classList.contains("maximized")) {
    dialogSizes.set(drawer, {...size,full:false});
    expandWindow(false);
  } else {
    dialogSizes.set(drawer, {width:modal.offsetWidth, height:modal.offsetHeight, full:true});
    expandWindow(true);
  }
  sizeDialog();
}
let resizing;
function edgeAt(e) {
  const r = modal.getBoundingClientRect();
  const x = e.clientX - r.left, y = e.clientY - r.top;
  if (x < 0 || y < 0 || x > r.width || y > r.height) return "";
  if (y < 17 && x >= 17 && x <= r.width - 17) return "";
  const pad = (x < 17 || x > r.width - 17) && (y < 17 || y > r.height - 17) ? 17 : 6;
  return (y < pad ? "n" : y > r.height - pad ? "s" : "") +
    (x < pad ? "w" : x > r.width - pad ? "e" : "");
}
function onDialogHeading(e) {
  if (e.target.closest("button,input,select,textarea,a,[contenteditable]")) return false;
  const title=modal.querySelector(".dialogTitle");
  if (!title) return false;
  const r=modal.getBoundingClientRect();
  return e.clientX>=r.left && e.clientX<r.right && e.clientY>=r.top &&
    e.clientY<=title.getBoundingClientRect().bottom;
}
modal.addEventListener("pointerdown", e => {
  const edge = edgeAt(e);
  if (e.button !== 0) return;
  if (!edge) {
    if (!onDialogHeading(e) || modal.classList.contains("maximized")) return;
    e.preventDefault();
    const rect = modal.getBoundingClientRect();
    resizing = {move:true,x:e.clientX-rect.left,y:e.clientY-rect.top};
    if (e.isTrusted) modal.setPointerCapture(e.pointerId);
    return;
  }
  e.preventDefault();
  if (e.isTrusted) modal.setPointerCapture(e.pointerId);
  resizing = {edge, x:e.clientX, y:e.clientY, rect:modal.getBoundingClientRect()};
});
modal.addEventListener("pointermove", e => {
  if (!resizing) {
    const edge = edgeAt(e);
    modal.style.cursor = edge ? edge + "-resize" : onDialogHeading(e) && !modal.classList.contains("maximized") ? "move" : "";
    return;
  }
  const {edge,x,y,rect} = resizing;
  if (resizing.move) {
    dialogPositions.set(drawer,{x:e.clientX-x,y:e.clientY-y});
    positionDialog();
    return;
  }
  const dx=e.clientX-x, dy=e.clientY-y;
  const left=edge.includes("w")?Math.max(0,Math.min(rect.right-320,rect.left+dx)):rect.left;
  const top=edge.includes("n")?Math.max(0,Math.min(rect.bottom-260,rect.top+dy)):rect.top;
  const right=edge.includes("e")?Math.min(innerWidth,Math.max(left+320,rect.right+dx)):rect.right;
  const bottom=edge.includes("s")?Math.min(innerHeight,Math.max(top+260,rect.bottom+dy)):rect.bottom;
  dialogPositions.set(drawer,{x:left,y:top});
  dialogSizes.set(drawer,{width:right-left,height:bottom-top,full:false});
  sizeDialog();
});
for (const event of ["pointerup","pointercancel","lostpointercapture"]) {
  window.addEventListener(event, () => { resizing = null; }, true);
}
modal.addEventListener("dblclick", e => {
  if (onDialogHeading(e) && !edgeAt(e)) toggleDialogSize();
});
const settingsFit = new ResizeObserver(() => {
  if (drawer !== "settings" || !modal.open || modal.style.height || dialogSizes.has(drawer)) return;
  const height = modal.firstElementChild.getBoundingClientRect().height;
  AI.fitSettings(Math.ceil(height) + 46).catch(() => {});
});
function stopFitting() {
  settingsFit.disconnect();
  if (drawer === "settings") AI.fitSettings(0).catch(() => {});
}
function show(type, title, html) {
  releaseZoom?.();
  releaseZoom = null;
  if (drawer !== type && expandedDialog) {
    dialogSizes.set(type,{...dialogSizes.get(type),full:true});
    if (dialogSizes.has(drawer)) dialogSizes.get(drawer).full=false;
  }
  if (type !== "settings") stopFitting();
  drawer = type;
  modal.innerHTML = `<div class="stack"><div class="line dialogTitle"><strong>${esc(title)}</strong>${btn("resize",tr("最大化"),"push flat")}${btn("close", tr("关闭"), "flat")}</div>${html}<small id="alert" role="status"></small></div>`;
  sizeDialog();
  if (!modal.open) {
    modal.showModal();
    // Hidden dialogs report zero width/height. Clamp after entering the top layer,
    // before the first pointer hit test, even if ResizeObserver sees no size change.
    positionDialog();
  }
  if (type === "zoom" || type === "results") releaseZoom = installImageZoom(modal);
  if (type === "settings") {
    settingsFit.disconnect();
    settingsFit.observe(modal.firstElementChild);
  }
  hydrate();
}
function close() {
  releaseZoom?.();
  releaseZoom = null;
  expandWindow(false);
  if (dialogSizes.has(drawer)) dialogSizes.get(drawer).full=false;
  stopFitting();
  hideSavedKey();
  drawer = "";
  pending = null;
  modal.close();
}
modal.oncancel = close;
function outsideDialog(e) {
  const r = modal.getBoundingClientRect();
  return e.target === modal &&
    (e.clientX < r.left || e.clientX >= r.right || e.clientY < r.top || e.clientY >= r.bottom);
}
let backdropStart = false;
modal.addEventListener("pointerdown", e => {
  backdropStart = e.button === 0 && !resizing && outsideDialog(e);
});
modal.addEventListener("click", e => {
  if (backdropStart && outsideDialog(e)) close();
  backdropStart = false;
});
function workspaceTasks(state = S) {
  const origins = new Map(state.batches.map(b => [b.id, b.originWindow]));
  return state.tasks.filter(t => {
    const origin = t.originWindow || origins.get(t.batchId) || "dealer";
    return origin === view || (origin === "studio" && view === "dealer");
  });
}
function items(state = S) {
  // Results are shared across workspaces. Keep prompts, selections and tasks local.
  return state.gallery.filter(g => !g.deleted);
}
function switchWorkspace(next) {
  inspecting = next === "studio";
  if (inspecting) next = "dealer";
  if (view === next) return;
  view = next;
  focusId = null;
  page = 0;
  selection = [];
}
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
      (S.host.hasSelection ? `${tr("选区")} ` : `${tr("整图")} `) +
      S.host.bounds.slice(2).join(" × ")
    : tr("未获取选区");
let activeMask = null, maskQuery = 0;
function updateMask(value) {
  maskQuery++;
  if (!S || draggingFusion) return;
  activeMask = value;
  showFusion(fusion());
  for (const hint of document.querySelectorAll(".fusion small")) {
    hint.dataset.active = String(!!value);
    hint.textContent = value ? tr("正在调整所选图层的蒙版") : hint.dataset.preset;
  }
}
async function refreshMask() {
  if (!S || draggingFusion || !document.querySelector("[data-fusion]")) return;
  const id = ++maskQuery;
  const value = await AI.layerState().catch(() => null);
  if (id === maskQuery) updateMask(value);
}
// Photoshop selection/layer hints and hovering the controls refresh the mask.
// Activating a window must not send Photoshop a script during the first click.
document.addEventListener("pointerover", e => {
  const box = e.target.closest(".fusion");
  if (box && !box.contains(e.relatedTarget)) refreshMask();
});
function fusion() {
  const value = activeMask || S.settings.fusion;
  return [value?.edge, value?.deep].every(
    (v) => Number.isInteger(v) && v >= 0 && v <= 100,
  )
    ? value
    : { edge: 100, deep: 0 };
}
let fusionSave = Promise.resolve(true),
  draggingFusion = false,
  deferredRender = false;
function fusionControls(preset = false, host = S.host) {
  if (!preset && !host?.hasSelection) return "";
  const hint =
    preset && D.op === 2
      ? tr("可预设强度。移除或编辑选区时生效。")
      : host?.hasSelection
        ? tr("选中刚置入的智能对象，拖动即可调节蒙版羽化。")
        : host
          ? tr("框选后即可调节蒙版羽化。")
          : tr("可预设强度。置入 Photoshop 选区时生效。");
  const row = (key, name, mask) => {
    const value = fusion()[key];
    return `<label title="${mask}">${name}
      <input type="range" min="0" max="100" step="1" data-fusion="${key}" style="--amount:${value}%" value="${value}" aria-label="${name} · ${mask}" aria-valuetext="${value}%">
      <span>${value}%</span></label>`;
  };
  return `<div class="fusion">
    ${row("edge", tr("边缘融合"), tr("智能对象蒙版"))}
    ${row("deep", tr("深度融合"), tr("按原选区重算渐变，会覆盖选区内手绘的蒙版"))}
    <small data-active="${!!activeMask}" data-preset="${esc(hint)}">${activeMask ? tr("正在调整所选图层的蒙版") : hint}</small>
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
let previewPending = null;
function previewEdge(edge, key = activeMask?.key) {
  if (!key) return;
  // Collapse pointer events while Photoshop is processing the previous value.
  if (previewPending) {
    previewPending.next = edge;
    return;
  }
  const pending = previewPending = {};
  pending.ready = AI.feather(edge, false, key).catch(() => false).finally(() => {
    previewPending = null;
    if (pending.next != null) previewEdge(pending.next, key);
  });
}
async function saveFusion(el) {
  const {edge,deep} = fusion();
  const next = {edge,deep,[el.dataset.fusion]: el.valueAsNumber};
  const key = activeMask?.key;
  maskQuery++;
  showFusion(next);
  try {
    if (previewPending) previewPending.next = null;
    if (key) {
      activeMask = {key,...next};
      if (!(await AI.feather(next,true,key))) {
        notice(tr("图层已切换或蒙版不可用，请重新选择图层"));
        await refreshMask();
        return false;
      }
    } else {
      S.settings.fusion = next;
      await AI.set("settings.fusion",next);
    }
    return true;
  } catch (e) {
    await refreshMask();
    notice(`${tr("融合设置保存失败，请重新调整。")} ` + e.message);
    await sync();
    return false;
  }
}
const roundOf = (g) => g?.round || 1;
const candidate = (id) => id && items().find((g) => g.id === id);
function sizeMismatch(g) {
  const bounds = job(g)?.snapshot?.bounds;
  return bounds && (g.width !== bounds[2] || g.height !== bounds[3]);
}
const importingCandidates = new Set();
function editActions(g) {
  if (!g) return "";
  const ref = D.refs.some((r) => r.candidateId === g.id);
  const isBase = D.continuation?.id === g.id;
  return (
    btn(
      "continue:" + g.id,
      isBase ? tr("当前底图") : tr("继续修改"),
      "editAction",
      isBase || busy,
    ) +
    btn(
      "reference:" + g.id,
      ref ? tr("已加参考") : tr("用作参考"),
      "",
      ref || isBase || busy,
    )
  );
}
function previousRound(g) {
  if (!g) return "";
  const parent = candidate(g.parentId);
  return `<div class="line roundMeta"><small class="clip" title="${esc(g.modelId)}"><strong class="resultName">${esc(resultName(g))}</strong> · ${tr("第")} ${roundOf(g)} ${tr("轮")} · ${g.width} × ${g.height}</small>
    ${sizeMismatch(g) ? `<small class="sizeWarning">${tr("尺寸不符，仅存图库")}</small>` : ""}
    ${parent ? btn("seat-result:" + parent.id, tr("查看上一轮"), "flat push") : ""}</div>`;
}
function beginRound(g) {
  if (!g || busy || D.continuation?.id === g.id) return;
  const original = D.continuation?.original || {
    prompt: D.prompt,
    refs: D.refs,
    op: D.op,
  };
  D.continuation = {
    id: g.id,
    round: roundOf(g) + 1,
    modelId: g.modelId,
    original,
  };
  D.op = 1;
  D.prompt = "";
  D.refs = [];
  selection = [];
  focusId = g.id;
  close();
  save();
  render();
  $(floating ? "main" : ".rail,aside").scrollTop = 0;
  $("#prompt").focus({ preventScroll: true });
  $("#prompt").scrollIntoView({ block: "nearest" });
}
function continuationTarget(g = candidate(D.continuation.id)) {
  // Null keeps unlinked gallery edits from inheriting the current Photoshop selection.
  return sizeMismatch(g) ? null : job(g)?.snapshot ?? null;
}
function continuationSource() {
  const c = D.continuation;
  const g = candidate(c.id);
  const mismatch = sizeMismatch(g);
  const target = continuationTarget(g);
  const destination = target
    ? `<small class="clip" title="${esc(target.docName)}">${tr("原文档")} · ${esc(target.docName)}</small>`
    : mismatch
      ? `<small class="sizeWarning">${tr("尺寸与原图不符，本轮仅存图库。")}</small>`
      : `<small>${tr("未关联原文档，本轮仅存图库。")}</small>`;
  return `<div class="editSource">
    <div class="line"><b>${tr("第")} ${c.round} ${tr("轮")}</b>${btn("end-round", tr("退出续改"), "push flat")}</div>
    <div class="line">${picture(c.id)}<div class="grow"><b>${tr("底图 · 第")} ${c.round - 1} ${tr("轮")}</b>
    <small class="clip" title="${esc(c.modelId)}">${esc(c.modelId)}</small></div></div>
    <small>${tr("可换模型，只沿用这张底图。")}</small>
    ${destination}
    </div>${floating ? "" : fusionControls(false, target)}`;
}
let captureBusy = false;
function source() {
  const h = S.host;
  const title = `<div class="psHeading" title="${tr("在 Photoshop 中框选，用 AI 修改，再将结果放回原位。")}"><span aria-hidden="true">Ps</span><b>Photoshop · ${tr("AI 选区编辑")}</b></div>`;
  const arrow = (next, entry) => {
    const label = tr(next ? "下一个选区" : "上一个选区");
    const hint = entry ? `${label} · ${entry.bounds[2]} × ${entry.bounds[3]} · ${tr("恢复选区并读取当前画布")}` : label;
    return `<button data-act="${next ? "next" : "previous"}-selection" aria-label="${label}" title="${hint}" ${!entry || captureBusy ? "disabled" : ""}>
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="${next ? "M8 5l5 5-5 5" : "M12 5l-5 5 5 5"}"/></svg></button>`;
  };
  const actions = `<div class="selectionActions">
    <button data-act="capture" title="${tr("未框选时获取整张画布")}" ${captureBusy ? "disabled" : ""}>${h ? tr("重新获取选区") : tr("获取选区")}</button>
    <div class="selectionNav" role="group" aria-label="${tr("选区历史")}">
      ${arrow(false,S.previousSelection)}
      <span title="${tr(S.selectionCount > 1 ? "选区历史" : "获取两个不同选区后可切换")}">${S.selectionCount ? `${S.selectionNumber || "–"}<i>/</i>${S.selectionCount}` : `<em>${tr("选区历史")}</em>`}</span>
      ${arrow(true,S.nextSelection)}
    </div>
  </div>`;
  const mask = h?.hasSelection ? btn("mask",tr("查看选区蒙版"),"flat") : "";
  const meta = h ? `<small class="captureMeta" title="${info()}"><span class="clip">${esc(h.docName)}</span><span>· ${h.hasSelection ? tr("选区") : tr("整图")} ${h.bounds[2]} × ${h.bounds[3]}</span></small>` : "";
  const preview = `<div class="source">${h ? picture(h.sourceFile) : `<small>${toolbarIcon("selection")}${tr("请先在 Photoshop 中选择区域")}</small>`}</div>`;
  if (view === "tool") return title + `<div class="toolCapture${!h && floating ? " noCanvas" : ""}">
    ${preview}<div>${meta}${actions}${mask}</div>
  </div>${floating ? "" : fusionControls(true)}`;
  return title + actions + preview + meta + mask + fusionControls(true);
}
function refs() {
  return `<div><div class="line"><b>${tr("参考图")} · ${D.refs.length}</b>${btn("import", `＋ ${tr("添加")}`, "push")}${btn("paste", tr("粘贴"))}</div><div class="refs">${D.refs.map((r, i) => `<span class="refTile"><button data-act="previewRef:${i}" aria-label="${tr("参考图")} ${i+1}">${picture(r.file)}</button><button class="removeRef" data-act="unref:${i}" aria-label="${tr("移除")} ${tr("参考图")} ${i+1}">×</button></span>`).join("")}</div></div>`;
}
function instructions() {
  return `<div class="line"><b>${tr("提示词")}</b>${btn("library", '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M3 14V3a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v11l-5-3.5Z"/></svg>'+tr("常用提示词"), "push promptLibrary")}</div><textarea id="prompt" placeholder="${D.continuation ? `${tr("写下这轮要改的地方和想保留的细节")}…` : D.op === 0 ? tr("留空时自动移除选区内容并补全背景") : D.op === 2 ? `${tr("描述画面、主体、光线和构图")}…` : `${tr("描述希望修改的内容")}…`}">${esc(D.prompt)}</textarea>`;
}
function deal() {
  const count = amount();
  return btn(
    "submit",
    busy
      ? `${tr("提交中")}…`
      : view === "dealer" ? `${tr("提交")} · ${count} ${tr("张")}` : tr("提交编辑"),
    "primary",
    !count || busy,
  );
}
function updateDeal() {
  const button = $('main [data-act="submit"]');
  if (button) button.outerHTML = deal();
  for (const el of document.querySelectorAll(
    '[data-act^="continue:"],[data-act^="reference:"]',
  )) {
    const [act, id] = el.dataset.act.split(":");
    el.disabled =
      busy ||
      D.continuation?.id === id ||
      (act === "reference" && D.refs.some((r) => r.candidateId === id));
  }
}
// The first three indices are persisted by older drafts.
const formats = ["1:1","3:2","2:3","4:3","3:4","16:9","9:16","5:4","4:5"];
const qualityNames = {low:"低", medium:"中", high:"高", xhigh:"超高", max:"最高"};
function creationOptions({provider,model}) {
  const {protocol} = byId(provider);
  const gpt = protocol === "openai" && /^gpt-image-/.test(model);
  const extended = gpt && /^gpt-image-2[.][56]-(sunburst|flare)/.test(model);
  const flexible = extended || (gpt && model==="gpt-image-2");
  const qwen = protocol==="qwen" || (protocol==="openai" && model==="qwen-image-3.5");
  const seed = protocol==="seed";
  const gemini = protocol==="gemini";
  const grok = protocol==="grok";
  const router = protocol==="router";
  const ratios = flexible || qwen || seed || gemini || grok || router ? formats :
    protocol==="hiapi" ? [] : formats.slice(0,3);
  const resolutions = flexible || (gemini && /^gemini-3/.test(model)) ? ["1K","2K","4K"] :
    seed && /seedream-5[.-]5/.test(model) ? ["1K","2K","4K"] :
    qwen || grok ? ["1K","2K"] : [];
  const qualities = gpt ? Object.keys(qualityNames).slice(0,extended ? 5 : 3) : [];
  const aspectRatio = ratios[D.ratio] || ratios[0];
  const resolution = resolutions.includes(D.resolution) ? D.resolution : undefined;
  const quality = qualities.includes(D.quality) ? D.quality : undefined;
  const index = formats.indexOf(aspectRatio);
  // Use exact multiples of 16 and stay within each pixel budget.
  const widths = {
    "1K":[1024,1536,1024,1152,864,1280,720,1120,896],
    "2K":[2048,2496,1664,2304,1728,2560,1440,2240,1792],
    "4K":[2880,3504,2336,3264,2448,3840,2160,3200,2560]
  };
  const tier = resolution || (seed ? "2K" : "1K");
  const w = widths[tier][index];
  const h = widths[tier][index===0 ? 0 : index%2 ? index+1 : index-1];
  const size = w ? w+"x"+h : undefined;
  const exact = seed || qwen || protocol==="openai";
  const spec = {aspectRatio, resolution, quality, ...(exact ? {size} : {})};
  const info = exact ? size.replace("x"," × ") : [aspectRatio,resolution].filter(Boolean).join(" · ");
  return {ratios,resolutions,qualities,spec,info:[info || tr("模型默认"),quality && tr(qualityNames[quality])].filter(Boolean).join(" · ")};
}
function ratios() {
  if (D.continuation) return "";
  if (operation() !== "create") return `<small>${tr("按原图比例置入，比例不符的结果仅保留在图库。")}</small>`;
  const seats = selectedModels();
  const configs = seats.map(creationOptions);
  function picker(key,title,values,field) {
    const options = values.filter(v=>configs.some(c=>c[field].includes(v)));
    const active = options.includes(D[key]) ? D[key] : "";
    return `<label>${tr(title)}<select data-output="${key}" ${options.length?"":"disabled"}>
      <option value="">${tr("模型默认")}</option>${options.map(v=>`<option value="${v}" ${v===active?"selected":""}>${qualityNames[v]?tr(qualityNames[v]):v}</option>`).join("")}</select></label>`;
  }
  const buttons = [0,3,1,5,7,4,2,6,8].map(i=>{
    const available = !seats.length || configs.some(c=>c.ratios[i]);
    return btn("ratio:"+i,formats[i],D.ratio===i && available?"on":"",!available);
  }).join("");
  return `<div class="creation"><b>${tr("画面比例")}</b><div class="aspectGrid">${buttons}</div>
    <div class="outputFields">${picker("resolution","分辨率",["1K","2K","4K"],"resolutions")}${picker("quality","质量",Object.keys(qualityNames),"qualities")}</div>
    <div class="outputSpecs">${configs.map((c,i)=>`<small>${brand(byId(seats[i].provider))}<span class="clip">${esc(modelLabel(seats[i].model))}</span><span>${esc(c.info)}</span></small>`).join("")}</div></div>`;
}
// Leave the provider's exact model ID in the native menu and in requests.
// Show the distinguishing variant on the narrow card instead of a common prefix.
function modelLabel(id) {
  return id.replace(/^gpt-image-/, "GPT ")
    .replace(/^doubao-seedream-5(?:-|\.)0-(pro|flash)(?:-\d+)?$/, (_,kind) => "Seedream 5.0 " + (kind === "pro" ? "Pro" : "Flash"))
    .replace(/^doubao-seedream-(\d+)-(\d+)-\d{6}$/, "Seedream $1.$2")
    .replace(/^doubao-seedream-/, "Seedream ")
    .replace(/^qwen-image-/, "Image ")
    .replace(/^gemini-(.+)-image$/, "$1")
    .replace(/^grok-imagine-image-/, "Imagine ")
    .replace(/^black-forest-labs\//, "")
    .replace(/^tencent\/hy-image-/, "")
    .replace(/-(turbo|sunburst|flash|flare|pro|preview)$/i, (_, word) =>
      " " + word[0].toUpperCase() + word.slice(1));
}
function modelChoice(p, id, i, allRoutes = false) {
  const grouped = allRoutes && isArk(p);
  const routes = grouped ? P.filter(isArk) : [p];
  const choices = routes.map(route => {
    const options = route.models.map(m => {
      const label = !isArk(route) ? m.id : view==="studio" && i!==undefined && !grouped ? modelLabel(m.id) : billingName(route) + " · " +
        (grouped ? modelLabel(m.id) : m.id);
      return `<option data-route="${esc(route.id)}" value="${esc(m.id)}" title="${esc(m.id)}" ${route === p && m.id === id ? "selected" : ""}>${esc(label)}</option>`;
    }).join("");
    return grouped ? `<optgroup label="${billingName(route)}${route.keySource ? "" : " · " + tr("未配置")}">${options}</optgroup>` : options;
  }).join("");
  return `<select aria-label="${esc(p.name)} ${tr("模型")}" title="${esc(p.name)} · ${esc(id)}" ${i === undefined ? 'id="pick"' : 'data-model="' + i + '"'}>${choices}</select>`;
}
const expandedProviders = new Set();
function missingProviders(scope = view) {
  const selected = new Set(enabled().map((s) => s.provider));
  const arkReady = P.some(p => isArk(p) && p.keySource);
  const missing = services(P.filter(p => !p.keySource &&
    (!isArk(p) || !arkReady || (scope !== "settings" && selected.has(p.id)))),
    P.find(p => isArk(p) && selected.has(p.id) && !p.keySource)?.id);
  if (!missing.length) return "";
  const warning =
    scope !== "settings" && missing.some((p) => selected.has(p.id));
  return `<details class="missingProviders" data-scope="${scope}" ${expandedProviders.has(scope) ? "open" : ""}>
    <summary>${tr("未配置 API")} · ${missing.length} ${tr("家")}${warning ? `<small>${tr("已选厂商缺少密钥")}</small>` : ""}</summary>
    <div>${missing
      .map((p) => {
        const i = P.indexOf(p);
        const checked =
          scope !== "settings" && scope !== "dealer" && selected.has(p.id);
        return `<div class="line">${checked ? `<input data-seat="${i}" type="checkbox" aria-label="${esc(p.name)}" checked>` : ""}
        ${btn("settings:" + i, `${brand(p)}<span class="clip">${esc(serviceName(p))}</span><span class="push">${tr("配置")}</span>`, "flat grow")}</div>`;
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
function providerList() {
  return services(P).sort((a,b)=>Number(!!b.keySource)-Number(!!a.keySource));
}
function studioModels() {
  const all = providerList();
  const icons = all.map(p=>{
    const i = P.indexOf(p);
    const active = isArk(p) ? P.some((q,j)=>isArk(q)&&D.seats[j].on) : D.seats[i].on;
    const label = esc(serviceName(p)+" · "+tr(p.keySource?"已配置":"未配置"));
    return `<button class="providerIcon ${p.keySource?"":"noKey"}" title="${label}" aria-label="${label}" aria-pressed="${active}" data-act="${p.keySource?"toggleStudio":"settings"}:${i}">${brand(p)}</button>`;
  }).join("");
  const rows = enabled().map(({i,model,extra})=>{
    const p = P[i];
    const routes = isArk(p) ? `<select class="studioBilling" aria-label="${tr("计费方式")}" data-bill="${i}">${P.filter(isArk).map(q=>`<option value="${P.indexOf(q)}" ${q===p?"selected":""}>${(q.arkRoute||q.id)==="plan"?"Plan":tr("按量付费")}</option>`).join("")}</select>` : "";
    return `<div class="studioRow" title="${esc(p.name)}">${brand(p)}
      ${p.keySource ? modelChoice(p,model,i) : btn("settings:"+i,tr("配置 API"),"grow")}
      ${routes}<button data-act="multi:${i}" title="${tr("多选")}" aria-label="${tr("多选")}">${extra.length?"+"+extra.length:"＋"}</button>
      <button data-act="dropStudio:${i}" aria-label="${tr("移除")} ${esc(p.name)}">×</button></div>`;
  }).join("");
  return `<div class="studioList"><div class="line"><b>${tr("厂商")}</b><small>${tr("已配置")} ${all.filter(p=>p.keySource).length} / ${all.length}</small>${btn("settings",tr("API 配置"),"push flat")}</div>
    <div class="providerIcons">${icons}</div>
    <div class="line"><b>${tr("已选模型")} · ${selectedModels().length}</b>${btn("studioAdd","＋ "+tr("添加模型"),"push flat")}</div>${rows}</div>`;
}
function models() {
  if (view === "studio") return studioModels();
  const ready = readyProviders();
  const configured = services(ready);
  const entry = (p) => {
      const i = P.indexOf(p),
        seat = D.seats[i];
      const name = `<span class="providerName"><span class="clip">${esc(serviceName(p))}</span>${isArk(p) ? `<small>${esc(billingName(p))}</small>` : ""}</span>`;
      const label = `<label title="${esc(p.name)}"><input data-seat="${i}" type="checkbox" ${seat.on ? "checked" : ""}>${brand(p)}${name}</label>`;
      if (view === "tool") {
        const title = esc(p.name) + ` · ${tr("选择模型")}`;
        return `<div class="providerToggle">${label}<button class="modelArrow" data-act="multi:${i}" aria-haspopup="dialog" aria-label="${title}" title="${title}"></button></div>`;
      }
      return `<div>${label}${seat.on ? modelChoice(p, seat.model, i) + (p.models.length > 1 ? btn("multi:" + i, `${tr("多选")} · ` + (1 + seat.extra.length), "small flat") : "") : ""}</div>`;
  };
  const entries = configured.map(p => isArk(p)
    ? `<div class="arkGroup">${ready.filter(isArk).map(entry).join("")}</div>`
    : entry(p)).join("");
  return `<div class="line"><b>${tr("已配置")} ${configured.length} ${tr("家 · 已选")} ${selectedModels().length} ${tr("个模型")}</b>${btn("settings", tr("API 配置"), "push")}</div>
    ${entries ? `<div class="models">${entries}</div>` : ""}
    ${missingProviders()}`;
}
function strip(inline = false) {
  const gs = items(),
    list = gs.slice(page * 12, page * 12 + 12);
  return `<div class="line">${inline ? btn("results",tr("候选图")+" · "+gs.length,"flat") : `<b>${tr("候选图")} · ${gs.length}</b>`}${inline ? "" : btn("folder", tr("打开目录"), "push flat")}${gs.length > 12 ? btn("prev", "‹", "", page === 0) + btn("next", "›", "", (page + 1) * 12 >= gs.length) : ""}${inline ? write() : ""}</div>
 <div class="strip">${list.map((g) => btn((inline ? "inspect:" : "pick:") + g.id, picture(g.id), [selection.includes(g.id) ? "on" : "", chosen()?.id === g.id ? "focused" : ""].join(" "))).join("") || `<small>${tr("生成后在这里选图，可多选置入")}</small>`}</div>`;
}
function write() {
  return btn(
    "write",
    tr("置入文档") + (selection.length ? " · " + selection.length : ""),
    "primary",
    !selection.length || writeBusy,
  );
}
function result() {
  const g = chosen();
  return `<section><div class="line previewHeading"><strong>${tr("预览")}</strong>${previousRound(g)}${btn("tasks", tr("任务记录"), "push flat")}</div>
 <div class="stage">${g ? picture(g.id) : `<div class="empty"><svg viewBox="0 0 48 48" fill="none" stroke-width="2"><rect x="4" y="6" width="40" height="36" rx="5"/><circle cx="17" cy="18" r="4"/><path d="M5 36l10-8 6 4 11-12 12 13"/></svg>${workspaceTasks().some(running) ? tr("正在处理，完成后自动预览") : tr("生成的图片会显示在这里")}<small>${tr("点击图片放大预览")}</small></div>`}</div>
 <div class="actions">${editActions(g)}${btn("export", tr("导出 PNG"), "", !g)}${btn("open", tr("在 Photoshop 打开"), "", !g)}${batchButton(g)}${btn("select", tr("选中同批"), "", !g)}<div class="push"></div>${write()}</div>
 ${strip()}</section>`;
}
const scales = [50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150];
const scaleKey = floating ? "panel-scale" : "main-scale";
let scale = Number(localStorage.getItem(scaleKey));
if (!scales.includes(scale)) scale = 100;
function sidebar() {
  const beforeSubmit = !floating ? "" : D.continuation
    ? fusionControls(false, continuationTarget())
    : fusionControls(true);
  return `<aside>${view === "tool" && !floating ? `<div class="line"><strong>${tr("AI 贴边面板")}</strong>${btn("detach", `↗ ${tr("拆出面板")}`, "push")}</div>` : ""}
 ${D.continuation ? continuationSource() : tabs("op", [tr("移除"), tr("编辑"), tr("创建")], D.op) + (D.op !== 2 ? source() : floating || view === "studio" ? "" : fusionControls(true))}
 ${D.continuation || view === "tool" ? instructions() + models() : models() + instructions()}${refs()}${ratios()}
 <div class="line"><b>${tr("每个模型")}</b><div class="grow">${tabs("count", ["1", "2", "3", "4"], D.count - 1)}</div></div>
 ${beforeSubmit}${deal()}${floating ? strip() + previousRound(chosen()) + `<div class="actions">${compareButtons(chosen())}${editActions(chosen())}${write()}</div>` : ""}</aside>`;
}
function seatTask(s, i) {
  return S.tasks.findLast(
    (t) =>
      t.originWindow === "dealer" &&
      t.seat === (s.batchSeat ?? i) &&
      t.providerId === s.provider &&
      t.modelId === s.model &&
      t.batchId === D.batch,
  );
}
const waitingText = () => D.prompt.trim() || D.op === 0 ? tr("就绪") : tr("等待提示词");
const seatSpinner = `<svg class="seatSpinner" viewBox="0 0 32 32" aria-hidden="true">
  ${Array.from({length:12}, (_,i) => `<path d="M16 3v5" transform="rotate(${30*i} 16 16)" opacity="${(i+2)/13}"/>`).join("")}
</svg>`;
function card(s, i) {
  const p = byId(s.provider);
  const id = isArk(p) && s.arkPortrait || art(p, i);
  const frame =
    id === "original-seed" ? "seed" : id === "relay" ? "relay-C" : id;
  const t = seatTask(s, i);
  const result = t && items().find((g) => g.taskId === t.id);
  const title = esc(p.name + " · " + s.model + " × " + s.count);
  const status = !p.keySource
    ? btn("settings:" + P.indexOf(p), tr("配置 API"), "miniStatus")
    : t && running(t)
      ? btn("stop:" + t.id, seatSpinner + taskLabel(t) + ` · ${tr("停止")}`, "miniStatus seatProgress")
      : t
        ? btn("tasks", taskLabel(t) + ` · ${tr("查看")}`, "miniStatus")
        : `<span class="waiting">${waitingText()}</span>`;
  return `<div class="slot" data-frame="${frame}">
    <button class="card ${s.on ? "active" : "off"}" data-act="seat:${i}" aria-label="${tr("翻牌")} · ${title}" aria-pressed="${!!s.on}" title="${title} · ${tr("右键设置")}">
      <span class="turn" aria-hidden="true">
        ${cardBack(p,i,id,s.style)}
        <span class="face" data-frame="${frame}"><canvas class="ornament"></canvas></span>
      </span>
    </button>
    <div class="faceInfo" ${s.on ? "" : "inert"}>
      <button data-act="seat-settings:${i}" class="cardSetup" aria-haspopup="dialog" title="${esc(p.name)} · ${tr("切换厂商或调整本席")}">
        ${isArk(p) ? `<span class="arkCard"><span class="clip">${esc(serviceName(p))}</span><span>${billingName(p)}</span></span>` : `<span class="clip">${esc(p.name)}</span>`}${brand(p)}
      </button>
      <div class="cardModel">
        <button data-act="fold:${i}" title="${tr("翻回背面")}" aria-label="${tr("取消选择")} ${esc(p.name)}">✓</button>
        <span class="modelField">${modelChoice(p, s.model, i, true)}<span class="clip" aria-hidden="true">${esc(modelLabel(s.model))}</span></span>
      </div>
      <span class="quantityLabel">${tr("生成数量")}</span>
      <div class="unitRow" role="group" aria-label="${tr("生成数量")}">
        ${[1, 2, 3, 4].map(n => `<button data-act="units:${i}:${n}" aria-label="${n} ${tr("张")}" aria-pressed="${n === s.count}">${n}</button>`).join("")}
      </div>
      ${result
        ? btn("seat-result:" + result.id, picture(result.id, "cardResult"), "slotPreview")
        : `<div class="slotStatus">${status}</div>`}
    </div>
  </div>`;
}
function coverChoices(s,p,i) {
  const choices = [["icon","厂商图标"], ["art","主题卡"]];
  if (isArk(p)) choices.push(["seed","豆包·豆姐"],["original-seed","Seed"]);
  else choices.push(["character","角色卡"]);
  if (localStorage.getItem("customCard:"+(D.seats[i].cardId ?? i))) choices.push(["custom","自选图片"]);
  const active = s.style === "character" && isArk(p) ? s.arkPortrait || art(p,i) : s.style;
  return choices.map(([key,label])=>{
    const role = key === "seed" || key === "original-seed";
    const preview = cardBack(p,i,role ? key : art(p,i),role ? "character" : key);
    return btn("skin:"+i+":"+key,preview+esc(tr(label)),key===active?"on":"");
  }).join("");
}
function seatSettings(i) {
  const s = D.seats[i];
  const p = byId(s.provider);
  const last = seatTask(s, i);
  const result = last && items().find((g) => g.taskId === last.id);
  show(
    "seat-settings",
    `${tr("第")} ` + (i + 1) + ` ${tr("席")} · ` + esc(p.name),
    `<div class="seatChooser"><div><b>${tr("厂商")}</b><div class="seatProviders">
       ${providerList().map(route=>{
         const active = route===p || isArk(route)&&isArk(p);
         return btn("seatProvider:"+i+":"+P.indexOf(active?p:route),brand(route)+`<span class="clip">${esc(serviceName(route))}</span><small>${route.keySource?"✓":tr("未配置")}</small>`,active?"on":"");
       }).join("")}</div></div>
       <div><b>${tr("模型")} · ${p.models.length}</b>${billingPicker(p,i)}
       <div class="seatModels">${p.models.map((m,j)=>btn("seatModel:"+i+":"+j,esc(m.id),m.id===s.model?"on":"")).join("")}</div></div></div>
     <div class="line"><b>${tr("卡面样式")}</b>${btn("skin:"+i+":auto", tr("跟随 API 配置"), "push" + (s.style === "auto" ? " on" : ""))}</div><div class="cardStyles">${coverChoices(s,p,i)}</div>
     ${btn("skin:"+i+":upload", "＋ "+tr("上传图片"))}
     <b>${tr("生成张数")}</b>${tabs("cards:" + i, ["1", "2", "3", "4"], s.count - 1)}
     ${result ? btn("seat-result:" + result.id, tr("查看本席候选图")) : ""}
     ${last && running(last) ? btn("stop:" + last.id, tr("停止当前任务")) : ""}
     ${p.keySource ? "" : btn("settings:" + P.indexOf(p), tr("配置 API"))}
     <small>${s.on ? tr("正面朝上，本席参与生成。") : tr("背面朝上，翻到正面后才参与生成。")}</small>`,
  );
}
function flipSeat(i) {
  const s = D.seats[i];
  s.on = !s.on;
  // Keep the actual button in place so simultaneous flips and keyboard focus survive.
  const card = $(`[data-act="seat:${i}"]`);
  if (card.classList.contains("turning")) {
    card.classList.remove("turning");
    void card.offsetWidth;
  }
  card.classList.toggle("active", s.on);
  card.classList.toggle("off", !s.on);
  card.setAttribute("aria-pressed", String(s.on));
  card.nextElementSibling.inert = !s.on;
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    card.classList.add("turning");
    clearTimeout(card.flipTimer);
    card.onanimationend = () => card.classList.remove("turning");
    card.flipTimer = setTimeout(card.onanimationend, 420);
  }
  updateSeatSummary();
  save();
}
function updateSeatSummary() {
  if ($(".creation")) $(".creation").outerHTML = ratios();
  $("#seatCount").textContent = enabled().length;
  // A selected Ark route may need a key even when its sibling is configured.
  const list = $(".rail .missingProviders");
  const template = document.createElement("template");
  template.innerHTML = missingProviders();
  const next = template.content.firstElementChild;
  if (!next) list?.remove();
  else if (!list) $(".rail").append(next);
  else if (list.innerHTML !== next.innerHTML) {
    const scroll = list.querySelector("div").scrollTop;
    list.replaceChildren(...next.childNodes);
    list.querySelector("div").scrollTop = scroll;
  }
  updateDeal();
}
function seatDeck() {
  return `<div class="deck n${D.slots}"><div class="cardGrid">${D.seats.slice(0, D.slots).map(card).join("")}</div></div>`;
}
function changeSlots(index) {
  const slots = 2 + index * 2;
  if (slots === D.slots) return;
  D.slots = slots;
  for (const seat of D.seats.slice(slots)) seat.on = false;
  // Preserve the rail, its open menus and scroll position, and the prompt.
  document.querySelectorAll('.table [data-act^="slots:"]').forEach((button, i) => {
    button.classList.toggle("on", i === index);
  });
  if (!$(".deck")) { save(); render(); return; }
  $(".deck").outerHTML = seatDeck();
  paintFrames();
  hydrate($(".deck"));
  updateSeatSummary();
  save();
}
function options(curr) {
  return services(P, curr).map((p) =>
    `<option value="${P.indexOf(p)}" ${p.id === curr ? "selected" : ""}>${esc(serviceName(p))}${!p.keySource ? ` · ${tr("未配置")}` : ""}</option>`,
  ).join("");
}
function inspectResult(id, batch = false, keepSelection = false) {
  if (!candidate(id)) return;
  focusId = id;
  if (!batch && !keepSelection) selection = [id];
  page = Math.max(0, Math.floor(items().findIndex(g => g.id === id) / 12));
  inspecting = true;
  render();
  $(".tray .focused")?.scrollIntoView({block:"nearest",inline:"nearest"});
  if (batch) $(".inlinePreview [data-compare-mode=batch]")?.click();
}
function dealer() {
  const g = chosen();
  if (!g) inspecting = false;
  const tools = inspecting
    ? btn("folder",tr("打开目录"),"push flat") + btn("tasks", tr("任务记录"), "flat")
    : `<small class="clip">${tr("翻到正面参与生成 · 右键设置")}</small><div class="push"></div>${tabs("slots", [tr("2 席"), tr("4 席"), tr("6 席"), tr("8 席")], (D.slots - 2) / 2)}${btn("settings", tr("API 配置"))}`;
  return `<aside>
    <div class="rail">
      ${D.continuation ? continuationSource() : tabs("op", [tr("移除"), tr("编辑"), tr("创建")], D.op) + (D.op !== 2 ? source() : ratios())}
      ${instructions()}${refs()}${missingProviders()}
    </div>
    <div class="submitRow"><b>${tr("已选")} <span id="seatCount">${enabled().length}</span> ${tr("席")}</b>${deal()}</div>
  </aside>
  <section class="table">
    <div class="line tableHead"><div class="tabs">${btn("desk",tr("牌桌"),inspecting ? "" : "on")}${btn("inspect",tr("看图对比"),inspecting ? "on" : "",!g)}</div>${tools}</div>
    ${inspecting ? `<div class="inlinePreview"></div><div class="actions">${editActions(g)}${btn("export",tr("导出 PNG"))}${AI.saveBeside ? btn("saveBeside",tr("存回原路径")+(selection.length>1?" · "+selection.length:""),"",savingBeside) : ""}${btn("open",tr("在 Photoshop 打开"),"push")}${btn("select",tr("选中同批"))}</div>` : seatDeck()}
    <div class="tray">${strip(true)}</div>
  </section>`;
}
const connections = {
  mcp: { read: AI.mcp, render: mcpControls },
  rail: { read: AI.rail, render: railControls },
  follow: { read: AI.follow, render: followControls },
};
function mcpStatus() {
  const state = connections.mcp.state;
  if (!state) return tr("未获取状态");
  if (!state.enabled) return tr("已停用");
  return state.connected ? tr("已连接") : tr("等待连接");
}
function mcpButton() {
  const status = mcpStatus();
  return `<button data-act="mcp" class="mcpButton ${floating ? "flat" : ""}" title="MCP · ${status}" aria-label="MCP · ${status}" aria-haspopup="dialog">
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
  return `<small>${tr("通过 MCP 提交付费任务或置入 Photoshop 前，都会请你确认。")}</small>
  <div class="connectionBox">
    ${toggle(s.enabled ? "mcp:disable" : "mcp:enable", tr("启用 MCP 服务"), s.enabled)}
    ${s.enabled && typeof s.allowWake === "boolean" ? toggle(s.allowWake ? "mcp:wake-off" : "mcp:wake-on", tr("允许 MCP 后台唤醒"), s.allowWake) : ""}
    <div class="line" role="status">${mcpIndicator()}${s.enabled && s.connected && count > 0 ? `<small>· ${count} ${tr("个客户端")}</small>` : ""}${btn("mcp:status", tr("刷新状态"), "push flat")}</div>
    <small>${tr("服务名")}　<code>${esc(s.serverName)}</code></small>
  </div>
  <div class="connectionBox">
    <div class="line"><b>Codex</b><small class="push">${s.configured ? tr("已配置") : tr("未配置")}</small></div>
    ${btn("mcp:copy-chat", tr("一键复制到新对话"), "primary")}
    ${btn("mcp:configure", s.configured ? tr("重新检查 Codex 配置") : tr("一键配置 Codex"))}
    ${s.configured && s.enabled && !s.connected ? `<small>${tr("若尚未连接，请重新打开 Codex。")}</small>` : ""}
    ${btn("mcp:copy", tr("复制其他客户端配置"))}
    ${s.enabled ? "" : `<small>${tr("配置 Codex 或复制配置时会自动启用 MCP 服务。")}</small>`}
  </div>`;
}
function railControls(s) {
  if (!s.available)
    return `<small>${tr("安装 Mac 版后可启用 Photoshop 右侧图标。")}</small>`;
  return `<div class="connectionBox">
    ${toggle(s.enabled ? "rail:disable" : "rail:enable", tr("显示 Photoshop 右侧图标"), s.enabled)}
    ${toggle(s.startup ? "rail:startup-off" : "rail:startup-on", tr("随 Photoshop 启动 AI 发牌手"), s.startup)}
    ${btn("rail:reset", tr("恢复默认位置"), "", !s.enabled)}
    <hr>
    ${toggle(s.login ? "rail:login-off" : "rail:login-on", tr("登录 Mac 时在后台启动 AI 发牌手"), s.login)}
    <hr>
    ${toggle(s.quitWithPS ? "rail:quit-off" : "rail:quit-on", tr("退出 Photoshop 时同时退出 AI 发牌手"), s.quitWithPS)}
    <small>${tr("退出最后一个 Photoshop 后，等待生成任务完成再退出。")}</small>
  </div>`;
}
const skipPlaceKey = "skipManualPlaceConfirmation";
const skipPlace = () => localStorage.getItem(skipPlaceKey) === "1";
function followControls(s) {
  return `<div class="connectionBox">
    ${toggle(s.enabled ? "follow:off" : "follow:on", tr("自动获取 Photoshop 选区"), s.enabled)}
    ${toggle(s.copy ? "follow:copy-off" : "follow:copy-on", tr("为选区新建副本文档"), s.copy)}
    ${toggle(s.write ? "follow:write-off" : "follow:write-on", tr("生成后自动以智能对象置入"), s.write)}
    ${toggle("place-confirm", tr("手动置入文档前确认"), !skipPlace())}
    ${s.busy ? `<small>${tr("正在获取选区")}…</small>` : ""}
  </div>`;
}
let pluginState,
  pluginVersion,
  pluginBusy = false;
function pluginStatus(state) {
  if (!state.versions?.length) return tr("未检测到 Photoshop");
  if (!state.installed) return tr("未安装");
  if (state.restartRequired) return tr("等待重启");
  return state.registered === false ? tr("待启用") : tr("已安装");
}
function pluginEntry() {
  return pluginState?.available
    ? btn("plugin:show", tr("Photoshop 联动插件") + " · " + pluginStatus(pluginState)) : "";
}
function pluginSetup() {
  const { versions = [], installed, restartRequired, registered } = pluginState;
  const ps = versions.find((item) => item.id === pluginVersion);
  const status = pluginStatus(pluginState);
  const guidance = !ps ? "" : !installed
    ? tr("安装后可从 Photoshop 菜单打开 AI 发牌手。")
    : restartRequired
      ? tr("插件已更新。下次启动 Photoshop 时生效，现在可以继续工作。")
      : registered === false
        ? tr("插件已安装。请打开 Photoshop 后启用自动获取选区，无需重启。")
        : tr("联动已配置，无需修复或重启 Photoshop。");
  const list = versions
    .map(
      (item, i) =>
        `<option value="${i}" ${ps === item ? "selected" : ""}>${esc(item.name)} · ${esc(item.version)}${item.running ? ` · ${tr("运行中")}` : ""}</option>`,
    )
    .join("");
  const hostInfo =
    ps && versions.length === 1
      ? `<div class="pluginHost">
        <div class="line"><strong>${esc(ps.name)}</strong><small class="push">${tr("插件")}${status}</small></div>
        <div class="line"><small>${tr("版本")} ${esc(ps.version)}</small>
          <small class="hostState${ps.running ? " running" : ""}">${ps.running ? tr("运行中") : tr("未启动")}</small>
        </div>
      </div>`
      : `<div class="line"><b>${tr("Photoshop 版本")}</b><small class="push">${tr("插件")}${status}</small></div>
       ${ps ? `<select id="pluginVersion" aria-label="${tr("Photoshop 版本")}">${list}</select>` : `<small>${tr("未检测到 Photoshop。安装后可重新检测。")}</small>`}`;
  show(
    "plugin",
    tr("Photoshop 联动插件"),
    `
    <div class="connectionBox">
      ${hostInfo}
      ${guidance ? `<strong role="status">${guidance}</strong>` : ""}
      ${ps && installed && !restartRequired ? `<small>${tr("文件")} → ${tr("自动")} → ${tr("AI 发牌手 · 牌桌 / 图像工具")}</small>` : ""}
      <div class="line">
        ${ps && !installed ? btn("plugin:install", tr("安装插件"), "primary") : ""}
        ${ps?.running && installed && !restartRequired && registered === false ? btn("plugin:register", tr("启用自动获取选区"), "primary") : ""}
        ${btn("plugin:status", tr("重新检测"), "flat")}
        ${btn("close", tr("知道了"), "push" + (installed && (restartRequired || registered !== false) ? " primary" : ""))}
      </div>
    </div>
    <details><summary>${tr("更多选项")}</summary>
    ${ps?.running && installed && !restartRequired && registered !== false ? btn("plugin:register", tr("重新注册选区事件")) : ""}
    <div class="connectionBox">
      <b>${tr("可选停靠面板")}</b>
      <small>${tr("通过 Creative Cloud Desktop 打开 CCX 安装包，在 Photoshop 内停靠面板。")}</small>
      ${btn("plugin:uxp", tr("打开停靠版安装包"), "", !ps)}
    </div>
    </details>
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
    if (command !== "status") $("#alert").textContent = `${tr("正在处理")}…`;
  }
  try {
    const state = await AI.plugin(command, pluginVersion || "");
    if (!state?.available) return;
    pluginState = state;
    const versions = state.versions || [];
    if (state.selectedId) pluginVersion = state.selectedId;
    else if (!versions.some((item) => item.id === pluginVersion))
      pluginVersion = (versions.find((item) => item.running) || versions[0])
        ?.id;
    if (drawer === "settings" && $("#pluginEntry"))
      $("#pluginEntry").innerHTML = pluginEntry();
    if (drawer === "plugin" && modal.open && command !== "uxp") pluginSetup();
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
        ? btn(kind + ":status", tr("重新获取状态"))
        : `<small>${tr("正在读取状态")}…</small>`) +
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
        configure: tr("已确认 Codex 配置。"),
        copy: tr("已复制配置，可粘贴到其他客户端的 MCP 设置中。"),
        "copy-chat": tr("已复制，可粘贴到 Codex 新对话"),
        reset: tr("图标已恢复到默认位置。"),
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
let pressedCard = null;
// Defer capture until the hold completes so ordinary clicks keep their original target.
let seatDrag, suppressFlip = false;
function beginSeatDrag(e, slot) {
  if (busy || modal.open || e.target.closest("input,select,label,button:not(.card)")) return;
  const drag = seatDrag = {slot, id:e.pointerId, x:e.clientX, y:e.clientY};
  drag.timer = setTimeout(() => {
    if (!slot.isConnected || modal.open || busy) return endSeatDrag();
    const slots = [...slot.parentElement.children];
    drag.from = slots.indexOf(slot);
    drag.boxes = slots.map(el => el.getBoundingClientRect());
    drag.deck = slot.closest(".deck").getBoundingClientRect();
    drag.zoom = drag.boxes[drag.from].width / slot.offsetWidth;
    if (slot.hasPointerCapture(drag.id) || e.isTrusted) slot.setPointerCapture(drag.id);
    slot.classList.add("seatLift");
    suppressFlip = true;
  },350);
}
function endSeatDrag(e) {
  const drag = seatDrag;
  if (!drag || (e && e.pointerId !== drag.id)) return;
  seatDrag = null;
  clearTimeout(drag.timer);
  if (!drag.boxes) return;
  const {slot,from,deck,boxes} = drag;
  slot.classList.remove("seatLift");
  slot.style.removeProperty("translate");
  drag.target?.classList.remove("seatDrop");
  if (slot.hasPointerCapture(drag.id)) slot.releasePointerCapture(drag.id);
  if (e?.type !== "pointerup" || !slot.isConnected || modal.open || busy) return;
  const to = dropIndex(e,deck,boxes);
  if (to < 0 || to === from) return;
  moveSeat(from,to);
  save();
  deferredRender = true;
}
function moveSeat(from,to) {
  const [moved] = D.seats.splice(from,1);
  D.seats.splice(to,0,moved);
}
function dropIndex(e,deck,boxes) {
  const {clientX:x,clientY:y} = e;
  if (x<deck.left || x>deck.right || y<deck.top || y>deck.bottom) return -1;
  const distances = boxes.map(b=>Math.hypot(x-b.left-b.width/2,y-b.top-b.height/2));
  return distances.indexOf(Math.min(...distances));
}
document.addEventListener("pointermove", e => {
  const drag = seatDrag;
  if (!drag || drag.id !== e.pointerId) return;
  const dx=e.clientX-drag.x, dy=e.clientY-drag.y;
  if (!drag.boxes) {
    if (Math.hypot(dx,dy)>6) endSeatDrag();
    return;
  }
  drag.slot.style.translate = `${dx/drag.zoom}px ${dy/drag.zoom}px`;
  const to = dropIndex(e,drag.deck,drag.boxes);
  drag.target?.classList.remove("seatDrop");
  drag.target = to === drag.from ? null : drag.slot.parentElement.children[to];
  drag.target?.classList.add("seatDrop");
});
document.addEventListener("dragstart", e => { if (seatDrag) e.preventDefault(); });
document.addEventListener("pointerup", endSeatDrag);
document.addEventListener("pointercancel", endSeatDrag);
window.addEventListener("blur", () => endSeatDrag());
document.addEventListener("keydown", e => { if (e.key==="Escape") endSeatDrag(); });
document.addEventListener("pointerdown", () => { suppressFlip=false; }, true);
document.addEventListener("click", e => {
  if (!suppressFlip || !e.detail) return;
  suppressFlip=false;
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);

let windowLook;
function render() {
  setLanguage(S.settings.language);
  const look = S.settings.theme + document.documentElement.lang;
  if (windowLook !== look) {
    windowLook = look;
    document.documentElement.className = (floating ? "float " : "") + S.settings.theme;
    const rgb = getComputedStyle($("header")).backgroundColor.match(/[0-9]+/g)?.slice(0,3).map(Number);
    AI.appearance(S.settings.theme === "dark", floating ? tr("AI发牌手") : tr("AI 发牌手"), document.documentElement.lang, rgb).catch(() => {});
  }
  if (draggingFusion || (pressedCard?.isConnected && view === "dealer")) {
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
  const count = workspaceTasks().filter(running).length;
  $("header").innerHTML =
    (floating
      ? btn(
          "pin",
          S.settings.alwaysOnTop ? tr("已置顶") : tr("置顶"),
          S.settings.alwaysOnTop ? "on" : "",
        )
      : `<nav>${Object.entries(views()).filter(([k]) => k !== "studio")
          .map(([k, [name, icon]]) =>
            btn(
              "view:" + k,
              (k === "tool" ? toolbarIcon("panel") : k === "studio" ? toolbarIcon("studio") : '<img src="art/' +
                icon +
                '.png">') +
                (k === "tool" ? tr("弹出小面板") : name),
              k === view ? "on" : "",
            ),
          )
          .join("")}</nav>`) +
    (floating ? "" : btn("tasks", `${tr("任务")} ` + count, count ? "push working" : "push") + mcpButton()) +
    `<button class="scaleQuick" data-act="scale" title="${tr("界面缩放 · 点击切换 50")}% ${tr("至 150")}%" aria-label="${tr("缩放")} ${scale}%">${scale}%</button>` +
    languagePicker() +
    iconButton("theme", S.settings.theme === "dark" ? "sun" : "moon", S.settings.theme === "dark" ? tr("浅色") : tr("深色")) +
    iconButton("settings", "gear", tr("设置")) +
    (floating ? iconButton("dock", "dock", tr("回到主窗")) + iconButton("collapse", "collapse", tr("收起")) : "");
  const previous = $(".inlinePreview");
  const trayScroll = $(".tray .strip")?.dataset.page === String(page) ? $(".tray .strip").scrollLeft : 0;
  $("main").className = view;
  $("main").innerHTML =
    view === "dealer" ? dealer() : sidebar() + (floating ? "" : result());
  $(floating ? "aside" : "main").style.zoom = scale / 100;
  const host = $(".inlinePreview");
  const key = host && JSON.stringify([chosen().id, S.settings.language, selection, items().map(g => g.id)]);
  if (host && previous?.dataset.key === key) host.replaceWith(previous);
  else {
    previous?.disposeZoom?.();
    if (host) {
      host.dataset.key = key;
      openPreview(chosen().id, false, savedCompareMode(), "", host);
    }
  }
  const tray = $(".tray .strip");
  if (tray) {
    tray.dataset.page = page;
    tray.scrollLeft = trayScroll;
  }
  if ($(".deck")) paintFrames();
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

const networkFailure = (error) => /fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|UND_ERR_CONNECT_TIMEOUT/i.test(error || "");
function taskLabel(t) {
  return networkFailure(t.error) ? tr("连接中断") : statuses()[t.status];
}
function problem(error) {
  if (networkFailure(error)) return tr("未收到服务商的完整回复。请检查网络和代理设置。");
  if (/^服务商 HTTP 401\b/.test(error)) return tr("密钥验证失败，请在 API 配置中检查密钥。");
  if (/^服务商 HTTP 403\b/.test(error)) return tr("服务商拒绝了请求，请检查账号权限和模型访问权限。");
  if (/^服务商 HTTP 429\b/.test(error)) return tr("请求过多或额度不足，请检查服务商额度后稍后再试。");
  if (/^服务商 HTTP 5/.test(error)) return tr("服务商暂时无法处理请求。");
  if (error?.startsWith("未收到图片，待核对")) return tr("服务商没有返回图片。");
  return error || "";
}
function tasks() {
  const rows = workspaceTasks()
    .slice()
    .reverse()
    .map(
      (
        t,
      ) => `<div class="job"><div class="line"><b>${esc(byId(t.providerId)?.name || t.channel?.name)} · ${t.seat + 1} ${tr("席")}</b>${taskLabel(t)}<small>${esc(t.modelId)}</small>
 ${running(t) ? btn("stop:" + t.id, tr("停止"), "push") + btn("cancel:" + t.batchId, tr("停止整批")) : ["failed", "stopped"].includes(t.status) ? btn("retry:" + t.id, tr("重试"), "push") : t.status === "done" ? btn("batch:" + t.id, tr("查看本批"), "push") : ""}</div>
 <small>${tr("第")} ${roundOf(t)} ${tr("轮")} · ${new Date(t.createdAt).toLocaleString()} · ${esc(t.prompt)} · ${t.resultIds?.length || 0}/${t.count} ${tr("张")}</small>
 <small>${esc(t.snapshot?.docName || (t.parentId ? tr("图库续改") : tr("独立创建")))}　${esc(problem(t.error))} ${isArk(byId(t.providerId)) && /HTTP 401/.test(t.error) ? tr((byId(t.providerId)?.arkRoute || t.providerId) === "plan" ? "请使用 Agent Plan 专属密钥" : "请使用火山方舟按量付费密钥") : ""} ${esc(t.providerTaskId || "")}${t.status === "statusUnknown" ? ` ${tr("无法确认是否扣费，应用没有自动重发。再次提交前，请先查看服务商的用量记录。")}` : ""}</small></div>`,
    );
  const top = modal.scrollTop;
  show(
    "tasks",
    views()[view][0] + ` · ${tr("任务记录")}`,
    rows.join("") || `<div class="empty">${tr("暂无任务")}</div>`,
  );
  modal.scrollTop = top;
}
function results() {
  show(
    "results",
    views()[view][0] + ` · ${tr("候选图")}`,
    '<div class="resultGallery"><div class="resultRail">' + strip() + '</div><div class="resultMain">' +
      `<div class="galleryTools">${previousRound(chosen())}${compareButtons(chosen())}</div>` +
      `<div class="stage">${chosen() ? picture(chosen().id) : ""}</div>${!sizeMismatch(chosen()) && job(chosen())?.snapshot?.token === S.host?.token ? fusionControls() : ""}<div class="actions">${editActions(chosen())}${batchButton(chosen())}${btn("select", tr("选中同批"), "", !chosen())}${btn("export", tr("导出 PNG"), "", !chosen())}${write()}</div></div></div>`,
  );
}
function keyStatus(has) {
  return has === "pcs"
    ? tr("使用 PCS 钥匙串")
    : has
      ? tr("使用独立密钥")
      : has === null
        ? tr("读取失败，请重试")
        : tr("尚未配置");
}
function keyPlaceholder(has) {
  return has ? tr("已配置，输入新密钥可替换") : tr("请填写 API Key");
}
async function showSavedKey(p, readLength = AI.keyLength) {
  const field = $("#key");
  if (!field || !p.keySource) return;
  try {
    const length = await readLength(p.id);
    if (length && field.isConnected && P[Number($("#service")?.value)]?.id === p.id)
      field.placeholder = "*".repeat(length);
  } catch {
    if (field.isConnected) field.placeholder = tr("密钥读取失败，请检查钥匙串授权");
  }
}
function hideSavedKey() {
  const field = $("#savedKey");
  if (!field) return;
  field.value = "";
  field.hidden = true;
  $("#key").hidden = false;
  $("#revealKey").textContent = tr("显示");
  $("#revealKey").setAttribute("aria-pressed", "false");
}
window.addEventListener("blur", hideSavedKey);
async function toggleSavedKey(id, read = AI.readSavedKey) {
  const field = $("#savedKey");
  if (!field.hidden) return hideSavedKey();
  const key = await read(id, "show");
  if (!field.isConnected || !modal.open || !document.hasFocus() || P[Number($("#service").value)]?.id !== id) return;
  $("#key").hidden = true;
  field.value = key;
  field.hidden = false;
  $("#revealKey").textContent = tr("隐藏");
  $("#revealKey").setAttribute("aria-pressed", "true");
}
function providerNav(current) {
  const list = providerList();
  return [true,false].map(ready=>{
    const group = list.filter(p=>!!p.keySource===ready);
    if (!group.length) return "";
    return `<small>${tr(ready?"已配置":"未配置")} · ${group.length}</small>`+group.map(p=>{
      const active = current===p || isArk(p)&&isArk(current);
      return `<button class="${active?"on":""} ${ready?"":"noKey"}" data-act="settings:${P.indexOf(active?current:p)}" title="${esc(serviceName(p))}" aria-pressed="${active}">${brand(p)}<span class="clip">${esc(serviceName(p))}</span><b class="push">${ready?"✓":"＋"}</b></button>`;
    }).join("");
  }).join("")+btn("new","＋ "+tr("新增接口"));
}
function refreshKeyControls() {
  const service = $("#service");
  if (!service || drawer !== "settings") return;
  const i = Number(service.value),
    p = P[i];
  if (!p) return;
  service.innerHTML = options(p.id);
  $("#providerNav").innerHTML = providerNav(p);
  if ($("#discover")) $("#discover").disabled = !p.keySource;
  hideSavedKey();
  $("#revealKey").disabled = $("#copyKey").disabled = !p.keySource;
  $("#keySource").textContent = keyStatus(p.keySource);
  $("#key").placeholder = keyPlaceholder(p.keySource);
  showSavedKey(p);
  $(`[data-act="clear:${i}"]`).disabled = p.keySource !== "own";
}
function profileEditor(p,i) {
  const {name="",icon=""} = profileFor(p);
  const original = isArk(p) ? tr("火山方舟") : p.originalName;
  return `<div id="profileEditor" class="stack" hidden>
    <div class="line"><span id="profilePreview">${brand(p)}</span><input class="grow" id="profileName" maxlength="32" aria-label="${tr("显示名称")}" placeholder="${esc(original)}" value="${esc(name)}"></div>
    <div class="presetIcons">${presetIcons.map(key=>`<button title="${key}" aria-label="${key}" data-act="profileIcon:${i}:${key}" aria-pressed="${icon===key}">${brand(p,key)}</button>`).join("")}</div>
    <div class="line">${btn("profileIcon:"+i+":upload",tr("上传图片"))}${btn("profileIcon:"+i+":reset",tr("恢复默认"),"flat")}${btn("profileSave:"+i,tr("保存"),"primary push")}</div>
  </div>`;
}
async function settings(i = P.findIndex((p) => p.keySource), warning = "") {
  if (!P[i]) i = 0;
  const p = P[i],
    has = p.keySource;
  const current =
    D.seats.find((x) => x.provider === p.id)?.model || defaultModel(p);
  show(
    "settings",
    tr("设置"),
    `${warning ? `<small role="alert">${esc(warning)}</small>` : ""}
 <div class="tabs settingsTabs">${["厂商与模型","Photoshop 联动","关于"].map((label,j)=>btn("pref:"+j,tr(label),j?"":"on")).join("")}</div>
 <div class="providerLayout" data-pref="0">
 <div id="providerNav">${providerNav(p)}</div>
 <div class="stack providerDetail">
 <select hidden id="service" aria-label="${tr("厂商")}">${options(p.id)}</select>
 <div class="line"><button id="profileTitle" data-act="profileEdit:${i}" class="flat">${brand(p)}<strong class="clip">${esc(serviceName(p))}</strong><span>${tr("编辑")}</span></button>${AI.reload ? btn("reload",tr("从 PCS 同步"),"push") : ""}</div>
 ${profileEditor(p,i)}
 <small id="serviceUrl">${esc(p.baseUrl)}</small>
 ${billingPicker(p)}
 <hr><div class="line"><b>API Key</b><small class="push" id="keySource">${keyStatus(has)}</small></div>
 <div class="line">
 <input class="grow" id="key" type="password" autocomplete="off" placeholder="${keyPlaceholder(has)}">
 <input class="grow" id="savedKey" type="text" readonly hidden spellcheck="false" aria-label="${tr("已保存密钥")}" autocomplete="off">
 <button id="revealKey" data-act="reveal:${i}" title="${tr("显示已保存密钥")}" aria-pressed="false" ${has ? "" : "disabled"}>${tr("显示")}</button>
 <button id="copyKey" data-act="copy-key:${i}" title="${tr("复制已保存密钥")}" ${has ? "" : "disabled"}>${tr("复制")}</button></div>
 <div class="line">${btn("key:" + i, tr("保存密钥"), "primary")}${btn("clear:" + i, tr("移除独立密钥"), "", has !== "own")}</div>
 <hr><div class="line"><b>${tr("模型")} · ${p.models.length}</b>${AI.discover ? `<button id="discover" data-act="discover:${i}" class="push on" ${has?"":"disabled"}>↻ ${tr("在线获取模型")}</button>` : ""}</div>
 <div class="modelList">${p.models.map((m,j)=>`<button data-act="chooseModel:${j}" aria-pressed="${m.id===current}"><span>${esc(m.id)}</span></button>`).join("")}</div>
 <div hidden>${modelChoice(p,current)}</div>
 ${btn("manualModel","＋ "+tr("自定义模型 ID"),"flat manual")}
 <input id="customId" aria-label="${tr("自定义模型 ID")}" placeholder="${tr("输入自定义模型 ID")}" hidden>
 <small>${tr("密钥仅在本机使用。从 PCS 同步厂商和模型时保留手填配置。生成按服务商标准计费。")}</small>
 <div class="line">${btn("use:"+i,tr("设为默认并使用"),"primary push")}</div></div></div>
 <div data-pref="1" hidden class="stack"><div id="pluginEntry">${pluginEntry()}</div>
 <b>${tr("Photoshop 联动")}</b>
 <small>${tr("在 Photoshop 中框选，用 AI 修改，再将结果放回原位。")}</small>
 <fieldset id="followControls" class="stack" aria-label="${tr("选区与置入")}"></fieldset>
 <fieldset id="railControls" class="stack" aria-label="${tr("悬浮入口与启动")}"></fieldset>
 </div><div data-pref="2" hidden class="stack">
 <div class="line"><b>v${dealerVersion}</b>${btn("checkUpdate",tr("检测更新"),"push")}${btn("releaseNotes",tr("更新日志"))}</div>
 <div id="aboutUpdate" class="line" hidden role="status"></div>
 <hr><div class="line"><b>PhotoCraft Station · PCS</b>${btn("pcs", tr("查看 GitHub 项目"), "push")}</div>
 <small class="pcsIntro">${tr("想用扩图功能，体验更丝滑、更流畅的修图操作？\n推荐下载体验 Photoshop 的开源平替软件 PhotoCraft Station。它内置 AI 发牌手等多项特色功能，解决 Photoshop 使用中的常见痛点。")}</small></div>`,
  );
  $("#pick").add(new Option(`${tr("自定义模型")}…`, ""));
  showSavedKey(p);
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
    tr("确认操作"),
    "<div>" + text + "</div>" + btn("confirm", tr("确认继续"), "primary"),
  );
}
async function submit() {
  if (busy || !amount()) return;
  const prompt =
    D.prompt.trim() ||
    (D.op === 0 ? "移除选区中的主体并自然补全背景，保持光影和纹理一致。" : "");
  if (!prompt) return notice(tr("请先输入提示词"));
  // Block repeat clicks before the first asynchronous credential or selection check.
  busy = true;
  updateDeal();
  const original = D;
  const signature = () =>
    JSON.stringify([
      view,
      D.op,
      D.prompt,
      D.continuation?.id,
      D.refs,
      D.ratio, D.resolution, D.quality,
      D.count,
      selectedModels(),
    ]);
  const submitted = signature();
  const changed = () => D !== original || signature() !== submitted;
  let sent = false;
  try {
    const models = selectedModels();
    for (const id of new Set(models.map((s) => s.provider))) {
      if (!(await AI.hasKey(id))) {
        const name = byId(id)?.name || tr("该厂商");
        keyReads.delete(id);
        await sync();
        return settings(
          P.findIndex((item) => item.id === id),
          name + ` ${tr("缺少密钥，本批未提交。")}`,
        );
      }
    }
    let snapshot = null;
    if (operation() === "edit" && !(await fusionSave))
      return notice(tr("请重新调整融合设置后再提交。"));
    if (changed()) return notice(tr("输入或选牌已改变，本次未提交。"));
    if (D.continuation) {
      if (!candidate(D.continuation.id))
        return notice(tr("底图已移除，请退出续改或重新选择"));
    } else if (operation() === "edit") {
      const state = await AI.follow("refresh");
      if (state.error) return notice(state.error);
      snapshot = state.host;
      if (!snapshot) return notice(tr("请先从 Photoshop 取图，或切换到创建"));
    }
    if (changed()) return notice(tr("输入或选牌已改变，本次未提交。"));
    const batchName = views()[view][0] + " · " + new Date().toLocaleTimeString();
    const specs = models.map((s) => ({
      originWindow: view,
      batchName,
      seat: s.i,
      operation: operation(),
      ...(D.continuation ? { parentId: D.continuation.id } : {}),
      snapshot,
      maskRequired: !!snapshot?.hasSelection,
      refs: D.refs,
      providerId: s.provider,
      modelId: s.model,
      count: view === "dealer" ? s.count : D.count,
      prompt:
        D.op === 0 && D.prompt.trim() ? `${tr("移除并补全背景")}：` + prompt : prompt,
      ...(operation() === "create" ? creationOptions(s).spec : {}),
    }));
    sent = true;
    const [t] = await AI.submit(specs);
    if (D === original) {
      D.batch = t.batchId;
      D.seats.forEach((seat,i) => seat.batchSeat = i);
      save();
      selection = [];
      page = 0;
    }
    notice(tr("已加入任务队列"));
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
    case "resize":
      return toggleDialogSize();
    case "close":
      return close();
    case "confirm": {
      const fn = pending;
      const remember = modal.querySelector("#skipPlace")?.checked;
      close();
      return remember === undefined ? fn?.() : fn?.(remember);
    }
    case "desk":
      inspecting = false;
      return render();
    case "inspect":
      return inspectResult(v || selection[0] || chosen()?.id, false, !v && selection.length>0);
    case "view":
      if (v === "dealer" && inspecting) return action("desk");
      if (v === "tool") return AI.layout(S.detached ? "focus" : "detach");
      if (v === view) return;
      switchWorkspace(v);
      D = draft();
      render();
      return;
    case "scale":
      scale = scales[(scales.indexOf(scale) + 1) % scales.length];
      localStorage.setItem(scaleKey, String(scale));
      render();
      return;
    case "pin":
    case "collapse":
    case "dock":
    case "detach":
      return AI.layout(k);
    case "next-selection":
    case "previous-selection":
    case "capture": {
      const next = k === "next-selection", target = next ? S.nextSelection : S.previousSelection;
      if (captureBusy || (k !== "capture" && !target)) return;
      captureBusy = true;
      for (const b of document.querySelectorAll(".selectionActions button")) b.disabled = true;
      notice(`${tr("正在获取选区")}…`);
      try {
        if (next) await AI.nextSelection(target.token);
        else if (k === "previous-selection") await AI.previousSelection(target.token);
        else await AI.capture();
        notice(tr(next ? "已恢复下一个选区" : k === "capture" ? "获取完成" : "已恢复上一个选区"));
      } finally {
        captureBusy = false;
        for (const b of document.querySelectorAll(".selectionActions button"))
          b.disabled = b.dataset.act === "previous-selection" ? !S.previousSelection :
            b.dataset.act === "next-selection" && !S.nextSelection;
      }
      return;
    }
    case "theme":
      return AI.set(
        "settings.theme",
        S.settings.theme === "dark" ? "light" : "dark",
      );
    case "continue":
      return beginRound(candidate(v));
    case "end-round":
      if (!D.continuation) return;
      Object.assign(D, D.continuation.original);
      delete D.continuation;
      break;
    case "reference": {
      const current = D;
      if (
        busy ||
        D.continuation?.id === v ||
        D.refs.some((r) => r.candidateId === v)
      )
        return;
      if (D.refs.length >= 8) return notice(tr("最多 8 张参考图"));
      if (importingCandidates.has(v)) return;
      const refs = current.refs;
      importingCandidates.add(v);
      let ref;
      try {
        ref = await AI.candidateRef(v);
      } finally {
        importingCandidates.delete(v);
      }
      if (
        busy ||
        D !== current ||
        D.refs !== refs ||
        D.continuation?.id === v ||
        D.refs.some((r) => r.candidateId === v)
      )
        return;
      if (D.refs.length >= 8) return notice(tr("最多 8 张参考图"));
      D.refs.push({ ...ref, candidateId: v });
      close();
      notice(tr("已添加为参考图"));
      break;
    }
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
      return changeSlots(i);
    case "seat-settings":
      return seatSettings(i);
    case "seatProvider":
    case "seatModel": {
      const seat = D.seats[i];
      const route = k==="seatProvider" ? P[Number(n)] : byId(seat.provider);
      if (!route || (k==="seatProvider" && route.id===seat.provider)) return;
      const model = k==="seatProvider" ? defaultModel(route) : route.models[Number(n)]?.id;
      if (!model) return;
      Object.assign(seat,{provider:route.id, model, extra:[]});
      save();
      render();
      return seatSettings(i);
    }
    case "billing": {
      const seat = D.seats[i], p = P[Number(n)];
      if (!isArk(p) || !isArk(byId(seat.provider)) || seat.provider === p.id) return;
      Object.assign(seat, { provider: p.id, model: defaultModel(p), extra: [] });
      save();
      render();
      return seatSettings(i);
    }
    case "seat-result":
      if (view === "dealer" && !modal.open) return inspectResult(v);
      focusId = v;
      selection = [v];
      page = Math.max(0, Math.floor(items().findIndex((g) => g.id === v) / 12));
      render();
      if (drawer !== "results") return results();
      return;
    case "skin": {
      const seat = D.seats[i];
      if (n === "upload" && !(await uploadCard(i))) return;
      const role = n === "seed" || n === "original-seed";
      if (role) seat.arkPortrait = n;
      if (n === "auto") delete seat.arkPortrait;
      seat.manualStyle = n !== "auto";
      seat.style = role ? "character" : n === "upload" ? "custom" : n;
      // Keep the dialog, scroll and pressed button in place across repeated clicks.
      const p = byId(seat.provider);
      const target = document.querySelector(`[data-act="seat:${i}"] .turn > .portrait`);
      if (target) target.outerHTML = cardBack(p,i,isArk(p) && seat.arkPortrait || art(p,i),seat.style);
      if (drawer === "seat-settings") {
        if (n === "upload") modal.querySelector(".cardStyles").innerHTML = coverChoices(seat,p,i);
        for (const option of modal.querySelectorAll('[data-act^="skin:"]')) {
          const value = option.dataset.act.split(":")[2];
          if (value === "upload") continue;
          const selected = value === (n === "upload" ? "custom" : n);
          option.classList.toggle("on",selected);
          option.setAttribute("aria-pressed",String(selected));
        }
      }
      save();
      return;
    }
    case "cards":
      D.seats[i].count = Number(n) + 1;
      seatSettings(i);
      break;
    case "units": {
      const seat = D.seats[i];
      seat.count = qty(Number(n));
      save();
      const card = $(`[data-act="seat:${i}"]`);
      const label = byId(seat.provider).name + " · " + seat.model + " × " + seat.count;
      card.title = label + ` · ${tr("右键设置")}`;
      card.setAttribute("aria-label", `${tr("翻牌")} · ` + label);
      for (const el of card.nextElementSibling.querySelectorAll(".unitRow button"))
        el.setAttribute("aria-pressed", String(el.dataset.act === key));
      updateDeal();
      return;
    }
    case "fold":
      $(`[data-act="seat:${i}"]`).focus({ preventScroll: true });
      return flipSeat(i);
    case "seat":
      return flipSeat(i);
    case "import":
    case "paste": {
      const refs = D.refs;
      const added = await (k === "import" ? AI.importFile() : AI.paste());
      if (refs !== D.refs) return;
      if (added.length + D.refs.length > 8) return notice(tr("最多 8 张参考图"));
      D.refs.push(...added);
      break;
    }
    case "previewRef":
      if (D.refs[i]) show("zoom", tr("参考图")+" · "+(i+1)+" / "+D.refs.length, picture(D.refs[i].file,"zoom"));
      return;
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
      return confirmAction(tr("按原参数重试。云端任务可能再次收费。"), () =>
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
        tr("常用提示词"),
        S.prompts
          .map((p, i) => btn("prompt:" + i, esc(p.text), "clip"))
          .join("") +
          btn("remember", `＋ ${tr("收藏当前提示词")}`, "", !D.prompt.trim()),
      );
    case "remember":
      await AI.set("prompts", [{ text: D.prompt }, ...S.prompts]);
      close();
      return notice(tr("已收藏"));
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
    case "compare-batch":
      return openPreview(v, true);
    case "compare-original":
      return openPreview(v, false, undefined, "original");
    case "compare-results":
      return openPreview(v, false, savedCompareMode("pair"), "results");
    case "return-results":
      focusId = v;
      page = Math.max(0,Math.floor(items().findIndex(g=>g.id===v)/12));
      return results();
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
      return show("zoom", tr("选区蒙版"), picture(S.host.maskFile, "zoom"));
    case "saveBeside": {
      if (savingBeside) return;
      savingBeside = true;
      const ids = selection.length ? [...selection] : [chosen().id];
      const button = () => $('[data-act="saveBeside"]');
      if (button()) button().disabled = true;
      try {
        const result = await AI.saveBeside(ids);
        if (!result.canceled) notice(result.files.length===1 && result.ok
          ? tr("已导出 PNG")+" · "+result.file
          : tr("已导出 PNG")+" · "+result.files.length+" / "+ids.length+
            (result.failed.length ? " · "+result.failed[0].reason : ""));
      } finally {
        savingBeside = false;
        if (button()) button().disabled = false;
      }
      return;
    }
    case "export": {
      const r = await AI.exportImage(chosen().id);
      if (!r.canceled) notice(r.ok ? tr("已导出 PNG") : r.reason);
      return;
    }
    case "open": {
      const r = await AI.psOpenResultInPhotoshop(chosen().id);
      if (!r.ok) notice(r.reason || tr("无法打开"));
      return;
    }
    case "write": {
      if (!selection.length || writeBusy) return;
      const ids = selection.slice();
      writeBusy = true;
      try {
        const check = await AI.psCanWriteBack(ids[0]);
        if (!check.ok) return notice(check.reason);
      } finally {
        writeBusy = false;
      }
      const place = async (remember = false) => {
        if (writeBusy) return;
        writeBusy = true;
        render();
        try {
          if (S.host?.hasSelection && !(await fusionSave))
            return notice(tr("请重新调整融合设置后再置入。"));
          if (remember) localStorage.setItem(skipPlaceKey, "1");
          const r = await AI.psWriteback(
            ids,
            `${tr("AI 发牌手")} · ` + ids.length + ` ${tr("张")}`,
          );
          notice(
            r.ok
              ? `${tr("置入成功")} · ` + ids.length + ` ${tr("个图层")}`
              : r.detail || tr("置入失败"),
          );
        } finally {
          writeBusy = false;
          render();
        }
      };
      if (skipPlace()) return place();
      return confirmAction(
        `${tr("将")} ` +
          ids.length +
          (S.host?.hasSelection
            ? ` ${tr("张候选图作为独立智能对象置入")} `
            : ` ${tr("张候选图作为独立图层置入")} `) +
          info() +
          `，${tr("可一次撤销。")}` +
          `<small>${tr("置入校验时 Photoshop 可能短暂闪烁，属于正常现象。")}</small>` +
          fusionControls() +
          `<label class="line"><input type="checkbox" id="skipPlace"> ${tr("不再提醒")}</label>`,
        place,
      );
    }
    case "settings":
      if (v === undefined) return settings();
      if (drawer === "settings" && $("#service")?.value === v && !expandedProviders.has("settings")) return;
      expandedProviders.delete("settings");
      await settings(i);
      $("#key")?.focus({preventScroll:true});
      return;
    case "toggleStudio": {
      const routes = isArk(P[i]) ? P.map((p,j)=>isArk(p)?j:-1).filter(j=>j>=0) : [i];
      if (routes.some(j=>D.seats[j].on)) routes.forEach(j=>D.seats[j].on=false);
      else D.seats[i].on=true;
      break;
    }
    case "dropStudio":
      D.seats[i].on=false;
      break;
    case "studioAdd":
      return show("studioAdd",tr("添加模型"),providerList().flatMap(p=>isArk(p)?P.filter(isArk):[p]).map(p=>
        btn((p.keySource?"multi:":"settings:")+P.indexOf(p),brand(p)+esc(p.name)+(p.keySource?"":" · "+tr("未配置")))).join(""));
    case "multi": {
      const s = D.seats[i],
        p = byId(s.provider);
      return show(
        "multi",
        p.name + ` · ${tr("选择模型")}`,
        `<div class="choices">${p.models.map((m) => `<label><input name="chosen" type="checkbox" value="${esc(m.id)}" ${s.on && [s.model, ...s.extra].includes(m.id) ? "checked" : ""}>${isArk(p) ? billingName(p) + " · " : ""}${esc(m.id)}</label>`).join("")}</div>${btn("apply:" + i, tr("确定"), "primary")}`,
      );
    }
    case "apply": {
      const [model, ...extra] = Array.from(
        modal.querySelectorAll('input[name="chosen"]:checked'),
        (el) => el.value,
      );
      if (!model && view !== "tool") return notice(tr("请至少选择一个模型"));
      if (view !== "dealer") D.seats[i].on = !!model;
      if (model) Object.assign(D.seats[i], { model, extra });
      close();
      break;
    }
    case "mcp":
      if (!v) {
        show(
          "mcp",
          tr("MCP 连接"),
          `<fieldset id="mcpControls" class="stack" aria-label="${tr("MCP 连接设置")}"></fieldset>`,
        );
        showConnection("mcp");
      }
      return connection(k, v);
    case "place-confirm":
      localStorage.setItem(skipPlaceKey, skipPlace() ? "0" : "1");
      $('#followControls [data-act="place-confirm"]')?.setAttribute("aria-checked", String(!skipPlace()));
      return;
    case "rail":
    case "follow":
      return connection(k, v);
    case "plugin":
      return pluginAction(v);
    case "checkUpdate": return checkUpdate();
    case "releaseNotes": return releaseNotes();
    case "releasePage": return AI.openRelease();
    case "pcs": return AI.openPCS();
    case "profileEdit": {
      const editor = $("#profileEditor");
      editor.hidden = !editor.hidden;
      if (!editor.hidden) $("#profileName").focus();
      return;
    }
    case "profileIcon": {
      const editor = $("#profileEditor");
      let icon = n;
      if (n==="upload") {
        const file = await AI.pickComparison();
        if (!file) return;
        const img = new Image();
        img.src = file.url;
        await img.decode();
        if (!editor.isConnected) return;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 128;
        const scale = 128 / Math.max(img.naturalWidth,img.naturalHeight);
        const w = img.naturalWidth*scale, h = img.naturalHeight*scale;
        canvas.getContext("2d").drawImage(img,(128-w)/2,(128-h)/2,w,h);
        icon = canvas.toDataURL("image/png");
      } else if (n==="reset") {
        icon = "";
        $("#profileName").value = "";
      }
      editor.dataset.icon = icon;
      $("#profilePreview").innerHTML = brand(P[i],icon);
      for (const b of editor.querySelectorAll(".presetIcons button")) b.setAttribute("aria-pressed",String(b.dataset.act===key));
      return;
    }
    case "profileSave": {
      const p = P[i], editor = $("#profileEditor");
      const name = $("#profileName").value.trim();
      const icon = editor.dataset.icon ?? profileFor(p).icon ?? "";
      await AI.set("settings.providerProfile",{id:profileKey(p),name,icon});
      await sync();
      if (!editor.isConnected) return;
      const current = byId(p.id);
      $("#providerNav").innerHTML = providerNav(current);
      $("#profileTitle").innerHTML = brand(current)+`<strong class="clip">${esc(serviceName(current))}</strong><span>${tr("编辑")}</span>`;
      editor.hidden = true;
      return;
    }
    case "pref":
      if (!modal.style.height) modal.style.height = getComputedStyle(modal).height;
      modal.scrollTop = 0;
      hideSavedKey();
      modal.querySelectorAll("[data-pref]").forEach(el=>el.hidden=el.dataset.pref!==v);
      modal.querySelectorAll(".settingsTabs button").forEach((el,j)=>el.classList.toggle("on",j===i));
      return;
    case "chooseModel":
    case "manualModel": {
      const pick=$("#pick");
      pick.selectedIndex=k==="manualModel"?pick.options.length-1:i;
      pick.dispatchEvent(new Event("change",{bubbles:true}));
      return;
    }
    case "discover": {
      const button=$("#discover"), id=P[i].id;
      if (!button || button.disabled) return;
      button.disabled=true;
      const label=button.textContent;
      button.textContent=tr("获取中")+"…";
      try {
        const {added,found}=await AI.discover(id);
        if (added) await sync({type:"models"});
        if (!button.isConnected) return;
        const provider=byId(id);
        if (added && provider) {
          const pick=$("#pick"), selected=pick.value;

          for (const m of provider.models) {
            if ([...pick.options].some(o=>o.value===m.id)) continue;
            const option=new Option(m.id,m.id);
            pick.add(option,pick.options.length-1);
            const row=document.createElement("button");
            row.dataset.act="chooseModel:"+(pick.options.length-2);
            row.textContent=m.id;
            $(".modelList").append(row);
          }
          pick.value=selected;
          button.parentElement.querySelector("b").textContent=tr("模型")+" · "+provider.models.length;
        }
        notice(!found?tr("未找到匹配的图像模型"):added?tr("新增模型")+" · "+added:tr("模型已是最新"));
      } catch (e) {
        if (button.isConnected) notice(tr("获取失败，已保留原列表")+(String(e.message).match(/HTTP [0-9]+/)?.[0] || ""));
      } finally {
        button.disabled=false;
        button.textContent=label;
      }
      return;
    }
    case "reload":
      await AI.reload();
      await sync({ type: "models" });
      await settings();
      return notice(tr("已同步 PCS 厂商和模型"));
    case "reveal":
      return toggleSavedKey(P[i].id);
    case "copy-key":
      await AI.readSavedKey(P[i].id, "copy");
      return notice(tr("已复制密钥"));
    case "use": {
      const p = P[i],
        model = $("#pick").value || $("#customId").value.trim();
      if (!model) return notice(tr("请输入模型 ID"));
      if (!p.models.some((m) => m.id === model)) {
        await AI.addModel(p.id, model);
        await sync({ type: "models" });
      }
      localStorage.setItem("defaultModel:"+p.id,model);
      const seat = D.seats.find(
        (s, j) => s.provider === p.id && (view !== "dealer" || j < D.slots),
      );
      if (!seat) return notice(tr("模型已保存，请在牌桌选择该厂商"));
      seat.model = model;
      seat.extra = [];
      save();
      render();
      close();
      return notice(`${tr("已选择")} ` + model);
    }
    case "key":
    case "clear": {
      const secret = k === "key" ? $("#key").value.trim() : "";
      if (k === "key" && !secret) return notice(tr("请填写密钥"));
      const id = P[i].id,
        before = keyReads.get(id);
      await AI.saveKey(id, secret);
      if (keyReads.get(id) === before) keyReads.delete(id);
      await sync();
      await settings(i);
      return notice(secret ? tr("已加密保存") : tr("已移除"));
    }
    case "new":
      return show(
        "new",
        tr("新增模型接口"),
        `<input id="name" placeholder="${tr("名称")}"><select id="protocol" aria-label="${tr("接口协议")}"><option value="openai">OpenAI ${tr("Images 兼容")}</option><option value="seed">火山方舟</option><option value="gemini">Gemini</option><option value="qwen">百炼</option><option value="grok">Grok</option><option value="router">OpenRouter</option><option value="hiapi">HiAPI</option></select><input id="base" placeholder="${tr("HTTPS 根地址，含版本路径")}"><input id="model" placeholder="${tr("模型 ID")}">` +
          btn("add", tr("添加"), "primary"),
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
function dismissCandidateMenu() {
  document.querySelector(".candidateMenu")?.remove();
}
document.addEventListener("pointerdown", e => {
  if (!e.target.closest(".candidateMenu")) dismissCandidateMenu();
}, true);
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && document.querySelector(".candidateMenu")) {
    e.preventDefault();
    dismissCandidateMenu();
  }
});
document.addEventListener("contextmenu", (e) => {
  dismissCandidateMenu();
  const node = e.target.closest(".strip button, .stage img, .batchTile, .latestResult img, .compareAfter");
  const id = node?.dataset.batchId || node?.dataset.src || node?.querySelector("img")?.dataset.src;
  if (candidate(id)) {
    e.preventDefault();
    const menu = document.createElement("button");
    menu.className = "candidateMenu";
    menu.textContent = tr("从候选图移除");
    menu.title = tr("保留本地文件和 Photoshop 图层");
    (modal.open ? modal : document.body).append(menu);
    menu.style.left = Math.min(innerWidth-menu.offsetWidth-6,e.clientX)+"px";
    menu.style.top = Math.min(innerHeight-menu.offsetHeight-6,e.clientY)+"px";
    menu.onclick = async ev => {
      ev.stopPropagation();
      dismissCandidateMenu();
      try {
        await AI.deleteRecord(id);
      } catch (err) { notice(err.message); }
    };
    menu.focus();
    return;
  }
  const card = e.target.closest(".slot")?.querySelector(".card");
  if (!card || modal.open || e.target.closest("select")) return;
  e.preventDefault();
  seatSettings(Number(card.dataset.act.split(":")[1]));
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("button") ||
    (!e.target.closest("select,input,label") && e.target.closest(".slot")?.querySelector(".card"));
  if ((e.metaKey || e.ctrlKey || e.shiftKey) && b?.dataset.act?.startsWith("inspect:"))
    return action("pick:" + b.dataset.act.slice(8)).catch(err => notice(err.message));
  if (b && b.dataset.act) return action(b.dataset.act).catch((err) => notice(err.message));
  if (e.target.dataset.src) openPreview(e.target.dataset.src);
});
document.addEventListener("pointerdown", (e) => {
  // A Photoshop or task update between down and click must not replace the hit target.
  if (e.button === 0 && e.isPrimary && e.target.closest(".slot") && !e.target.closest("select")) {
    pressedCard = e.target.closest(".slot");
    beginSeatDrag(e, pressedCard);
  }
  if (e.target.dataset.fusion) draggingFusion = true;
});
function finishFusionDrag() {
  if (!draggingFusion && !pressedCard) return;
  pressedCard = null;
  draggingFusion = false;
  if (deferredRender) {
    deferredRender = false;
    requestAnimationFrame(render);
  }
}
document.addEventListener("pointerup", finishFusionDrag);
document.addEventListener("pointercancel", finishFusionDrag);
window.addEventListener("blur", () => { resizing = null; finishFusionDrag(); });
document.oninput = (e) => {
  if (e.target.dataset.fusion) {
    if (e.target.dataset.fusion === "edge") previewEdge(e.target.valueAsNumber);
    return showFusion({ [e.target.dataset.fusion]: e.target.valueAsNumber });
  }
  if (e.target.id === "prompt") {
    D.prompt = e.target.value;
    for (const node of document.querySelectorAll(".slot .waiting"))
      node.textContent = waitingText();
    save();
  }
};
document.onchange = (e) => {
  const el = e.target;
  if (["quality","resolution"].includes(el.dataset.output)) {
    D[el.dataset.output] = el.value;
    save();
    $(".creation").outerHTML = ratios();
    return;
  }
  if (el.dataset.fusion) {
    fusionSave = saveFusion(el);
    return;
  }
  if (el.id === "language") return AI.set("settings.language", el.value);
  if (el.id === "service") return settings(Number(el.value));
  if (el.id === "pluginVersion") {
    pluginVersion = pluginState.versions[Number(el.value)].id;
    return pluginAction("status");
  }
  if (el.id === "pick") {
    modal.querySelectorAll(".modelList button").forEach((b,j)=>b.setAttribute("aria-pressed",String(el.selectedIndex===j)));
    $("#customId").hidden = !!el.value;
    if (!el.value) $("#customId").focus();
    return;
  }
  if (el.dataset.bill !== undefined) {
    const from = Number(el.dataset.bill), to = Number(el.value);
    el.value = String(from);
    if (!isArk(P[from]) || !isArk(P[to])) return;
    if (!P[to].keySource) return settings(to);
    D.seats[from].on=false;
    D.seats[to].on=true;
  } else if (el.dataset.provider !== undefined) {
    const p = P[Number(el.value)],
      seat = D.seats[el.dataset.provider];
    seat.provider = p.id;
    seat.model = defaultModel(p);
  } else if (el.dataset.model !== undefined) {
    const seat = D.seats[el.dataset.model];
    const p = byId(el.selectedOptions[0]?.dataset.route);
    if (!p || !p.models.some(m => m.id === el.value)) return;
    if (seat.provider !== p.id && !(isArk(p) && isArk(byId(seat.provider)))) return;
    Object.assign(seat, { provider: p.id, model: el.value, extra: view==="studio" ? seat.extra.filter(id=>id!==el.value) : [] });
  } else if (el.dataset.seat !== undefined)
    D.seats[el.dataset.seat].on = el.checked;
  else return;
  if (drawer === "seat-settings")
    seatSettings(Number(el.dataset.provider ?? el.dataset.model));
  save();
  render();
  if (el.dataset.model !== undefined && !modal.open)
    $(`.slot [data-model="${el.dataset.model}"]`)?.focus({preventScroll:true});
};
document.onkeydown = (e) => {
  if (modal.open) {
    if (!e.altKey && !e.metaKey && !e.ctrlKey && !e.target.closest?.("input,textarea,select,[contenteditable]") &&
        ["ArrowLeft","ArrowRight"].includes(e.key)) {
      const button = modal.querySelector(e.key === "ArrowLeft" ? "[data-step=prev]" : "[data-step=next]");
      if (button && button.offsetWidth) { e.preventDefault(); button.click(); }
    }
    return;
  }
  if (inspecting && !e.altKey && !e.metaKey && !e.ctrlKey &&
      !e.target.closest?.("input,textarea,select,[contenteditable]") &&
      ["ArrowLeft","ArrowRight"].includes(e.key)) {
    const list = items();
    if (list.length < 2) return;
    e.preventDefault();
    const step = e.key === "ArrowLeft" ? -1 : 1;
    return inspectResult(list[(list.indexOf(chosen()) + step + list.length) % list.length].id);
  }
  if (e.metaKey && e.key === "Enter") {
    e.preventDefault();
    action(e.shiftKey ? "write" : "submit").catch((err) => notice(err.message));
  }
};
// Match the exact label emitted by PhotoshopBridge.resultName, including past jobs.
function pastedPrompt(text) {
  if (!text.includes(" · ")) return text;
  const ids = new Set([...P.flatMap(p=>p.models.map(m=>m.id)),
    ...S.tasks.map(t=>t.modelId), ...S.gallery.map(g=>g.modelId)]);
  const labels = new Set();
  for (const id of ids) {
    if (!id) continue;
    labels.add(id);
    labels.add(id.replace(/^gpt-image-/, "GPT ")
      .replace(/^doubao-seedream-/, "Seedream ")
      .replace(/^qwen-image-/, "千问 Image ")
      .replace(/-(turbo|sunburst|flare|pro|flash)$/i, (_,word)=>" "+word[0].toUpperCase()+word.slice(1)));
  }
  return text.replace(/^([^\r\n·]+?) · (?=\S)/gm, (prefix,name)=>labels.has(name)? "" : prefix);
}
document.onpaste = (e) => {
  if (!modal.open && e.target.id==="prompt") {
    const raw=e.clipboardData.getData("text/plain");
    const cleaned=pastedPrompt(raw);
    if (cleaned!==raw) {
      e.preventDefault();
      const input=e.target;
      if (!document.execCommand("insertText",false,cleaned)) {
        input.setRangeText(cleaned,input.selectionStart,input.selectionEnd,"end");
        input.dispatchEvent(new Event("input",{bubbles:true}));
      }
      return;
    }
  }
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
  setLanguage(S.settings.language);
  P = providers;
  for (const p of providers) {
    p.originalName = p.name;
    p.name = serviceName(p) + (isArk(p) ? " · " + billingName(p) : "");
  }
  if (
    !D ||
    event.type === "models" ||
    D.seats.some((x) => !byId(x.provider)) ||
    (view !== "dealer" && D.seats.length !== P.length)
  )
    D = draft();
  if (
    event.type === "handoff" &&
    event.result?.ok &&
    view === "tool" &&
    !D.continuation
  ) {
    D.op = 1;
    save();
  }
  if (!floating && view === "tool" && S.detached) {
    switchWorkspace("dealer");
    D = draft();
  }
  if (event.type === "gallery-removed") {
    cache.delete(event.id);
    if (drawer === "zoom") drawer = "results";
  }
  selection = selection.filter(id => candidate(id));
  page = Math.min(page, Math.max(0, Math.ceil(items().length / 12) - 1));
  if (old && old.host?.token !== S.host?.token) {
    selection = [];
  }
  if (old && items(old)[0]?.id !== items()[0]?.id && !selection.length) {
    page = 0;
    focusId = items()[0]?.id;
  }
  render();
  if (!old) pluginAction("status", true).then(afterUpgrade);
  if (event.type === "credentials") refreshKeyControls();
  if (event.type === "task-error") notice(problem(event.error));
  if (event.type === "handoff" && !event.result.ok) notice(event.result.reason);
}
async function remoteControl(command) {
  if (modal.open || !D || busy || pressedCard || draggingFusion || writeBusy) return false;
  const {op,value} = command;
  if (op === "scale" && scales.includes(Number(value))) {
    scale = Number(value);
    localStorage.setItem(scaleKey, value);
    render();
    return true;
  }
  if (op === "updates") {
    if (value==="check") await checkUpdate();
    else if (value==="notes") releaseNotes();
    else return false;
    return true;
  }
  if (op === "settings") {
    await settings();
    return true;
  }
  if (op === "place_confirm" && ["on","off"].includes(value)) {
    localStorage.setItem(skipPlaceKey, value === "on" ? "0" : "1");
    return true;
  }
  if (op === "compare" && ["wipe","pair"].includes(value)) {
    await rememberCompareMode(value);
    return true;
  }
  if (op === "selection" && ["previous","next"].includes(value)) {
    if (captureBusy || !(value==="next" ? S.nextSelection : S.previousSelection)) return false;
    await action(value+"-selection");
    return true;
  }
  if (floating || !["card","slots"].includes(op)) return false;
  if (view !== "dealer") await action("view:dealer");
  if (op === "slots") {
    if (!["2","4","6","8"].includes(value)) return false;
    changeSlots((Number(value)-2)/2);
    return true;
  }
  const i = command.seat - 1;
  if (!Number.isInteger(i) || i<0 || i>=D.slots || command.moveTo>D.slots) return false;
  const seat = D.seats[i];
  const p = byId(command.providerId || seat.provider);
  const role = ["seed","original-seed"].includes(command.style);
  if (!p || (role && !isArk(p))) return false;
  const model = command.modelId || (p.id === seat.provider ? seat.model : p.models[0]?.id);
  if (!p.models.some(m => m.id === model)) return false;
  if (command.style === "upload" && !(await uploadCard(i))) return false;
  Object.assign(seat,{provider:p.id,model});
  if (command.face) seat.on = command.face === "front";
  if (command.style) {
    if (command.style === "auto") delete seat.arkPortrait;
    if (role) seat.arkPortrait = command.style;
    seat.manualStyle = command.style !== "auto";
    seat.style = role ? "character" : command.style === "upload" ? "custom" : command.style;
  }
  if (command.units) seat.count = command.units;
  if (command.moveTo) moveSeat(i,command.moveTo-1);
  save();
  render();
  return true;
}
AI.onEvent((e) => {
  if (e.type === "layer-fusion") return updateMask(e.value);
  if (e.type === "control") {
    if (floating !== (e.command.window === "panel")) return;
    remoteControl(e.command).catch(() => false).then(ok => AI.uiReply(e.id, ok));
    return;
  }
  if (e.type === "settings" && e.key === "settings.fusion" && S) {
    return AI.state().then((s) => {
      S.settings.fusion = s.settings.fusion;
      if (!draggingFusion) showFusion(fusion());
    });
  }
  if (e.type === "mcp" || e.type === "rail") return connection(e.type);
  if (e.type === "auto-result") return notice(e.message);
  if (e.type === "follow") {
    // Busy/idle notifications are not changes to the capture. A real capture
    // has its own handoff event. Preserve the active card, pointer and focus.
    if (drawer === "settings") connection("follow");
    return;
  }
  if (e.type === "route" && !floating) {
    close();
    switchWorkspace(e.view);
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
sync().then(refreshMask);
connection("mcp");
