// Videotuotanto: local web server and JSON API. Binds to 127.0.0.1 by default; API keys
// never leave this process.
import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { HOST, PORT, ROOT, reloadSettings } from "./env.js";
import { KINDS, KIND_LABELS } from "./providers/catalog.js";
import { publicCatalog } from "./providers/keys.js";
import { listModels } from "./providers/text.js";
import { PRESET_GROUPS, QUICK_PRESETS, sceneCount } from "./presets.js";
import { imagePrompt, videoPrompt } from "./pipeline.js";
import { UPLOAD_TYPES, ffmpegAvailable } from "./media.js";
import * as library from "./library.js";
import * as store from "./store.js";
import * as jobs from "./jobs.js";
import * as voice from "./voice.js";
import * as aivoices from "./aivoices.js";
import { key as providerKey, hasKey } from "./providers/keys.js";
import { exportVideo, timeline } from "./render.js";
import { openFolder, publishExport, publishPath } from "./publish.js";
import * as costs from "./costs.js";

const WEB = path.join(ROOT, "web");
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".srt": "text/plain; charset=utf-8",
  ".json": "application/json",
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function send(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(data);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 5_000_000) throw new HttpError(413, "pyyntö liian suuri");
    chunks.push(c);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "virheellinen JSON");
  }
}

/** Raw upload body (an image or video file), up to 400 MB. */
async function readRaw(req) {
  const mime = (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 400_000_000) throw new HttpError(413, "tiedosto on yli 400 Mt");
    chunks.push(c);
  }
  if (!size) throw new HttpError(400, "tyhjä tiedosto");
  return { buffer: Buffer.concat(chunks), mime };
}

