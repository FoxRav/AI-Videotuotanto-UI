// Generation jobs: script, image, video, narration. Jobs run in the background with a small
// concurrency limit; their state lives in project.json so the UI just polls the project.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { env } from "./env.js";
import { estimateCost, provider as providerInfo } from "./providers/catalog.js";
import { generateText } from "./providers/text.js";
import { generateImage } from "./providers/image.js";
import { generateVideo } from "./providers/video.js";
import { generateSpeech } from "./providers/audio.js";
import { SCRIPT_SCHEMA, WRITER_SYSTEM, imagePrompt, narrationText, normaliseScript, videoPrompt, writerPrompt } from "./pipeline.js";
import { has } from "./presets.js";
import * as store from "./store.js";
import { probeDuration, toMp4 } from "./media.js";
import * as library from "./library.js";

const LIMIT = Number(env("MAX_PARALLEL_JOBS", "3"));
let running = 0;
const queue = [];

function pump() {
  while (running < LIMIT && queue.length) {
    const job = queue.shift();
    running++;
    job()
      .catch((err) => console.error("[job]", err.message))
      .finally(() => {
        running--;
        pump();
      });
  }
}

function enqueue(fn) {
  queue.push(fn);
  pump();
}

export const jobStats = () => ({ running, queued: queue.length, limit: LIMIT });

function errText(err) {
  return String(err?.message ?? err).slice(0, 500);
}

function slot(p, sceneId) {
  p.assets[sceneId] ??= { images: [], videos: [], audio: [], selected: {} };
  return p.assets[sceneId];
}

function sceneOf(p, sceneId) {
  const s = p.script?.scenes?.find((x) => x.id === sceneId);
  if (!s) throw Object.assign(new Error("kohtausta ei löydy"), { status: 404 });
  return s;
}

// --- script ------------------------------------------------------------------------------

export async function startScript(projectId) {
  const p = await store.update(projectId, (p) => {
    if (!p.story.trim()) throw Object.assign(new Error("Kirjoita ensin tarina."), { status: 400 });
    p.scriptStatus = { state: "queued", startedAt: new Date().toISOString() };
  });
  const { provider, model, effort } = p.providers.text;
  enqueue(async () => {
    await store.update(projectId, (x) => void (x.scriptStatus.state = "running"));
    try {
      const out = await generateText(provider, {
        model,
        effort,
        system: WRITER_SYSTEM,
        prompt: writerPrompt(p),
        schema: SCRIPT_SCHEMA,
      });
      await store.update(projectId, (x) => {
        x.script = normaliseScript(out.json, x);
        x.assets = {};
        x.scriptStatus = { state: "done", provider, model: out.usage?.model ?? model, usage: out.usage, finishedAt: new Date().toISOString() };
      });
    } catch (err) {
      await store.update(projectId, (x) => void (x.scriptStatus = { state: "error", error: errText(err), provider, model }));
    }
  });
  return p;
}

// --- media -------------------------------------------------------------------------------

const fail = (status, message) => Object.assign(new Error(message), { status });

/** The references that apply to a scene, with their pictures loaded for inference. */
async function refsFor(scene) {
  const active = library.sceneRefs(scene);
  return { names: active.map((a) => a.ref.name), refs: await library.loadForInference(active.map((a) => a.ref)) };
}

const imageExt = (buf) => (buf[0] === 0xff ? "jpg" : buf.slice(8, 12).toString("ascii") === "WEBP" ? "webp" : "png");

async function runAsset(projectId, sceneId, listName, item, work) {
  await store.update(projectId, (p) => void slot(p, sceneId)[listName].push(item));
  enqueue(async () => {
    const patch = (fields) =>
      store.update(projectId, (p) => {
        const it = slot(p, sceneId)[listName].find((x) => x.id === item.id);
        if (it) Object.assign(it, fields);
        const sel = slot(p, sceneId).selected;
        const key = { images: "image", videos: "video", audio: "audio" }[listName];
        if (fields.status === "done" && !sel[key]) sel[key] = item.id;
      });
    await patch({ status: "running", startedAt: new Date().toISOString() });
    try {
      const fields = await work((seconds) => patch({ progress: seconds }).catch(() => {}));
      await patch({ status: "done", finishedAt: new Date().toISOString(), ...fields });
    } catch (err) {
      await patch({ status: "error", error: errText(err) });
    }
  });
  return item;
}

