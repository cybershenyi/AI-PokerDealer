"use strict";
const fs=require("node:fs"),{execFileSync:run}=require("node:child_process"),path=require("node:path");
process.chdir(path.join(__dirname,".."));
const dir="build/win-native",out=dir+"/AI-Dealer",tool=process.env.LLVM_MINGW||path.resolve(dir,"tool/bin"),cc=tool+"/x86_64-w64-mingw32-";
const read=f=>fs.readFileSync(f,"utf8"),write=fs.writeFileSync,copy=fs.copyFileSync;
const extract=(s,a,b)=>{let i=s.indexOf(a),j=s.indexOf(b,i+1);if(i<0||j<0)throw Error(a);return s.slice(i,j)};
if(!fs.existsSync(dir+"/json.hpp")||!fs.existsSync(dir+"/sdk/build/native/include/WebView2.h")||!fs.existsSync("build/release.iconset/icon_256x256.png"))run("bash",["scripts/windows-deps.sh"],{stdio:"inherit"});
if(fs.existsSync(out))fs.renameSync(out,out+"-"+Date.now());fs.mkdirSync(out+"/scripts",{recursive:true});
fs.cpSync("src/renderer",out+"/ui",{recursive:true,filter:f=>!path.basename(f).startsWith(".")});
const art=out+"/ui/art/";
for(const name of fs.readdirSync(art)){
 if(!name.endsWith(".webp"))continue;
 if(!name.endsWith("-junior.webp")&&!name.startsWith("front-"))fs.unlinkSync(art+name);
 else if(fs.existsSync("build/slim-art/"+name))copy("build/slim-art/"+name,art+name);
}
copy("src/main/preload.js",out+"/ui/preload.js");
const core=f=>read("src/main/core/"+f+".js"),channels=core("channels"),pixels=core("imageOps"),fusion=core("fusion");
const request=(extract(channels,"const caps","function decode")+extract(channels,"function seedEditSize","module.exports"))
 .replace('await require("node:timers/promises").setTimeout(2000, null, { signal });','await new Promise(resolve=>setTimeout(resolve,2000));signal.throwIfAborted();');
