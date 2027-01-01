"use strict";

// Share the same point in image coordinates, independent of pane dimensions.
function installImageZoom(dialog) {
  const single=dialog.querySelector("img.zoom");
  if (single) {
    const pane=document.createElement("div");
    pane.className="zoomPane zoomSingle";
    single.replaceWith(pane);
    pane.append(single);
  }
  const stage=dialog.querySelector(".resultMain .stage");
  if (stage && !stage.querySelector("img")) return;
  stage?.classList.add("zoomPane");
  const root=dialog.querySelector(".comparePreview,.zoomSingle,.resultMain .stage");
  if (!root) return;
  const bar=document.createElement("div");
  bar.className="photoZoom";
  bar.title=tr("滚轮缩放，拖动平移，双击复位");
  bar.innerHTML=`<small>${tr("联动缩放")}</small><button data-zoom="out" title="${tr("缩小图片")} (−)" aria-label="${tr("缩小图片")}">−</button><button data-zoom="fit" title="${tr("适应窗口")} (0)">100%</button><button data-zoom="in" title="${tr("放大图片")} (+)" aria-label="${tr("放大图片")}">+</button>`;
  if (dialog.classList.contains("inlinePreview")) dialog.querySelector(".compareTools").append(bar);
  else dialog.querySelector(".dialogTitle strong").after(bar);
  const [minus,fit,plus]=bar.querySelectorAll("button");
  const controller=new AbortController(), signal=controller.signal;
  let z=1, x=0, y=0, drag=null, moved=false;
  const clamp=(v,limit)=>Math.max(-limit,Math.min(limit,v));
  function frame(pane) {
    const r=pane.getBoundingClientRect(), img=pane.querySelector("img");
    if (!img?.naturalWidth || !r.width || !r.height) return;
    const scale=Math.min(r.width/img.naturalWidth,r.height/img.naturalHeight);
    return {img,w:scale*img.naturalWidth,h:scale*img.naturalHeight,cx:r.left+r.width/2,cy:r.top+r.height/2};
  }
  const panes=()=>root.matches(".zoomPane")?[root]:root.querySelectorAll(".zoomPane");
  function paint() {
    x=clamp(x,Math.max(0,z-1)/2);
    y=clamp(y,Math.max(0,z-1)/2);
    for (const pane of panes()) {
      const box=frame(pane);
      if (box) box.img.style.transform=`translate(${x*box.w}px,${y*box.h}px) scale(${z})`;
    }
    fit.textContent=Math.round(z*100)+"%";
    minus.disabled=z<=.25; plus.disabled=z>=8;
    root.classList.toggle("pannable",z>1);
    bar.firstElementChild.hidden=!["pair","wipe","batch"].includes(root.dataset.mode);
  }
  function zoom(value,box,e) {
    const next=Math.min(8,Math.max(.25,value)), factor=next/z;
    const px=box?clamp((e.clientX-box.cx)/box.w,.5):0;
    const py=box?clamp((e.clientY-box.cy)/box.h,.5):0;
    x=px+(x-px)*factor; y=py+(y-py)*factor;
    z=next; paint();
  }
  bar.onclick=e=>{
    e.stopPropagation();
    const action=e.target.dataset.zoom;
    if (action) zoom(action==="fit"?1:z*(action==="in"?1.25:.8));
  };
  dialog.addEventListener("keydown",e=>{
    if (e.altKey || e.target.closest("input,textarea,select,[contenteditable]")) return;
    const b={"+":plus,"=":plus,"-":minus,"0":fit}[e.key];
    if (b) { e.preventDefault(); b.click(); }
  },{signal});
  function hit(e) {
    const pane=e.target.closest(".zoomPane") || e.target.closest(".comparePhotos")?.querySelector(".zoomPane");
    return pane && frame(pane);
  }
  root.addEventListener("wheel",e=>{
    const box=hit(e);
    if (!box || !e.deltaY || e.shiftKey) return;
    e.preventDefault();
    zoom(z*Math.pow(1.25,clamp(-e.deltaY/(e.deltaMode?3:100),2)),box,e);
  },{passive:false,signal});
  root.addEventListener("dblclick",e=>{
    const box=hit(e);
    if (!box) return;
    e.preventDefault(); e.stopPropagation();
    zoom(z===1?2:1,box,e);
  },{signal});
  function divider(e) {
    if (root.dataset.mode!=="wipe") return false;
    const r=root.querySelector(".compareDivider").getBoundingClientRect();
    return e.shiftKey || Math.abs(e.clientX-r.left-r.width/2)<18;
  }
  root.addEventListener("pointerdown",e=>{
    moved=false;
    if (e.button!==0 || z<=1 || divider(e) || edgeAt(e)) return;
    const box=hit(e);
    if (!box) return;
    e.preventDefault();e.stopPropagation();
    drag={id:e.pointerId,box,x,y,startX:e.clientX,startY:e.clientY};
    if(e.isTrusted) e.target.setPointerCapture(e.pointerId);
    root.classList.add("panning");
  },{signal});
  root.addEventListener("pointermove",e=>{
    if (!drag) {
      if (e.target.matches("[data-compare-split]")) e.target.style.cursor=z>1&&!divider(e)?"grab":"ew-resize";
      return;
    }
    if (drag.id!==e.pointerId) return;
    const dx=e.clientX-drag.startX, dy=e.clientY-drag.startY;
    if (!moved && Math.hypot(dx,dy)<3) return;
    moved=true;
    x=drag.x+dx/drag.box.w; y=drag.y+dy/drag.box.h;
    paint();
  },{signal});
  for (const type of ["pointerup","pointercancel","lostpointercapture"]) root.addEventListener(type,e=>{
    if (drag?.id===e.pointerId) {drag=null;root.classList.remove("panning");}
  },{signal});
  root.addEventListener("click",e=>{
    if (e.target.closest(".zoomPane,[data-compare-split]") && (moved || single || (stage && z!==1))) {
      e.preventDefault(); e.stopImmediatePropagation();
    }
    moved=false;
  },{capture:true,signal});
  root.addEventListener("dragstart",e=>e.preventDefault(),{signal});
  root.addEventListener("load",paint,{capture:true,signal});
  const resize=new ResizeObserver(paint);
  resize.observe(root);
  const observe=()=>{for(const pane of panes())resize.observe(pane); paint();};
  const modes=new MutationObserver(observe);
  modes.observe(root,{attributes:true,attributeFilter:["data-mode"]});
  observe();
  return ()=>{controller.abort(); resize.disconnect(); modes.disconnect();};
}