/**
 * Image job. op "generate": new keyframe from the prompt; op "edit": changes an existing image
 * of the scene (sourceId, default the selected one) according to `prompt`. Both attach the
 * scene's reference pictures.
 */
export async function startImage(projectId, sceneId, { provider, model, prompt, op = "generate", sourceId }) {
  const p = await store.read(projectId);
  const scene = sceneOf(p, sceneId);
  const a = slot(p, sceneId);
  let source = null;
  if (op === "edit") {
    source = a.images.find((x) => x.id === (sourceId || a.selected.image) && x.status === "done") ?? null;
    if (!source) throw fail(400, "Valitse ensin muokattava kuva.");
    if (!prompt?.trim()) throw fail(400, "Kirjoita muutosohje.");
  }
  const finalPrompt = prompt?.trim() || imagePrompt(p, scene);
  const { names, refs } = await refsFor(scene);
  const item = {
    id: store.newId("i"),
    provider,
    model,
    op,
    sourceId: source?.id ?? null,
    refs: names,
    status: "queued",
    prompt: finalPrompt,
    cost: estimateCost(provider, "image", model),
    createdAt: new Date().toISOString(),
  };
  return runAsset(projectId, sceneId, "images", item, async () => {
    const sourceBuf = source ? await fs.readFile(store.projectFile(projectId, source.file)) : null;
    const buf = await generateImage(provider, { model, prompt: finalPrompt, negative: op === "edit" ? "" : p.presets.negative, aspect: p.presets.format, refs, source: sourceBuf });
    return { file: await store.saveMedia(projectId, `${sceneId}-${item.id}.${imageExt(buf)}`, buf) };
  });
}

/** Resolves a video source: a clip of this scene ({assetId}) or a library video ({refId}). */
function videoSource(p, sceneId, { assetId, refId }) {
  const a = slot(p, sceneId);
  if (refId) {
    const ref = library.get(refId);
    const v = library.videoOf(ref);
    if (!v) throw fail(400, `Viitteessä ${ref.name} ei ole videota.`);
    return { file: v.path, label: ref.name, duration: v.duration, kind: "ref", id: refId };
  }
  const clip = a.videos.find((x) => x.id === (assetId || a.selected.video) && x.status === "done");
  if (!clip) throw fail(400, "Valitse muokattava video (kohtauksen klippi tai viitevideo).");
  return { file: store.projectFile(p.id, clip.file), label: "kohtauksen klippi", duration: clip.duration, kind: "asset", id: clip.id };
}

