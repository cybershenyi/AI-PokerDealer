"use strict";
const fs = require("node:fs");
const path = require("node:path");
const {commonHelpers,placementHelpers,setFeather} = require("./jsxTemplates");
const masks = require("./fusion");

// This code runs in Photoshop. Read only the selected, single masked smart object.
function readLayer() {
  if (!app.documents.length) return "";
  var d=app.activeDocument,l=d.activeLayer,s=stringIDToTypeID,r=new ActionReference();
  if(l.typename!=="ArtLayer" || l.kind!==LayerKind.SMARTOBJECT) return "";
  r.putProperty(s("property"),s("targetLayersIDs"));
  r.putEnumerated(s("document"),s("ordinal"),s("targetEnum"));
  if(executeActionGet(r).getList(s("targetLayersIDs")).count!==1)return "";
  r=new ActionReference();
  r.putIdentifier(s("layer"),l.id);
  var p=executeActionGet(r);
  if(!p.getBoolean(s("hasUserMask")))return "";
  var tr=p.getObjectValue(s("smartObjectMore")).getList(s("transform")),points=[],file="";
  for(var i=0;i<tr.count;i++)points.push(tr.getDouble(i));
  try{file=p.getObjectValue(s("smartObject")).getString(s("fileReference"));}catch(ignore){}
  return [d.id,l.id,p.getUnitDoubleValue(s("userMaskFeather")),d.width.as("px"),d.height.as("px"),
    points.join(","),file,d.name].join("|");
}

// Rebuild from the original crop in one undo step, without touching the clipboard.
function replaceDepth() {
  var d=app.activeDocument, layer=d.activeLayer, c=charIDToTypeID, saved=null;
  try { d.selection.bounds; saved=d.channels.add(); d.selection.store(saved); }
  catch(e){if(saved)throw e;}
  d.activeChannels=d.componentChannels;
  d.selection.deselect();
  var temp=__aifp_placeFile(cfg.mask);
  d.activeLayer=layer;
  var ref=new ActionReference(),sel=new ActionDescriptor();
  ref.putEnumerated(c("Chnl"),c("Chnl"),c("Msk "));
  sel.putReference(c("null"),ref);
  sel.putBoolean(c("MkVs"),false);
  executeAction(c("slct"),sel,DialogModes.NO);
  var b=cfg.bounds,x=b[0],y=b[1],w=b[2],h=b[3];
  d.selection.select([[x,y],[x+w,y],[x+w,y+h],[x,y+h]],SelectionType.REPLACE,0,false);
  var source=new ActionReference(),options=new ActionDescriptor(),apply=new ActionDescriptor();
  source.putEnumerated(c("Chnl"),c("Chnl"),c("RGB "));
  source.putIdentifier(c("Lyr "),temp.id);
  options.putReference(c("T   "),source);
  options.putBoolean(c("PrsT"),false);
  apply.putObject(c("With"),c("Clcl"),options);
  executeAction(c("AppI"),apply,DialogModes.NO);
  d.selection.deselect();
  temp.remove();
  if(saved){d.selection.load(saved);saved.remove();}
  d.activeLayer=layer;
}
function script(cfg) {
  return `
  ${commonHelpers()}
  ${setFeather.toString()}
  var cfg=${JSON.stringify(cfg)},key=(${readLayer.toString()})().split("|");
  if(key[0]!=cfg.doc || key[1]!=cfg.layer || key[3]!=cfg.width || key[4]!=cfg.height)return "skip";
  if(key[5]!==cfg.transform || key[6]!==cfg.file || key.slice(7).join("|")!==cfg.name)return "skip";
  var doc=app.activeDocument,layer=doc.activeLayer,before=doc.activeHistoryState,
      units=app.preferences.rulerUnits,dialogs=app.displayDialogs,done=false,failure="";
  if(layer.allLocked)return "skip";
  var __AIFP_CMD={crop:{x:cfg.bounds[0],y:cfg.bounds[1],w:cfg.bounds[2],h:cfg.bounds[3]}};
  ${placementHelpers()}
  ${replaceDepth.toString()}
  try{
    if(cfg.mask){
      app.preferences.rulerUnits=Units.PIXELS;
      app.displayDialogs=DialogModes.NO;
      $.global.__dealerDepth=function(){
        try{replaceDepth();done=true;}catch(e){failure=e.message+" @"+e.line;}
      };
      try{doc.suspendHistory("深度融合","$.global.__dealerDepth()");}
      finally{delete $.global.__dealerDepth;}
      if(!done)throw Error(failure||"蒙版调整失败");
    }
    if(Math.abs(Number(key[2])-cfg.px)>0.06)setFeather(layer.id,cfg.px);
    var history=__aifp_history(),signature=null;
    if(cfg.final){
      var copy=doc.duplicate("__AI发牌手_校验",true);
      try{signature=__aifp_signature(copy,cfg.points);}
      finally{copy.close(SaveOptions.DONOTSAVECHANGES);app.activeDocument=doc;}
    }
    return __aifp_json({history:history,signature:signature});
  }catch(e){if(doc.activeHistoryState!==before)doc.activeHistoryState=before;throw e;}
  finally{app.preferences.rulerUnits=units;app.displayDialogs=dialogs;}`;
}

// Builds before 90414 saved the placement values in the command, not the layer.
function previousValues(bridge,record) {
  if (!/^wb_[a-z0-9_]+$/.test(record.commandId)) return;
  try {
    const source=fs.readFileSync(path.join(bridge.root,"commands",record.commandId+".jsx"),"utf8");
    const cmd=JSON.parse(source.match(/^var __AIFP_CMD = (.*);$/m)[1]);
    if(cmd.commandId===record.commandId && cmd.docId===record.docId && masks.valid(cmd.fusion))return cmd.fusion;
  } catch {}
}