// Keep the current result on the right. Comparison never changes the writeback target.
function batchPeers(g) {
  if (!g?.batchId) return [];
  return items().filter(x => x.batchId === g.batchId).reverse()
    .sort((a,b) => a.seat - b.seat || a.subIndex - b.subIndex);
}
function resultName(g) {
  const provider = byId(g.providerId || job(g)?.providerId)?.name || job(g)?.channel?.name;
  return provider ? provider + " · " + modelLabel(g.modelId || tr("候选图")) : g.modelId || tr("候选图");
}
function compareButtons(g) {
  if (!g) return "";
  const snapshot = job(g)?.snapshot;
  return (snapshot?.sourceFile ? btn("compare-original:" + g.id,
    snapshot.hasSelection ? tr("对比原选区") : tr("对比原图")) : "") +
    btn("compare-results:" + g.id, items().length > 1 ? tr("对比其他结果") : tr("放大对比"));
}
function batchButton(g) {
  if (selection.length > 1 && selection.includes(g?.id)) return btn("compare-batch:" + g.id, `${tr("对比已选")} · ` + selection.length);
  return batchPeers(g).length > 1 ? btn("compare-batch:" + g.id, tr("同批对比")) : "";
}
// Recapturing the same selection after writeback changes the source layer.
// Only compare matching geometry within the same Photoshop session and document.
function firstCapture(g) {
  const task = job(g), h = task?.snapshot;
  if (!h?.psSession || !h.docId || !h.bounds) return g;
  const first = S.tasks.filter(t => {
    const a = t.snapshot;
    return t.createdAt <= task.createdAt && t.status === "done" &&
      a?.psSession === h.psSession && a.docId === h.docId &&
      a.width === h.width && a.height === h.height &&
      a.bounds?.join(":") === h.bounds.join(":") &&
      t.resultIds?.some(id => S.gallery.some(x => x.id === id && !x.deleted));
  }).sort((a,b) => a.createdAt-b.createdAt)[0];
  return S.gallery.find(x => x.taskId === first?.id && !x.deleted) || g;
}
function comparisonSources(g) {
  const task = job(g);
  const sources = [];
  const parent = candidate(g.parentId);
  if (parent) sources.push({ key: parent.id, label: `${tr("上一轮 · 第")} ` + roundOf(parent) + ` ${tr("轮")}` });
  if (task?.snapshot?.sourceFile) {
    const first = firstCapture(g);
    sources.push({ key: { originalOf: g.id }, label: task.snapshot.hasSelection ? tr("Photoshop 原选区") : tr("本轮输入 · 发牌前") });
    if (job(first)?.snapshot?.token !== task.snapshot.token)
      sources.push({ key: { originalOf: first.id }, label: tr("原图 · Photoshop 首次取图") });
  } else if (parent?.parentId) {
    let first = parent;
    const seen = new Set([g.id]);
    while (first.parentId && !seen.has(first.id)) {
      seen.add(first.id);
      const previous = candidate(first.parentId);
      if (!previous) break;
      first = previous;
    }
    if (!first.parentId && first !== parent)
      sources.push({ key: first.id, label: tr("最初结果 · 第 1 轮") });
  }
  const peers = batchPeers(g);
  peers.forEach((item, i) => {
    if (item.id !== g.id)
      sources.push({ key: item.id, label: `${tr("同批")} ${i + 1} · ${item.modelId || tr("候选图")}` });
  });
  const seen = new Set([g.id,...sources.map(s => s.key)]);
  items().forEach((item,i) => {
    if (!seen.has(item.id)) sources.push({ key:item.id,
      label:`${tr("候选图")} ${i+1} · ${resultName(item)} · ${new Date(item.createdAt).toLocaleString()}` });
  });
  task?.refs?.forEach((ref, i) => {
    if (ref.file)
      sources.push({ key: ref.file, label: `${tr("参考图")} ${i + 1} · ${ref.name || tr("已导入")}` });
  });
  return sources;
}

