// Video inference: one clip per scene, from text or from the scene's keyframe image, plus
// edits of an existing clip (video → video) and extensions.
// generateVideo(provider, { op, model, prompt, image, refs, video, seconds, aspect, audio, resolution, onProgress }) → Buffer (mp4)
//   resolution: one the catalog lists for the model (resolutionsOf); adapters without a choice use 720p
//   op "generate": text/image → video; refs = reference pictures for consistency
//   op "edit":     `video` (mp4 Buffer) changed according to `prompt`
//   op "extend":   `video` continued by `seconds`
import { provider as providerInfo } from "./catalog.js";
import { key } from "./keys.js";
import { ProviderError, describe, download, mimeOf, poll, request, toDataUrl } from "./http.js";
import { mockVideo, mockVideoEdit, mockVideoExtend } from "./mock.js";
import { falRun, replicateRun } from "./image.js";
import { packInputs, withNote } from "./refs.js";

/** Max reference pictures for text/image → video. */
export const VIDEO_REF_MAX = { mock: 14, xai: 14, google: 6 };

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, Math.round(n)));

/** Starts an xAI video job at `path` and waits for the result. */
async function xaiJob(path, body, onProgress) {
  const headers = { Authorization: `Bearer ${key("xai")}` };
  let start;
  let base;
  let lastErr;
  for (base of providerInfo("xai").base) {
    try {
      start = await request("xAI", `${base}${path}`, { method: "POST", headers, json: body, timeout: 300_000 });
      break;
    } catch (err) {
      lastErr = err;
      if (err.status && err.status !== 404) throw err;
    }
  }
  if (!start?.request_id) throw lastErr ?? new ProviderError("xAI", "ei request_id:tä");
  const url = await poll(
    "xAI",
    async () => {
      const r = await request("xAI", `${base}/videos/${start.request_id}`, { headers });
      if (r.status === "done") {
        if (!r.video?.url) throw new ProviderError("xAI", "valmis ilman videota (moderointi)");
        return r.video.url;
      }
      if (r.status === "failed" || r.status === "expired") throw new ProviderError("xAI", describe(r.error ?? r.status));
      return undefined;
    },
    { interval: 5000, onTick: onProgress },
  );
  return download("xAI", url);
}

async function xaiVideo({ model, prompt, image, refs = [], seconds, aspect, audio, resolution, onProgress }) {
  const body = {
    model,
    prompt,
    // Whole seconds only; never shorter than the scene (the export trims the rest).
    duration: clamp(Math.ceil(Number(seconds) - 0.001), 1, 15),
    aspect_ratio: aspect,
    // A draft may ask for less (480p on grok-imagine-video-1.5); the catalog lists what a model takes.
    resolution: resolution || "720p",
    generate_audio: Boolean(audio),
  };
  if (image) body.image = { url: toDataUrl(image) };
  // Reference images: 14 on grok-imagine-video-1.5, 7 on grok-imagine-video, which cannot
  // combine them with a start image (the keyframe already carries the references then).
  const v15 = model.includes("1.5");
  if (refs.some((r) => r.images.length) && (v15 || !image)) {
    const pack = packInputs({ refs, max: v15 ? 14 : 7, label: (i) => `reference image ${i + 1}` });
    body.reference_images = pack.images.map((b) => ({ url: toDataUrl(b) }));
    body.prompt = withNote(prompt, pack.note);
  } else if (refs.length && !image) {
    body.prompt = withNote(prompt, packInputs({ refs, max: 0 }).note);
  }
  return xaiJob("/videos/generations", body, onProgress);
}

async function xaiEdit({ model, prompt, video, onProgress }) {
  // Source ≤ 8.7 s; the result keeps the source's length, aspect and resolution (≤ 720p).
  return xaiJob("/videos/edits", { model, prompt, video: { url: toDataUrl(video) } }, onProgress);
}

async function xaiExtend({ model, prompt, video, seconds, onProgress }) {
  return xaiJob("/videos/extensions", { model, prompt, duration: clamp(seconds, 2, 10), video: { url: toDataUrl(video) } }, onProgress);
}

function interactionMedia(data, type) {
  for (const step of data?.steps ?? []) {
    if (step.type !== "model_output") continue;
    for (const c of step.content ?? []) if (c.type === type) return c;
  }
  return null;
}

