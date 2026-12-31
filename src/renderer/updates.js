"use strict";
const dealerVersion = "1.0.1";
const dealerBuild = 100101;
const releaseHistory = [{
  version: dealerVersion,
  title: "Mac 版后台启动由你决定",
  en: "Choose when AI Dealer starts on Mac",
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
  if (!/^v?\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(tag)) throw Error("Unexpected release tag");
  const current=dealerVersion.split(".").map(Number);
  const next=tag.replace(/^v/,"").split(".").map(Number);
  const part=next.findIndex((n,i)=>n!==current[i]);
  return part>=0 && next[part]>current[part];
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
  if (existing && modal.open) {
    modal.addEventListener("close",afterUpgrade,{once:true});
    return;
  }
  if (existing) releaseNotes(true);
  localStorage.setItem(key,String(dealerBuild));
}
async function checkUpdate(read=async()=>{
  const response=await fetch("https://api.github.com/repos/cybershenyi/AI-PokerDealer/releases/latest",{
    credentials:"omit",cache:"no-store",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(12000)
  });
  if (!response.ok) throw Error("Release unavailable");
  return (await response.json()).tag_name;
}) {
  show("update",tr("检测更新"),'<div role="status" id="checkResult">'+tr("正在检测更新…")+'</div>');
  const box=$("#checkResult");
  try {
    const tag=await read();
    box.textContent=newerVersion(tag)?tr("发现新版本")+" "+tag:tr("已是最新版本")+" · "+dealerVersion;
  } catch {
    box.textContent=tr("检测失败，可前往发布页查看。");
  }
  if(box.isConnected && modal.open) box.insertAdjacentHTML("afterend",btn("releasePage",tr("打开发布页"),"primary"));
}
