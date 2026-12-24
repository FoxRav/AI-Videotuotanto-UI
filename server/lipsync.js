// Lip sync: the person in a scene clip mouths the user's own recording. The clip is made first
// (camera, gestures); ElevenLabs Lipsync then redraws only the mouth and lower face to match the
// recorded line. Only the stretch with speech is sent (billing is by video length), and only the
// region that the sync actually changed is laid back onto the original clip, so other faces in
// the frame (the model cannot be told who the speaker is) stay as they were. When the speaker's
// face is small in a busy frame, a focus box sends only that head, enlarged: without it the
// service may leave the mouth unchanged.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import * as store from "./store.js";
import { ffmpeg, probeDuration, run, toMp4 } from "./media.js";
import { FFMPEG, FFPROBE } from "./env.js";
import { performance } from "./voice.js";
import { polished } from "./voicefx.js";
import { key } from "./providers/keys.js";
import { ProviderError, describe, download, poll, request } from "./providers/http.js";

const API = "https://api.elevenlabs.io/v1/lipsync";
export const LIPSYNC_MODEL = "eleven_lipsync_v1";
/** ElevenLabs bills by source length: about $3.30 a minute up to 1080p. */
export const LIPSYNC_PRICE_PER_SECOND = 3.3 / 60;
const PAD = 0.4; // seconds of silence kept around the speech
const EDGE_SNAP = 0.6; // a window this close to a clip edge runs to the edge (no fade seam there)
const EDGE_FADE = 0.25; // cross-fade between the original and the synced mouth at the window edges
const HOLE_RAMP = 0.2; // the synced mouth hands over to the filmed laugh over this long
const FOCUS_SIDE = 960; // a focus crop is enlarged to this many pixels on its long side for the service
const FOCUS_MIN = 64; // a focus box smaller than this (source pixels) is ignored

/**
 * A focus box: the speaker's head as fractions of the frame ({x, y, w, h}, 0–1). Undefined when
 * none is given; throws on anything else that is not a usable box.
 */
export function parseFocus(focus) {
  if (focus === undefined || focus === null) return undefined;
  const keys = ["x", "y", "w", "h"];
  if (typeof focus !== "object" || !keys.every((k) => Number.isFinite(focus[k]) && focus[k] >= 0 && focus[k] <= 1))
    throw new Error("rajaus: x, y, w ja h ovat osuuksia kuvasta (0–1)");
  if (focus.w <= 0 || focus.h <= 0 || focus.x + focus.w > 1.0001 || focus.y + focus.h > 1.0001)
    throw new Error("rajaus menee kuvan ulkopuolelle");
  return Object.fromEntries(keys.map((k) => [k, focus[k]]));
}

/** A focus box in source pixels on even numbers inside the frame, or null when too small. */
export function focusBox(focus, frameW, frameH) {
  if (!focus) return null;
  const even = (v) => Math.max(0, Math.floor(v / 2) * 2);
  const x = even(Math.round(focus.x * frameW)), y = even(Math.round(focus.y * frameH));
  const w = even(Math.min(Math.round(focus.w * frameW), frameW - x));
  const h = even(Math.min(Math.round(focus.h * frameH), frameH - y));
  if (w < FOCUS_MIN || h < FOCUS_MIN) return null;
  return { x, y, w, h };
}

/** The focus box cut out of the window and enlarged, so the service sees one big face. */
export async function cropFocus(cut, box, out) {
  const s = FOCUS_SIDE / Math.max(box.w, box.h);
  const w = Math.round((box.w * s) / 2) * 2, h = Math.round((box.h * s) / 2) * 2;
  await ffmpeg([
    "-i", cut, "-vf", `crop=${box.w}:${box.h}:${box.x}:${box.y},scale=${w}:${h}:flags=lanczos,setsar=1,format=yuv420p`,
    "-an", "-c:v", "libx264", "-preset", "medium", "-crf", "14", out,
  ]);
}