/** Files with HTTP Range support, so <video> can seek. */
async function serveFile(req, res, file, { cache = false } = {}) {
  let stat;
  try {
    stat = await fsp.stat(file);
    if (!stat.isFile()) throw new Error();
  } catch {
    throw new HttpError(404, "tiedostoa ei löydy");
  }
  const type = TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
  const headers = { "Content-Type": type, "Accept-Ranges": "bytes", "Cache-Control": cache ? "public, max-age=3600" : "no-cache" };
  const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
  if (range) {
    let start = range[1] ? Number(range[1]) : 0;
    let end = range[2] ? Number(range[2]) : stat.size - 1;
    if (!range[1] && range[2]) {
      start = Math.max(0, stat.size - Number(range[2]));
      end = stat.size - 1;
    }
    if (start >= stat.size || end >= stat.size || start > end) {
      res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
      return res.end();
    }
    res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${stat.size}`, "Content-Length": end - start + 1 });
    fs.createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { ...headers, "Content-Length": stat.size });
  if (req.method === "HEAD") return res.end();
  fs.createReadStream(file).pipe(res);
}

/** Project as the UI sees it, plus derived values (scene count, timeline, references). */
function view(p) {
  const refs = library.list();
  const sceneRefs = {};
  for (const s of p.script?.scenes ?? []) sceneRefs[s.id] = library.sceneRefs(s, refs).map((x) => ({ id: x.ref.id, name: x.ref.name, auto: x.auto }));
  return {
    ...p,
    derived: {
      sceneCount: sceneCount(p.presets),
      storyRefs: library.refsIn(`${p.story}\n${p.presets?.extra ?? ""}`, refs).map((r) => r.id),
      sceneRefs,
      publishPath: publishPath(p),
      costs: costs.summary(p),
      timeline: timeline(p).map((t) => ({
        sceneId: t.scene.id,
        seconds: t.scene.seconds,
        video: t.video?.id ?? null,
        image: t.image?.id ?? null,
        audio: t.audio?.id ?? null,
      })),
    },
  };
}

const EDITABLE = ["name", "story", "presets", "providers", "soundtrack"];

const routes = [
  ["GET", /^\/api\/catalog$/, async () => ({
    providers: publicCatalog(),
    kinds: KINDS,
    kindLabels: KIND_LABELS,
    presets: { groups: PRESET_GROUPS, quick: QUICK_PRESETS },
    ffmpeg: await ffmpegAvailable(),
    jobs: jobs.jobStats(),
  })],
  ["POST", /^\/api\/settings\/reload$/, async () => {
    reloadSettings();
    return { providers: publicCatalog() };
  }],
  ["GET", /^\/api\/providers\/([a-z0-9-]+)\/models$/, async (m) => ({ models: await listModels(m[1]) })],
  ["GET", /^\/api\/projects$/, async () => ({ projects: await store.list() })],
  ["POST", /^\/api\/projects$/, async (_m, body) => view(await store.create(String(body.name || "Uusi video").slice(0, 120)))],
  ["GET", /^\/api\/projects\/([a-z0-9-]+)$/, async (m) => view(await store.read(m[1]))],
  ["PATCH", /^\/api\/projects\/([a-z0-9-]+)$/, async (m, body) =>
    view(
      await store.update(m[1], (p) => {
        if (body.soundtrack !== undefined && (typeof body.soundtrack !== "object" || !Array.isArray(body.soundtrack?.sections) || !Array.isArray(body.soundtrack?.effects))) {
          throw new HttpError(400, "ääniraita on virheellinen");
        }
        for (const k of EDITABLE) if (body[k] !== undefined) p[k] = body[k];
      }),
    )],
  ["DELETE", /^\/api\/projects\/([a-z0-9-]+)$/, async (m) => {
    await store.remove(m[1]);
    return { ok: true };
  }],
  ["POST", /^\/api\/projects\/([a-z0-9-]+)\/script\/generate$/, async (m) => view(await jobs.startScript(m[1]))],
  ["PUT", /^\/api\/projects\/([a-z0-9-]+)\/script$/, async (m, body) =>
    view(
      await store.update(m[1], (p) => {
        if (!body.script || !Array.isArray(body.script.scenes)) throw new HttpError(400, "käsikirjoitus puuttuu");
        for (const s of body.script.scenes) {
          s.id ||= store.newId("s");
          // Hundredths: cuts can sit on the music's beats.
          s.seconds = Math.max(1, Math.min(60, Math.round((Number(s.seconds) || 5) * 100) / 100));
        }
        voice.keepVoices(p.script, body.script);
        p.script = body.script;
        if (!p.scriptStatus) p.scriptStatus = { state: "done", provider: "manual" };
      }),
    )],
  ["GET", /^\/api\/projects\/([a-z0-9-]+)\/scenes\/([a-z0-9-]+)\/prompts$/, async (m) => {
    const p = await store.read(m[1]);
    const scene = p.script?.scenes.find((s) => s.id === m[2]);
    if (!scene) throw new HttpError(404, "kohtausta ei löydy");
    // A prompt saved in the production plan wins over the automatic one.
    const own = { image: scene.prompts?.image?.trim() || "", video: scene.prompts?.video?.trim() || "" };
    return {
      image: own.image || imagePrompt(p, scene),
      video: own.video || videoPrompt(p, scene, { fromImage: p.presets.mode === "image2video" }),
      videoText: own.video || videoPrompt(p, scene, { fromImage: false }),
      saved: { image: Boolean(own.image), video: Boolean(own.video) },
      refs: library.sceneRefs(scene).map((x) => ({ id: x.ref.id, name: x.ref.name, auto: x.auto })),
    };
  }],
  ["POST", /^\/api\/projects\/([a-z0-9-]+)\/scenes\/from-ref$/, async (m, body) => {
    const sceneId = await jobs.sceneFromRef(m[1], String(body.refId ?? ""));
    return { sceneId, project: view(await store.read(m[1])) };
  }],
  ["POST", /^\/api\/projects\/([a-z0-9-]+)\/scenes\/([a-z0-9-]+)\/import$/, async (m, body) =>
    view(await jobs.importRef(m[1], m[2], String(body.refId ?? ""), { fitSeconds: body.fitSeconds !== false }))],
  ["POST", /^\/api\/projects\/([a-z0-9-]+)\/scenes\/([a-z0-9-]+)\/dialogue\/(\d+)\/voice$/, async (m, body) =>
    view(await voice.attach(m[1], m[2], Number(m[3]), body.buffer, body.mime)), { raw: true, types: voice.AUDIO_TYPES }],
  ["DELETE", /^\/api\/projects\/([a-z0-9-]+)\/scenes\/([a-z0-9-]+)\/dialogue\/(\d+)\/voice$/, async (m) =>
    view(await voice.detach(m[1], m[2], Number(m[3])))],
  ["DELETE", /^\/api\/projects\/([a-z0-9-]+)\/scenes\/([a-z0-9-]+)\/dialogue\/(\d+)\/generated$/, async (m) =>
    view(await aivoices.removeGenerated(m[1], m[2], Number(m[3])))],
  ["GET", /^\/api\/projects\/([a-z0-9-]+)\/voices\/plan$/, async (m) => ({ plan: aivoices.voicePlan(await store.read(m[1])), fx: Object.fromEntries(Object.entries(aivoices.FX).map(([k, v]) => [k, v.name])) })],
  ["POST", /^\/api\/projects\/([a-z0-9-]+)\/voices\/generate$/, async (m, body) => {
    const r = await aivoices.generateAll(m[1], { dryRun: body.dryRun === true, confirmCost: body.confirmCost === true, confirmBudget: body.confirmBudget === true });
    return { plan: r.plan, errors: r.errors ?? [], project: view(r.project) };
  }],
  ["POST", /^\/api\/projects\/([a-z0-9-]+)\/voices\/recolour$/, async (m) => view(await aivoices.recolourAll(m[1]))],
  // Ready-made ElevenLabs voices the account can use (a free call).
  ["GET", /^\/api\/voices\/elevenlabs$/, async () => {
    if (!hasKey("elevenlabs")) throw new HttpError(400, "ELEVENLABS_API_KEY puuttuu");
    const res = await fetch("https://api.elevenlabs.io/v1/voices", { headers: { "xi-api-key": providerKey("elevenlabs") } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new HttpError(502, `ElevenLabs: HTTP ${res.status}`);
    return { voices: (data.voices ?? []).filter((v) => v.category === "premade").map((v) => ({ id: v.voice_id, name: v.name, labels: v.labels ?? {} })) };
  }],
  ["POST", /^\/api\/projects\/([a-z0-9-]+)\/scenes\/([a-z0-9-]+)\/upload$/, async (m, body) => {
    const n = await library.normaliseUpload(body.buffer, body.mime);
    return view(await jobs.importIntoScene(m[1], m[2], { ...n, label: "oma tiedosto", fitSeconds: n.kind === "video" }));
  }, { raw: true }],
  ["POST", /^\/api\/projects\/([a-z0-9-]+)\/scenes\/([a-z0-9-]+)\/(image|video|audio)$/, async (m, body) => {
    const fn = { image: jobs.startImage, video: jobs.startVideo, audio: jobs.startAudio }[m[3]];
    // A final made from a draft may keep the draft's engine.
    if ((!body.provider || !body.model) && body.op !== "final") throw new HttpError(400, "valitse API-pinta ja malli");
    return { item: await fn(m[1], m[2], { ...body, confirmBudget: body.confirmBudget === true }) };
  }],
  ["POST", /^\/api\/projects\/([a-z0-9-]+)\/scenes\/([a-z0-9-]+)\/lipsync$/, async (m, body) => ({
    item: await jobs.startLipsync(m[1], m[2], { assetId: typeof body.assetId === "string" ? body.assetId : undefined, confirmCost: body.confirmCost === true, confirmBudget: body.confirmBudget === true, focus: body.focus }),
  })],
  ["POST", /^\/api\/projects\/([a-z0-9-]+)\/scenes\/([a-z0-9-]+)\/select$/, async (m, body) =>
    view(
      await store.update(m[1], (p) => {
        const key = { image: "image", video: "video", audio: "audio" }[body.kind];
        if (!key) throw new HttpError(400, "tuntematon tyyppi");
        p.assets[m[2]] ??= { images: [], videos: [], audio: [], selected: {} };
        p.assets[m[2]].selected[key] = body.assetId ?? null;
      }),
    )],
  ["DELETE", /^\/api\/projects\/([a-z0-9-]+)\/scenes\/([a-z0-9-]+)\/assets\/([a-z0-9-]+)$/, async (m) =>
    view(
      await store.update(m[1], (p) => {
        const a = p.assets[m[2]];
        if (!a) return;
        for (const list of ["images", "videos", "audio"]) {
          const item = a[list].find((x) => x.id === m[3]);
          if (!item) continue;
          if (item.file) fs.rm(store.projectFile(m[1], item.file), { force: true }, () => {});
          a[list] = a[list].filter((x) => x.id !== m[3]);
          // The file goes, the record stays: costs and the generation history keep every take.
          const { file, ...record } = item;
          (p.archive ??= { takes: [] }).takes.push({ ...record, sceneId: m[2], kind: { images: "image", videos: "video", audio: "audio" }[list], deletedAt: new Date().toISOString() });
        }
        for (const k of Object.keys(a.selected)) if (a.selected[k] === m[3]) a.selected[k] = null;
      }),
    )],
  // Review of a take (approve / reject with a reason / back to pending) and its confirmed cost.
  ["POST", /^\/api\/projects\/([a-z0-9-]+)\/scenes\/([a-z0-9-]+)\/assets\/([a-z0-9-]+)\/review$/, async (m, body) => {
    const patch = costs.reviewPatch(body);
    return view(
      await store.update(m[1], (p) => {
        const a = p.assets[m[2]];
        const item = a && ["images", "videos", "audio"].map((l) => a[l].find((x) => x.id === m[3])).find(Boolean);
        if (!item) throw new HttpError(404, "versiota ei löydy");
        if (patch.review && item.status !== "done") throw new HttpError(400, "vain valmiin version voi hyväksyä tai hylätä");
        Object.assign(item, patch);
      }),
    );
  }],
  ["GET", /^\/api\/projects\/([a-z0-9-]+)\/costs$/, async (m) => {
    const p = await store.read(m[1]);
    return { summary: costs.summary(p), takes: costs.takes(p), confirmed: p.costsConfirmed ?? [] };
  }],
  ["PUT", /^\/api\/projects\/([a-z0-9-]+)\/budget$/, async (m, body) => view(await store.update(m[1], (p) => void (p.budget = costs.budgetValue(body))))],
  ["POST", /^\/api\/projects\/([a-z0-9-]+)\/costs\/confirmed$/, async (m, body) => {
    const entry = costs.confirmedEntry(body);
    return view(await store.update(m[1], (p) => void (p.costsConfirmed ??= []).push(entry)));
  }],
  ["DELETE", /^\/api\/projects\/([a-z0-9-]+)\/costs\/confirmed\/([a-z0-9]+)$/, async (m) =>
    view(await store.update(m[1], (p) => void (p.costsConfirmed = (p.costsConfirmed ?? []).filter((c) => c.id !== m[2]))))],
  // Reference library
  ["GET", /^\/api\/library$/, async () => ({ refs: library.list(), kinds: library.REF_KINDS })],
  ["POST", /^\/api\/library$/, async (_m, body) => ({ ref: await library.create(body) })],
  ["PATCH", /^\/api\/library\/(r-[a-f0-9]+)$/, async (m, body) => ({ ref: await library.update(m[1], body) })],
  ["DELETE", /^\/api\/library\/(r-[a-f0-9]+)$/, async (m) => {
    await library.remove(m[1]);
    return { ok: true };
  }],
  ["POST", /^\/api\/library\/(r-[a-f0-9]+)\/media$/, async (m, body) => ({ ref: await library.addMedia(m[1], body.buffer, body.mime) }), { raw: true }],
  ["DELETE", /^\/api\/library\/(r-[a-f0-9]+)\/media\/([a-z0-9.-]+)$/, async (m) => ({ ref: await library.removeMedia(m[1], m[2]) })],
  ["PATCH", /^\/api\/library\/(r-[a-f0-9]+)\/media\/([a-z0-9.-]+)$/, async (m, body) => ({ ref: await library.setCaption(m[1], m[2], body.caption) })],
  ["GET", /^\/api\/projects\/([a-z0-9-]+)\/plan$/, async (m) => jobs.productionPlan(await store.read(m[1]))],
  ["POST", /^\/api\/projects\/([a-z0-9-]+)\/soundtrack\/music$/, async (m, body) => ({ item: await jobs.startMusic(m[1], { confirmCost: body.confirmCost === true, confirmBudget: body.confirmBudget === true }) })],
  ["POST", /^\/api\/projects\/([a-z0-9-]+)\/soundtrack\/effects$/, async (m, body) => ({
    started: (await jobs.startEffects(m[1], { effectId: typeof body.effectId === "string" ? body.effectId : undefined, confirmCost: body.confirmCost === true, confirmBudget: body.confirmBudget === true })).length,
  })],
  ["POST", /^\/api\/projects\/([a-z0-9-]+)\/soundtrack\/select$/, async (m, body) =>
    view(
      await store.update(m[1], (p) => {
        const media = p.soundtrackMedia;
        if (!media?.music.some((x) => x.id === body.musicId && x.status === "done")) throw new HttpError(404, "musiikkia ei löydy");
        media.selectedMusic = body.musicId;
      }),
    )],
  ["POST", /^\/api\/projects\/([a-z0-9-]+)\/generate-all$/, async (m, body) => {
    const r = await jobs.startAll(m[1], {
      kinds: Array.isArray(body.kinds) ? body.kinds : undefined,
      onlyApproved: Boolean(body.onlyApproved),
      dryRun: Boolean(body.dryRun),
      confirmCost: body.confirmCost === true,
      confirmBudget: body.confirmBudget === true,
      profile: typeof body.profile === "string" && body.profile ? body.profile : undefined,
    });
    return { ...r, started: r.started.length };
  }],
  ["POST", /^\/api\/projects\/([a-z0-9-]+)\/export$/, async (m, body) => ({ export: await exportVideo(m[1], body) })],
  ["POST", /^\/api\/projects\/([a-z0-9-]+)\/exports\/([a-z0-9-]+)\/publish$/, async (m) => ({ publish: await publishExport(m[1], m[2]) })],
  ["POST", /^\/api\/projects\/([a-z0-9-]+)\/publish\/open$/, async (m) => openFolder(m[1])],
];

function hostAllowed(req) {
  const host = (req.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();
  return ["localhost", "127.0.0.1", "[::1]"].includes(host) || host === HOST;
}

const server = http.createServer(async (req, res) => {
  try {
    // DNS-rebinding guard: only answer requests addressed to this machine.
    if (!hostAllowed(req)) throw new HttpError(403, "host ei sallittu");
    const url = new URL(req.url, "http://localhost");
    const pathname = decodeURIComponent(url.pathname);

    if (pathname.startsWith("/api/")) {
      // State changes must be JSON, or a media file on an upload route: a plain cross-site
      // form can send neither (both content types force a CORS preflight, which we never answer).
      const type = (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
      for (const [method, re, handler, opts = {}] of routes) {
        if (method !== req.method) continue;
        const m = pathname.match(re);
        if (!m) continue;
        if (method !== "GET" && method !== "DELETE") {
          const ok = opts.raw ? Boolean((opts.types ?? UPLOAD_TYPES)[type]) : type === "application/json";
          if (!ok) {
            const kinds = opts.types ? "WAV, MP3, M4A, AAC, OGG, WebM, FLAC" : "PNG, JPEG, WebP, MP4, MOV, WebM, MKV";
            throw new HttpError(415, opts.raw ? `Tuetut tiedostot: ${kinds}` : "Content-Type: application/json vaaditaan");
          }
        }
        const body = method === "GET" || method === "DELETE" ? {} : opts.raw ? await readRaw(req) : await readJson(req);
        return send(res, 200, await handler(m, body));
      }
      if (req.method !== "GET" && req.method !== "DELETE" && type !== "application/json") throw new HttpError(415, "Content-Type: application/json vaaditaan");
      throw new HttpError(404, "tuntematon reitti");
    }

    const libFile = pathname.match(/^\/files\/library\/media\/([^/]+)$/);
    if (libFile) return await serveFile(req, res, library.mediaPath(libFile[1]));

    const files = pathname.match(/^\/files\/([a-z0-9-]+)\/((?:media|exports)\/[^/]+)$/);
    if (files) return await serveFile(req, res, store.projectFile(files[1], files[2]));

    const rel = pathname === "/" ? "index.html" : pathname.slice(1);
    const file = path.resolve(WEB, rel);
    if (!file.startsWith(WEB + path.sep)) throw new HttpError(400, "polku ei kelpaa");
    return await serveFile(req, res, file);
  } catch (err) {
    const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    if (status >= 500) console.error("[api]", err);
    if (!res.headersSent) send(res, status, { error: err.message });
    else res.end();
  }
});

await store.recoverInterrupted();
server.listen(PORT, HOST, async () => {
  const ff = await ffmpegAvailable();
  console.log(`Videotuotanto käynnissä: http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`);
  console.log(ff ? `ffmpeg: ${ff}` : "ffmpeg: EI LÖYDY (vienti ja testivideot eivät toimi)");
});
