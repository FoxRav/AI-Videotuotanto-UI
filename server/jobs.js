// Generation jobs: script, image, video, narration. Jobs run in the background with a small
// concurrency limit; their state lives in project.json so the UI just polls the project.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { env } from "./env.js";
import { estimateCost, provider as providerInfo, resolutionsOf } from "./providers/catalog.js";
import { PROFILES, checkBudget } from "./costs.js";
import { generateText } from "./providers/text.js";
import { generateImage } from "./providers/image.js";
import { generateVideo } from "./providers/video.js";
import { generateSpeech } from "./providers/audio.js";
import { SCRIPT_SCHEMA, WRITER_SYSTEM, fittedSeconds, imagePrompt, narrationText, normaliseScript, videoPrompt, writerPrompt } from "./pipeline.js";
import { has } from "./presets.js";
import * as store from "./store.js";
import { probeDuration, toMp4 } from "./media.js";
import * as library from "./library.js";
import * as soundtrack from "./soundtrack.js";
import { voicePlan } from "./aivoices.js";
import { generateEffect, generateMusic } from "./providers/music.js";
import { LIPSYNC_MODEL, LIPSYNC_PRICE_PER_SECOND, lipsyncClip, ownLines, parseFocus, speechWindow } from "./lipsync.js";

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
        // A lip-synced clip replaces its source in the film as soon as it is ready.
        if (fields.status === "done" && (!sel[key] || item.op === "lipsync")) sel[key] = item.id;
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
export async function startImage(projectId, sceneId, { provider, model, prompt, op = "generate", sourceId, profile, confirmBudget = false }) {
  const p = await store.read(projectId);
  const scene = sceneOf(p, sceneId);
  const a = slot(p, sceneId);
  let source = null;
  if (op === "edit") {
    source = a.images.find((x) => x.id === (sourceId || a.selected.image) && x.status === "done") ?? null;
    if (!source) throw fail(400, "Valitse ensin muokattava kuva.");
    if (!prompt?.trim()) throw fail(400, "Kirjoita muutosohje.");
  }
  // Order: prompt sent with this request → the scene's saved prompt → automatic.
  const finalPrompt = prompt?.trim() || (op === "generate" && scene.prompts?.image?.trim()) || imagePrompt(p, scene);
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
    negative: op === "edit" ? "" : p.presets.negative ?? "",
    ...profileOf(profile),
    params: { aspect: p.presets.format },
    cost: estimateCost(provider, "image", model),
    createdAt: new Date().toISOString(),
  };
  if (paid(provider)) checkBudget(p, item.cost, { confirmBudget });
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
  const { provider, model, prompt, imageId, op = "generate", confirmBudget = false } = body;
  if (op === "edit" || op === "extend") return startVideoEdit(projectId, sceneId, body);
  if (op === "final") return startFinal(projectId, sceneId, body);
  const p = await store.read(projectId);
  const scene = sceneOf(p, sceneId);
  const a = slot(p, sceneId);
  const fromImageId = p.presets.mode === "text2video" ? null : imageId || a.selected.image;
  const image = fromImageId ? a.images.find((x) => x.id === fromImageId && x.status === "done") : null;
  if (p.presets.mode === "image2video" && !image && provider !== "mock") {
    throw fail(400, "Tee ensin kohtauksen avainkuva (tuotantotapa: kuva → video).");
  }
  const finalPrompt = prompt?.trim() || scene.prompts?.video?.trim() || videoPrompt(p, scene, { fromImage: Boolean(image) });
  const { names, refs } = await refsFor(scene);
  return runVideo(p, scene, { provider, model, prompt: finalPrompt, image, names, refs, ...pickResolution(provider, model, body), confirmBudget });
}

/** A profile tag for a take: "draft" (cheap preview), "final", or none. */
function profileOf(profile) {
  if (profile === undefined || profile === null || profile === "") return {};
  if (!PROFILES.includes(profile)) throw fail(400, "tuntematon profiili (draft tai final)");
  return { profile };
}