/** The synced crop scaled back and laid at its place on the window: a full frame again. */
export async function placeFocus(cut, synced, box, out) {
  await ffmpeg([
    "-i", cut, "-i", synced,
    "-filter_complex", `[1:v]scale=${box.w}:${box.h}:flags=lanczos,setsar=1[f];[0:v][f]overlay=${box.x}:${box.y}:shortest=1,format=yuv420p[v]`,
    "-map", "[v]", "-an", "-c:v", "libx264", "-preset", "medium", "-crf", "14", out,
  ]);
}

/** The user's own recordings in a scene, with their place on the clip's clock. */
export function ownLines(scene) {
  return performance(scene)
    .filter((x) => x.own)
    .map((x) => ({ file: x.file, at: x.start, seconds: x.seconds, talk: x.talk, laugh: x.laugh }));
}

/**
 * The part of the clip to sync: the talking plus a little air, run to a clip edge when close. Laughs are
 * not sent where they lie outside the talking; those inside the window become `holes`
 * (window-relative), where the original picture is kept.
 */
export function speechWindow(lines, clipSeconds) {
  if (!lines.length || !(clipSeconds > 0)) return null;
  const talk = lines.flatMap((l) => l.talk ?? [[l.at, l.at + l.seconds]]);
  if (!talk.length) return null;
  let start = Math.max(0, Math.min(...talk.map((t) => t[0])) - PAD);
  let end = Math.min(clipSeconds, Math.max(...talk.map((t) => t[1])) + PAD);
  if (end - start <= 0.3) return null;
  if (start <= EDGE_SNAP) start = 0;
  if (clipSeconds - end <= EDGE_SNAP) end = clipSeconds;
  const holes = lines
    .flatMap((l) => l.laugh ?? [])
    .filter(([a, b]) => b > start && a < end)
    .map(([a, b]) => [round(Math.max(0, a - start)), round(Math.min(end, b) - start)]);
  const w = { start: round(start), end: round(end), length: round(end - start), whole: start === 0 && end === clipSeconds };
  if (holes.length) w.holes = holes;
  return w;
}

const round = (x) => Math.round(x * 1000) / 1000;

/** The recorded lines laid on silence, on the window's clock (what the lips follow). */
export async function driveAudio(files, lines, window, out) {
  const args = [];
  const parts = [];
  lines.forEach((l, i) => {
    args.push("-i", files[i]);
    const delay = Math.max(0, Math.round((l.at - window.start) * 1000));
    const cut = Math.max(0, window.start - l.at);
    parts.push(`[${i}:a]aresample=48000,aformat=channel_layouts=mono,atrim=start=${cut.toFixed(3)},asetpts=PTS-STARTPTS,adelay=${delay}:all=1[a${i}]`);
  });
  const mix = lines.map((_, i) => `[a${i}]`).join("");
  const graph = `${parts.join(";")};${mix}amix=inputs=${lines.length}:normalize=0,apad,atrim=duration=${window.length}[out]`;
  await ffmpeg([...args, "-filter_complex", graph, "-map", "[out]", "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", out]);
}

/** One ElevenLabs Lipsync job: video + audio in, the synced video out (the job is then deleted). */
export async function elevenLipsync({ video, audio, onProgress }) {
  const headers = { "xi-api-key": key("elevenlabs") };
  const form = new FormData();
  form.append("video_file", new Blob([video], { type: "video/mp4" }), "clip.mp4");
  form.append("audio_file", new Blob([audio], { type: "audio/wav" }), "line.wav");
  form.append("model_id", LIPSYNC_MODEL);
  const job = await request("ElevenLabs", API, { method: "POST", headers, body: form, timeout: 300_000 }).catch((err) => {
    if (err.status === 401 && /lipsync/i.test(err.message))
      throw new ProviderError("ElevenLabs", "API-avaimelta puuttuu Lipsync-oikeus. Lisää se ElevenLabsissa: Developers → API Keys → avaimen muokkaus → Lipsync: Write (tai tee uusi avain, jolla oikeus on).", { status: 401 });
    throw err;
  });
  if (!job?.lipsync_id) throw new ProviderError("ElevenLabs", "huulisynkka ei käynnistynyt");
  try {
    const url = await poll(
      "ElevenLabs",
      async () => {
        const r = await request("ElevenLabs", `${API}/${encodeURIComponent(job.lipsync_id)}`, { headers });
        if (r.status === "completed") {
          if (!r.outputs?.synced_video) throw new ProviderError("ElevenLabs", "valmis ilman videota");
          return r.outputs.synced_video;
        }
        if (r.status === "failed" || r.status === "rejected") throw new ProviderError("ElevenLabs", `huulisynkka ${r.status === "rejected" ? "hylättiin" : "epäonnistui"}: ${describe(r.error ?? r.status)}`);
        return undefined;
      },
      { interval: 5000, timeout: 40 * 60_000, onTick: onProgress },
    );
    return await download("ElevenLabs", url);
  } finally {
    // The clip shows the user's face: do not leave it on the service once it is downloaded.
    await request("ElevenLabs", `${API}/${encodeURIComponent(job.lipsync_id)}`, { method: "DELETE", headers }).catch(() => {});
  }
}