/** Cuts [start, start+length] of a source (capped to the provider's limit) into an MP4 buffer. */
async function cutSource(file, { start = 0, length = null, maxSeconds = null }) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vt-cut-"));
  try {
    const out = path.join(dir, "cut.mp4");
    await toMp4(file, out, { start: Math.max(0, Number(start) || 0), length: Number(length) || null, maxSeconds });
    return { buffer: await fs.readFile(out), duration: await probeDuration(out) };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/**
 * Video job.
 *   op "generate": text/keyframe → clip, with the scene's reference pictures
 *   op "edit":     source clip (scene clip or library video) changed by `prompt` (video → video)
 *   op "extend":   source clip continued by `addSeconds`
 */
export async function startVideo(projectId, sceneId, body) {
  const { provider, model, prompt, imageId, op = "generate" } = body;
  if (op === "edit" || op === "extend") return startVideoEdit(projectId, sceneId, body);
  const p = await store.read(projectId);
  const scene = sceneOf(p, sceneId);
  const a = slot(p, sceneId);
  const fromImageId = p.presets.mode === "text2video" ? null : imageId || a.selected.image;
  const image = fromImageId ? a.images.find((x) => x.id === fromImageId && x.status === "done") : null;
  if (p.presets.mode === "image2video" && !image && provider !== "mock") {
    throw fail(400, "Tee ensin kohtauksen avainkuva (tuotantotapa: kuva → video).");
  }
  const finalPrompt = prompt?.trim() || videoPrompt(p, scene, { fromImage: Boolean(image) });
  const seconds = scene.seconds;
  const { names, refs } = await refsFor(scene);
  const item = {
    id: store.newId("v"),
    provider,
    model,
    op,
    status: "queued",
    prompt: finalPrompt,
    fromImage: image?.id ?? null,
    refs: names,
    seconds,
    cost: estimateCost(provider, "video", model, { seconds }),
    createdAt: new Date().toISOString(),
  };
  return runAsset(projectId, sceneId, "videos", item, async (onProgress) => {
    const imageBuf = image ? await fs.readFile(store.projectFile(projectId, image.file)) : null;
    const buf = await generateVideo(provider, {
      op,
      model,
      prompt: finalPrompt,
      image: imageBuf,
      refs,
      seconds,
      aspect: p.presets.format,
      audio: has(p.presets, "sound", "nativeAudio"),
      onProgress,
    });
    const file = await store.saveMedia(projectId, `${sceneId}-${item.id}.mp4`, buf);
    return { file, duration: await probeDuration(store.projectFile(projectId, file)) };
  });
}

async function startVideoEdit(projectId, sceneId, { provider, model, prompt, op, assetId, refId, start = 0, length = null, addSeconds = 5 }) {
  const p = await store.read(projectId);
  const scene = sceneOf(p, sceneId);
  if (!prompt?.trim()) throw fail(400, op === "edit" ? "Kirjoita muutosohje, esim. \"auto on punainen Ferrari 458, kaikki muu ennallaan\"." : "Kerro mitä jatkossa tapahtuu.");
  const caps = providerInfo(provider).kinds.video?.[op];
  if (!caps) throw fail(400, `${providerInfo(provider).name} ei tue tätä toimintoa (${op === "edit" ? "videon muokkaus" : "videon jatkaminen"}).`);
  const src = videoSource(p, sceneId, { assetId, refId });
  const limit = op === "edit" ? caps.maxSeconds : caps.maxInput;
  const { names, refs } = op === "edit" ? await refsFor(scene) : { names: [], refs: [] };
  const add = Math.max(1, Math.min(caps.maxAdd ?? 10, Math.round(Number(addSeconds) || 5)));
  const item = {
    id: store.newId("v"),
    provider,
    model,
    op,
    source: { kind: src.kind, id: src.id, label: src.label, start: Number(start) || 0, length: Number(length) || null },
    refs: names,
    status: "queued",
    prompt: prompt.trim(),
    seconds: op === "extend" ? add : null,
    cost: estimateCost(provider, "video", model, { seconds: op === "extend" ? add : Math.min(limit ?? 10, Number(length) || src.duration || 5) }),
    createdAt: new Date().toISOString(),
  };
  return runAsset(projectId, sceneId, "videos", item, async (onProgress) => {
    const cut = await cutSource(src.file, { start, length, maxSeconds: limit });
    const buf = await generateVideo(provider, { op, model, prompt: item.prompt, video: cut.buffer, refs, seconds: add, aspect: p.presets.format, onProgress });
    const file = await store.saveMedia(projectId, `${sceneId}-${item.id}.mp4`, buf);
    return { file, duration: await probeDuration(store.projectFile(projectId, file)), note: cut.duration && limit && cut.duration >= limit - 0.05 ? `lähde rajattu ${limit} sekuntiin` : undefined };
  });
}

// --- imports: library media or an uploaded file straight into a scene -----------------------

/** Adds a ready file to a scene as a done variant and selects it. */
export async function importIntoScene(projectId, sceneId, { kind, buffer, ext, duration, label, fitSeconds = false }) {
  const id = store.newId(kind === "video" ? "v" : "i");
  const file = await store.saveMedia(projectId, `${sceneId}-${id}.${ext}`, buffer);
  const list = kind === "video" ? "videos" : "images";
  const now = new Date().toISOString();
  return store.update(projectId, (p) => {
    const scene = sceneOf(p, sceneId);
    const a = slot(p, sceneId);
    a[list].push({ id, provider: "import", model: label, op: "import", status: "done", file, duration: duration ?? null, createdAt: now, finishedAt: now });
    a.selected[kind] = id;
    if (fitSeconds && duration) scene.seconds = Math.max(1, Math.min(60, Math.round(duration)));
  });
}

export async function importRef(projectId, sceneId, refId, { fitSeconds = true } = {}) {
  const ref = library.get(refId);
  const m = ref.media.find((x) => x.type === "video") ?? ref.media.find((x) => x.type === "image");
  if (!m) throw fail(400, `Viitteessä ${ref.name} ei ole tiedostoa.`);
  const buffer = await fs.readFile(library.mediaPath(m.file));
  return importIntoScene(projectId, sceneId, { kind: m.type, buffer, ext: m.file.split(".").pop(), duration: m.duration, label: ref.name, fitSeconds });
}

/** A new scene at the end built from a library item (creates a bare script if needed). */
export async function sceneFromRef(projectId, refId) {
  const ref = library.get(refId);
  const sceneId = store.newId("s");
  await store.update(projectId, (p) => {
    p.script ??= { title: p.name, logline: "", styleBible: "", characters: [], scenes: [] };
    p.scriptStatus ??= { state: "done", provider: "manual" };
    p.script.scenes.push({
      id: sceneId,
      title: ref.name,
      visual: ref.description ? `${ref.name}: ${ref.description}` : ref.name,
      motion: "",
      camera: "",
      narration: "",
      caption: "",
      dialogue: [],
      seconds: 5,
      refIds: [ref.id],
    });
  });
  await importRef(projectId, sceneId, refId);
  return sceneId;
}

export async function startAudio(projectId, sceneId, { provider, model, voice, text }) {
  const p = await store.read(projectId);
  const scene = sceneOf(p, sceneId);
  const finalText = text?.trim() || narrationText(scene);
  if (!finalText) throw Object.assign(new Error("Kohtauksella ei ole kertojatekstiä."), { status: 400 });
  const item = { id: store.newId("a"), provider, model, voice, status: "queued", text: finalText, createdAt: new Date().toISOString() };
  return runAsset(projectId, sceneId, "audio", item, async () => {
    const { buffer, ext } = await generateSpeech(provider, { model, voice, text: finalText });
    const file = await store.saveMedia(projectId, `${sceneId}-${item.id}.${ext}`, buffer);
    return { file, duration: await probeDuration(store.projectFile(projectId, file)) };
  });
}

/** Queues the missing pieces for every scene: images, then videos, then narration. */
export async function startAll(projectId, { kinds = ["image", "video", "audio"] } = {}) {
  const p = await store.read(projectId);
  if (!p.script) throw Object.assign(new Error("Tee ensin käsikirjoitus."), { status: 400 });
  const started = [];
  const pr = p.providers;
  for (const scene of p.script.scenes) {
    const a = p.assets[scene.id] ?? { images: [], videos: [], audio: [], selected: {} };
    const hasDone = (list) => list.some((x) => x.status !== "error");
    if (kinds.includes("image") && p.presets.mode !== "text2video" && !hasDone(a.images)) {
      for (const c of pr.image) started.push(await startImage(projectId, scene.id, c));
    }
    if (kinds.includes("audio") && has(p.presets, "sound", "narration") && narrationText(scene) && !hasDone(a.audio)) {
      started.push(await startAudio(projectId, scene.id, pr.audio));
    }
  }
  if (kinds.includes("video") && p.presets.mode !== "stills") {
    // Video waits for the keyframes in image→video mode: started by startVideosWhenReady.
    started.push(...(await startVideosWhenReady(projectId)));
  }
  return started;
}

/** Starts the video for scenes whose selected keyframe is done (or any scene in text→video). */
export async function startVideosWhenReady(projectId, { waitMs = 10 * 60_000 } = {}) {
  const deadline = Date.now() + waitMs;
  const started = [];
  const pending = new Set();
  const p0 = await store.read(projectId);
  for (const s of p0.script.scenes) {
    const a = p0.assets[s.id];
    if (!(a?.videos ?? []).some((x) => x.status !== "error")) pending.add(s.id);
  }
  const tick = async () => {
    const p = await store.read(projectId);
    for (const sceneId of [...pending]) {
      const a = p.assets[sceneId] ?? { images: [], selected: {} };
      const img = a.images.find((x) => x.id === a.selected.image && x.status === "done") ?? a.images.find((x) => x.status === "done");
      const imgFailed = a.images.length > 0 && a.images.every((x) => x.status === "error");
      if (p.presets.mode === "text2video" || img) {
        pending.delete(sceneId);
        for (const c of p.providers.video) {
          started.push(await startVideo(projectId, sceneId, { ...c, imageId: img?.id }).catch((err) => ({ error: err.message })));
        }
      } else if (imgFailed || a.images.length === 0) {
        pending.delete(sceneId);
      }
    }
    if (pending.size && Date.now() < deadline) setTimeout(() => tick().catch((e) => console.error("[video-wait]", e.message)), 3000);
  };
  await tick();
  return started;
}
