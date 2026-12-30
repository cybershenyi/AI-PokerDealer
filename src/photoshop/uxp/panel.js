"use strict";

const { shell } = require("uxp");
const { action } = require("photoshop");
const { currentSelection, copySelection } = require("./selection.js");
const el = (id) => document.getElementById(id);
const routes = [
  ["tool", "图像工具"],
  ["dealer", "牌桌"],
  ["studio", "创作台"],
];
const buttons = [...routes.map(([id]) => el(id)), el("copy"), el("refresh")];
let pending = false;
let snapshot = null;

function status(text, error = false) {
  el("status").className = error ? "error" : "";
  el("status").textContent = text;
}

function refresh() {
  if (pending) return;
  snapshot = null;
  try {
    snapshot = currentSelection();
  } catch (error) {
    status("暂时无法读取选区，请稍后刷新。", true);
  }
  const box = snapshot && snapshot.box;
  el("documentName").textContent = snapshot ? snapshot.title : "当前文档";
  el("documentName").title = snapshot ? snapshot.title : "";
  el("canvas").textContent = snapshot ? "画布   " + snapshot.width + " × " + snapshot.height + " px" : "未打开文档";
  el("bounds").textContent = box ? "选区   " + (box.right - box.left) + " × " + (box.bottom - box.top) + " px" : "未选择画布区域";
  el("copy").disabled = !box || snapshot.copied;
  el("copy").textContent = box && snapshot.copied ? "选区副本已打开" : "按选区外框新建文档";
}

async function run(button, progress, failure, task) {
  if (pending || button.disabled) return;
  pending = true;
  buttons.forEach((item) => { item.disabled = true; });
  button.classList.add("opening");
  status(progress);
  try {
    status(await task());
  } catch (error) {
    status(failure, true);
  } finally {
    pending = false;
    button.classList.remove("opening");
    buttons.forEach((item) => { item.disabled = false; });
    refresh();
  }
}

routes.forEach(([id, label]) => {
  const button = el(id);
  button.addEventListener("click", () => run(
    button, "正在打开" + label + "…", "请先启动 AI 发牌手并允许打开。",
    async () => {
      const error = await shell.openExternal(
        "aipokerdealer://" + id,
        "使用 AI 发牌手打开「" + label + "」。仅切换窗口，不会发送图片。",
      );
      if (error) throw new Error(error);
      return "已请求打开「" + label + "」";
    },
  ));
});

el("refresh").addEventListener("click", () => {
  status("AI 发牌手 · 0.9.4 Beta 4");
  refresh();
});
el("copy").addEventListener("click", () => run(
  el("copy"), "正在创建选区副本…", "创建副本失败，请检查文档后重试。",
  async () => (await copySelection(snapshot))
    ? "已新建选区副本，原文档未改动。"
    : "操作已取消或选区已变，请重新确认。",
));

refresh();
let timer;
function scheduleRefresh() {
  clearTimeout(timer);
  timer = setTimeout(refresh, 140);
}
// Read-only updates, never a trigger for duplicating or opening the desktop app.
action.addNotificationListener(["open", "close", "select", "set", "make", "crop", "duplicate", "historyStateChanged"], scheduleRefresh)
  .catch(() => status("自动更新不可用，可点按「刷新」。"));