async function videoSize(file) {
  const { stdout } = await run(FFPROBE, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0:s=x", file]);
  const [w, h] = String(stdout).trim().split("x").map(Number);
  return { w, h };
}

/**
 * Where the sync changed the picture: the mean difference between the original and the synced
 * window on a small grid, the strongest connected patch of change, grown by a margin. Returns a
 * box in source pixels, or null when nothing changed.
 */
export async function changedRegion(original, synced, { gridW = 192 } = {}) {
  const { w, h } = await videoSize(original);
  const gw = gridW;
  const gh = Math.max(2, Math.round((gridW * h) / w / 2) * 2);
  const { stdout } = await run(
    FFMPEG,
    [
      "-hide_banner", "-loglevel", "error", "-i", original, "-i", synced,
      "-filter_complex", `[0:v]fps=6,scale=${gw}:${gh},format=gray[a];[1:v]fps=6,scale=${gw}:${gh},format=gray[b];[a][b]blend=all_mode=difference,format=gray[d]`,
      "-map", "[d]", "-f", "rawvideo", "-pix_fmt", "gray", "-",
    ],
    { binary: true },
  );
  const buf = stdout;
  const n = gw * gh;
  const frames = Math.floor(buf.length / n);
  if (!frames) return null;
  const mean = new Float32Array(n);
  for (let f = 0; f < frames; f++) for (let i = 0; i < n; i++) mean[i] += buf[f * n + i] / frames;
  let max = 0;
  for (const v of mean) max = Math.max(max, v);
  const threshold = Math.max(4, max * 0.3);
  if (max < 4) return null;
  // Connected patches (8-neighbour) of strong change; keep the one with the most change.
  const label = new Int32Array(n).fill(-1);
  let best = null;
  for (let s = 0; s < n; s++) {
    if (label[s] !== -1 || mean[s] < threshold) continue;
    const stack = [s];
    label[s] = s;
    let sum = 0, x0 = gw, y0 = gh, x1 = 0, y1 = 0;
    while (stack.length) {
      const i = stack.pop();
      const x = i % gw, y = (i - x) / gw;
      sum += mean[i];
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
          const j = ny * gw + nx;
          if (label[j] === -1 && mean[j] >= threshold) { label[j] = s; stack.push(j); }
        }
    }
    if (!best || sum > best.sum) best = { sum, x0, y0, x1, y1 };
  }
  if (!best) return null;
  // Grow by 60 % of the patch (at least 6 % of the frame) so the whole jaw and chin come along.
  const bw = best.x1 - best.x0 + 1, bh = best.y1 - best.y0 + 1;
  const mx = Math.max(bw * 0.6, gw * 0.06), my = Math.max(bh * 0.6, gh * 0.06);
  const sx = w / gw, sy = h / gh;
  const even = (v) => Math.max(0, Math.floor(v / 2) * 2);
  const x = even((best.x0 - mx) * sx), y = even((best.y0 - my) * sy);
  const x2 = Math.min(w, Math.ceil((best.x1 + 1 + mx) * sx)), y2 = Math.min(h, Math.ceil((best.y1 + 1 + my) * sy));
  return { x, y, w: even(x2 - x), h: even(y2 - y), frameW: w, frameH: h };
}

