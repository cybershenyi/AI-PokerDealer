'use strict';
/** Cross-platform pure-JS PNG operations (no native binaries, no OS APIs). */
const fs = require('fs');
const { PNG } = require('pngjs');

function readPng(file) { return PNG.sync.read(fs.readFileSync(file)); }
function writePng(file, png) { fs.writeFileSync(file, PNG.sync.write(png)); }
function makePng(w, h, fill = [0, 0, 0, 255]) {
  const p = new PNG({ width: w, height: h });
  for (let i = 0; i < p.data.length; i += 4) {
    p.data[i] = fill[0]; p.data[i + 1] = fill[1]; p.data[i + 2] = fill[2]; p.data[i + 3] = fill[3];
  }
  return p;
}
function clonePng(p) {
  const q = new PNG({ width: p.width, height: p.height });
  Buffer.from(p.data).copy(q.data);
  return q;
}
function idx(p, x, y) { return (y * p.width + x) * 4; }
function getPixel(p, x, y) {
  const i = idx(p, x, y);
  return [p.data[i], p.data[i + 1], p.data[i + 2], p.data[i + 3]];
}
function setPixel(p, x, y, rgba) {
  const i = idx(p, x, y);
  p.data[i] = rgba[0]; p.data[i + 1] = rgba[1]; p.data[i + 2] = rgba[2]; p.data[i + 3] = rgba[3];
}
function maskAt(m, x, y) {
  if (x < 0 || y < 0 || x >= m.width || y >= m.height) return 0;
  const i = (y * m.width + x) * 4;
  // Grayscale PNG saved by Photoshop is RGB or gray expanded to RGBA
  return (m.data[i] + m.data[i + 1] + m.data[i + 2]) / (3 * 255);
}

/** Blend an edited crop back onto a source crop using grayscale alpha (for preview). */
function blendCrop(source, edited, mask) {
  if (source.width !== edited.width || source.height !== edited.height) return edited;
  const out = clonePng(source);
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      const m = mask ? maskAt(mask, x, y) : 1;
      if (m <= 0) continue;
      const i = idx(out, x, y);
      out.data[i] = Math.round(out.data[i] * (1 - m) + edited.data[i] * m);
      out.data[i + 1] = Math.round(out.data[i + 1] * (1 - m) + edited.data[i + 1] * m);
      out.data[i + 2] = Math.round(out.data[i + 2] * (1 - m) + edited.data[i + 2] * m);
      out.data[i + 3] = Math.round(out.data[i + 3] * (1 - m) + edited.data[i + 3] * m);
    }
  }
  return out;
}

/** Place a crop PNG onto a full-canvas transparent PNG at exact document coordinates. */
function placeOnCanvas(canvasW, canvasH, x, y, crop) {
  const out = makePng(canvasW, canvasH, [0, 0, 0, 0]);
  for (let sy = 0; sy < crop.height; sy++) {
    const dy = y + sy;
    if (dy < 0 || dy >= canvasH) continue;
    for (let sx = 0; sx < crop.width; sx++) {
      const dx = x + sx;
      if (dx < 0 || dx >= canvasW) continue;
      const si = idx(crop, sx, sy), di = idx(out, dx, dy);
      out.data[di] = crop.data[si]; out.data[di + 1] = crop.data[si + 1];
      out.data[di + 2] = crop.data[si + 2]; out.data[di + 3] = crop.data[si + 3];
    }
  }
  return out;
}

/** Pixel comparison for acceptance tests; supports a predicate ignoring marker pixels. */
function pixelDiff(a, b, ignorePredicate) {
  if (a.width !== b.width || a.height !== b.height) {
    return { sameDimensions: false, a: [a.width, a.height], b: [b.width, b.height], diffPixels: -1, maxChannelDelta: -1 };
  }
  let diffPixels = 0, maxChannelDelta = 0, checked = 0;
  for (let y = 0; y < a.height; y++) {
    for (let x = 0; x < a.width; x++) {
      const ia = idx(a, x, y), ib = idx(b, x, y);
      if (ignorePredicate && ignorePredicate(a.data[ia], a.data[ia + 1], a.data[ia + 2])) continue;
      checked++;
      let d = 0;
      for (let c = 0; c < 4; c++) d = Math.max(d, Math.abs(a.data[ia + c] - b.data[ib + c]));
      if (d > 0) { diffPixels++; if (d > maxChannelDelta) maxChannelDelta = d; }
    }
  }
  return { sameDimensions: true, checkedPixels: checked, diffPixels, maxChannelDelta };
}

