"use strict";
const fs = require("fs"),
  path = require("node:path"),
  { PNG } = require("pngjs"),
  ops = require("./imageOps");
const caps = ["textToImage", "reference", "imageEdit", "mask"];
const providers = [
  [
    "openai",
    "OpenAI",
    "https://api.openai.com/v1",
    "gpt-image-2.6-sunburst",
    "openai",
  ],
  [
    "gemini",
    "Gemini",
    "https://generativelanguage.googleapis.com/v1beta",
    "gemini-2.5-flash-image",
    "gemini",
  ],
  [
    "doubao",
    "火山方舟 · 按量付费",
    "https://ark.cn-beijing.volces.com/api/v3",
    "doubao-seedream-5-5-261028",
    "seed",
  ],
  [
    "qwen",
    "千问",
    "https://dashscope.aliyuncs.com/api/v1",
    "qwen-image-2.1-turbo",
    "qwen",
  ],
  [
    "plan",
    "火山方舟 · Agent Plan",
    "https://ark.cn-beijing.volces.com/api/plan/v3",
    "doubao-seedream-5.5",
    "seed",
  ],
  ["grok", "Grok", "https://api.x.ai/v1", "grok-imagine-image-2.0", "grok"],
  [
    "flux",
    "FLUX",
    "https://openrouter.ai/api/v1",
    "black-forest-labs/flux.2-pro",
    "router",
  ],
  [
    "hunyuan",
    "腾讯混元形意",
    "https://openrouter.ai/api/v1",
    "tencent/hy-image-v3.5-preview",
    "router",
  ],
  ["hiapi", "HiAPI", "https://api.hiapi.sh/v1", "gpt-image-2.6-flare", "hiapi"],
].map(([id, name, baseUrl, model, protocol]) => ({
  id,
  name,
  baseUrl,
  protocol,
  models: [
    model,
    ...({
      openai: ["gpt-image-2.6-flare", "gpt-image-1"],
      qwen: ["qwen-image-3.5", "qwen-image-2.0-pro", "qwen-image-2.0"],
      doubao: ["doubao-seedream-5-0-pro-260628", "doubao-seedream-5-0-flash-260915", "doubao-seedream-4-0-260415"],
      plan: ["doubao-seedream-5.0-pro", "doubao-seedream-5.0-flash"],
    }[id] || []),
  ].map((id) => ({ id, caps })),
}));
function checkArkRoute(p, model) {
  const route = p.arkRoute || p.id;
  if (p.protocol !== "seed" || !["doubao", "plan"].includes(route)) return;
  const plan = route === "plan";
  if (plan !== p.baseUrl.includes("/plan/") ||
      (plan && /^doubao-seedream-.*-\d{6,8}$/i.test(model)) ||
      (!plan && /^doubao-seedream-\d+\.\d+(-pro|-flash)?$/i.test(model)))
    throw Error("火山方舟模型与计费方式不匹配，请重新选择模型。");
}
function decode(bytes) {
  if (bytes[0] === 137) return PNG.sync.read(bytes);
  if (process.env.DEALER_APP && !process.versions.electron)
    return PNG.sync.read(require("../../mac/png")(bytes));
  const image = require("electron").nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) throw Error("无法打开服务商图片");
  return PNG.sync.read(image.toPNG());
}
// Seedream 5.5 accepts a pixel count in [1280×720, 2880×2880].
// Use exact input dimensions when legal. Otherwise keep the usual ~2K
// budget and derive the long side from the rounded short side.
function seedEditSize({ width, height }) {
  const ratio = Math.max(width, height) / Math.min(width, height);
  if (ratio > 16) throw Error("豆包 5.5 底图长宽比不能超过 16:1，请重新选区");
  const pixels = width * height;
  if (pixels >= 1280 * 720 && pixels <= 2880 * 2880)
    return `${width}x${height}`;
  const short = Math.round(2048 / Math.sqrt(ratio));
  const long = Math.round(short * ratio);
  return width > height ? `${long}x${short}` : `${short}x${long}`;
}
// Qwen 3.5 output limits apply to area. Small crops can scale by an
// integer without changing their aspect ratio or crossing the upper limit.
function qwenEditSize({ width, height }) {
  const ratio = Math.max(width, height) / Math.min(width, height);
  if (ratio > 8)
    throw Error(
      "千问 3.5 无法按原比例返回长宽比超过 8:1 的底图，请扩大选区短边",
    );
  const pixels = width * height;
  if (pixels < 512 ** 2) {
    const scale = Math.ceil(512 / Math.sqrt(pixels));
    return width * scale + "x" + height * scale;
  }
  if (pixels <= 2048 ** 2) return width + "x" + height;
  const short = Math.floor(2048 / Math.sqrt(ratio));
  const long = Math.min(
    Math.round(short * ratio),
    Math.floor(2048 ** 2 / short),
  );
  return width > height ? long + "x" + short : short + "x" + long;
}
function qwenParameters(t, p, size, opaque) {
  const n = t.count ?? 1;
  if (!Number.isInteger(n) || n < 1 || n > 6)
    throw Error("千问 3.5 生成数量须为 1 至 6 的整数");
  if (typeof t.prompt !== "string" || !t.prompt.trim())
    throw Error("千问 3.5 提示词不能为空");
  const params = { n, watermark: !!p.watermark };
  const native = p.protocol === "qwen";
  if (size === "auto") {
    if (!native) params.size = size;
  } else {
    const match = /^(\d+)[x*](\d+)$/.exec(size);
    if (!match) throw Error("千问 3.5 输出尺寸请使用 宽x高 或 auto");
    const w = Number(match[1]),
      h = Number(match[2]);
    if (w * h < 512 ** 2 || w * h > 2048 ** 2 || w > 8 * h || h > 8 * w)
      throw Error(
        "千问 3.5 输出总像素须在 512² 至 2048² 之间，长宽比不能超过 8:1",
      );
    params.size = w + (native ? "*" : "x") + h;
  }
  // Only a single RGB base is unambiguous after prompt rewriting.
  if (t.force_rgba === true || opaque === false) params.force_rgba = true;
  else if (opaque && !t.refs?.length) params.consistent_edit = true;
  return params;
}
function isOpaque({ data }) {
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 255) return false;
  }
  return true;
}
function request(t, p, key) {
  checkArkRoute(p, t.modelId);
  // A previous result replaces the input pixels, not the Photoshop target.
  if (t.baseFile != null && !path.isAbsolute(t.baseFile))
    throw Error("续改底图路径无效");
  const source = t.baseFile ?? t.snapshot?.sourceFile,
    model = t.modelId,
    prompt = t.prompt,
    size = source ? "auto" : t.size || "1024x1024";
  const ratio = !source && t.aspectRatio;
  const tier = !source && t.resolution;
  const quality = !source && model.startsWith("gpt-image-") && t.quality ? {quality:t.quality} : {};
  const files = [
    ...(source ? [source] : []),
    ...(t.refs || []).map((x) => x.file),
  ];
  const seed55 =
    p.protocol === "seed" && /^doubao-seedream-5[.-]5(?:-\d+)?$/.test(model);
  const qwenCompatible = p.protocol === "openai" && model === "qwen-image-3.5";
  const qwen35 =
    qwenCompatible || (p.protocol === "qwen" && model === "qwen-image-3.5");
  if ((seed55 || qwen35) && files.length > 10)
    throw Error("底图和参考图合计最多 10 张，请减少参考图");
  let rgb,
    qwenSize = size,
    seedSize = "2K";
  const imgs = files.map((f, i) => {
    const pic = decode(fs.readFileSync(f));
    if (qwen35) {
      const { width, height } = pic;
      if (
        width < 1 ||
        height < 1 ||
        width > 8000 ||
        height > 8000 ||
        width > 10 * height ||
        height > 10 * width
      )
        throw Error(
          "千问 3.5 输入图宽高须在 1 至 8000 像素之间，长宽比不能超过 10:1",
        );
    }
    if (i === 0 && source && (seed55 || qwen35)) {
      if (seed55) seedSize = seedEditSize(pic);
      else qwenSize = qwenEditSize(pic);
      rgb = isOpaque(pic);
      if (rgb) return PNG.sync.write(pic, { colorType: 2 });
    }
    return PNG.sync.write(pic);
  });
  if (p.protocol === "hiapi") {
    if (
      imgs.some((b) => b.length > 10000000) ||
      ((model.startsWith("grok-imagine/") || model.startsWith("qwen-image")) &&
        imgs.length > 3) ||
      (model === "grok-imagine-image-2.0/image-to-image" && imgs.length !== 1)
    )
      throw Error("HiAPI 输入图数量或大小不符合要求");
    return { asyncTask: true, imgs, model, prompt, key, base: p.baseUrl };
  }
  if (qwen35 && imgs.some((b) => b.length > 10 * 1024 * 1024))
    throw Error("千问 3.5 每张输入图不能超过 10 MB");
  const data = imgs.map((b) => b.toString("base64"));
  const uris = data.map((s) => "data:image/png;base64," + s);
  const headers = {
    Authorization: "Bearer " + key,
    "Content-Type": "application/json",
  };
  let route = "/images/generations",
    body;
  if (qwenCompatible) {
    // Both text and image requests use synchronous JSON. No multipart or mask.
    body = { model, prompt, ...qwenParameters(t, p, qwenSize, rgb) };
    if (uris.length) body.image = uris.length === 1 ? uris[0] : uris;
  } else if (p.protocol === "router") {
    route = "/chat/completions";
    body = {
      model,
      n: 1,
      ...(ratio ? {image_config:{aspect_ratio:ratio}} : {}),
      modalities: model.startsWith("google/") ? ["image", "text"] : ["image"],
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            ...uris.map((url) => ({ type: "image_url", image_url: { url } })),
          ],
        },
      ],
    };
  } else if (p.protocol === "grok") {
    body = { model, prompt, n: 1, response_format: "b64_json" };
    if (ratio) body.aspect_ratio = ratio;
    if (tier) body.resolution = tier.toLowerCase();
    if (uris.length) {
      route = "/images/edits";
      const images = uris.map((url) => ({ type: "image_url", url }));
      if (images.length === 1) body.image = images[0];
      else body.images = images;
    }
  } else if (p.protocol === "gemini") {
    delete headers.Authorization;
    headers["x-goog-api-key"] = key;
    route = "/models/" + encodeURIComponent(model) + ":generateContent";
    body = {
      contents: [
        {
          role: "user",
          parts: [
            ...data.map((data) => ({
              inlineData: { mimeType: "image/png", data },
            })),
            { text: prompt },
          ],
        },
      ],
      generationConfig: {
        responseModalities: ["TEXT", "IMAGE"],
        ...(!source
          ? {
              imageConfig: {
                ...(tier ? {imageSize:tier} : {}),
                aspectRatio: ratio || {
                  "1024x1024": "1:1",
                  "1536x1024": "3:2",
                  "1024x1536": "2:3",
                }[size],
              },
            }
          : {}),
      },
    };
  } else if (p.protocol === "seed") {
    body = {
      model,
      prompt,
      ...(seed55 && source
        ? { background: rgb ? "opaque" : "transparent" }
        : {}),
      size: source
        ? seedSize
        : ratio ? size : {
            "1024x1024": "2048x2048",
            "1536x1024": "2496x1664",
            "1024x1536": "1664x2496",
          }[size],
      watermark: !!p.watermark,
      response_format: "b64_json",
      ...(uris.length ? { image: uris.length === 1 ? uris[0] : uris } : {}),
    };
  } else if (p.protocol === "qwen") {
    route = "/services/aigc/multimodal-generation/generation";
    body = {
      model,
      input: {
        messages: [
          {
            role: "user",
            content: [...uris.map((image) => ({ image })), { text: prompt }],
          },
        ],
      },
      parameters: qwen35
        ? qwenParameters(t, p, qwenSize, rgb)
        : {
            n: 1,
            watermark: !!p.watermark,
            ...(!source ? { size: size.replace("x", "*") } : {}),
          },
    };
  } else if (imgs.length) {
    const official = new URL(p.baseUrl).hostname === "api.openai.com";
    route = "/images/edits";
    delete headers["Content-Type"];
    body = new FormData();
    for (const [k, v] of Object.entries({
      model,
      prompt: official && source
        ? "请直接编辑第一张输入图片。只改变用户指定的内容，保留其余内容、构图、视角、人物身份和姿势。用户要求：" + prompt
        : prompt,
      size,
      ...quality,
      n: String(t.count || 1),
    }))
      body.append(k, v);
    imgs.forEach((b, i) =>
      body.append(
        imgs.length > 1 || (!official && model.startsWith("gpt-image")) ? "image[]" : "image",
        new Blob([b], { type: "image/png" }),
        i + ".png",
      ),
    );
    if (t.snapshot?.hasSelection) {
      const mask = ops.readPng(t.snapshot.maskFile);
      for (let i = 0; i < mask.data.length; i += 4)
        mask.data[i + 3] = 255 - mask.data[i];
      // A rectangular selection fills the crop. An all-transparent mask
      // invites a full redraw, so send the intact photo for image editing.
      if (!official || mask.data.some((v, i) => i % 4 === 3 && v > 0))
        body.append(
        "mask",
        new Blob([PNG.sync.write(mask)], { type: "image/png" }),
        "mask.png",
      );
    }
  } else body = { model, prompt, size, ...quality, n: t.count || 1 };
  return {
    url: p.baseUrl.replace(/\/+$/, "") + route,
    options: {
      method: "POST",
      headers,
      redirect: "error",
      body: body instanceof FormData ? body : JSON.stringify(body),
    },
  };
}
async function hiapi({ imgs, model, prompt, key, base }, signal, record) {
  async function send(route, body) {
    const headers = { Authorization: "Bearer " + key };
    if (typeof body === "string") headers["Content-Type"] = "application/json";
    const r = await fetch(base + route, {
      method: body ? "POST" : "GET",
      headers,
      body,
      redirect: "error",
      signal,
    });
    if (!r.ok) throw Error("HiAPI HTTP " + r.status);
    return r.json();
  }
  const urls = [],
    input = { prompt };
  for (const img of imgs) {
    const form = new FormData();
    form.append("file", new Blob([img], { type: "image/png" }), "input.png");
    const res = await send("/uploads", form),
      url = res.url || res.data?.url;
    if (!url?.startsWith("https://")) throw Error("上传图片未返回有效地址");
    urls.push(url);
  }
  if (urls.length) {
    if (model === "grok-imagine-image-2.0/image-to-image")
      input.image = urls[0];
    else input.image_urls = urls;
  }
  const id = (await send("/tasks", JSON.stringify({ model, input }))).data
    ?.taskId;
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,160}$/.test(id))
    throw Error("未收到有效任务号，请核对服务商记录");
  record(id);
  while (true) {
    await require("node:timers/promises").setTimeout(2000, null, { signal });
    const d = (await send("/tasks/" + id)).data;
    if (d?.status === "success")
      return {
        id,
        data: (d.output || []).filter(
          (x) =>
            (!x.type || x.type === "image") && x.url?.startsWith("https://"),
        ),
      };
    if (["fail", "failed", "canceled", "cancelled"].includes(d?.status))
      throw Object.assign(Error("异步生成失败，请核对服务商记录"), {
        definite: true,
      });
    if (!d?.status) throw Error("无法查询任务状态");
  }
}
function unpack(d) {
  if (Array.isArray(d.choices))
    return d.choices.flatMap((c) =>
      (c.message?.images || [])
        .map((x) => x.image_url?.url)
        .filter(Boolean)
        .map((url) =>
          url.startsWith("data:image/")
            ? { b64_json: url.split(",")[1] }
            : { url },
        ),
    );
  if (Array.isArray(d.data)) return d.data;
  if (d.candidates)
    return d.candidates.flatMap((c) =>
      (c.content?.parts || [])
        .filter((i) => i.inlineData?.data)
        .map((i) => ({ b64_json: i.inlineData.data })),
    );
  return (d.output?.choices || []).flatMap((c) =>
    (c.message?.content || [])
      .filter((i) => i.image)
      .map((i) => ({ url: i.image })),
  );
}
function output(t, bytes) {
  let pic = decode(bytes),
    full;
  if (t.snapshot) {
    const src = ops.readPng(t.snapshot.sourceFile);
    if (
      Math.abs((pic.width * src.height) / (pic.height * src.width) - 1) < 0.015
    ) {
      if (pic.width !== src.width || pic.height !== src.height)
        pic = ops.resizeBilinear(pic, src.width, src.height);
      full = PNG.sync.write(pic);
      pic = ops.blendCrop(src, pic, ops.readPng(t.snapshot.maskFile));
    }
  }
  return {
    buffer: PNG.sync.write(pic),
    full,
    width: pic.width,
    height: pic.height,
  };
}
module.exports = { checkArkRoute, hiapi, providers, request, unpack, output, caps };
