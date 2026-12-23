// Image inference: keyframes for each scene, and edits of an existing picture.
// generateImage(provider, { model, prompt, negative, aspect, refs, source }) → Buffer (PNG/JPEG/WebP)
//   refs:   reference pictures (library.loadForInference) to keep people/objects consistent
//   source: Buffer of the image to edit (prompt is then the edit instruction)
import { provider as providerInfo } from "./catalog.js";
import { key } from "./keys.js";
import { ProviderError, describe, download, mimeOf, poll, request, requestBuffer, toDataUrl } from "./http.js";
import { imageSize } from "../media.js";
import { mockImageInputs } from "./mock.js";
import { packInputs, tagNames, withNote } from "./refs.js";

/** Max input pictures per provider (source + references). */
export const IMAGE_INPUT_MAX = { mock: 14, xai: 5, openai: 10, google: 14, bfl: 8, runway: 3 };

function withNegative(prompt, negative) {
  return negative ? `${prompt}\n\nAvoid: ${negative}` : prompt;
}

async function fromImagesResponse(name, data) {
  const item = data?.data?.[0];
  if (item?.b64_json) return Buffer.from(item.b64_json, "base64");
  if (item?.url) return download(name, item.url);
  throw new ProviderError(name, "vastauksessa ei ollut kuvaa (moderointi?)");
}

async function xaiEdit({ model, prompt, negative, aspect, refs, source }) {
  const pack = packInputs({ source, refs, max: IMAGE_INPUT_MAX.xai, label: (i) => `<IMAGE_${i}>` });
  const body = { model, prompt: withNegative(withNote(prompt, pack.note), negative), n: 1, response_format: "b64_json" };
  if (!source) body.aspect_ratio = aspect;
  if (pack.images.length === 1) body.image = { url: toDataUrl(pack.images[0]) };
  else body.images = pack.images.map((b) => ({ url: toDataUrl(b) }));
  const headers = { Authorization: `Bearer ${key("xai")}` };
  let lastErr;
  for (const base of providerInfo("xai").base) {
    try {
      return await fromImagesResponse("xAI", await request("xAI", `${base}/images/edits`, { method: "POST", headers, json: body, timeout: 300_000 }));
    } catch (err) {
      lastErr = err;
      if (err.status && err.status !== 404) throw err;
    }
  }
  throw lastErr;
}

async function xaiImage({ model, prompt, negative, aspect, refs, source }) {
  if (source || refs?.some((r) => r.images.length)) return xaiEdit({ model, prompt, negative, aspect, refs, source });
  const bases = providerInfo("xai").base;
  const body = { model, prompt: withNegative(prompt, negative), n: 1, aspect_ratio: aspect, response_format: "b64_json" };
  let lastErr;
  for (const base of bases) {
    try {
      const data = await request("xAI", `${base}/images/generations`, {
        method: "POST",
        headers: { Authorization: `Bearer ${key("xai")}` },
        json: body,
      });
      return await fromImagesResponse("xAI", data);
    } catch (err) {
      lastErr = err;
      if (err.status && err.status !== 404) {
        // Older models may reject aspect_ratio/response_format: retry plain once.
        if (err.status === 400 || err.status === 422) {
          const data = await request("xAI", `${base}/images/generations`, {
            method: "POST",
            headers: { Authorization: `Bearer ${key("xai")}` },
            json: { model, prompt: body.prompt },
          });
          return fromImagesResponse("xAI", data);
        }
        throw err;
      }
    }
  }
  throw lastErr;
}

const OPENAI_SIZES = { "16:9": "1536x1024", "9:16": "1024x1536", "1:1": "1024x1024", "4:5": "1024x1536" };

async function openaiImage({ model, prompt, negative, aspect, refs, source }) {
  const pack = packInputs({ source, refs, max: IMAGE_INPUT_MAX.openai });
  if (pack.images.length) {
    // Edits endpoint: multipart with repeated image[] files.
    const form = new FormData();
    form.set("model", model);
    form.set("prompt", withNegative(withNote(prompt, pack.note), negative));
    form.set("size", OPENAI_SIZES[aspect] ?? "1024x1024");
    pack.images.forEach((b, i) => {
      const type = mimeOf(b);
      form.append("image[]", new Blob([b], { type }), `input${i}.${type.split("/")[1]}`);
    });
    const data = await request("OpenAI", "https://api.openai.com/v1/images/edits", {
      method: "POST",
      headers: { Authorization: `Bearer ${key("openai")}` },
      body: form,
      timeout: 300_000,
    });
    return fromImagesResponse("OpenAI", data);
  }
  const data = await request("OpenAI", "https://api.openai.com/v1/images/generations", {
    method: "POST",
    headers: { Authorization: `Bearer ${key("openai")}` },
    json: { model, prompt: withNegative(prompt, negative), n: 1, size: OPENAI_SIZES[aspect] ?? "1024x1024" },
    timeout: 300_000,
  });
  return fromImagesResponse("OpenAI", data);
}