/**
 * The resolution and profile of a new clip. A draft defaults to the model's cheapest resolution,
 * anything else to its best; an explicit resolution must be one the catalog lists for the model.
 */
function pickResolution(provider, model, { resolution, profile } = {}) {
  const options = resolutionsOf(provider, model);
  if (resolution && !options.some((o) => o.resolution === resolution)) {
    throw fail(400, `Malli ${model} ei tarjoa tarkkuutta ${resolution} (vaihtoehdot: ${options.map((o) => o.resolution).join(", ")}).`);
  }
  const chosen = resolution || (profile === "draft" ? options[0] : options.at(-1)).resolution;
  return { resolution: chosen, ...profileOf(profile) };
}

/** Starts one generated clip: the shared part of a new clip and a final made from a draft. */
async function runVideo(p, scene, { provider, model, prompt, image, names, refs, resolution, profile, parentId = null, confirmBudget = false }) {
  const seconds = scene.seconds;
  const item = {
    id: store.newId("v"),
    provider,
    model,
    op: "generate",
    ...(profile ? { profile } : {}),
    ...(parentId ? { parentId } : {}),
    status: "queued",
    prompt,
    fromImage: image?.id ?? null,
    refs: names,
    seconds,
    params: { resolution, aspect: p.presets.format, nativeAudio: has(p.presets, "sound", "nativeAudio") },
    cost: estimateCost(provider, "video", model, { seconds, resolution }),
    createdAt: new Date().toISOString(),
  };
  if (paid(provider)) checkBudget(p, item.cost, { confirmBudget });
  return runAsset(p.id, scene.id, "videos", item, async (onProgress) => {
    const imageBuf = image ? await fs.readFile(store.projectFile(p.id, image.file)) : null;
    const buf = await generateVideo(provider, {
      op: "generate",
      model,
      prompt,
      image: imageBuf,
      refs,
      seconds,
      aspect: p.presets.format,
      audio: item.params.nativeAudio,
      resolution,
      onProgress,
    });
    const file = await store.saveMedia(p.id, `${scene.id}-${item.id}.mp4`, buf);
    return { file, duration: await probeDuration(store.projectFile(p.id, file)) };
  });
}

/**
 * Final clip from an approved draft: the draft's prompt, keyframe and references, sent again to
 * the chosen engine at a final resolution (default: the draft's engine at its best resolution).
 * The result is a new take, not an upscale: providers take no seed here, so it will differ.
 */
async function startFinal(projectId, sceneId, { parentId, provider, model, resolution, confirmBudget = false }) {
  const p = await store.read(projectId);
  const scene = sceneOf(p, sceneId);
  const a = slot(p, sceneId);
  const draft = a.videos.find((x) => x.id === parentId && x.status === "done");
  if (!draft) throw fail(400, "Valitse valmis luonnos, josta lopullinen versio tehdään.");
  if (draft.op !== "generate") throw fail(400, "Lopullisen version voi tehdä vain generoidusta klipistä (ei muokatusta, jatketusta tai tuodusta).");
  if (draft.review?.state !== "approved") throw fail(400, "Hyväksy luonnos ensin.");
  const engine = { provider: provider || draft.provider, model: model || draft.model };
  const image = draft.fromImage ? a.images.find((x) => x.id === draft.fromImage && x.status === "done") ?? null : null;
  if (draft.fromImage && !image) throw fail(400, "Luonnoksen avainkuva on poistettu: lopullista versiota ei voi tehdä samoista lähtötiedoista.");
  // The draft's references by name, so a later change to the scene text does not change the final.
  const all = library.list().filter((r) => (draft.refs ?? []).includes(r.name));
  const refs = await library.loadForInference(all);
  return runVideo(p, scene, {
    ...engine,
    prompt: draft.prompt,
    image,
    names: all.map((r) => r.name),
    refs,
    ...pickResolution(engine.provider, engine.model, { resolution, profile: "final" }),
    parentId: draft.id,
    confirmBudget,
  });
}