function resizeBilinear(p, w, h) {
  const out = makePng(w, h, [0, 0, 0, 0]);
  const sx = p.width / w, sy = p.height / h, src = p.data;
  for (let y = 0; y < h; y++) {
    const fy = Math.min(p.height - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(p.height - 1, y0 + 1), wy = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(p.width - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx), x1 = Math.min(p.width - 1, x0 + 1), wx = fx - x0;
      const i00 = idx(p, x0, y0), i10 = idx(p, x1, y0);
      const i01 = idx(p, x0, y1), i11 = idx(p, x1, y1);
      const o = idx(out, x, y);
      if (src[i00 + 3] === 255 && src[i10 + 3] === 255 &&
          src[i01 + 3] === 255 && src[i11 + 3] === 255) {
        for (let c = 0; c < 3; c++) {
          const top = src[i00 + c] * (1 - wx) + src[i10 + c] * wx;
          const bottom = src[i01 + c] * (1 - wx) + src[i11 + c] * wx;
          out.data[o + c] = Math.round(top * (1 - wy) + bottom * wy);
        }
        out.data[o + 3] = 255;
        continue;
      }
      // Interpolate premultiplied colors so invisible RGB never bleeds into edges.
      const a00 = src[i00 + 3] * (1 - wx) * (1 - wy), a10 = src[i10 + 3] * wx * (1 - wy);
      const a01 = src[i01 + 3] * (1 - wx) * wy, a11 = src[i11 + 3] * wx * wy;
      const alpha = a00 + a10 + a01 + a11;
      out.data[o + 3] = Math.round(alpha);
      if (!out.data[o + 3]) continue;
      for (let c = 0; c < 3; c++) {
        out.data[o + c] = Math.round((src[i00 + c] * a00 + src[i10 + c] * a10 +
          src[i01 + c] * a01 + src[i11 + c] * a11) / alpha);
      }
    }
  }
  return out;
}

function cropPng(p, x, y, w, h) {
  const out = makePng(w, h, [0, 0, 0, 0]);
  for (let sy = 0; sy < h; sy++) {
    const yy = y + sy;
    if (yy < 0 || yy >= p.height) continue;
    for (let sx = 0; sx < w; sx++) {
      const xx = x + sx;
      if (xx < 0 || xx >= p.width) continue;
      const si = idx(p, xx, yy), di = idx(out, sx, sy);
      for (let c = 0; c < 4; c++) out.data[di + c] = p.data[si + c];
    }
  }
  return out;
}

function maskStats(m) {
  let zero = 0, full = 0, partial = 0, sum = 0;
  const total = m.width * m.height;
  for (let y = 0; y < m.height; y++) {
    for (let x = 0; x < m.width; x++) {
      const v = maskAt(m, x, y);
      sum += v;
      if (v <= 0) zero++;
      else if (v >= 0.999) full++;
      else partial++;
    }
  }
  return { width: m.width, height: m.height, zero, full, partial, meanCoverage: sum / total };
}

/**
 * Calibrated inverse of Photoshop 2026's grayscale-mask roundtrip (Plc -> RGB copy -> alpha paste
 * -> reveal selection). Measured on real PS 2026 (8-bit sRGB) via tests/probe_calibrate.jsx.
 * Without this compensation, mid-gray mask values are attenuated (~m^1.5).
 */
const PS_GRAY_TRANSFER = [
  [0, 0], [0.05, 0.021], [0.10, 0.045], [0.15, 0.071], [0.20, 0.095],
  [0.25, 0.127], [0.30, 0.166], [0.35, 0.212], [0.40, 0.265], [0.45, 0.315],
  [0.50, 0.365], [0.55, 0.415], [0.60, 0.463], [0.65, 0.534], [0.70, 0.605],
  [0.75, 0.668], [0.80, 0.731], [0.85, 0.792], [0.90, 0.862], [0.95, 0.939], [1, 1],
];
function inversePsGrayTransfer(target) {
  const t = Math.max(0, Math.min(1, target));
  for (let i = 1; i < PS_GRAY_TRANSFER.length; i++) {
    const [x1, y1] = PS_GRAY_TRANSFER[i];
    const [x0, y0] = PS_GRAY_TRANSFER[i - 1];
    if (t <= y1) return x0 + (x1 - x0) * ((t - y0) / Math.max(1e-6, y1 - y0));
  }
  return 1;
}
/** Pre-compensate a grayscale mask so Photoshop's effective selection equals the original mask. */
function compensateMaskForPhotoshop(mask) {
  const out = clonePng(mask);
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) lut[v] = Math.max(0, Math.min(255, Math.round(inversePsGrayTransfer(v / 255) * 255)));
  const ch = out.channels || 4;
  for (let i = 0; i < out.data.length; i += ch) {
    const v = lut[Math.max(0, Math.min(255, Math.round(out.data[i])))];
    out.data[i] = v;
    if (ch >= 3) { out.data[i + 1] = v; out.data[i + 2] = v; }
  }
  return out;
}

module.exports = {
  readPng, writePng, makePng, clonePng, getPixel, setPixel, maskAt,
  blendCrop, placeOnCanvas, cropPng, pixelDiff, resizeBilinear, maskStats,
  compensateMaskForPhotoshop, inversePsGrayTransfer,
};
