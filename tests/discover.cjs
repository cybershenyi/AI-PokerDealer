const assert = require("node:assert/strict");
const {discover}=require("../src/main/core/discover");
const {providers}=require("../src/main/core/channels");
(async()=>{
 const q=providers.find(p=>p.id==="qwen");
 let pages=0;
 const result=await discover(q,"test",async(url,opts)=>{
   assert.equal(url.origin,"https://dashscope.aliyuncs.com");
   assert.equal(url.pathname,"/api/v1/models");
   assert.equal(opts.redirect,"error");
   assert.equal(opts.headers.Authorization,"Bearer test");
   assert.equal(url.searchParams.get("page_no"), String(++pages));
   return Response.json({output:{page_size:2,total:4,models:pages===1?
     [{model:"qwen-image-2.0-pro"},{model:"qwen3-chat"}]:
     [{model:"qwen-image-2.0-pro"},{model:"qwen-image-3.5"}]}});
 });
 assert.deepEqual(result,["qwen-image-2.0-pro","qwen-image-3.5"]);
 await assert.rejects(discover(q,"test",async()=> new Response("",{status:401})),/401/);
 await assert.rejects(discover({...q,baseUrl:"http://example.invalid"},"test"),/HTTPS/);
 const g=providers.find(p=>p.id==="gemini");
 assert.deepEqual(await discover(g,"test",async(_,opts)=>{
   assert.equal(opts.headers["x-goog-api-key"],"test");
   return Response.json({models:[{name:"models/gemini-2.5-flash-image"},{name:"models/chat"}]});
 }),["gemini-2.5-flash-image"]);
 console.log("PASS model discovery");
})().catch(e=>{console.error(e);process.exitCode=1});
