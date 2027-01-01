"use strict";
(()=>{
const port=window.chrome.webview, pending=new Map(), active=new Map(), queue=[];
let seq=0;
function native(channel,...args){
 return new Promise((resolve,reject)=>{
 const id=++seq;pending.set(id,{resolve,reject});port.postMessage({id,channel,args});
 });
}
const uuid=()=>crypto.randomUUID();
const pngURL=b=>"data:image/png;base64,"+b;
const bytes=b=>Uint8Array.from(atob(b),x=>x.charCodeAt(0));
function base64(b){
 let s="";for(let i=0;i<b.length;i+=16384)s+=String.fromCharCode(...b.subarray(i,i+16384));return btoa(s);
}
function draw(img,w=img.width,h=img.height){
 const canvas=document.createElement("canvas");canvas.width=w;canvas.height=h;
 const ctx=canvas.getContext("2d");
 if(img.data)ctx.putImageData(new ImageData(new Uint8ClampedArray(img.data),w,h),0,0);
 else ctx.drawImage(img,0,0,w,h);
 return canvas;
}
async function bitmap(b){
 const img=await createImageBitmap(new Blob([bytes(b)]));
 if(img.width*img.height>48000000){img.close();throw Error("图像超过 4800 万像素");}
 const ctx=draw(img).getContext("2d");img.close();return ctx.getImageData(0,0,ctx.canvas.width,ctx.canvas.height);
}
function png(pic){
 const b=draw(pic).toDataURL().split(",")[1];if(!b)throw Error("无法编码图像");
 const data=bytes(b);data.toString=()=>b;return data;
}
const clonePng=p=>({width:p.width,height:p.height,data:p.data.slice()});
// @shared-pixels
function protocols(images,p,signal){
 const fs={readFileSync:f=>images.get(f)},path={isAbsolute:f=>images.has(f)},decode=x=>x,
 PNG={sync:{write:png}},ops={readPng:f=>clonePng(images.get(f)),blendCrop,
 resizeBilinear:(pic,w,h)=>draw(draw(pic),w,h).getContext("2d").getImageData(0,0,w,h)};
 async function fetch(url,options){
 signal.throwIfAborted();
 const payload=new Response(options.body),type=options.headers["Content-Type"]||payload.headers.get("Content-Type")||"";
 const body=base64(new Uint8Array(await payload.arrayBuffer()));
 signal.throwIfAborted();
 const raw=await native("http",url,p.id,type,body,p.protocol==="gemini");
 signal.throwIfAborted();
 return {ok:true,json:()=>JSON.parse(raw)};
 }
 // @shared-channels
 return {request,hiapi,unpack,output,fetch,providers,caps,checkArkRoute};
}
const defaults=protocols();
async function resumeLayer(s){
 const h=s.host,records=s.layers||{};
 s.host=null;s.layers={};
 if(!h?.hasSelection||!Object.keys(records).length)return;
 try{
  const started=await native("ps:started");
  if(!started||!(h.createdAt>=started&&h.createdAt<=Date.now()))return;
  const [doc,layer,,w,height,history,,, ...name]=(await native("layer")).split("|");
  const key=doc+"-"+layer,record=records[key];
  if(!record||record.host?.token!==h.token||record.id!==Number(layer)||
     +doc!==h.docId||+w!==h.width||+height!==h.height||+history!==h.historyId||
     name.join("|")!==h.docName)return;
  const expected=[h.docId,h.historyId,...h.bounds].join(":");
  if(await native("probe")!==expected)return;
  h.selectionKey=expected;s.host=h;s.layers[key]=record;
 }catch{} // Never reattach on incomplete Photoshop state.
}
const init=navigator.locks.request("state",async()=>{
 if(location.search.includes("float=true"))return;
 const s=await native("state")||{tasks:[],batches:[],gallery:[],prompts:[],settings:{theme:"dark",language:"zh-CN",fusion:{edge:100,deep:0}},follow:{copy:false,write:false},providers:defaults.providers};
 s.settings.fusion??={edge:100,deep:0};
 // Update built-in model presets in place. Preserve custom endpoints and key IDs.
 for(const p of s.providers){
   if(!["openai","qwen","doubao","plan"].includes(p.id))continue;
   const def=defaults.providers.find(d=>d.id===p.id);
   if(!def || def.protocol!==p.protocol)continue;
   if(p.protocol==="seed")p.name=def.name;
   p.models=[...def.models.map(m=>p.models.find(old=>old.id===m.id)||m),
     ...p.models.filter(m=>!def.models.some(d=>d.id===m.id))];
 }
 for(const t of s.tasks)if(["queued","generating","downloading"].includes(t.status))t.status="statusUnknown";
 await resumeLayer(s);
 s.selectionHistory={};
 if(s.host?.hasSelection)rememberSelection(s,s.host,false);
 s.sessionId=uuid();await native("save",s,{type:"startup"});
});
async function state(){await init;return await native("state")||{providers:defaults.providers,settings:{},tasks:[],gallery:[],batches:[],prompts:[],follow:{}};}
function change(fn,event={type:"changed"}){
 return navigator.locks.request("state",async()=>{
 const s=await state(),result=fn(s);await native("save",s,event);return result;
 });
}
function item(s,id){const g=s.gallery.find(x=>x.id===id&&!x.deleted);if(!g)throw Error("候选图已移除");return g;}
function submit(specs){
 const event={type:"jobs",ids:[]};
 return change(s=>{
 const batchId="batch_"+uuid().replaceAll("-",""),createdAt=Date.now(),jobs=[];
 for(const spec of specs){
 const provider=s.providers.find(p=>p.id===spec.providerId);
 if(!provider)throw Error("厂商不存在");
 defaults.checkArkRoute(provider,spec.modelId);
 const g=spec.parentId?item(s,spec.parentId):null;
 const snapshot=g?s.tasks.find(x=>x.id===g.taskId).snapshot:spec.snapshot;
 if(spec.operation==="edit"&&!g&&!snapshot?.sourceFile)throw Error("缺少编辑底图");
 if(!g&&snapshot&&snapshot.token!==s.host?.token)throw Error("请重新取图");
 for(let i=0;i<spec.count;i++){
 const id="task_"+uuid().replaceAll("-","");jobs.push({...spec,id,batchId,createdAt,count:1,subIndex:i,round:(g?.round||0)+1,baseFile:g?.id,snapshot,status:"queued",resultIds:[],fusion:s.settings.fusion});event.ids.push(id);
 }}
 if(!jobs.length||jobs.length>64)throw Error("无效任务数量");
 s.tasks.unshift(...jobs);s.batches.unshift({id:batchId,createdAt,originWindow:jobs[0].originWindow,taskIds:event.ids});return jobs;
 },event);
}
async function generate(id,signal){
 let remote=false,batch;
 try{
 const job=await change(s=>{
 const t=s.tasks.find(x=>x.id===id);if(t?.status!=="queued")return;
 t.status="generating";return {t,p:s.providers.find(x=>x.id===t.providerId)};
 });
 if(!job)return;
 batch=job.t.batchId;const {t,p}=job,images=new Map();
 for(const f of new Set([t.baseFile,t.snapshot?.sourceFile,t.snapshot?.maskFile,...t.refs.map(r=>r.file)].filter(Boolean))){
 images.set(f,await bitmap(await native("load",f)));
 }
 const api=protocols(images,p,signal),req=api.request(t,p,"");
 signal.throwIfAborted();remote=true;
 const result=req.asyncTask?await api.hiapi(req,signal,task=>change(s=>s.tasks.find(x=>x.id===id).providerTaskId=task)):await (await api.fetch(req.url,req.options)).json();
 const [img]=api.unpack(result);if(!img)throw Error("服务商没有返回图像");
 const b=img.b64_json||(img.url?.startsWith("data:image/")?img.url.split(",")[1]:await native("http",img.url,"","","",false));
 signal.throwIfAborted();
 const {buffer,full,width,height}=api.output(t,await bitmap(b)),gid="img_"+uuid().replaceAll("-","");
 await native("store",gid,buffer.toString("base64"));
 if(full)await native("store",gid+"_full",full.toString("base64"));
 const place=await change(s=>{
 const task=s.tasks.find(x=>x.id===id);if(task.status==="stopped")return;
 task.status="done";task.resultIds.push(gid);
 s.gallery.unshift({id:gid,file:gid,full:!!full,width,height,taskId:id,batchId:t.batchId,
 seat:t.seat,subIndex:t.subIndex,parentId:t.parentId,modelId:t.modelId,providerId:t.providerId,round:t.round,createdAt:Date.now()});
 const group=s.tasks.filter(x=>x.batchId===t.batchId);
 if(!t.manualPlacement&&s.follow.write&&full&&s.host?.token===t.snapshot.token&&group.every(x=>x.status==="done"))return group.flatMap(x=>x.resultIds);
 });
 if(place)await endBatch(batch);
 if(place)await writeback(place,t.batchName).catch(e=>change(()=>{}, {type:"auto-result",message:e.message}));
 }catch(e){
 const error=e.message||"生成失败";
 await change(s=>{const t=s.tasks.find(x=>x.id===id);if(t&&t.status!=="stopped"&&t.status!=="done"){
 t.status=remote&&!e.definite&&!/^HTTP 4/.test(error)?"statusUnknown":"failed";t.error=error;
 }},signal.aborted?{type:"changed"}:{type:"task-error",error});
 }finally{
 if(batch&&progress.has(batch)&&!(await state()).tasks.some(t=>t.batchId===batch&&["generating","queued"].includes(t.status)))await endBatch(batch).catch(()=>{});
 }
}
function pump(){
 while(active.size<3&&queue.length){
 const id=queue.shift(),ctrl=new AbortController();active.set(id,ctrl);
 generate(id,ctrl.signal).finally(()=>{active.delete(id);pump();});
 }
}
port.addEventListener("message",({data})=>{
 const {id,event,result,error}=data;
 if(event){
 if(event.type==="rpc")return rpc(event);
 if(event.type==="jobs"&&!location.search.includes("float=true"))startBatch(event.ids);
 if(event.type==="stop"){
 event.ids.forEach(x=>active.get(x)?.abort());
 if(progress.size)state().then(s=>{for(const id of progress.keys())if(!s.tasks.some(t=>t.batchId===id&&["generating","queued"].includes(t.status)))endBatch(id).catch(()=>{});});
 }
 window.dispatchEvent(new CustomEvent("core-event",{detail:event}));return;
 }
 const call=pending.get(id);pending.delete(id);if(call)error?call.reject(Error(error)):call.resolve(result);
});
let observing=false,tracking=false;
const progress=new Map();
async function startBatch(ids){
 const s=await state(),t=s.tasks.find(t=>t.id===ids[0]);
 if(t?.snapshot&&t.snapshot.token===s.host?.token&&!progress.size){
 const cfg={doc:s.host.docId,before:s.host.historyId,name:"◌ 正在编辑中 · "+ids.length+" 张"};
 try{
 const raw=await native("progress",cfg);
 if(raw!=="skip"){
 progress.set(t.batchId,{...cfg,...JSON.parse(raw)});
 if(!(await state()).tasks.some(x=>x.batchId===t.batchId&&x.status==="queued"))await endBatch(t.batchId);
 }
 }catch{}
 }
 queue.push(...ids);pump();
}
async function endBatch(batchId){
 const cfg=progress.get(batchId);if(!cfg)return;
 progress.delete(batchId);await native("progress",cfg);
}
// Oldest to newest. Navigation re-reads pixels without creating a new entry.
function selectionNav(s){
 const history=s.selectionHistory?.[s.host?.docId??s.selectionDoc];
 const list=history?.list||[], index=history?.index??-1;
 const active=!!s.host?.hasSelection;
 const target=step=>active && list.length<2 ? null :
   list[active?(index+step+list.length)%list.length:index]||null;
 return {previousSelection:target(-1),
  nextSelection:target(1),
  selectionNumber:active?index+1:0,selectionCount:list.length};
}
function rememberSelection(s,h,same,prior){
 s.selectionDoc=h.docId;
 const history=(s.selectionHistory??={})[h.docId]??={list:[],index:-1};
 const list=history.list;
 if(list[0]&&(list[0].width!==h.width||list[0].height!==h.height||list[0].docName!==h.docName)){
  list.length=0;history.index=-1;
 }
 if(!h.hasSelection)return;
 const {docId,docName,width,height,bounds,maskFile,token,createdAt}=h;
 if(prior){
  const index=list.findIndex(entry=>entry.token===prior.token);
  if(index<0)throw Error("选区记录已更新，请重新选择");
  history.index=index;
 }else if(!same){
  list.splice(history.index+1);
  if(list.length>=12)list.shift();
  history.index=list.length;
 }
 list[history.index]={docId,docName,width,height,bounds,maskFile,token,createdAt};
}
async function sameOutline(a,b){
 if(!a||!b.hasSelection||a.bounds.join()!==b.bounds.join())return false;
 try{
  const old=await bitmap(await native("load",a.maskFile));
  const now=await bitmap(await native("load",b.maskFile));
  if(old.data.length!==now.data.length)return false;
  for(let i=0;i<old.data.length;i+=4)if(old.data[i]!==now.data[i])return false;
  return true;
 }catch{return false;}
}
async function captureLocked(auto=false,restoreToken,forward=false){
 const s=await state();
 let prior=null;
 if(restoreToken!==undefined){
  const nav=selectionNav(s);
  prior=forward?nav.nextSelection:nav.previousSelection;
  if(!prior||prior.token!==restoreToken)throw Error("选区记录已更新，请重新选择");
  const started=await native("ps:started");
  if(!started||started>prior.createdAt)throw Error("Photoshop 会话已变化，请重新获取选区");
  const mask=await bitmap(await native("load",prior.maskFile));
  if(mask.width!==prior.bounds[2]||mask.height!==prior.bounds[3])throw Error("选区蒙版尺寸不符");
  prior.rectangle=mask.data.every(v=>v===255);
 }
 const h=await native("capture",!!s.follow.copy,auto,prior);
 const history=s.selectionHistory?.[h.docId], current=history?.list[history.index];
 const same=!prior&&current&&current.width===h.width&&current.height===h.height&&
  current.docName===h.docName&&await sameOutline(current,h);
 return change(d=>{
  rememberSelection(d,h,same,prior);
  d.host=h;
  return h;
 },{type:"handoff",result:{ok:true}});
}
function capture(){
 return navigator.locks.request("selection",()=>captureLocked());
}
async function refreshSelection(){
 const s=await state();
 if(!s.follow.enabled||progress.size||s.tasks.some(t=>t.status==="generating"))return s.host;
 const k=await native("probe");
 if(typeof k==="string"&&/^\d+:/.test(k)&&k!==s.host?.selectionKey)return captureLocked(true);
 if(s.host?.hasSelection&&/^(none|empty:)/.test(k))return change(d=>d.host=null,{type:"follow"});
 return s.host;
}
if(!location.search.includes("float=true"))setInterval(async()=>{
 if(observing||!tracking)return;observing=true;
 try{await navigator.locks.request("selection",refreshSelection);}catch{}finally{observing=false;}
},1500);
// An earlier build discarded layer IDs at startup. Recover mask controls only
// for the exact embedded gallery PNG in its original session and geometry.
// This does not authorize writeback or turn an old snapshot into a live host.
async function linkedLayer(){
 const s=await state();
 if(!Object.keys(s.layers||{}).length&&!s.gallery.some(g=>g.full&&!g.deleted))return null;
 const [doc,id,px,w,h,,file,transform,...name]=(await native("layer")).split("|");
 if(!id)return null;
 const key=doc+"-"+id;
 let record=s.layers[key];
 if(!record){
  const g=s.gallery.find(x=>x.full&&!x.deleted&&file==="img-"+x.id+"_full.png");
  if(!g)return null;
  const t=s.tasks.find(t=>t.id===g.taskId),host=t?.snapshot;
  if(!host?.hasSelection||host.docId!==+doc||host.docName!==name.join("|"))return null;
  const started=await native("ps:started");
  if(!started||!(host.createdAt>=started&&host.createdAt<=Date.now()))return null;
  const [,,cw,ch]=host.bounds;
  const edge=Math.max(0,Math.min(100,Math.round(+px/(Math.min(cw,ch)*.0003))));
  record={host,id:+id,file,fusion:{edge,deep:t.fusion?.deep??0},recovered:true};
 }
 if(record.host.width!==+w||record.host.height!==+h||record.id!==+id)return null;
 if(record.file&&record.file!==file)return null;
 const [x,y,bw,bh]=record.host.bounds,points=transform?.split(",").map(Number);
 const expected=[x,y,x+bw,y,x+bw,y+bh,x,y+bh];
 if(record.file&&(!points||points.length!==8||points.some((n,i)=>!Number.isFinite(n)||Math.abs(n-expected[i])>.1)))return null;
 return {key,record};
}
async function selectedLayer(){
 const linked=await linkedLayer();
 return linked&&{key:linked.key,...linked.record.fusion};
}
async function adjust(value,final,key){
 const linked=await linkedLayer();if(!linked||key!==linked.key)return false;
 const {host:h,id,fusion:current}=linked.record,next=final?value:{edge:value,deep:current.deep};
 const cfg={doc:h.docId,layer:id,width:h.width,height:h.height,bounds:h.bounds,points:h.signaturePoints,px:radius(h.bounds,next.edge),final};
 if(final&&next.deep!==current.deep){
 const mask=await bitmap(await native("load",h.maskFile));
 cfg.mask=uuid();await native("store",cfg.mask,png(compensateMaskForPhotoshop(applyDepth(mask,next.deep))).toString());
 }
 const result=await native("adjust",cfg);if(result==="skip")return false;
 if(final){
 const {history,signature}=JSON.parse(result);
 await change(d=>{d.layers[key]={...linked.record,fusion:next};
 if(d.host?.token===h.token){d.host.historyId=history;d.host.signature=signature;
 d.host.selectionKey=[h.docId,history,...h.bounds].join(":");}
 },{type:"layer-fusion",value:{key,...next}});
 }
 return true;
}
function verify(s,id){
 const g=item(s,id),t=s.tasks.find(x=>x.id===g.taskId);
 if(!g.full||!s.host||s.host.token!==t.snapshot?.token)throw Error("仅可置入当前取图对应的同尺寸候选图");
 return g;
}
function writeback(...args){
 return navigator.locks.request("selection",()=>placeResults(...args));
}
async function placeResults(ids,batchName,override,duplicate=false,expected){
 const s=await state(),h=s.host,cmdId=uuid(),layers=ids.map((id,i)=>{
 const g=verify(s,id);return {file:id+"_full",name:g.modelId+" · "+s.tasks.find(t=>t.id===g.taskId).prompt.slice(0,60),visible:i===0};
 });
 if(expected&&h?.token!==expected)throw Error("取图已变化");
 if(duplicate)layers.push({file:h.sourceFile,name:"选区副本",visible:true});
 const [x,y,w,height]=h.bounds,{edge,deep=0}=override||s.settings.fusion;
 const mask=await bitmap(await native("load",h.maskFile));
 await native("store",cmdId,png(compensateMaskForPhotoshop(applyDepth(mask,h.hasSelection?deep:0))).toString());
 const r=await native("place",{...h,commandId:cmdId,batchName,layers,crop:{x,y,w,h:height},maskFile:cmdId,feather:h.hasSelection?radius(h.bounds,edge):0,previousLayerIds:[],previousGroupId:null});
 if(r.status!=="OK")throw Error(r.detail||r.status);
 await change(d=>{if(h.hasSelection)for(const layer of r.createdLayers||[])d.layers[h.docId+"-"+layer.id]={id:layer.id,host:h,fusion:{edge,deep}};
 if(d.host?.token===h.token){d.host.selectionKey=r.selectionKey;d.host.historyId=r.postHistoryId;d.host.signature=r.postSignature;}});
 return {ok:true};
}
async function importImage(b,name){
 const id=uuid(),pic=await bitmap(b);await native("store",id,png(pic).toString());return {id,file:id,name,width:pic.width,height:pic.height};
}
async function invoke({channel:c,args:a}){
 const [v,b]=a;
 switch(c){
 case "core:state":{const s=await state(),w=await native("windows");tracking=s.follow.enabled;s.detached=w.detached;s.settings.alwaysOnTop=w.pinned;return Object.assign(s,selectionNav(s));}
 case "core:models":return (await state()).providers;
 case "core:set":return change(s=>{
 if(v==="settings.compareMode" && ["wipe","pair"].includes(b))s.settings.compareMode=b;
 else if(v==="settings.providerProfile" && s.providers.some(p=>p.id===b.id)){
   s.settings.providerProfiles={...s.settings.providerProfiles,[b.id]:{name:b.name,icon:b.icon}};
 }
 else if(v==="prompts")s.prompts=b;
 else if(["settings.language","settings.theme","settings.fusion"].includes(v))s.settings[v.split(".")[1]]=b;
 else throw Error("无效设置");
 },{type:"settings",key:v});
 case "ui:provider":return change(s=>{
 const url=new URL(v.baseUrl);if(url.protocol!=="https:"||url.username||url.password||url.search||url.hash||!v.model.trim()||!v.name.trim())throw Error("请检查 HTTPS 地址、厂商及模型");
 const id=uuid();s.providers.push({id,name:v.name,protocol:v.protocol,baseUrl:url.href.replace(/\/+$/,""),models:[{id:v.model,caps:defaults.caps}]});return id;
 },{type:"models"});
 case "ui:model":return change(s=>{
 const p=s.providers.find(x=>x.id===v);defaults.checkArkRoute(p,b);
 return p.models.push({id:b,caps:defaults.caps});},{type:"models"});
 case "settings:saveKey":{
 const base=(await state()).providers.find(x=>x.id===v).baseUrl.replace(/\/+$/,"");
 await native(c,v,b,base);return change(()=>true,{type:"credentials",providerId:v});}
 case "ui:plugin":return {available:false,enabled:false};

 case "ps:layer":return selectedLayer();
 case "ps:feather":return navigator.locks.request("selection",()=>adjust(...a));
 case "ps:openResultInPhotoshop":return native("openImage",v);
 case "gallery:export":{const ok=await native(c,v);return {ok,canceled:!ok};}
 case "ui:capture":return capture();
 case "ui:previousSelection":return navigator.locks.request("selection",()=>captureLocked(false,v));
 case "ui:nextSelection":return navigator.locks.request("selection",()=>captureLocked(false,v,true));
 case "ui:follow":{
 if(v==="refresh")await navigator.locks.request("selection",refreshSelection);
 if(v==="refresh"||!v||v==="status"){const s=await state();return {...s.follow,host:s.host};}
 return change(s=>{const [key,value]=v.split("-");if(!value)s.follow.enabled=key==="on";else s.follow[key]=value==="on";return s.follow;});
 }
 case "ps:canWriteBack":try{verify(await state(),v);return {ok:true};}catch(e){return {ok:false,reason:e.message};}
 case "ps:writeback":return writeback(v,b);
 case "tasks:submit":return submit(v);
 case "tasks:retry":{const task=(await state()).tasks.find(x=>x.id===v);if(!["failed","stopped"].includes(task.status))throw Error("无法重试");return submit([task]);}
 case "tasks:stop":case "tasks:stopBatch":{
 const event={type:"stop",ids:[]};return change(s=>{for(const t of s.tasks)if((t.id===v||t.batchId===v)&&["queued","generating"].includes(t.status)){t.status="stopped";event.ids.push(t.id);}},event);}
 case "gallery:readDataUrl":{
 if(v?.originalOf){
   const s=await state(),g=item(s,v.originalOf);
   const file=s.tasks.find(t=>t.id===g.taskId)?.snapshot?.sourceFile;
   if(!file)throw Error("本次任务没有 Photoshop 原图");
   return pngURL(await native("load",file));
 }
 return pngURL(await native("load",v));}
 case "gallery:pickComparison":case "gallery:importFile":{
 const f=await native("pick");if(c==="gallery:importFile")return f?[await importImage(f.data,f.name)]:[];
 return f?{name:f.name,url:pngURL(png(await bitmap(f.data)).toString())}:null;}
 case "ui:paste":{
 for(const entry of await navigator.clipboard.read()){
 const type=entry.types.find(t=>t.startsWith("image/"));if(type)return [await importImage(base64(new Uint8Array(await (await entry.getType(type)).arrayBuffer())),"Clipboard")];
 }throw Error("剪贴板没有图像");}
 case "gallery:candidateRef":return importImage(await native("load",v),item(await state(),v).modelId);
 case "gallery:openFolder":case "settings:openFolder":return native("folder");
 case "gallery:deleteFile":case "gallery:deleteRecord":{
 const g=await change(s=>{const g=item(s,v);g.deleted=true;return g;},{type:"gallery-removed",id:v});
 if(c==="gallery:deleteFile"){await native("remove",v);if(g.full)await native("remove",v+"_full");}return true;}
 default:return native(c,...a);
 }
}
// @rpc
window.webkit={messageHandlers:{dealer:{postMessage:invoke}}};
})();
