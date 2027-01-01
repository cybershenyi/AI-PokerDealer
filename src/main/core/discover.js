"use strict";
const { valid } = require("./pcs");
const { checkArkRoute } = require("./channels");

function compatible(p, id) {
  if (!valid(id) || /video|vision|upscale|embedding|image-to-text|moderation|audio|speech/i.test(id)) return false;
  switch (p.protocol) {
    case "qwen": return /^qwen-image-[2-9]\./.test(id);
    case "seed":
      try { checkArkRoute(p,id); } catch { return false; }
      return /^doubao-seedream-/.test(id);
    case "gemini": return /^gemini-.*image/.test(id);
    case "grok": return /^grok-imagine-image/.test(id);
    case "router":
      if ([p.icon,p.id].includes("flux")) return /^black-forest-labs\/flux/i.test(id);
      if ([p.icon,p.id].includes("hunyuan")) return /^tencent\/hy-image/i.test(id);
      break;
  }
  return /gpt-image|flux|seedream|qwen-image|grok-imagine-image|hy-image|gemini-.*image|banana/i.test(id);
}

async function discover(p, key, get=fetch) {
  const url = new URL(p.baseUrl);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash)
    throw Error("请检查厂商 HTTPS 地址");
  url.pathname = url.pathname.replace(/\/+$/, "") + "/models";
  const gemini = p.protocol === "gemini", qwen = p.protocol === "qwen";
  const headers = gemini ? {"x-goog-api-key":key} : {Authorization:"Bearer "+key};
  const ids = new Set(), signal = AbortSignal.timeout(15000);
  for (let page = 1; page <= 12; page++) {
    if (qwen) {
      url.searchParams.set("page_size","100");
      url.searchParams.set("page_no",String(page));
    }
    const response = await get(url,{headers,signal,redirect:"error"});
    if (!response.ok) throw Error("模型目录不可用 · HTTP "+response.status);
    let bytes = 0, chunks = [];
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > 6*1024*1024) throw Error("模型目录过大");
      chunks.push(chunk);
    }
    const json = JSON.parse(Buffer.concat(chunks).toString());
    const list = json.output?.models ?? json.data ?? json.models;
    if (!Array.isArray(list)) throw Error("厂商未返回模型列表");
    for (const model of list) {
      const id = typeof model === "string" ? model : model?.id ?? model?.model ?? model?.name?.replace(/^models\//,"");
      if (compatible(p,id)) ids.add(id);
    }
    if (gemini && json.nextPageToken) url.searchParams.set("pageToken",json.nextPageToken);
    else if (!(qwen && list.length && page * (json.output?.page_size || 100) < json.output?.total)) break;
  }
  return [...ids].slice(0,200);
}
module.exports = {discover};