async function startVideoEdit(projectId, sceneId, { provider, model, prompt, op, assetId, refId, start = 0, length = null, addSeconds = 5, profile, confirmBudget = false }) {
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
    ...profileOf(profile),
    parentId: src.kind === "asset" ? src.id : null,
    cost: estimateCost(provider, "video", model, { seconds: op === "extend" ? add : Math.min(limit ?? 10, Number(length) || src.duration || 5) }),
    createdAt: new Date().toISOString(),
  };
  if (paid(provider)) checkBudget(p, item.cost, { confirmBudget });
  return runAsset(projectId, sceneId, "videos", item, async (onProgress) => {
    const cut = await cutSource(src.file, { start, length, maxSeconds: limit });
    const buf = await generateVideo(provider, { op, model, prompt: item.prompt, video: cut.buffer, refs, seconds: add, aspect: p.presets.format, onProgress });
    const file = await store.saveMedia(projectId, `${sceneId}-${item.id}.mp4`, buf);
    return { file, duration: await probeDuration(store.projectFile(projectId, file)), note: cut.duration && limit && cut.duration >= limit - 0.05 ? `lähde rajattu ${limit} sekuntiin` : undefined };
  });
}

/**
 * Lip sync: a copy of a scene clip (default the selected one) in which the person on screen
 * mouths the user's own recordings of the scene. Paid (ElevenLabs Lipsync): needs confirmCost.
 * `focus` (fractions of the frame) sends only the speaker's head, enlarged, when the face is small.
 */
