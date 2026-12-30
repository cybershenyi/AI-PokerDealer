"use strict";

// The same rail centres as PhotoCraft Studio's desk/ornament.rs, in the
// 1060 × 1484 artwork coordinate system. Both card sides occupy the inner 87%.
const paintFrames = (() => {
  const rails = {
    openai: [65, 162, 930, 1256],
    seed: [67, 68, 920, 1255],
    gemini: [56, 64, 948, 1351],
    grok: [86, 65, 888, 1355],
    qwen: [110, 148, 841, 1185],
    hunyuan: [59, 59, 942, 1365],
    flux: [77, 79, 904, 1333],
    deepseek: [68, 94, 922, 1296],
    kimi: [60, 70, 940, 1340],
  };
  const frames = new Map();
  const W = 600, H = 840;
  function draw(name, img) {
    const buffer = document.createElement("canvas");
    buffer.width = W;
    buffer.height = H;
    const ctx = buffer.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    if (name === "relay-C") {
      ctx.drawImage(img, W * .065, H * .065, W * .87, H * .87);
      return buffer;
    }
    const [x, y, w, h] = rails[name];
    const unit = Math.min(
      W / 1300,
      (W * .065 - 1) / Math.max(x, 1060 - x - w),
      (H * .065 - 1) / Math.max(y, 1484 - y - h),
    );
    // Preserve the corners and centre jewels. Stretch only straight segments.
    function axis(points, offset, span, length) {
      const extra = length * .87 - span * unit;
      return points.map((p, i) =>
        Math.round(.065 * length + (p - offset) * unit + Math.floor(i / 2) * extra / 2)
      );
    }
    const xs = [0, 300, 410, 650, 760, 1060];
    const ys = [0, 470, 570, 840, 940, 1484];
    const dx = axis(xs, x, w, W);
    const dy = axis(ys, y, h, H);
    const sx = img.naturalWidth / 1060, sy = img.naturalHeight / 1484;
    for (let j = 0; j < 5; j++) {
      for (let i = 0; i < 5; i++) {
        if (i > 0 && i < 4 && j > 0 && j < 4) continue;
        ctx.drawImage(img, xs[i] * sx, ys[j] * sy,
          (xs[i + 1] - xs[i]) * sx, (ys[j + 1] - ys[j]) * sy,
          dx[i], dy[j], dx[i + 1] - dx[i], dy[j + 1] - dy[j]);
      }
    }
    return buffer;
  }
  function frame(name) {
    if (!frames.has(name)) {
      const img = new Image();
      img.src = "art/front-" + name + ".webp";
      frames.set(name, img.decode().then(() => draw(name, img)));
    }
    return frames.get(name);
  }
  return function paintFrames() {
    for (const el of document.querySelectorAll(".face canvas.ornament")) {
      const name = el.parentElement.dataset.frame;
      frame(name).then((art) => {
        if (!el.isConnected) return;
        el.width = W;
        el.height = H;
        el.getContext("2d").drawImage(art, 0, 0);
      }).catch(() => frames.delete(name));
    }
  };
})();