const imagePart = (b) => ({ type: "image", data: b.toString("base64"), mime_type: mimeOf(b) });

async function googleVideo({ op = "generate", model, prompt, image, refs = [], video, seconds, aspect }) {
  // Up to 6 reference pictures (3 per character, 2 characters), described in words.
  const pack = packInputs({ source: image, refs, max: VIDEO_REF_MAX.google, sourceIs: "the first frame to animate" });
  const parts = [];
  if (op === "edit") parts.push({ type: "video", data: video.toString("base64"), mime_type: "video/mp4" });
  parts.push(...pack.images.map(imagePart), { type: "text", text: withNote(prompt, pack.note) });
  const response_format =
    op === "edit"
      ? { type: "video" }
      : {
          type: "video",
          aspect_ratio: aspect === "9:16" || aspect === "4:5" ? "9:16" : "16:9",
          resolution: "720p",
          duration: `${clamp(seconds, 3, image ? 10 : 15)}s`,
        };
  const data = await request("Google", "https://generativelanguage.googleapis.com/v1beta/interactions", {
    method: "POST",
    headers: { "x-goog-api-key": key("google") },
    json: { model, input: parts.length === 1 ? prompt : parts, response_format },
    timeout: 20 * 60_000,
  });
  const out = interactionMedia(data, "video");
  if (out?.data) return Buffer.from(out.data, "base64");
  if (out?.uri) return download("Google", out.uri, { headers: { "x-goog-api-key": key("google") } });
  throw new ProviderError("Google", `vastauksessa ei ollut videota (${data?.status ?? "?"})`);
}

const RUNWAY_RATIOS = {
  "16:9": "1280:720",
  "9:16": "720:1280",
  "1:1": "960:960",
  "4:5": "832:1104",
};

async function runwayVideo({ model, prompt, image, seconds, aspect, onProgress }) {
  const headers = { Authorization: `Bearer ${key("runway")}`, "X-Runway-Version": "2024-11-06" };
  const base = "https://api.dev.runwayml.com/v1";
  let ratio = RUNWAY_RATIOS[aspect] ?? "1280:720";
  if (!image && !["16:9", "9:16"].includes(aspect)) ratio = "1280:720"; // text_to_video takes landscape/portrait only
  const body = { model, promptText: prompt.slice(0, 1000), ratio, duration: clamp(seconds, 2, 10) };
  if (image) body.promptImage = toDataUrl(image);
  const start = await request("Runway", `${base}/${image ? "image_to_video" : "text_to_video"}`, { method: "POST", headers, json: body });
  const url = await poll(
    "Runway",
    async () => {
      const t = await request("Runway", `${base}/tasks/${start.id}`, { headers });
      if (t.status === "SUCCEEDED") return t.output?.[0];
      if (t.status === "FAILED" || t.status === "CANCELLED") throw new ProviderError("Runway", describe(t.failure ?? t.failureCode ?? t.status));
      return undefined;
    },
    { interval: 6000, onTick: onProgress },
  );
  if (!url) throw new ProviderError("Runway", "valmis ilman videota");
  return download("Runway", url);
}

const ARK_BASE = "https://ark.ap-southeast.bytepluses.com/api/v3";
const ARK_RATIOS = new Set(["16:9", "4:3", "1:1", "3:4", "9:16", "21:9"]);

/** The request body for a Seedance 2.0 task (exported for tests). */
export function byteplusBody({ model, prompt, image, seconds, aspect, audio }) {
  const content = [{ type: "text", text: prompt }];
  if (image) content.push({ type: "image_url", image_url: { url: toDataUrl(image) }, role: "first_frame" });
  return {
    model,
    content,
    resolution: "720p",
    // Seedance 2.0 takes a set ratio for first-frame tasks too; anything else follows the image.
    ratio: ARK_RATIOS.has(aspect) ? aspect : "adaptive",
    // Whole seconds 4–15; never shorter than the scene (the export trims the rest).
    duration: clamp(Math.ceil(Number(seconds) - 0.001), 4, 15),
    generate_audio: Boolean(audio),
    watermark: false,
  };
}