function create({store,bridge,native,execute,queue,bus,available}) {
  let timer, pending;
  function find(key,pid,started) {
    if(!key)return null;
    const parts=key.split("|"), [doc,id,px,width,height]=parts.slice(0,5).map(Number);
    const transform=parts[5], file=parts[6], name=parts.slice(7).join("|");
    const points=transform?.split(",").map(Number);
    function matches(host) {
      if(!host?.hasSelection || host.docId!==doc || host.width!==width || host.height!==height ||
         !pid || host.psSession!==pid || (host.docName && host.docName!==name) ||
         (started && host.createdAt && host.createdAt<started))return false;
      const [x,y,w,h]=host.bounds, corners=[x,y,x+w,y,x+w,y+h,x,y+h];
      return points?.length===8 && points.every((v,i)=>Number.isFinite(v)&&Math.abs(v-corners[i])<=0.1);
    }
    const identity={transform,file,name};
    for(const record of store.state.history){
      if((!record.maskOnly && (!record.verified || record.status!=="OK")) || record.docId!==doc || record.groupId) continue;
      const layer=record.layers?.find(l=>l.id===id && l.smartObject && l.edgeMask);
      if(!layer)continue;
      const host=record.maskHost || store.state.tasks.find(t=>t.snapshot?.token===record.captureToken)?.snapshot;
      if(!matches(host) || (layer.file && layer.file!==file))continue;
      const saved=layer.fusion || previousValues(bridge,record);
      if(!saved)return null;
      let {edge,deep}=saved;
      if(Math.abs(masks.radius(host.bounds,edge)-px)>.06){
        edge=Math.min(100,Math.round(px/(Math.min(...host.bounds.slice(2))*.0003)));
      }
      return {host,record,layer,identity,state:{key:record.commandId+"/"+id,edge,deep}};
    }
    // Older installs can lose the placement log. Recover only mask controls,
    // never promote a gallery snapshot to the current Photoshop capture.
    if(!file || !started)return null;
    const candidates=store.state.gallery.filter(g=>!g.deleted && g.writebackFile &&
      path.basename(g.writebackFile)===file);
    if(candidates.length!==1)return null;
    const [g]=candidates, task=store.state.tasks.find(t=>t.id===g.taskId),host=task?.snapshot;
    if(!matches(host) || !host.docName || !(host.createdAt>=started && host.createdAt<=Date.now()) ||
       task.batchId!==g.batchId || task.seat!==g.seat ||
       file!==g.batchId+"_"+g.seat+"_"+task.index+"_"+g.subIndex+"_full.png" ||
       !bridge._safeInside(host.maskFile) || !fs.existsSync(host.maskFile))return null;
    const edge=Math.min(100,Math.max(0,Math.round(px/(Math.min(...host.bounds.slice(2))*.0003))));
    const deep=task.fusion?.deep??0;
    const layer={id,smartObject:true,edgeMask:true,file,fusion:{edge,deep}};
    const record={maskOnly:true,commandId:"mask_"+g.id,docId:doc,maskHost:host,layers:[layer]};
    return {host,record,layer,identity,state:{key:record.commandId+"/"+id,edge,deep}};
  }
  async function current() {
    if(!available || bridge.capturing || bridge.writing || (!store.state.history.some(h=>h.verified || h.maskOnly) && !store.state.gallery?.some(g=>!g.deleted && g.writebackFile)))return {};
    const ps=bridge.selectedPhotoshop();
    if(!ps || !(await native.isRunning(ps.appPath)))return {};
    const pid=native.psApps ? (await native.psApps())[ps.appPath] : undefined;
    if(native.psApps && !pid)return {};
    const key=await execute(ps,"return ("+readLayer.toString()+")() || 'none';");
    const started=key && key!=="none" && native.psStarted ? await native.psStarted(ps.appPath) : null;
    return {ps,target:find(key,pid,started)};
  }
  function inspect(){
    if(!pending)pending=queue(async()=> (await current()).target?.state || null).finally(()=>{pending=null});
    return pending;
  }
  function hint(){
    clearTimeout(timer);
    timer=setTimeout(()=>inspect().then(value=>bus({type:"layer-fusion",value})).catch(()=>{}),140);
  }
  function adjust(value,final,expected){
    return queue(async()=>{
      const {ps,target}=await current();
      if(!target || bridge.capturing || bridge.writing || (expected!==undefined && expected!==target.state.key))return false;
      const {host,record,layer,state}=target;
      const next=typeof value==="number"?{edge:value,deep:state.deep}:value;
      if(!next || !masks.valid(next))return false;
      const cfg={...target.identity,doc:host.docId,layer:layer.id,width:host.width,height:host.height,
        bounds:host.bounds,points:host.signaturePoints,px:masks.radius(host.bounds,next.edge),final};
      if(next.deep!==state.deep){
        if(!final || !bridge._safeInside(host.maskFile))return false;
        cfg.mask=masks.prepare(host,next).maskFile;
      }
      bridge.adjusting=true;
      let result;
      try { result=await execute(ps,script(cfg)); }
      finally { bridge.adjusting=false; }
      if(result==="skip")return false;
      const {history,signature}=JSON.parse(result);
      record.postHistoryId=history;
      bridge.lastWriteKey=[host.docId,history,...host.bounds].join(":");
      if(final){
        record.postSignature=signature;
        layer.fusion={edge:next.edge,deep:next.deep};
        if(record.maskOnly && !store.state.history.includes(record))store.addHistory(record);
        else store.save();
        bus({type:"layer-fusion",value:{key:state.key,...layer.fusion}});
      }
      return true;
    });
  }
  return {inspect,hint,adjust};
}
module.exports={create};
