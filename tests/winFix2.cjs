"use strict";
const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert/strict");
const {PNG} = require("pngjs");
const {SelectionHistory} = require("../src/main/core/selectionHistory");
const {PhotoshopBridge} = require("../src/main/core/bridge");
const root = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "dealer-history-"));
try {
  let n = 0;
  const history = new SelectionHistory(root);
  function add(docId, x, hole = false, prior, width = 100) {
    const token = "1700000000000_" + (++n) + "_1";
    const maskFile = path.join(root,"jobs",token,"mask.png");
    fs.mkdirSync(path.dirname(maskFile),{recursive:true});
    const mask = new PNG({width:4,height:5});
    mask.data.fill(255);
    if (hole) mask.data.fill(0,20,23);
    fs.writeFileSync(maskFile,PNG.sync.write(mask));
    history.record({docId,docName:"same",psSession:123,token,maskFile,width,height:100,
      hasSelection:true,bounds:[x,0,4,5]},prior);
  }
  const nav = () => history.nav();
  function move(step) {
    const t = step < 0 ? nav().previousSelection : nav().nextSelection;
    const prior = history.restore(step,t.token,123);
    add(prior.docId,prior.bounds[0],!prior.rectangle,prior);
    return prior;
  }
  for(let i=0;i<15;i++) add(1,i);
  assert.equal(nav().selectionCount,12);
  assert.equal(move(1).bounds[0],3);
  assert.equal(move(-1).bounds[0],14);
  move(-1);
  add(1,13);
  assert.equal(nav().nextSelection.bounds[0],14);
  add(1,13,true);
  assert.equal(nav().selectionCount,12);
  move(-1);
  const prior = move(1);
  assert.equal(prior.rectangle,false);
  const jsx = PhotoshopBridge.prototype.jsxSource.call({root,platform:{name:"darwin",
    appLaunchCommand:()=>"test",installedAppPath:()=>""},store:{state:{}}},
    path.join(root,"reply"),{restoreSelection:prior,requireSelection:true,expectedDocId:1});
  assert.ok(!jsx.includes("__PREVIOUS_SELECTION__") && jsx.includes(prior.token));
  const stale = nav().previousSelection.token;
  add(2,30);
  assert.equal(nav().previousSelection,null);
  assert.throws(()=>history.restore(-1,stale,123));
  add(2,31);
  assert.equal(move(1).bounds[0],30);
  history.clearSelection(123,1);
  assert.equal(nav().selectionCount,12);
  assert.equal(move(-1).rectangle,false);
  assert.throws(()=>history.restore(1,nav().nextSelection.token,456));
  history.focus(456,1);
  assert.equal(nav().selectionCount,0);
  history.clearSelection(123,2);
  move(-1);
  add(2,32);
  assert.equal(nav().selectionCount,2);
  const target=nav().nextSelection.token;
  fs.unlinkSync(path.join(root,"jobs",target,"mask.png"));
  assert.throws(()=>history.restore(1,target,123));
  add(2,33,false,null,500);
  assert.equal(nav().selectionCount,1);
} finally { fs.rmSync(root,{recursive:true,force:true}); }

const routes = require("../src/main/core/pcs").catalog(["plan/",""].map((suffix,i)=>({
  name:i?"豆包 Seedream":"火山Plan", protocol:1,model:i?"doubao-seedream-5-5-260101":"doubao-seedream-5.5",
  base:"https://ark.cn-beijing.volces.com/api/"+suffix+"v3"
}))).providers;
assert.deepEqual(routes.map(p=>p.arkRoute),["plan","doubao"]);
assert.notEqual(routes[0].id,routes[1].id);
for(const [i,p] of routes.entries()) {
  const send = modelId => require("../src/main/core/channels").request({operation:"create",
    modelId,prompt:"test",count:1},p,"dummy");
  const models=["doubao-seedream-5.5","doubao-seedream-5-5-260101"];
  assert.throws(()=>send(models[1-i]),/计费方式/);
  assert.ok(send(models[i]).url.startsWith(p.baseUrl+"/"));
}
console.log("Selection history, JSX and Ark routing OK");

async function testMaskRecovery() {
  const snapshot={docId:3,width:100,height:100,bounds:[1,2,4,5],docName:"demo",hasSelection:true,
    psSession:12,createdAt:Date.now()-1000,maskFile:__filename};
  const task={id:"task",batchId:"batch_a",seat:1,index:0,snapshot,fusion:{edge:50,deep:37}};
  const store={state:{host:null,history:[],tasks:[task],gallery:[{id:"img_1",taskId:"task",
    batchId:"batch_a",seat:1,subIndex:1,writebackFile:"/gallery/batch_a_1_0_1_full.png"}]}};
  const key="3|4|0|100|100|1,2,5,2,5,7,1,7|batch_a_1_0_1_full.png|demo";
  let probe=key, started=snapshot.createdAt-100;
  const fusion=require("../src/main/core/layerFusion").create({store,
    bridge:{selectedPhotoshop:()=>({appPath:"test"}),_safeInside:()=>true},
    native:{isRunning:async()=>true, psApps:async()=>({test:12}),psStarted:async()=>started},
    execute:async()=>probe,queue:fn=>Promise.resolve().then(fn),available:true});
  assert.equal((await fusion.inspect()).deep,37);
  assert.equal(store.state.host,null);
  for(const next of [key.replace("demo","other"),key.replace("5,7","6,7"),key.replace("batch_a","batch_b")]){
    probe=next;
    assert.equal(await fusion.inspect(),null);
  }
  probe=key;
  started=Date.now();
  assert.equal(await fusion.inspect(),null);
}
testMaskRecovery().then(()=>console.log("Layer recovery OK")).catch(e=>{console.error(e);process.exitCode=1});