const shared=extract(pixels,"function idx","function placeOnCanvas")+extract(pixels,"const PS_GRAY_TRANSFER","module.exports")+extract(fusion,"function radius","function writeMask")+extract(fusion,"function applyDepth","function prepare");
const spec=read("src/main/mcpTools.js");
const tools=require("node:vm").runInNewContext(spec.slice(spec.indexOf("const token ="),spec.indexOf("module.exports"))+";create({}).tools");
const rpc=read("src/windows/mcp.js").replace("// @tools",()=>"const tools="+JSON.stringify(tools)+";\n"+extract(spec,"function valid(","function reply("));
write(out+"/ui/windows.js",read("src/windows/bridge.js").replace("// @shared-channels",()=>request).replace("// @shared-pixels",()=>shared).replace("// @rpc",()=>rpc));
const ui=out+"/ui/";
write(ui+"index.html",read(ui+"index.html").replace('<script src="locale.js">','<script src="windows.js"></script><script src="preload.js"></script><script src="locale.js">'));
write(ui+"app.js",read(ui+"app.js").replace('e.metaKey && e.key === "Enter"','e.ctrlKey && e.key === "Enter"').replace(/.*toggle\(s.login .*\n.*<hr>\n/,"").replace(/.*安装联动插件后，开启右侧图标.*\n/,"").replace(/.*<b>Codex<\/b>.*\n/,"").replace('${btn("reload", tr("从 PCS 刷新"), "push")}','').replace(/.*btn\("mcp:configure".*\n/,""));
write(ui+"styles.css",read(ui+"styles.css").replaceAll("⌘V","Ctrl+V"));
const jsx=require("../src/main/core/jsxTemplates"),opts={platformName:"win32",taskRoot:"__ROOT__",reply:"__REPLY__"};
write(out+"/scripts/capture.jsx",jsx.buildMenuScript(opts));write(out+"/scripts/copy.jsx",jsx.buildMenuScript({...opts,keepSelectionCopy:true}));
write(out+"/scripts/place.jsx",jsx.buildWritebackJsx({commandId:"FIXED_ID"},opts));
const wrap=body=>'var __dealerResult=(function(){'+body+'\n})();String(__dealerResult);';
const layer=extract(core("layerFusion"),"function readLayer","function previousValues");
const {readLayer,script}=require("node:vm").runInNewContext(layer+";({readLayer,script})",jsx);
write(out+"/scripts/layer.jsx",wrap(jsx.commonHelpers()+"\nvar key=("+readLayer.toString()+`)();
if(!key)return "";
var ref=new ActionReference(),s=stringIDToTypeID,layer=app.activeDocument.activeLayer;
ref.putIdentifier(s("layer"),layer.id);
var obj=executeActionGet(ref),file="",corners=[];
try {
  file=obj.getObjectValue(s("smartObject")).getString(s("fileReference"));
  var transform=obj.getObjectValue(s("smartObjectMore")).getList(s("transform"));
  for(var i=0;i<8;i++)corners.push(transform.getDouble(i));
}catch(ignore){}
return [key,__aifp_history(),file,corners.join(","),app.activeDocument.name].join("|");`));
write(out+"/scripts/adjust.jsx",wrap(script("FIXED_CONFIG")));
write(out+"/scripts/progress.jsx",wrap(require("../src/main/core/placeholder").script("FIXED_CONFIG")));
write(out+"/scripts/probe.jsx",wrap("return ("+extract(core("follow"),"function probe","const q =")+")()"));
write(out+"/scripts/selection.jsx",jsx.buildMenuScript({...opts,requireSelection:true}));
write(out+"/scripts/selectionCopy.jsx",jsx.buildMenuScript({...opts,requireSelection:true,keepSelectionCopy:true}));
write(out+"/scripts/restore.jsx",jsx.buildMenuScript({...opts,requireSelection:true,restoreSelection:true}));
write(out+"/scripts/restoreCopy.jsx",jsx.buildMenuScript({...opts,requireSelection:true,restoreSelection:true,keepSelectionCopy:true}));
copy(dir+"/sdk/build/native/x64/WebView2Loader.dll",out+"/WebView2Loader.dll");
for(const name of ["NOTICE","LICENSE"])copy(dir+"/sdk/"+name+".txt",out+"/WebView2-"+name+".txt");
write(out+"/json-license.txt",read(dir+"/json.hpp").split("\n").slice(0,9).join("\n")+"\n"+read("src/windows/json-license.txt"));
const sizes=[16,32,64,128,256],header=Buffer.alloc(6+16*sizes.length),parts=[header];let offset=header.length;
header.writeUInt16LE(1,2);header.writeUInt16LE(sizes.length,4);
sizes.forEach((n,i)=>{
 const img=fs.readFileSync("build/release.iconset/icon_"+(n===64?"32x32@2x":n+"x"+n)+".png"),p=6+16*i;
 if(img.readUInt32BE(16)!==n)throw Error("icon");
 header[p]=header[p+1]=n%256;header.writeUInt16LE(1,p+4);header.writeUInt16LE(32,p+6);
 header.writeUInt32LE(img.length,p+8);header.writeUInt32LE(offset,p+12);parts.push(img);offset+=img.length;
});
write(dir+"/release.ico",Buffer.concat(parts));
const sdk=read(dir+"/sdk/build/native/include/WebView2.h");
write(dir+"/web-uuid.h",Array.from(sdk.matchAll(/MIDL_INTERFACE\("([\da-f-]+)"\)\s+(ICore\w+)\s*:/gi),([_,guid,name])=>{
const [x,y,z,a,b]=guid.split("-");
return "__CRT_UUID_DECL("+name+","+[x,y,z,...(a+b).match(/../g)].map(v=>"0x"+v).join(",")+")";
}).join("\n"));
copy("src/windows/bubble.ico",dir+"/bubble.ico");
run(cc+"windres",["-I",dir,"src/windows/app.rc",dir+"/icon.o"],{stdio:"inherit"});
run(cc+"clang++",["-std=c++17","-Os","-s","-municode","-mwindows","-static","-I"+dir,"-I"+dir+"/sdk/build/native/include","src/windows/app.cpp",dir+"/icon.o","-lole32","-loleaut32","-luuid","-lcrypt32","-lwinhttp","-lcomdlg32","-ldwmapi","-lshell32","-lshcore","-lgdi32","-o",out+"/AI-Dealer.exe"],{stdio:"inherit"});