export async function startLipsync(projectId, sceneId, { assetId, confirmCost = false, confirmBudget = false, focus } = {}) {
  let box;
  try {
    box = parseFocus(focus);
  } catch (err) {
    throw fail(400, err.message);
  }
  const p = await store.read(projectId);
  const scene = sceneOf(p, sceneId);
  const src = videoSource(p, sceneId, { assetId });
  if (src.kind !== "asset") throw fail(400, "Huulisynkka tehdään kohtauksen omaan klippiin.");
  const lines = ownLines(scene);
  if (!lines.length) throw fail(400, "Kohtauksessa ei ole omaa äänitystä, jota huulet seuraisivat.");
  const window = speechWindow(lines, src.duration || scene.seconds);
  if (!window) throw fail(400, "Repliikki ei osu klipin ajalle.");
  const cost = Math.round(window.length * LIPSYNC_PRICE_PER_SECOND * 100) / 100;
  if (!confirmCost) throw fail(409, `Huulisynkka (${window.length.toFixed(1)} s) maksaa arviolta ${cost.toFixed(2)}: vahvista kustannus ensin.`);
  checkBudget(p, cost, { confirmBudget });
  const item = {
    id: store.newId("v"),
    provider: "elevenlabs",
    model: LIPSYNC_MODEL,
    op: "lipsync",
    source: { kind: "asset", id: src.id, label: "kohtauksen klippi" },
    parentId: src.id,
    window,
    ...(box ? { focus: box } : {}),
    status: "queued",
    cost,
    createdAt: new Date().toISOString(),
  };
  return runAsset(projectId, sceneId, "videos", item, async (onProgress) => {
    const r = await lipsyncClip({ clipFile: src.file, scene, projectId, polish: p.script?.voicePolish, focus: box, onProgress });
    const file = await store.saveMedia(projectId, `${sceneId}-${item.id}.mp4`, r.buffer);
    return {
      file,
      duration: await probeDuration(store.projectFile(projectId, file)),
      region: r.region,
      note: r.region ? `suu synkattu ${r.window.start.toFixed(1)}–${r.window.end.toFixed(1)} s` : "palvelu ei muuttanut kuvaa",
    };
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
    if (fitSeconds && duration) scene.seconds = fittedSeconds(scene.seconds, duration);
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

export async function startAudio(projectId, sceneId, { provider, model, voice, text, confirmBudget = false }) {
  const p = await store.read(projectId);
  const scene = sceneOf(p, sceneId);
  const finalText = text?.trim() || narrationText(scene);
  if (!finalText) throw Object.assign(new Error("Kohtauksella ei ole kertojatekstiä."), { status: 400 });
  const item = { id: store.newId("a"), provider, model, voice, status: "queued", text: finalText, cost: estimateCost(provider, "audio", model, { chars: finalText.length }), createdAt: new Date().toISOString() };
  if (paid(provider)) checkBudget(p, item.cost, { confirmBudget });
  return runAsset(projectId, sceneId, "audio", item, async () => {
    const { buffer, ext } = await generateSpeech(provider, { model, voice, text: finalText });
    const file = await store.saveMedia(projectId, `${sceneId}-${item.id}.${ext}`, buffer);
    return { file, duration: await probeDuration(store.projectFile(projectId, file)) };
  });
}

/** True for anything that costs money (every provider except the test mode). */
const paid = (providerId) => providerId !== "mock";

/**
 * The production plan: for each scene, the exact prompts that will be sent (saved or
 * automatic), the references, the engines and an estimated cost. Nothing is started.
 */
export function productionPlan(p) {
  const mode = p.presets.mode;
  const scenes = (p.script?.scenes ?? []).map((scene) => {
    const refs = library.sceneRefs(scene).map((x) => ({ id: x.ref.id, name: x.ref.name, auto: x.auto, pictures: x.ref.media.length }));
    const autoImage = imagePrompt(p, scene);
    const autoVideo = videoPrompt(p, scene, { fromImage: mode === "image2video" });
    const image = mode === "text2video" ? [] : p.providers.image.map((c) => ({ ...c, cost: estimateCost(c.provider, "image", c.model), paid: paid(c.provider) }));
    const video = mode === "stills" ? [] : p.providers.video.map((c) => ({ ...c, cost: estimateCost(c.provider, "video", c.model, { seconds: scene.seconds }), paid: paid(c.provider) }));
    const all = [...image, ...video];
    return {
      id: scene.id,
      included: scene.include !== false,
      approved: Boolean(scene.approved),
      seconds: scene.seconds,
      refs,
      prompts: {
        image: { auto: autoImage, saved: scene.prompts?.image ?? "", effective: scene.prompts?.image?.trim() || autoImage },
        video: { auto: autoVideo, saved: scene.prompts?.video ?? "", effective: scene.prompts?.video?.trim() || autoVideo },
      },
      image,
      video,
      cost: all.reduce((sum, x) => sum + (x.cost ?? 0), 0),
      unknownCost: all.filter((x) => x.paid && x.cost === null).length,
    };
  });
  const counted = scenes.filter((s) => s.included);
  return {
    soundtrack: soundtrack.soundtrackPlan(p),
    voices: voicePlan(p),
    scenes,
    total: counted.reduce((sum, s) => sum + s.cost, 0),
    unknownCost: counted.reduce((n, s) => n + s.unknownCost, 0),
    approved: counted.filter((s) => s.approved).length,
    included: counted.length,
  };
}

/**
 * Queues the missing pieces: images, then videos, then narration. Skips scenes left out of
 * the export; `onlyApproved` limits it to scenes marked checked. `dryRun` returns what would
 * start and its estimated cost without starting anything.
 */
export async function startAll(projectId, { kinds = ["image", "video", "audio"], onlyApproved = false, dryRun = false, confirmCost = false, confirmBudget = false, profile } = {}) {
  profileOf(profile);
  const p = await store.read(projectId);
  if (!p.script) throw Object.assign(new Error("Tee ensin käsikirjoitus."), { status: 400 });
  const pr = p.providers;
  const targets = p.script.scenes.filter((s) => s.include !== false && (!onlyApproved || s.approved));
  const hasDone = (list) => (list ?? []).some((x) => x.status !== "error");
  const planned = [];
  for (const scene of targets) {
    const a = p.assets[scene.id] ?? { images: [], videos: [], audio: [], selected: {} };
    if (kinds.includes("image") && p.presets.mode !== "text2video" && !hasDone(a.images)) {
      for (const c of pr.image) planned.push({ sceneId: scene.id, kind: "image", ...c, cost: estimateCost(c.provider, "image", c.model) });
    }
    if (kinds.includes("video") && p.presets.mode !== "stills" && !hasDone(a.videos)) {
      for (const c of pr.video) {
        const { resolution } = pickResolution(c.provider, c.model, { profile });
        planned.push({ sceneId: scene.id, kind: "video", ...c, resolution, cost: estimateCost(c.provider, "video", c.model, { seconds: scene.seconds, resolution }) });
      }
    }
    if (kinds.includes("audio") && has(p.presets, "sound", "narration") && narrationText(scene) && !hasDone(a.audio)) {
      planned.push({ sceneId: scene.id, kind: "audio", ...pr.audio, cost: estimateCost(pr.audio.provider, "audio", pr.audio.model, { chars: narrationText(scene).length }) });
    }
  }
  const summary = {
    jobs: planned.length,
    images: planned.filter((x) => x.kind === "image").length,
    videos: planned.filter((x) => x.kind === "video").length,
    audio: planned.filter((x) => x.kind === "audio").length,
    total: planned.reduce((sum, x) => sum + (x.cost ?? 0), 0),
    paid: planned.some((x) => paid(x.provider)),
    unknownCost: planned.filter((x) => paid(x.provider) && x.cost === null).length,
  };
  if (dryRun) return { ...summary, started: [] };
  // A batch that costs money starts only after the user has seen the estimate (dryRun) and confirmed.
  if (summary.paid && !confirmCost) {
    throw Object.assign(new Error(`Erä maksaa arviolta ${summary.total.toFixed(2)}: vahvista kustannus ensin.`), { status: 409 });
  }
  // The whole batch is checked against the budget once; its jobs then skip the per-job check.
  if (summary.paid) checkBudget(p, summary.unknownCost ? null : summary.total, { confirmBudget });
  const started = [];
  for (const job of planned) {
    if (job.kind === "image") started.push(await startImage(projectId, job.sceneId, { ...job, profile, confirmBudget: true }));
    if (job.kind === "audio") started.push(await startAudio(projectId, job.sceneId, { ...job, confirmBudget: true }));
  }
  if (summary.videos) {
    // Video waits for the keyframes in image→video mode: started by startVideosWhenReady.
    started.push(...(await startVideosWhenReady(projectId, { sceneIds: new Set(planned.filter((x) => x.kind === "video").map((x) => x.sceneId)), profile, confirmBudget: true })));
  }
  return { ...summary, started };
}

/** Starts the video for scenes whose selected keyframe is done (or any scene in text→video). */
export async function startVideosWhenReady(projectId, { waitMs = 10 * 60_000, sceneIds = null, profile, confirmBudget = false } = {}) {
  const deadline = Date.now() + waitMs;
  const started = [];
  const pending = new Set();
  const p0 = await store.read(projectId);
  for (const s of p0.script.scenes) {
    if (sceneIds && !sceneIds.has(s.id)) continue;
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
          started.push(await startVideo(projectId, sceneId, { ...c, imageId: img?.id, profile, confirmBudget }).catch((err) => ({ error: err.message })));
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

// ---- Soundtrack: background music and sound effects (spec in project.soundtrack) ----

function soundtrackSlot(p) {
  p.soundtrackMedia ??= { music: [], selectedMusic: null, effects: {} };
  return p.soundtrackMedia;
}

/** Runs one soundtrack job; `list(p)` returns the array the item lives in. */
async function runSoundtrack(projectId, list, item, work, onDone) {
  await store.update(projectId, (p) => void list(p).push(item));
  enqueue(async () => {
    const patch = (fields) =>
      store.update(projectId, (p) => {
        const it = list(p).find((x) => x.id === item.id);
        if (it) Object.assign(it, fields);
        if (fields.status === "done") onDone?.(p);
      });
    await patch({ status: "running", startedAt: new Date().toISOString() });
    try {
      await patch({ status: "done", finishedAt: new Date().toISOString(), ...(await work()) });
    } catch (err) {
      await patch({ status: "error", error: errText(err) });
    }
  });
  return item;
}

/** Background music for the whole film from the section plan. Paid engines need confirmCost. */
export async function startMusic(projectId, { confirmCost = false, confirmBudget = false } = {}) {
  const p = await store.read(projectId);
  const st = soundtrack.soundtrackOf(p);
  const plan = soundtrack.soundtrackPlan(p);
  if (!plan.sections.length) throw fail(400, "Lisää ensin vähintään yksi musiikkiosio.");
  if (plan.problems.length) throw fail(400, plan.problems.join(" "));
  if (paid(st.provider) && !confirmCost) throw fail(409, `Musiikki maksaa arviolta ${(plan.musicCost ?? 0).toFixed(2)}: vahvista kustannus ensin.`);
  if (paid(st.provider)) checkBudget(p, plan.musicCost, { confirmBudget });
  const item = {
    id: store.newId("m"),
    provider: st.provider,
    model: st.model,
    status: "queued",
    seconds: plan.musicSeconds,
    request: plan.request,
    cost: plan.musicCost,
    createdAt: new Date().toISOString(),
  };
  return runSoundtrack(
    projectId,
    (x) => soundtrackSlot(x).music,
    item,
    async () => {
      const { buffer, ext } = await generateMusic(st.provider, { model: st.model, plan: plan.request, seconds: plan.musicSeconds });
      const file = await store.saveMedia(projectId, `music-${item.id}.${ext}`, buffer);
      return { file, duration: await probeDuration(store.projectFile(projectId, file)) };
    },
    (x) => (soundtrackSlot(x).selectedMusic ||= item.id),
  );
}

/** Sound effects: the one named, or every effect that has no finished take yet. */
export async function startEffects(projectId, { effectId, confirmCost = false, confirmBudget = false } = {}) {
  const p = await store.read(projectId);
  const st = soundtrack.soundtrackOf(p);
  const media = p.soundtrackMedia?.effects ?? {};
  const targets = soundtrack
    .effectTimes(p)
    .filter((e) => (effectId ? e.id === effectId : !(media[e.id] ?? []).some((x) => x.status !== "error")))
    .filter((e) => !soundtrack.borrowsTake(e))
    .filter((e) => e.text?.trim());
  if (!targets.length) throw fail(400, effectId ? "Efektiltä puuttuu kuvaus." : "Ei tehtäviä efektejä.");
  const cost = targets.reduce((n, e) => n + (estimateCost(st.provider, "sfx", st.sfxModel, { seconds: soundtrack.takeSeconds(e) }) ?? 0), 0);
  if (paid(st.provider) && !confirmCost) throw fail(409, `Efektit maksavat arviolta ${cost.toFixed(2)}: vahvista kustannus ensin.`);
  if (paid(st.provider)) checkBudget(p, cost, { confirmBudget });
  const started = [];
  for (const e of targets) {
    const item = {
      id: store.newId("x"),
      provider: st.provider,
      model: st.sfxModel,
      status: "queued",
      text: e.text,
      seconds: soundtrack.takeSeconds(e),
      loop: Boolean(e.bed),
      cost: estimateCost(st.provider, "sfx", st.sfxModel, { seconds: soundtrack.takeSeconds(e) }),
      createdAt: new Date().toISOString(),
    };
    started.push(
      await runSoundtrack(
        projectId,
        (x) => (soundtrackSlot(x).effects[e.id] ??= []),
        item,
        async () => {
          const { buffer, ext } = await generateEffect(st.provider, { model: st.sfxModel, text: e.text, seconds: item.seconds, loop: item.loop });
          const file = await store.saveMedia(projectId, `sfx-${item.id}.${ext}`, buffer);
          return { file, duration: await probeDuration(store.projectFile(projectId, file)) };
        },
      ),
    );
  }
  return started;
}
