"use strict";
const dealerVersion = "1.1";
const dealerBuild = 101001;
const releaseHistory = [{
  version: dealerVersion,
  title: "多模型创作与图片对比",
  en: "Multi-model creation and image comparison",
  rows: [
    ["统一工作区","在同一个窗口切换牌桌和看图对比，支持 2、4、6、8 席。","Workspace","Switch between cards and image comparisons in one window with 2, 4, 6 or 8 seats."],
    ["创建参数","新增 9 种画面比例，可按模型能力选择分辨率和质量。","Image settings","Choose from nine aspect ratios and set resolution and quality on supported models."],
    ["图片对比","单击参考图可放大预览，重新打开软件后保留滑动或并排对比方式。","Preview","Click references to enlarge them. Your slider or side-by-side preference persists across launches."],
    ["厂商管理","支持自定义名称和头像，Mac 版可从 PCS 同步配置或在线获取模型。","Providers","Customize names and icons. On Mac, sync from PCS or fetch models online."],
    ["批量保存","Mac 版可将多张候选图存回原目录，自动编号并跳过已有文件。","Batch saving","On Mac, save selected images alongside their originals with automatic numbering and no overwrites."],
    ["设置与更新","切换设置标签保持窗口高度，检测更新直接在关于页显示结果。","Settings","Settings tabs keep their height and update checks display results directly in About."],
    ["Mac 窗口","改善 Photoshop 联动时的窗口焦点，修复退出时的白屏问题，并改用 Swift 和系统 JavaScriptCore，移除随包分发的 Node.js。","Mac window","Improve focus handling with Photoshop, fix the blank window on quit and reduce the download size by replacing bundled Node.js with Swift and system JavaScriptCore."],
  ],
}, {
  version: "1.0.1",
  title: "Mac 版默认关闭后台自动启动",
  en: "Automatic background launch disabled by default on Mac",
  rows: [
    ["MCP 连接","Codex 连接或查看工具列表时不再启动主程序。","MCP connections","Connecting or listing tools in Codex no longer launches the Mac app."],
    ["按需唤醒","默认关闭后台唤醒。开启后，调用工具时才会启动发牌手。","Wake on demand","Background wake is off by default. Turn it on to let tool calls start the app."],
    ["Photoshop 联动","右侧图标和随 Photoshop 启动可分别设置，自动启动默认关闭。","Photoshop integration","The side icon and launch with Photoshop now have separate settings. Automatic launch is off by default."],
    ["窗口标题","主窗口保留版本号，隐藏构建号。","Window title","The main window shows the version without the build number."]
  ]
}, {
  version: "1.0.0",
  title: "Photoshop 修图插件首发，一次圈选，最多八个模型同时开工",
  en: "New Photoshop plugin for editing one selection with up to eight models",
  rows: [
    ["Photoshop 插件","AI 发牌手在独立工具窗口中运行，可获取 Adobe Photoshop 选区，并把选中的结果作为智能对象放回原文档。","Photoshop plugin","AI Dealer runs in its own window, reads your Adobe Photoshop selection and places your chosen edits back into the document as Smart Objects."],
    ["翻牌选模型","一段提示词发给多个模型，长按卡牌拖动排序。","Build your deck","Share one prompt across models. Hold and drag to reorder cards."],
    ["选区历史","在当前文档循环切换之前的选区。","Selection history","Revisit selections independently in each document."],
    ["返图对比","记住滑动或并排偏好，选中结果可继续修改。","Compare results","Remember swipe or side-by-side mode and refine a result."],
    ["置入文档","选区返图以智能对象置入，可继续调整边缘和深度融合。","Place in document","Place edits as Smart Objects and adjust blending later."],
    ["小面板","主窗和小面板分别记住 50% 到 150% 的缩放。","Compact panel","Remember separate zoom levels from 50% to 150%."],
    ["MCP","支持管理牌桌、取图和任务。付费生成与置入仍需确认。","MCP","Control cards, capture and jobs. Paid requests and placement require confirmation."],
    ["版本更新","支持检测更新、查看更新日志，升级后首次打开显示提醒。","Updates","Check for updates, read release notes and see a one-time notice after upgrading."]
  ]
}];
function newerVersion(tag) {
  if (!/^v?\d{1,6}\.\d{1,6}(?:\.\d{1,6})?$/.test(tag)) throw Error("Unexpected release tag");
  const current=dealerVersion.split(" ")[0].split(".").map(Number);
  const next=tag.replace(/^v/,"").split(".").map(Number);
  while (current.length<3) current.push(0);
  while (next.length<3) next.push(0);
  const part=next.findIndex((n,i)=>n!==current[i]);
  return part<0 ? dealerVersion.includes(" Beta ") : next[part]>current[part];
}
function releaseNotes(upgraded=false) {

  const section=(r,english)=>'<b>'+r.version+' · '+esc(english?r.en:r.title)+'</b><ul class="releaseNotes">'+
    r.rows.map(row=>'<li><strong>'+esc(row[english?2:0])+'</strong>　'+esc(row[english?3:1])+'</li>').join("")+'</ul>';
  show("releaseNotes",tr(upgraded?"更新提醒":"更新日志"),
    (upgraded?'<b>'+tr("已更新至")+' '+dealerVersion+'</b>':"")+
    (upgraded ? releaseHistory.slice(0,1) : releaseHistory).map(r=>section(r,false)+'<hr>'+section(r,true)).join('<hr>')+btn("close",tr("知道了"),"primary"));
}
function afterUpgrade() {
  if (floating) return;
  const key="dealer.seenBuild";
  const last=Number(localStorage.getItem(key));
  if (last>=dealerBuild) return;
  const existing=last>0 || ["dealer","studio","tool","main-scale"].some(k=>localStorage.getItem(k)!==null);
  if (existing && !modal.open && !$("output")?.textContent)
    notice(tr("已更新至") + " " + dealerVersion);
  localStorage.setItem(key,String(dealerBuild));
}
async function checkUpdate(read=async()=>{
  const response=await fetch("https://api.github.com/repos/cybershenyi/AI-PokerDealer/releases/latest",{
    credentials:"omit",cache:"no-store",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(12000)
  });
  if (!response.ok) throw Error("Release unavailable");
  return (await response.json()).tag_name;
}) {
  const inline = modal.open && drawer==="settings" && $("#aboutUpdate");
  if (!inline) show("update",tr("检测更新"),'<div role="status" id="checkResult"></div>');
  const box=inline || $("#checkResult");
  const button=inline && modal.querySelector('[data-act="checkUpdate"]');
  if (button?.disabled) return;
  if (button) button.disabled=true;
  box.hidden=false;
  box.textContent=tr("正在检测更新…");
  try {
    const tag=await read();
    box.textContent=newerVersion(tag)?tr("发现新版本")+" "+tag:tr("已是最新版本")+" · "+dealerVersion;
  } catch {
    box.textContent=tr("检测失败，可前往发布页查看。");
  } finally {
    if (button) button.disabled=false;
  }
  if(box.isConnected && modal.open) box.insertAdjacentHTML("beforeend",btn("releasePage",tr("打开发布页"),inline?"push":"primary"));
}
