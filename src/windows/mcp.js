// @tools
async function callTool(name,a){
 const schema=tools.find(t=>t.name===name)?.inputSchema;
 if(!schema||!valid(schema,a))throw Error("参数无效");
 const s=await state(),host=s.host;
 const ok=data=>({content:[{type:"text",text:JSON.stringify({ok:true,...data})}]});
 const confirm=async message=>{if(!await native("approve",message))throw Error("已取消");};
 const job=({id,batchId,providerId,modelId,operation,count,status,resultIds})=>({id,batchId,providerId,modelId,operation,count,status,resultIds:resultIds.filter(id=>s.gallery.some(g=>g.id===id&&!g.deleted))});
 const info=h=>h&&({token:h.token,width:h.width,height:h.height,bounds:h.bounds,hasSelection:h.hasSelection});
 const preview=async id=>{
 await confirm("允许 MCP 客户端读取这张图像的缩略图？");
 const p=await bitmap(await native("load",id)),k=Math.min(1,640/Math.max(p.width,p.height));
 return {content:[{type:"image",mimeType:"image/png",data:draw(draw(p),Math.max(1,Math.round(p.width*k)),Math.max(1,Math.round(p.height*k))).toDataURL().split(",")[1]}]};
 };
 switch(name){
 case "get_status":return ok({version:"1.0.0",host:info(host),running:s.tasks.filter(t=>["queued","generating"].includes(t.status)).length});
 case "list_models":return ok({providers:await Promise.all(s.providers.map(async p=>({id:p.id,name:p.name,models:p.models,configured:!!await native("settings:hasKey",p.id)})))});
 case "list_jobs":return ok({tasks:s.tasks.filter(t=>(!a.taskId||t.id===a.taskId)&&(!a.batchId||t.batchId===a.batchId)).slice(0,a.limit||32).map(job)});
 case "show_window":await native("show",a.view);return ok({});
 case "photoshop_capture":await confirm("允许 MCP 从 Photoshop 取图？");return ok({host:info(await capture())});
 case "candidate_preview":return preview(item(s,a.galleryId).id);
 case "photoshop_preview":if(!host||a.token!==host.token)throw Error();return preview(a.kind==="mask"?host.maskFile:host.sourceFile);
 case "cancel_job":await confirm("停止指定的生成任务？");await invoke({channel:"tasks:stop",args:[a.taskId]});return ok({});
 case "submit_jobs":{
 const edit=a.operation==="edit";
 if(edit?(!host||a.token!==host.token):a.token)throw Error();
 const specs=a.models.map(({providerId,modelId,count=1},seat)=>{
 if(!s.providers.find(p=>p.id===providerId)?.models.some(m=>m.id===modelId))throw Error();
 return {providerId,modelId,count,seat,operation:a.operation,prompt:a.prompt,snapshot:edit?host:null,refs:[],size:a.size||"1024x1024",originWindow:edit?"tool":"studio",batchName:"MCP",manualPlacement:true};
 });
 await confirm("允许提交可能计费的任务？"+(edit?"将发送 Photoshop 取图和蒙版。":"")+"\n"+specs.map(t=>(s.providers.find(p=>p.id===t.providerId)?.name||t.providerId)+" / "+t.modelId+" × "+t.count).join("\n")+"\n"+a.prompt);
 const tasks=await submit(specs);return ok({batchId:tasks[0].batchId,tasks:tasks.map(job)});
 }
 case "photoshop_writeback":case "photoshop_duplicate_selection":{
 const dup=name==="photoshop_duplicate_selection";
 if(!host||dup&&(!host.hasSelection||a.token!==host.token))throw Error();
 await confirm("允许在 Photoshop 文档「"+host.docName+"」中"+(dup?"复制选区":"置入 "+a.galleryIds.length+" 张图像")+"？");
 return ok(await writeback(a.galleryIds||[],"MCP",a.fusion,dup,host.token));
 }
 case "set_card":case "set_interface":{
 const {op,value}=a;
 if(op==="theme"&&["light","dark"].includes(value)||op==="language"&&["zh-CN","zh-Hant","en","ja","ko"].includes(value)||op==="fusion"&&a.fusion)
 await invoke({channel:"core:set",args:["settings."+op,op==="fusion"?{deep:0,...a.fusion}:value]});
 else if(op==="quit_with_photoshop"&&["on","off"].includes(value))await native("ui:rail","quit-"+value);
 else if(op==="panel"&&["pin","detach","dock","collapse","focus"].includes(value))await native("ui:layout",value);
 else if(name==="set_card"||op==="settings"||
 ({updates:["check","notes"],slots:["4","6","8"],compare:["pair","wipe"],selection:["previous","next"],place_confirm:["on","off"]})[op]?.includes(value)||op==="scale"&&["50","60","70","80","90","100","110","120","130","140","150"].includes(value)){
 if(!await native("control",name==="set_card"?{op:"card",...a}:a))throw Error();
 }else throw Error();return ok({});
 }
 default:throw Error();
 }
}
async function rpc({request:q,seq}){
 const out={jsonrpc:"2.0",id:q.id};
 try{
 if(q.method==="initialize")out.result={protocolVersion:["2024-11-05","2025-03-26","2025-06-18","2025-11-25"].includes(q.params?.protocolVersion)?q.params.protocolVersion:"2025-06-18",capabilities:{tools:{}},serverInfo:{name:"ai_fapaishou",version:"1.0.0"}};
 else if(q.method==="ping")out.result={};
 else if(q.method==="tools/list")out.result={tools};
 else if(q.method==="tools/call")out.result=await callTool(q.params.name,q.params.arguments||{});
 else out.error={code:-32601,message:"Unknown method"};
 }catch{out.result={isError:true,content:[{type:"text",text:"操作取消、参数无效或当前状态不允许此操作。请检查发牌手窗口。"}]};}
 await native("answer",seq,out);
}