async function rememberCompareMode(mode) {
  if (!["pair","wipe"].includes(mode)) return;
  S.settings.compareMode = mode;
  localStorage.setItem("compareMode",mode);
  await AI.set("settings.compareMode",mode);
}
function savedCompareMode(fallback = "wipe") {
  const mode = S?.settings?.compareMode ?? localStorage.getItem("compareMode");
  return mode === "pair" || mode === "wipe" ? mode : fallback;
}
function openPreview(id, startBatch = false, initialMode = savedCompareMode(), startSource = "", host = null) {
  const g = candidate(id);
  if (!g) return show("zoom", tr("图像预览"), picture(id, "zoom"));
  const list = items(), pos = list.findIndex(x => x.id === id);
  const sources = comparisonSources(g);
  const peers = batchPeers(g);
  const selected = items().filter(x => selection.includes(x.id)).sort((a,b) => a.seat - b.seat || a.subIndex - b.subIndex);
  const group = selected.length > 1 && selected.includes(g) ? selected : peers;
  const markup = `<div class="comparePreview" data-mode="single">
      <div class="compareTools">
        <div role="group" aria-label="${tr("查看方式")}">
          <button data-compare-mode="single" aria-pressed="true">${tr("单图")}</button>
          <button data-compare-mode="wipe" aria-pressed="false" disabled>${tr("滑动对比")}</button>
          <button data-compare-mode="pair" aria-pressed="false" disabled>${tr("并排对比")}</button>
          ${group.length > 1 ? `<button data-compare-mode="batch" aria-pressed="false">${group === selected && (group.length !== peers.length || group.some(x => x.batchId !== g.batchId)) ? tr("已选") : tr("同批")}${tr("对比")} · ${group.length}</button>` : ""}
        </div>
        <select data-compare-source aria-label="${tr("对比来源")}" hidden></select>
        <button data-compare-pick title="${tr("只在本次预览中使用")}">${tr("选择对比图")}</button>
      </div>
      <div class="compareLabels">
        <span class="clip" data-compare-label></span>
        <span class="clip" title="${esc(g.modelId)}">${esc(resultName(g))} <small>${tr("第")} ${roundOf(g)} ${tr("轮")} · ${g.width} × ${g.height}</small></span>
      </div>
      <div class="compareCanvas">
        <div class="comparePhotos">
          <div class="zoomPane">${picture(g.id, "compareAfter")}</div>
          <div class="compareMask zoomPane"></div>
          <span class="compareDivider" aria-hidden="true"></span>
          <input type="range" data-compare-split min="0" max="100" value="50" aria-label="${tr("对比图显示比例")}">
        </div>
      </div>
      <div class="batchGrid"></div>
      <small role="status" data-compare-status></small>
    </div>`;
  if (host) {
    host.innerHTML = markup;
    host.disposeZoom = installImageZoom(host);
    hydrate(host);
  } else show("zoom", tr("图像预览"), markup + `
    <div class="actions">${btn("return-results:"+g.id,tr("返回候选图"))}${editActions(g)}${list.length > 1 && pos >= 0 ? `<span class="push previewSteps"><button data-step="prev" title="${tr("上一张")} (←)">← ${tr("上一张")}</button><b>${pos + 1} / ${list.length}</b><button data-step="next" title="${tr("下一张")} (→)">${tr("下一张")} →</button></span>` : ""}</div>`,
  );
  const root = (host || modal).querySelector(".comparePreview");
  const find = (selector) => root.querySelector(selector);
  const source = find("[data-compare-source]");
  const pick = find("[data-compare-pick]");
  const label = find("[data-compare-label]");
  const status = find("[data-compare-status]");
  const split = find("[data-compare-split]");
  const mask = find(".compareMask");
  const ratio = g.width / g.height;
  root.style.setProperty("--image-ratio", ratio || 1);
  const modes = [...root.querySelectorAll("[data-compare-mode]")];
  const grid = find(".batchGrid");
  function display(mode) {
    if (mode === "batch" && !grid.childElementCount) {
      grid.innerHTML = group.map(x => {
        const name = resultName(x);
        return `<button class="batchTile" data-batch-id="${esc(x.id)}" aria-pressed="${x.id === id}" title="${esc(name)}">
          <span class="clip">${x.seat + 1} ${tr("席")} · ${esc(name)}</span><span class="zoomPane">${picture(x.id)}</span></button>`;
      }).join("");
      grid.style.setProperty("--cols", group.length <= 4 ? 2 : group.length <= 6 ? 3 : 4);
      grid.style.setProperty("--rows", group.length <= 2 ? 1 : 2);
      hydrate();
    }
    root.dataset.mode = mode;
    for (const b of modes)
      b.setAttribute("aria-pressed", String(b.dataset.compareMode === mode));
  }
  let preferred = initialMode;
  function updateOptions() {
    source.replaceChildren(...sources.map((s, i) => new Option(s.label, i)));
    source.hidden = !sources.length;
  }
  function move() {
    root.style.setProperty("--split", split.value + "%");
    split.setAttribute("aria-valuetext", `${tr("左侧")} ${split.value}%`);
  }
  move();
  split.oninput = move;
  let request = 0;
  async function compare(index) {
    const ticket = ++request;
    const item = sources[index];
    source.value = String(index);
    source.title = label.textContent = label.title = item.label;
    display("single");
    modes[1].disabled = modes[2].disabled = true;
    status.textContent = `${tr("正在载入对比图")}…`;
    mask.replaceChildren();
    try {
      const url = item.url || await AI.dataUrl(item.key);
      if (!url) throw Error("Missing file");
      const image = new Image();
      image.className = "compareBefore";
      image.alt = item.label;
      image.src = url;
      await image.decode();
      if (ticket !== request || !root.isConnected) return;
      mask.replaceChildren(image);
      // Permit rounding introduced by the bounded preview decoder. Larger
      // differences stay side by side, never stretched into a false match.
      const match = Math.abs(image.naturalWidth / image.naturalHeight / ratio - 1) <= 0.002;
      modes[1].disabled = !match;
      modes[2].disabled = false;
      status.textContent = match ? "" : tr("两张图的比例不同，已按原比例并排显示。");
      if (root.dataset.mode !== "batch") display(!match && preferred === "wipe" ? "pair" : preferred);
    } catch {
      if (ticket === request && root.isConnected)
        status.textContent = tr("无法读取这张对比图，请切换来源或选择本地图片。");
    }
  }
  for (const button of (host || modal).querySelectorAll("[data-step]")) {
    button.onclick = e => {
      e.stopPropagation();
      const next = (pos + (button.dataset.step === "prev" ? -1 : 1) + list.length) % list.length;
      openPreview(list[next].id, false, root.dataset.mode === "batch" ? "single" : preferred);
    };
  }
  root.onclick = (event) => {
    event.stopPropagation();
    const tile = event.target.closest(".batchTile");
    if (tile) {
      if (tile.dataset.batchId !== id) host ? inspectResult(tile.dataset.batchId, true) : openPreview(tile.dataset.batchId, true);
      else display(preferred = "single");
      return;
    }
    const button = event.target.closest("[data-compare-mode]");
    if (!button || button.disabled) return;
    display(button.dataset.compareMode);
    if (["wipe","pair"].includes(root.dataset.mode))
      rememberCompareMode(root.dataset.mode).catch(e=>notice(e.message));
    if (["wipe","pair","single"].includes(root.dataset.mode)) preferred = root.dataset.mode;
  };
  source.onchange = () => { if (preferred === "single") preferred = savedCompareMode(); compare(source.selectedIndex); };
  pick.onclick = async () => {
    pick.disabled = true;
    try {
      const file = await AI.pickComparison();
      if (!file || !root.isConnected) return;
      if (!file.url) throw Error("Cannot decode file");
      if (sources.at(-1)?.url) sources.pop();
      sources.push({ url: file.url, label: `${tr("本地")} · ` + file.name });
      updateOptions();
      if (preferred === "single") preferred = savedCompareMode();
      await compare(sources.length - 1);
    } catch {
      status.textContent = tr("无法打开所选图片，请换一张试试。");
    } finally {
      pick.disabled = false;
    }
  };
  updateOptions();
  let index = 0;
  if (startSource === "original") index = sources.findIndex(s=>s.key?.originalOf===id);
  if (startSource === "results") {
    index = sources.findIndex(s=>typeof s.key==="string" && selection.includes(s.key));
    if (index < 0) index = sources.findIndex(s=>typeof s.key==="string" && candidate(s.key));
  }
  if (sources.length) compare(Math.max(0,index));
  if (startBatch && group.length > 1) display("batch");
}