/** A ModelArk error, with a plain-language hint when a real face was the reason. */
function arkError(err) {
  const code = String(err?.code ?? "");
  const hint = /InputImageSensitiveContent/.test(code)
    ? " (Seedance ei hyväksy oikean ihmisen kasvoja kuvasta ilman henkilövarmennettua muotokuva-assetia.)"
    : "";
  return `${code ? `${code}: ` : ""}${describe(err)}${hint}`;
}

/** BytePlus ModelArk (Seedance 2.0): create a task, poll it, download the mp4 (URL valid 24 h). */
async function byteplusVideo(args) {
  const headers = { Authorization: `Bearer ${key("byteplus")}` };
  let start;
  try {
    start = await request("ModelArk", `${ARK_BASE}/contents/generations/tasks`, { method: "POST", headers, json: byteplusBody(args), timeout: 300_000 });
  } catch (err) {
    if (err.body?.error) throw new ProviderError("ModelArk", `HTTP ${err.status} ${arkError(err.body.error)}`, { status: err.status, body: err.body });
    throw err;
  }
  if (!start?.id) throw new ProviderError("ModelArk", "ei tehtävän tunnusta");
  const url = await poll(
    "ModelArk",
    async () => {
      const t = await request("ModelArk", `${ARK_BASE}/contents/generations/tasks/${encodeURIComponent(start.id)}`, { headers });
      if (t.status === "succeeded") {
        if (!t.content?.video_url) throw new ProviderError("ModelArk", "valmis ilman videota");
        return t.content.video_url;
      }
      if (["failed", "cancelled", "expired"].includes(t.status)) throw new ProviderError("ModelArk", t.error ? arkError(t.error) : t.status);
      return undefined;
    },
    { interval: 6000, onTick: args.onProgress },
  );
  return download("ModelArk", url);
}

async function runwayTask(path, body, onProgress) {
  const headers = { Authorization: `Bearer ${key("runway")}`, "X-Runway-Version": "2024-11-06" };
  const base = "https://api.dev.runwayml.com/v1";
  const start = await request("Runway", `${base}${path}`, { method: "POST", headers, json: body, timeout: 300_000 });
  const url = await poll(
    "Runway",
    async () => {
      const t = await request("Runway", `${base}/tasks/${start.id}`, { headers });
      if (t.status === "SUCCEEDED") return t.output?.[0];
      if (t.status === "FAILED" || t.status === "CANCELLED") throw new ProviderError("Runway", describe(t.failure ?? t.failureCode ?? t.status));
      return undefined;
    },
    { interval: 6000, onTick: onProgress },
  );
  if (!url) throw new ProviderError("Runway", "valmis ilman videota");
  return download("Runway", url);
}

/** Runway video → video. aleph2 edits by prompt; gemini_omni_flash* also takes reference pictures. */
async function runwayEdit({ model, prompt, video, refs = [], onProgress }) {
  const body = { model, videoUri: toDataUrl(video), promptText: prompt.slice(0, 1000) };
  if (model.startsWith("gemini_omni_flash")) {
    const pack = packInputs({ refs, max: 5 });
    if (pack.images.length) body.references = pack.images.map((b) => ({ uri: toDataUrl(b) }));
    body.promptText = withNote(prompt, pack.note).slice(0, 1000);
  }
  return runwayTask("/video_to_video", body, onProgress);
}

async function lumaVideo({ model, prompt, seconds, aspect, onProgress }) {
  const headers = { Authorization: `Bearer ${key("luma")}` };
  const base = "https://api.lumalabs.ai/dream-machine/v1/generations";
  const start = await request("Luma", base, {
    method: "POST",
    headers,
    json: { model, prompt, aspect_ratio: aspect, duration: seconds > 6 ? "9s" : "5s", resolution: "720p" },
  });
  const url = await poll(
    "Luma",
    async () => {
      const g = await request("Luma", `${base}/${start.id}`, { headers });
      if (g.state === "completed") return g.assets?.video;
      if (g.state === "failed") throw new ProviderError("Luma", g.failure_reason ?? "epäonnistui");
      return undefined;
    },
    { interval: 5000, onTick: onProgress },
  );
  return download("Luma", url);
}

async function falVideo({ model, prompt, image, seconds, aspect }) {
  const input = { prompt, duration: String(clamp(seconds, 2, 10)), aspect_ratio: aspect };
  if (image) input.image_url = toDataUrl(image);
  const out = await falRun(model, input, { timeout: 20 * 60_000 });
  const url = out.video?.url ?? out.videos?.[0]?.url;
  if (!url) throw new ProviderError("fal", "vastauksessa ei ollut videota");
  return download("fal", url);
}