/** Lays the synced region over the original clip for the window, feathered in space and time. */
export async function compositeSynced(original, synced, region, window, out) {
  const { x, y, w, h } = region;
  const feather = Math.max(4, Math.round(Math.min(w, h) * 0.18));
  const fades = [];
  if (window.start > 0.01) fades.push(`fade=t=in:st=0:d=${EDGE_FADE}:alpha=1`);
  const clipEnd = await probeDuration(original);
  if (clipEnd && window.end < clipEnd - 0.01) fades.push(`fade=t=out:st=${Math.max(0, window.length - EDGE_FADE).toFixed(3)}:d=${EDGE_FADE}:alpha=1`);
  // Laughs inside the window: the filmed (laughing) face shows through, with a short ramp.
  const holes = (window.holes ?? []).map(([a, b]) => `*clip(max(${a.toFixed(3)}-T\\,T-${b.toFixed(3)})/${HOLE_RAMP}\\,0\\,1)`).join("");
  const alpha = `255*clip(min(min(X\\,W-1-X)\\,min(Y\\,H-1-Y))/${feather}\\,0\\,1)${holes}`;
  const patch = [
    `[1:v]crop=${w}:${h}:${x}:${y}`,
    "format=yuva444p",
    `geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='${alpha}'`,
    ...fades,
    `setpts=PTS-STARTPTS+${window.start.toFixed(3)}/TB[p]`,
  ].join(",");
  await ffmpeg([
    "-i", original, "-i", synced,
    "-filter_complex", `${patch};[0:v][p]overlay=${x}:${y}:eof_action=pass,format=yuv420p[v]`,
    "-map", "[v]", "-map", "0:a?",
    "-c:v", "libx264", "-preset", "medium", "-crf", "16", "-c:a", "copy", "-movflags", "+faststart",
    out,
  ]);
}

/**
 * The whole step for one clip: window, drive audio, sync, region, composite. `sync` is the
 * service call (replaceable in tests). Returns the finished clip's buffer and what was done.
 */
export async function lipsyncClip({ clipFile, scene, projectId, polish, focus, sync = elevenLipsync, onProgress }) {
  const lines = ownLines(scene);
  if (!lines.length) throw new ProviderError("ElevenLabs", "kohtauksessa ei ole omaa äänitystä, jota huulet seuraisivat");
  const clipSeconds = await probeDuration(clipFile);
  const window = speechWindow(lines, clipSeconds);
  if (!window) throw new ProviderError("ElevenLabs", "repliikki ei osu klipin ajalle");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vt-lips-"));
  try {
    const cut = path.join(dir, "window.mp4");
    await toMp4(clipFile, cut, window.whole ? {} : { start: window.start, length: window.length });
    const files = [];
    for (const l of lines) {
      const f = store.projectFile(projectId, l.file);
      files.push(polish ? await polished(f, polish) : f);
    }
    const wav = path.join(dir, "drive.wav");
    await driveAudio(files, lines, window, wav);
    // A small face among others: send only the speaker's head, enlarged, and put it back after.
    const frame = focus ? await videoSize(cut) : null;
    const box = focus ? focusBox(focus, frame.w, frame.h) : null;
    let sent = cut;
    if (box) {
      sent = path.join(dir, "focus.mp4");
      await cropFocus(cut, box, sent);
    }
    const received = path.join(dir, box ? "synced-focus.mp4" : "synced.mp4");
    await fs.writeFile(received, await sync({ video: await fs.readFile(sent), audio: await fs.readFile(wav), onProgress }));
    let synced = received;
    if (box) {
      synced = path.join(dir, "synced.mp4");
      await placeFocus(cut, received, box, synced);
    }
    const region = await changedRegion(cut, synced);
    const out = path.join(dir, "out.mp4");
    if (region) await compositeSynced(clipFile, synced, region, window, out);
    else await toMp4(clipFile, out);
    return { buffer: await fs.readFile(out), window, region, focus: box };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
