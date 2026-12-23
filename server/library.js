// Reference library ("Viitteet"): named images and videos shared by every project.
// A reference has a name such as "henkilö1"; wherever a story or scene text mentions that
// name, the reference's pictures are attached to image and video inference for that scene.
// Data: local-data/library/library.json plus local-data/library/media/.
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { DATA_DIR } from "./env.js";
import { writeAtomic } from "./store.js";
import { ffmpeg, mediaKind, posterFrame, probeDuration, toMp4, ffmpegAvailable } from "./media.js";

const LIB = path.join(DATA_DIR, "library");
const MEDIA = path.join(LIB, "media");
const INDEX = path.join(LIB, "library.json");

export const REF_KINDS = {
  person: "Henkilö",
  object: "Esine tai tuote",
  place: "Paikka",
  style: "Tyyli",
  other: "Muu",
};

/** Names: start with a letter, then letters, digits, _ or -; 2–32 characters. */
export const NAME_RE = /^\p{L}[\p{L}\p{N}_-]{1,31}$/u;
const ID_RE = /^r-[a-f0-9]{12}$/;
const FILE_RE = /^[a-z0-9-]+\.(png|jpg|webp|mp4)$/;
const MAX_IMAGES_PER_REF = 6;

const fail = (status, message) => Object.assign(new Error(message), { status });

let cache = null;
function load() {
  if (cache) return cache;
  try {
    cache = JSON.parse(fs.readFileSync(INDEX, "utf8"));
  } catch {
    cache = { version: 1, refs: [] };
  }
  return cache;
}

let lock = Promise.resolve();
/** Serialised change to the library index. */
function change(fn) {
  const next = lock.then(async () => {
    const lib = structuredClone(load());
    const result = await fn(lib);
    await fsp.mkdir(LIB, { recursive: true });
    await writeAtomic(INDEX, JSON.stringify(lib, null, 2));
    cache = lib;
    return result;
  });
  lock = next.catch(() => {});
  return next;
}

export const list = () => load().refs;

export function get(id) {
  const ref = load().refs.find((r) => r.id === id);
  if (!ref) throw fail(404, "viitettä ei löydy");
  return ref;
}

function checkName(lib, name, selfId = null) {
  const n = String(name ?? "").trim();
  if (!NAME_RE.test(n)) throw fail(400, "Nimen pitää alkaa kirjaimella ja sisältää vain kirjaimia, numeroita, _ tai - (2–32 merkkiä), esim. henkilö1.");
  const clash = lib.refs.find((r) => r.id !== selfId && r.name.toLowerCase() === n.toLowerCase());
  if (clash) throw fail(409, `Nimi "${n}" on jo käytössä.`);
  return n;
}

const clean = (v, max) => String(v ?? "").slice(0, max);
const kindOf = (k) => (REF_KINDS[k] ? k : "other");

export function create({ name, kind, description }) {
  return change((lib) => {
    const now = new Date().toISOString();
    const ref = {
      id: `r-${crypto.randomBytes(6).toString("hex")}`,
      name: checkName(lib, name),
      kind: kindOf(kind),
      description: clean(description, 600),
      media: [],
      createdAt: now,
      updatedAt: now,
    };
    lib.refs.push(ref);
    return ref;
  });
}

export function update(id, fields) {
  return change((lib) => {
    const ref = lib.refs.find((r) => r.id === id);
    if (!ref) throw fail(404, "viitettä ei löydy");
    if (fields.name !== undefined) ref.name = checkName(lib, fields.name, id);
    if (fields.kind !== undefined) ref.kind = kindOf(fields.kind);
    if (fields.description !== undefined) ref.description = clean(fields.description, 600);
    ref.updatedAt = new Date().toISOString();
    return ref;
  });
}

export function mediaPath(file) {
  if (!FILE_RE.test(file)) throw fail(400, "tiedostonimi ei kelpaa");
  return path.join(MEDIA, file);
}