const GROK_RATIOS = new Set(["16:9", "4:3", "1:1", "9:16", "3:4", "3:2", "2:3"]);

/**
 * Replicate input for a video model (exported for tests). `imageUrl` is the keyframe as a
 * data URI or an uploaded file URL. Seconds are whole and never shorter than the scene.
 */
export function replicateVideoInput({ model, prompt, imageUrl, seconds, aspect, audio }) {
  const whole = Math.ceil(Number(seconds) - 0.001);
  if (model.startsWith("xai/grok-imagine-video")) {
    // Grok Imagine on Replicate always adds its own audio; the export ignores it unless native audio is on.
    const input = { prompt, duration: clamp(whole, 1, 15), resolution: "720p", aspect_ratio: GROK_RATIOS.has(aspect) ? aspect : "auto" };
    if (imageUrl) input.image = imageUrl;
    return input;
  }
  if (model.startsWith("bytedance/seedance-2")) {
    const input = {
      prompt: prompt.slice(0, 4000),
      duration: clamp(whole, 4, 15),
      resolution: "720p",
      aspect_ratio: ARK_RATIOS.has(aspect) ? aspect : "adaptive",
      generate_audio: Boolean(audio),
    };
    if (imageUrl) input.image = imageUrl;
    return input;
  }
  const input = { prompt, aspect_ratio: aspect, duration: clamp(seconds, 2, 10) };
  if (imageUrl) input[model.startsWith("minimax/") ? "first_frame_image" : "image"] = imageUrl;
  return input;
}

/** Replicate takes data URIs under ~1 MB; bigger keyframes go through its file upload. */
async function replicateImageUrl(image) {
  if (image.length <= 700_000) return toDataUrl(image);
  const form = new FormData();
  const type = mimeOf(image);
  form.append("content", new Blob([image], { type }), `keyframe.${type.split("/")[1] ?? "bin"}`);
  const file = await request("Replicate", "https://api.replicate.com/v1/files", {
    method: "POST",
    headers: { Authorization: `Bearer ${key("replicate")}` },
    body: form,
    timeout: 120_000,
  });
  if (!file?.urls?.get) throw new ProviderError("Replicate", "kuvan lataus ei palauttanut osoitetta");
  return file.urls.get;
}

async function replicateVideo({ model, prompt, image, seconds, aspect, audio }) {
  const imageUrl = image ? await replicateImageUrl(image) : null;
  const url = await replicateRun(model, replicateVideoInput({ model, prompt, imageUrl, seconds, aspect, audio }), { timeout: 20 * 60_000 });
  return download("Replicate", url);
}

export async function generateVideo(providerId, args) {
  const op = args.op ?? "generate";
  if (op === "edit") {
    if (providerId === "mock") return mockVideoEdit(args);
    if (providerId === "xai") return xaiEdit(args);
    if (providerId === "google") return googleVideo(args);
    if (providerId === "runway") return runwayEdit(args);
    throw new ProviderError(providerId, "tämä API-pinta ei osaa muokata videota täällä");
  }
  if (op === "extend") {
    if (providerId === "mock") return mockVideoExtend(args);
    if (providerId === "xai") return xaiExtend(args);
    throw new ProviderError(providerId, "tämä API-pinta ei osaa jatkaa videota täällä");
  }
  if (args.refs?.length && !(providerId in VIDEO_REF_MAX)) {
    // No reference inputs: describe the references in words (the keyframe carries the look).
    if (!args.image) args = { ...args, prompt: withNote(args.prompt, packInputs({ refs: args.refs, max: 0 }).note) };
  }
  switch (providerId) {
    case "mock":
      return mockVideo(args);
    case "xai":
      return xaiVideo(args);
    case "google":
      return googleVideo(args);
    case "runway":
      return runwayVideo(args);
    case "byteplus":
      return byteplusVideo(args);
    case "luma":
      return lumaVideo(args);
    case "fal":
      return falVideo(args);
    case "replicate":
      return replicateVideo(args);
    default:
      throw new ProviderError(providerId, "ei video-adapteria");
  }
}