function interactionMedia(data, type) {
  for (const step of data?.steps ?? []) {
    if (step.type !== "model_output") continue;
    for (const c of step.content ?? []) if (c.type === type) return c;
  }
  return null;
}

async function googleImage({ model, prompt, negative, aspect, refs, source }) {
  const pack = packInputs({ source, refs, max: IMAGE_INPUT_MAX.google });
  const data = await request("Google", "https://generativelanguage.googleapis.com/v1beta/interactions", {
    method: "POST",
    headers: { "x-goog-api-key": key("google"), "Api-Revision": "2026-05-20" },
    json: {
      model,
      input: [
        ...pack.images.map((b) => ({ type: "image", data: b.toString("base64"), mime_type: mimeOf(b) })),
        { type: "text", text: withNegative(withNote(prompt, pack.note), negative) },
      ],
      response_format: { type: "image", aspect_ratio: aspect === "4:5" ? "4:5" : aspect },
    },
    timeout: 300_000,
  });
  const img = interactionMedia(data, "image");
  if (img?.data) return Buffer.from(img.data, "base64");
  if (img?.uri) return download("Google", img.uri, { headers: { "x-goog-api-key": key("google") } });
  throw new ProviderError("Google", "vastauksessa ei ollut kuvaa");
}

async function bflImage({ model, prompt, negative, aspect, refs, source }) {
  const { width, height } = imageSize(aspect, 1440);
  const pack = packInputs({ source, refs, max: IMAGE_INPUT_MAX.bfl });
  const json = { prompt: withNegative(withNote(prompt, pack.note), negative), width, height };
  // FLUX.2: input_image, input_image_2 … (base64 accepted per older docs; unverified 2026-12-23).
  pack.images.forEach((b, i) => (json[i === 0 ? "input_image" : `input_image_${i + 1}`] = b.toString("base64")));
  const start = await request("BFL", `https://api.bfl.ai/v1/${model}`, {
    method: "POST",
    headers: { "x-key": key("bfl") },
    json,
  });
  const url = start.polling_url ?? `https://api.bfl.ai/v1/get_result?id=${start.id}`;
  const sample = await poll(
    "BFL",
    async () => {
      const r = await request("BFL", url, { headers: { "x-key": key("bfl") } });
      if (r.status === "Ready") return r.result?.sample;
      if (["Error", "Failed", "Content Moderated", "Request Moderated"].includes(r.status)) {
        throw new ProviderError("BFL", `generointi epäonnistui: ${r.status} ${describe(r)}`);
      }
      return undefined;
    },
    { interval: 1500, timeout: 5 * 60_000 },
  );
  return download("BFL", sample);
}

const RUNWAY_IMAGE_RATIOS = { "16:9": "1920:1080", "9:16": "1080:1920", "1:1": "1024:1024", "4:5": "1080:1440" };

/** Runway text/image → image (gen4_image): reference pictures by @tag in the prompt. */
async function runwayImage({ model, prompt, aspect, refs = [], source }) {
  const headers = { Authorization: `Bearer ${key("runway")}`, "X-Runway-Version": "2024-11-06" };
  const base = "https://api.dev.runwayml.com/v1";
  const referenceImages = [];
  if (source) referenceImages.push({ uri: toDataUrl(source), tag: "source" });
  for (const r of refs) {
    if (r.images[0] && referenceImages.length < IMAGE_INPUT_MAX.runway) referenceImages.push({ uri: toDataUrl(r.images[0]), tag: r.tag });
  }
  let text = tagNames(prompt, refs.filter((r) => referenceImages.some((x) => x.tag === r.tag)));
  if (source) text = `Edit @source: ${text}`;
  const body = { model, promptText: text.slice(0, 1000), ratio: RUNWAY_IMAGE_RATIOS[aspect] ?? "1920:1080" };
  if (referenceImages.length) body.referenceImages = referenceImages;
  const start = await request("Runway", `${base}/text_to_image`, { method: "POST", headers, json: body });
  const url = await poll(
    "Runway",
    async () => {
      const t = await request("Runway", `${base}/tasks/${start.id}`, { headers });
      if (t.status === "SUCCEEDED") return t.output?.[0];
      if (t.status === "FAILED" || t.status === "CANCELLED") throw new ProviderError("Runway", describe(t.failure ?? t.failureCode ?? t.status));
      return undefined;
    },
    { interval: 3000, timeout: 5 * 60_000 },
  );
  if (!url) throw new ProviderError("Runway", "valmis ilman kuvaa");
  return download("Runway", url);
}

