"use strict";
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm"),assert=require("node:assert/strict");
const {request,providers}=require("../src/main/core/channels");
const {saveBeside,remember}=require("../src/main/core/saveBeside");
const app=fs.readFileSync(path.join(__dirname,"../src/renderer/app.js"),"utf8");
const D={quality:"max"},byId=id=>providers.find(p=>p.id===id);
const options=vm.runInNewContext(app.slice(app.indexOf("const formats ="),app.indexOf("function ratios()"))+";creationOptions",{byId,D,tr:s=>s});
function body(provider,model=byId(provider).models[0].id) {
  const spec=options({provider,model}).spec;
  return JSON.parse(request({...spec,modelId:model,prompt:"test",operation:"create"},byId(provider),"mock").options.body);
}
for(const [i,ratio] of ["1:1","3:2","2:3","4:3","3:4","16:9","9:16","5:4","4:5"].entries()){
  D.ratio=i;
  for(D.resolution of ["1K","2K","4K"]){
    const o=body("openai"), [w,h]=o.size.split("x").map(Number),[a,b]=ratio.split(":").map(Number);
    assert(w*b===h*a && !(w%16 || h%16) && w*h<=8294400 && w*h>=655360);
    assert.equal(o.quality,"max");
    assert.equal(body("gemini").generationConfig.imageConfig.aspectRatio,ratio);
    assert.equal(body("gemini").generationConfig.imageConfig.imageSize,undefined);
    assert.equal(body("gemini","gemini-3-pro-image-preview").generationConfig.imageConfig.imageSize,D.resolution);
    assert.equal(body("grok").aspect_ratio,ratio);
    assert.equal(body("flux").image_config.aspect_ratio,ratio);
    assert.equal(body("plan").size,o.size);
    const q=body("qwen","qwen-image-3.5").parameters;
    assert(!q.quality && q.size.includes("*"));
    assert.equal(body("openai","gpt-image-1").quality,undefined);
  }
}
console.log("PASS 9 ratios, 3 tiers, model-specific payloads");
(async()=>{
 const dir=fs.mkdtempSync(path.resolve(__dirname,"../build/save-test-"));
 try {
   const ref=path.join(dir,"ref_x.png"), original=path.join(dir,"原图.png"), file=path.join(dir,"img_x.png");
   const g={id:"img_x",taskId:"t",source:"provider",file}, t={id:"t",status:"done",resultIds:["img_x"],refs:[{file:ref}]};
   const store={rootDir:dir,state:{settings:{galleryDir:dir}},getGallery:()=>g,getTask:()=>t,addHistory(){}};
   fs.writeFileSync(original,"original"); fs.writeFileSync(file,"result");
   remember(store,ref,original);
   fs.writeFileSync(path.join(dir,"原图-AI.png"),"previous");
   for(let i=2;i<=4;i++){
     const r=await saveBeside(store,null,g.id);
     assert.equal(r.file,path.join(dir,"原图-AI-"+i+".png"));
     assert.equal(fs.readFileSync(r.file,"utf8"),"result");
   }
   assert.equal(fs.readFileSync(original,"utf8"),"original");
   assert.equal(fs.readFileSync(path.join(dir,"原图-AI.png"),"utf8"),"previous");
   t.refs=[];
   assert((await saveBeside(store,{showOpenDialog:()=>({canceled:true})},g.id)).canceled);
   assert((await saveBeside(store,{showOpenDialog:()=>({filePaths:[dir]})},g.id)).ok);
   t.snapshot={docPath:original};
   assert((await saveBeside(store,null,g.id)).file.endsWith("原图-AI-5.png"));
   const gallery={}, tasks={}, paths=[];
   store.getGallery=id=>gallery[id];
   store.getTask=id=>tasks[id];
   const other=path.join(dir,"elsewhere");
   fs.mkdirSync(other);
   for(const id of ["a","b","c","d","e"]) {
     const result=path.join(dir,id+".png");
     fs.writeFileSync(result,id);
     gallery[id]={id,taskId:id,file:result,source:"provider"};
     tasks[id]={id,status:"done",resultIds:[id],refs:[]};
   }
   tasks.a.snapshot=tasks.b.snapshot={docPath:original};
   tasks.c.snapshot={docPath:path.join(other,"second.jpg")};
   fs.writeFileSync(path.join(dir,"原图-AI-01.png"),"keep");
   const ids=["a","b","b","c","d","e"];
   const before=fs.readdirSync(dir);
   assert((await saveBeside(store,{showOpenDialog:()=>({canceled:true})},ids)).canceled);
   assert.deepEqual(fs.readdirSync(dir),before);
   const saved=await saveBeside(store,{showOpenDialog:()=>{paths.push(other);return {filePaths:[other]};}},ids);
   assert.equal(paths.length,1);
   assert(saved.ok);
   assert.deepEqual(saved.files.map(f=>fs.readFileSync(f,"utf8")),["a","b","c","d","e"]);
   assert.deepEqual(saved.files.map(f=>path.basename(f)),["原图-AI-02.png","原图-AI-03.png","second-AI-01.png","AI-01.png","AI-02.png"]);
   assert.equal(fs.readFileSync(path.join(dir,"原图-AI-01.png"),"utf8"),"keep");
   assert.equal(fs.readFileSync(original,"utf8"),"original");
   assert.equal(path.dirname(saved.files[2]),other);
   console.log("PASS multiple folders, deduplication, exclusive numbering and single folder prompt");
   console.log("PASS local original, document, collision, cancel and folder fallback");
 } finally { fs.rmSync(dir,{recursive:true,force:true}); }
})();
