// Optional artwork regeneration only. Ordinary Windows builds use the committed ICO.
const sharp = require("sharp");
const fs = require("node:fs");
const path = require("node:path");
const base = path.join(__dirname, "../src/windows/bubble");
async function render() {
  const sizes = [32,40,48,50,60,64,70,80,90,96,100,120,128,160,256];
  const table = Buffer.alloc(6 + 16 * sizes.length);
  table.writeUInt16LE(1,2);
  table.writeUInt16LE(sizes.length,4);
  const parts = [table];
  let offset = table.length;
  for (const [index,n] of sizes.entries()) {
    const png = await sharp(base+".svg",{density:288}).resize(n,n).png().toBuffer();
    const pos = 6 + index*16;
    table[pos]=table[pos+1]=n%256;
    table.writeUInt16LE(1,pos+4);
    table.writeUInt16LE(32,pos+6);
    table.writeUInt32LE(png.length,pos+8);
    table.writeUInt32LE(offset,pos+12);
    parts.push(png);
    offset += png.length;
  }
  fs.writeFileSync(base+".ico",Buffer.concat(parts));
}
render().catch(error=>{ console.error(error);process.exitCode=1; });
