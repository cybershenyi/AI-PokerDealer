"use strict";
const fs = require("fs"),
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
    "豆包",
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
    "火山Plan",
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
      plan: ["doubao-seedream-5.0-flash", "doubao-seedream-5.0-pro"],
    }[id] || []),
  ].map((id) => ({ id, caps })),
}));
function decode(bytes) {
  if (bytes[0] === 137) return PNG.sync.read(bytes);
  if (process.env.DEALER_APP && !process.versions.electron)
    return PNG.sync.read(require("../../mac/png")(bytes));
  const image = require("electron").nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) throw Error("无法打开服务商图片");
  return PNG.sync.read(image.toPNG());
}
function request(t, p, key) {
  const source = t.snapshot,
    model = t.modelId,
    prompt = t.prompt,
    size = source ? "auto" : t.size || "1024x1024";
  const files = [
    ...(source ? [source.sourceFile] : []),
    ...(t.refs || []).map((x) => x.file),
  ];
  const imgs = files.map((f) => PNG.sync.write(decode(fs.readFileSync(f))));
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
  const data = imgs.map((b) => b.toString("base64"));
  const uris = data.map((s) => "data:image/png;base64," + s);
  const headers = {
    Authorization: "Bearer " + key,
    "Content-Type": "application/json",
  };
  let route = "/images/generations",
    body;
  if (p.protocol === "router") {
    route = "/chat/completions";
    body = {
      model,
      n: 1,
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
                aspectRatio: {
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
      size: source
        ? "2K"
        : {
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
      parameters: {
        n: 1,
        watermark: !!p.watermark,
        ...(!source ? { size: size.replace("x", "*") } : {}),
      },
    };
  } else if (imgs.length) {
    route = "/images/edits";
    delete headers["Content-Type"];
    body = new FormData();
    for (const [k, v] of Object.entries({
      model,
      prompt,
      size,
      n: String(t.count || 1),
    }))
      body.append(k, v);
    imgs.forEach((b, i) =>
      body.append(
        imgs.length > 1 || model.startsWith("gpt-image") ? "image[]" : "image",
        new Blob([b], { type: "image/png" }),
        i + ".png",
      ),
    );
    if (source?.hasSelection) {
      const mask = ops.readPng(source.maskFile);
      for (let i = 0; i < mask.data.length; i += 4)
        mask.data[i + 3] = 255 - mask.data[i];
      body.append(
        "mask",
        new Blob([PNG.sync.write(mask)], { type: "image/png" }),
        "mask.png",
      );
    }
  } else body = { model, prompt, size, n: t.count || 1 };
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
module.exports = { hiapi, providers, request, unpack, output, caps };