async function stabilityImage({ model, prompt, negative, aspect }) {
  const form = new FormData();
  form.set("prompt", prompt);
  if (negative) form.set("negative_prompt", negative);
  form.set("aspect_ratio", aspect);
  form.set("output_format", "png");
  let endpoint = model;
  if (model.startsWith("sd3")) {
    endpoint = "sd3";
    form.set("model", model);
  }
  return requestBuffer("Stability", `https://api.stability.ai/v2beta/stable-image/generate/${endpoint}`, {
    headers: { Authorization: `Bearer ${key("stability")}`, Accept: "image/*" },
    body: form,
  });
}

/** fal.ai queue: submit, poll status, fetch result. Shared with video. */
export async function falRun(model, input, { timeout = 15 * 60_000 } = {}) {
  const headers = { Authorization: `Key ${key("fal")}` };
  const start = await request("fal", `https://queue.fal.run/${model}`, { method: "POST", headers, json: input });
  const statusUrl = start.status_url ?? `https://queue.fal.run/${model}/requests/${start.request_id}/status`;
  const responseUrl = start.response_url ?? `https://queue.fal.run/${model}/requests/${start.request_id}`;
  await poll(
    "fal",
    async () => {
      const s = await request("fal", statusUrl, { headers });
      if (s.status === "COMPLETED") return true;
      if (s.status === "FAILED" || s.error) throw new ProviderError("fal", describe(s));
      return undefined;
    },
    { interval: 3000, timeout },
  );
  return request("fal", responseUrl, { headers });
}

async function falImage({ model, prompt, negative, aspect }) {
  const sizes = { "16:9": "landscape_16_9", "9:16": "portrait_16_9", "1:1": "square_hd", "4:5": "portrait_4_3" };
  const out = await falRun(model, { prompt, negative_prompt: negative || undefined, image_size: sizes[aspect], aspect_ratio: aspect });
  const url = out.images?.[0]?.url ?? out.image?.url;
  if (!url) throw new ProviderError("fal", "vastauksessa ei ollut kuvaa");
  return download("fal", url);
}

/** Replicate predictions: create with Prefer: wait, poll if still running. Shared with video. */
export async function replicateRun(model, input, { timeout = 15 * 60_000 } = {}) {
  const headers = { Authorization: `Bearer ${key("replicate")}`, Prefer: "wait=60" };
  const url = model.includes(":")
    ? "https://api.replicate.com/v1/predictions"
    : `https://api.replicate.com/v1/models/${model}/predictions`;
  const json = model.includes(":") ? { version: model.split(":")[1], input } : { input };
  let pred = await request("Replicate", url, { method: "POST", headers, json, timeout: 120_000 });
  pred = await poll(
    "Replicate",
    async (i) => {
      const p = i === 0 ? pred : await request("Replicate", pred.urls.get, { headers: { Authorization: headers.Authorization } });
      if (p.status === "succeeded") return p;
      if (p.status === "failed" || p.status === "canceled") throw new ProviderError("Replicate", describe(p.error ?? p.status));
      return undefined;
    },
    { interval: 3000, timeout },
  );
  const output = Array.isArray(pred.output) ? pred.output[0] : pred.output;
  if (typeof output !== "string") throw new ProviderError("Replicate", "tuntematon tulosmuoto");
  return output;
}

async function replicateImage({ model, prompt, aspect }) {
  const url = await replicateRun(model, { prompt, aspect_ratio: aspect, output_format: "png" });
  return download("Replicate", url);
}

export async function generateImage(providerId, args) {
  const usesInputs = args.source || args.refs?.some((r) => r.images.length);
  if (usesInputs && !(providerId in IMAGE_INPUT_MAX)) {
    if (args.source) throw new ProviderError(providerId, "tämä API-pinta ei osaa muokata kuvaa täällä");
    // No picture inputs: describe the references in words.
    args = { ...args, prompt: withNote(args.prompt, packInputs({ refs: args.refs, max: 0 }).note), refs: [] };
  }
  switch (providerId) {
    case "mock":
      return mockImageInputs(args);
    case "xai":
      return xaiImage(args);
    case "openai":
      return openaiImage(args);
    case "google":
      return googleImage(args);
    case "bfl":
      return bflImage(args);
    case "runway":
      return runwayImage(args);
    case "stability":
      return stabilityImage(args);
    case "fal":
      return falImage(args);
    case "replicate":
      return replicateImage(args);
    default:
      throw new ProviderError(providerId, "ei kuva-adapteria");
  }
}