export async function remove(id) {
  const ref = await change((lib) => {
    const i = lib.refs.findIndex((r) => r.id === id);
    if (i < 0) throw fail(404, "viitettä ei löydy");
    return lib.refs.splice(i, 1)[0];
  });
  for (const m of ref.media) {
    for (const f of [m.file, m.poster]) if (f) await fsp.rm(mediaPath(f), { force: true });
  }
  return ref;
}

/**
 * Normalises an uploaded file: images are kept as they are; videos become H.264 MP4 with a
 * poster frame. Returns { kind, ext, buffer, duration, poster } (poster: JPEG buffer).
 */
export async function normaliseUpload(buffer, mime) {
  const kind = mediaKind(mime);
  if (!kind) throw fail(415, "Tuetut tiedostot: PNG, JPEG, WebP, MP4, MOV, WebM, MKV.");
  if (kind === "image") {
    if (buffer.length > 25_000_000) throw fail(413, "Kuva on yli 25 Mt.");
    return { kind, ext: { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[mime], buffer };
  }
  if (!(await ffmpegAvailable())) throw fail(500, "Videon tuonti vaatii ffmpegin.");
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vt-up-"));
  try {
    const input = path.join(dir, "in.bin");
    const output = path.join(dir, "out.mp4");
    const poster = path.join(dir, "poster.jpg");
    await fsp.writeFile(input, buffer);
    await toMp4(input, output);
    await posterFrame(output, poster);
    return {
      kind,
      ext: "mp4",
      buffer: await fsp.readFile(output),
      duration: await probeDuration(output),
      poster: await fsp.readFile(poster),
    };
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

export async function addMedia(id, buffer, mime) {
  get(id); // 404 before the slow part
  const n = await normaliseUpload(buffer, mime);
  const stem = `${id.slice(2)}-${crypto.randomBytes(4).toString("hex")}`;
  await fsp.mkdir(MEDIA, { recursive: true });
  const entry = { file: `${stem}.${n.ext}`, type: n.kind, addedAt: new Date().toISOString() };
  await fsp.writeFile(mediaPath(entry.file), n.buffer);
  if (n.poster) {
    entry.poster = `${stem}-poster.jpg`;
    await fsp.writeFile(mediaPath(entry.poster), n.poster);
  }
  if (n.duration) entry.duration = n.duration;
  return change((lib) => {
    const ref = lib.refs.find((r) => r.id === id);
    if (!ref) throw fail(404, "viitettä ei löydy");
    if (entry.type === "image" && ref.media.filter((m) => m.type === "image").length >= MAX_IMAGES_PER_REF) {
      throw fail(400, `Yhdessä viitteessä voi olla enintään ${MAX_IMAGES_PER_REF} kuvaa.`);
    }
    ref.media.push(entry);
    ref.updatedAt = new Date().toISOString();
    return ref;
  });
}

/** Sets what one picture of a reference shows ("right palm tattoo"), sent with it to inference. */
export async function setCaption(id, file, caption) {
  return change((lib) => {
    const ref = lib.refs.find((r) => r.id === id);
    if (!ref) throw fail(404, "viitettä ei löydy");
    const m = ref.media.find((x) => x.file === file);
    if (!m) throw fail(404, "tiedostoa ei löydy");
    m.caption = String(caption ?? "").trim().slice(0, 300);
    ref.updatedAt = new Date().toISOString();
    return ref;
  });
}

export async function removeMedia(id, file) {
  const entry = await change((lib) => {
    const ref = lib.refs.find((r) => r.id === id);
    if (!ref) throw fail(404, "viitettä ei löydy");
    const i = ref.media.findIndex((m) => m.file === file);
    if (i < 0) throw fail(404, "tiedostoa ei löydy");
    ref.updatedAt = new Date().toISOString();
    return ref.media.splice(i, 1)[0];
  });
  const sendCopy = `${path.basename(entry.file, path.extname(entry.file))}-send.jpg`;
  for (const f of [entry.file, entry.poster, sendCopy]) if (f) await fsp.rm(mediaPath(f), { force: true });
  return get(id);
}

// --- mentions --------------------------------------------------------------------------------

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** True when `text` mentions `name` as a whole word (an optional @ in front; "henkilö1:n" counts). */
export function mentions(text, name) {
  if (!text || !name) return false;
  return new RegExp(`(?<![\\p{L}\\p{N}_])@?${escapeRe(name)}(?![\\p{L}\\p{N}_])`, "iu").test(text);
}

export function refsIn(text, refs = list()) {
  return refs.filter((r) => mentions(text, r.name));
}

export function sceneText(scene) {
  return [scene.title, scene.visual, scene.motion, scene.camera, scene.caption, ...(scene.dialogue ?? []).map((d) => `${d.speaker} ${d.line}`)].join("\n");
}

/**
 * References that apply to a scene: names mentioned in its text (unless switched off with
 * scene.refOff) plus ones pinned by hand (scene.refIds). → [{ ref, auto }]
 */
export function sceneRefs(scene, refs = list()) {
  const off = new Set(scene.refOff ?? []);
  const out = [];
  for (const r of refsIn(sceneText(scene), refs)) if (!off.has(r.id)) out.push({ ref: r, auto: true });
  for (const id of scene.refIds ?? []) {
    const r = refs.find((x) => x.id === id);
    if (r && !out.some((o) => o.ref.id === id)) out.push({ ref: r, auto: false });
  }
  return out;
}

/** A provider-safe tag (Runway: 3–16 chars, ASCII letters/digits/_ , starts with a letter). */
export function tagOf(name) {
  let t = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9_]/g, "_");
  if (!/^[A-Za-z]/.test(t)) t = `r${t}`;
  return t.padEnd(3, "_").slice(0, 16);
}

/**
 * Loads the pictures of references for inference: up to 3 images of a person, 1 of anything
 * else; a video reference lends its poster frame. → [{ name, tag, kind, description, images }]
 */
const SEND_MAX_BYTES = 1_200_000;
const SEND_MAX_SIDE = 1536;

/**
 * The picture as sent to a provider: a large photo is shrunk once to SEND_MAX_SIDE px (cached
 * beside it as <stem>-send.jpg) so several references fit in one request. Without ffmpeg, or
 * if shrinking fails, the original is sent.
 */
async function sendable(file) {
  const full = mediaPath(file);
  const stat = await fsp.stat(full);
  if (stat.size <= SEND_MAX_BYTES) return fsp.readFile(full);
  const small = path.join(MEDIA, `${path.basename(file, path.extname(file))}-send.jpg`);
  try {
    const s = await fsp.stat(small);
    if (s.mtimeMs >= stat.mtimeMs) return fsp.readFile(small);
  } catch {
    /* not made yet */
  }
  try {
    const scale = `scale='if(gt(iw,ih),min(${SEND_MAX_SIDE},iw),-2)':'if(gt(iw,ih),-2,min(${SEND_MAX_SIDE},ih))'`;
    await ffmpeg(["-i", full, "-vf", scale, "-q:v", "3", small]);
    return fsp.readFile(small);
  } catch {
    return fsp.readFile(full);
  }
}

export async function loadForInference(refs) {
  const out = [];
  for (const r of refs) {
    // A person needs several angles (and e.g. tattoos); the provider's own input limit cuts
    // the list later, so the most important pictures go first in the library.
    const per = r.kind === "person" ? MAX_IMAGES_PER_REF : 1;
    const files = [
      ...r.media.filter((m) => m.type === "image").map((m) => ({ file: m.file, caption: m.caption ?? "" })),
      ...r.media.filter((m) => m.type === "video" && m.poster).map((m) => ({ file: m.poster, caption: m.caption ?? "" })),
    ].slice(0, per);
    const images = [];
    const captions = [];
    for (const f of files) {
      try {
        images.push(await sendable(f.file));
        captions.push(f.caption);
      } catch {
        /* missing file: skip */
      }
    }
    out.push({ name: r.name, tag: tagOf(r.name), kind: r.kind, description: r.description, images, captions });
  }
  return out;
}

/** The first video of a reference, as a file path, or null. */
export function videoOf(ref) {
  const m = ref.media.find((x) => x.type === "video");
  return m ? { path: mediaPath(m.file), duration: m.duration ?? null, poster: m.poster ?? null } : null;
}
