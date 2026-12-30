"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { PNG } = require("pngjs");
const ops = require("./imageOps");
const valid = ({ edge, deep } = {}) =>
  [edge, deep].every((v) => Number.isInteger(v) && v >= 0 && v <= 100);
// Match PhotoCraft Studio Area::blend_mask. Apply original coverage only once
// (on the smart object) so feathered or translucent pixels aren't squared.
function masks(source, settings) {
  if (!valid(settings)) throw Error("融合强度必须在 0 到 100 之间");
  const { width, height } = source;
  const size = Math.min(width, height);
  const edge = new PNG({ width, height }),
    deep = new PNG({ width, height });
  const ramp = (d, r) => {
    const t = Math.min(1, d / Math.max(0.01, r));
    return t * t * (3 - 2 * t);
  };
  const edgeScale = new Float64Array(Math.ceil(size / 2)),
    deepScale = new Uint8Array(edgeScale.length);
  for (let i = 0; i < edgeScale.length; i++) {
    edgeScale[i] = ramp(i + 0.5, settings.edge * size * 0.0009);
    deepScale[i] = Math.round(
      255 * (0.34 + 0.66 * ramp(i + 0.5, settings.deep * size * 0.0028)),
    );
  }
  for (let y = 0, i = 0; y < height; y++) {
    const dy = Math.min(y, height - 1 - y);
    for (let x = 0; x < width; x++, i += 4) {
      const d = Math.min(x, width - 1 - x, dy);
      const a = Math.round(source.data[i] * edgeScale[d]);
      edge.data[i] = edge.data[i + 1] = edge.data[i + 2] = a;
      deep.data[i] = deep.data[i + 1] = deep.data[i + 2] = deepScale[d];
      edge.data[i + 3] = deep.data[i + 3] = 255;
    }
  }
  return { edge, deep };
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
function prepare(host, value) {
  const source = ops.readPng(host.maskFile);
  if (source.width !== host.bounds[2] || source.height !== host.bounds[3])
    throw Error("蒙版和取图尺寸不一致");
  const fusion = host.hasSelection
    ? (value ?? { edge: 100, deep: 0 })
    : { edge: 0, deep: 0 };
  const dir = path.dirname(host.maskFile);
  const { edge, deep } = host.hasSelection
    ? masks(source, fusion)
    : { edge: source };
  return {
    fusion,
    maskFile: writeMask(dir, "mask_ps.png", edge),
    deepMaskFile: deep ? writeMask(dir, "deep_ps.png", deep) : null,
  };
}
module.exports = { masks, prepare, valid };
