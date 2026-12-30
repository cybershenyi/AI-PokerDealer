"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { PNG } = require("pngjs");
const ops = require("./imageOps");
const valid = ({ edge, deep } = {}) =>
  [edge, deep].every((v) => Number.isInteger(v) && v >= 0 && v <= 100);
// Photoshop stores non-destructive mask feather in document pixels.
function radius(bounds, edge) {
  if (!Number.isInteger(edge) || edge < 0 || edge > 100) throw Error("融合强度无效");
  return Math.min(250, Math.round(Math.min(bounds[2], bounds[3]) * edge * 0.003) / 10);
}
function writeMask(dir, name, mask) {
  const file = path.join(dir, name);
  const tmp = file + "." + require("node:crypto").randomUUID();
  // Never follow a pre-existing output symlink.
  try {
    const pixels = ops.compensateMaskForPhotoshop(mask);
    fs.writeFileSync(tmp, PNG.sync.write(pixels), {
      flag: "wx",
      mode: 0o600,
    });
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  return file;
}
// Inward feather follows the actual selection (including holes), not just its
// crop rectangle. Two chamfer passes keep this linear in the number of pixels.
function applyDepth(source, depth) {
  if (!depth) return source;
  const {width, height, data} = source;
  if (Math.min(width,height) < 3) return source;
  const dist = new Uint16Array(width * height);
  // Orthogonal steps cost 3, diagonal steps 4. Count the outside as black.
  const cap = Math.min(65530, Math.ceil(Math.min(width,height) * depth * .0028 * 3) + 3);
  for (let y=0, i=0; y<height; y++) for (let x=0; x<width; x++,i++) {
    if (data[4*i] < 2) continue;
    dist[i] = !x || !y || x===width-1 || y===height-1 ? 3 :
      Math.min(cap,dist[i-1]+3,dist[i-width]+3,dist[i-width-1]+4,dist[i-width+1]+4);
  }
  let peak = 0;
  for (let y=height-1,i=dist.length-1; y>=0; y--) for (let x=width-1; x>=0; x--,i--) {
    if (dist[i]>3) dist[i] = Math.min(dist[i],dist[i+1]+3,dist[i+width]+3,
      dist[i+width-1]+4,dist[i+width+1]+4);
    peak = Math.max(peak, dist[i]);
  }
  if (peak <= 3) return source; // Don't erase a one-pixel selection.
  const span = Math.min(cap-3,peak-3);
  for (let i=0; i<dist.length; i++) {
    if (dist[i] >= span+3) continue;
    const t = Math.max(0,(dist[i]-3)/span);
    const gain = t*t*t*(10+t*(6*t-15));
    const j = 4*i;
    data[j] = data[j+1] = data[j+2] = Math.round(data[j]*gain);
  }
  return source;
}
function prepare(host, value) {
  const source = ops.readPng(host.maskFile);
  if (source.width !== host.bounds[2] || source.height !== host.bounds[3])
    throw Error("蒙版和取图尺寸不一致");
  const fusion = host.hasSelection
    ? (value ?? { edge: 100, deep: 0 })
    : { edge: 0, deep: 0 };
  if (!valid(fusion)) throw Error("融合强度无效");
  const dir = path.dirname(host.maskFile);
  return {
    fusion,
    hasSelection: !!host.hasSelection,
    feather: radius(host.bounds, fusion.edge),
    maskFile: writeMask(dir, "mask_ps.png", applyDepth(source, fusion.deep)),
  };
}
module.exports = { radius, prepare, valid };
