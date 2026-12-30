// Local renderer harness. No credentials, external APIs or Photoshop process.
const {app,BrowserWindow}=require("electron"),fs=require("fs"),path=require("path"),assert=require("assert");
const root=path.resolve("build/win-native"),ui=root+"/AI-Dealer/ui";
app.setPath("userData",fs.mkdtempSync(root+"/qa-"));
app.disableHardwareAcceleration();
const errors=[];
app.whenReady().then(async()=>{
 const source=fs.readFileSync(ui+"/windows.js","utf8");
 const providers=require("node:vm").runInNewContext(source.slice(source.indexOf("const caps ="),source.indexOf("function seedEditSize"))+";providers");
 const preload=root+"/mock.cjs";
 fs.writeFileSync(preload,`
 const port=window.chrome=window.chrome||{};
 const img=require("fs").readFileSync("build/release.iconset/icon_128x128.png").toString("base64");
 let s={settings:{theme:"light",fusion:{edge:100,deep:0}},providers:${JSON.stringify(providers)},tasks:[{id:"old",status:"generating"}],batches:[],gallery:[],prompts:[],follow:{}},receive;
 if(location.search.includes("float=true"))s.tasks=[];
 window.trigger=(method,params)=>receive({data:{event:{type:"rpc",seq:1,request:{method,params,id:1}}}});window.urls=[];window.calls=[];
 window.chrome.webview={addEventListener(_,fn){receive=fn},postMessage({id,channel:c,args:a}){
 const post=data=>setTimeout(()=>receive({data:structuredClone(data)}),0);
 let result=true;
 if(c==="state")result=s;
 if(c==="ui:mcp")result={available:true,enabled:false,serverName:"ai_fapaishou"};
 if(c==="ui:rail")result={available:true};
 if(c==="answer")window.answer=a[1];
 if(c==="approve")result=false;
 if(c==="progress")result=a[0].layer?"1":JSON.stringify({layer:42,after:2});
 if(c==="layer")result="1|1|0|128|128";
 if(c==="adjust")result=JSON.stringify({history:3,signature:"test"});
 if(c==="save"){s=structuredClone(a[0]);post({event:a[1]});}
 if(c==="windows")result={pinned:true,detached:false};
 if(c==="settings:hasKey")result="own";
 if(c==="load")result=img;
 if(c==="capture")result={docId:1,width:128,height:128,sourceFile:"photo",maskFile:"mask",hasSelection:true,bounds:[0,0,128,128],token:"x",docName:"test"};
 if(c==="place"){window.placed=a[0];result={status:"OK",createdLayers:[{id:1}]};}
 if(c==="http"){window.urls.push(a[0]);window.calls.push([a[2],atob(a[3]).includes("image/png"),atob(a[3]).includes("PNG")]);result=JSON.stringify({data:[{b64_json:img}]});}
 post({id,result});
 }};
 `);
 for(const floating of [false,true]){
 const win=new BrowserWindow({width:floating?370:1200,height:890,show:false,webPreferences:{preload,sandbox:false,contextIsolation:false}});
 win.webContents.on("console-message",(_,level,text)=>{if(level>=3)errors.push(text)});
 const js=src=>win.webContents.executeJavaScript(src);
 await win.loadFile(ui+"/index.html",{search:floating?"?view=tool&float=true":""});
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 await wait(400);
 for(const theme of ["light","dark"]){
 await js('AI.set("settings.theme","'+theme+'")');await wait(200);
 console.log(theme,await js('[document.body.className,document.querySelectorAll("button").length,document.body.scrollWidth,innerWidth]'));
 const img=await win.webContents.capturePage();fs.writeFileSync(root+"/"+theme+floating+".png",img.resize({height:370}).toPNG());
 }
 if(!floating){
 assert(await js('document.querySelectorAll(".slot").length>=4'));
 assert(await js('AI.state().then(s=>s.tasks[0].status==="statusUnknown")'));
 await js('trigger("tools/list")');await wait(120);console.log("MCP",await js('answer.result.tools.map(t=>t.name)'));
 await js('trigger("tools/call",{name:"submit_jobs",arguments:{operation:"create",prompt:"test",models:[{providerId:"openai",modelId:"gpt-image-1"}]}})');await wait(150);
 assert(await js("answer.result.isError&&urls.length===0"));
 await js('AI.capture()');
 await js('(async()=>AI.submit([{operation:"edit",originWindow:"dealer",seat:0,count:1,providerId:"openai",modelId:"gpt-image-1",refs:[],prompt:"test",snapshot:(await AI.state()).host}]))()');
 await wait(800);
 console.log(await js('[urls,calls,(awaited=>awaited)(document.body.innerText.slice(0,35))]'),await js("AI.state().then(s=>s.tasks.map(t=>[t.status,t.error]))"));
 assert(await js('urls[0].endsWith("/images/edits")&&calls[0][1]&&calls[0][2]'));
 assert(await js('AI.state().then(s=>AI.psWriteback([s.gallery[0].id],"test")).then(r=>r.ok)'));
 assert(await js('AI.layerState().then(r=>r.edge===100&&AI.feather({edge:25,deep:15},true,r.key))'));
 assert(await js('AI.layerState().then(r=>r.edge===25&&r.deep===15)'));
 await js('AI.submit([{operation:"create",originWindow:"studio",seat:0,count:1,providerId:"openai",modelId:"gpt-image-1",refs:[],prompt:"test"}])');
 await wait(500);
 assert(await js('urls[1].endsWith("/images/generations")&&items().length===2&&S.gallery.length===2'));
 }
 win.destroy();
 }
 assert.deepStrictEqual(errors,[]);app.exit(0);
}).catch(e=>{console.error(e,errors.slice(0,6));app.exit(1)});
app.on('window-all-closed',()=>{});
