// ffmpeg helpers: availability, running, probing, and frame sizes per aspect ratio.
import { spawn } from "node:child_process";
import fs from "node:fs";
import { FFMPEG, FFPROBE } from "./env.js";

export const ASPECTS = {
  "16:9": { w: 1280, h: 720 },
  "9:16": { w: 720, h: 1280 },
  "1:1": { w: 1080, h: 1080 },
  "4:5": { w: 1080, h: 1350 },
};

export function frameSize(aspect) {
  return ASPECTS[aspect] ?? ASPECTS["16:9"];
}

/** Image size rounded to a multiple of 32, long side `long` (for image APIs that take w/h). */
export function imageSize(aspect, long = 1440) {
  const { w, h } = frameSize(aspect);
  const scale = long / Math.max(w, h);
  const r = (n) => Math.max(256, Math.round((n * scale) / 32) * 32);
  return { width: r(w), height: r(h) };
}

/** Runs a program; `binary` keeps stdout as a Buffer (raw frames) instead of text. */
export function run(cmd, args, { cwd, timeout = 30 * 60_000, binary = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, windowsHide: true });
    let stderr = "";
    let stdout = "";
    const chunks = [];
    const timer = setTimeout(() => child.kill("SIGKILL"), timeout);
    child.stdout.on("data", (d) => (binary ? chunks.push(d) : (stdout += d)));
    child.stderr.on("data", (d) => {
      stderr += d;
      if (stderr.length > 200_000) stderr = stderr.slice(-100_000);
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(new Error(`${cmd} ei käynnistynyt: ${err.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout: binary ? Buffer.concat(chunks) : stdout, stderr });
      else reject(new Error(`${cmd} päättyi koodilla ${code}: ${stderr.split("\n").filter(Boolean).slice(-4).join(" | ")}`));
    });
  });
}

export const ffmpeg = (args, opts) => run(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", ...args], opts);

let available = null;
export async function ffmpegAvailable() {
  if (available !== null) return available;
  try {
    const { stdout } = await run(FFMPEG, ["-hide_banner", "-version"], { timeout: 10_000 });
    available = stdout.split("\n")[0].trim();
  } catch {
    available = false;
  }
  return available;
}

const loudnessCache = new Map();

/** Integrated loudness of a file in LUFS (EBU R128), or null if it cannot be measured. */
export async function loudness(file) {
  let key;
  try {
    key = `${file}:${fs.statSync(file).mtimeMs}`;
  } catch {
    return null;
  }
  if (loudnessCache.has(key)) return loudnessCache.get(key);
  let value = null;
  try {
    const { stderr } = await run(FFMPEG, ["-hide_banner", "-nostats", "-i", file, "-af", "ebur128", "-f", "null", "-"], { timeout: 120_000 });
    const summary = stderr.slice(stderr.lastIndexOf("Summary:"));
    const m = summary.match(/I:\s+(-?[\d.]+) LUFS/);
    if (m && Number.isFinite(Number(m[1])) && Number(m[1]) > -70) value = Number(m[1]);
  } catch {
    value = null;
  }
  loudnessCache.set(key, value);
  return value;
}

export async function probeDuration(file) {
  try {
    const { stdout } = await run(FFPROBE, ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file], {
      timeout: 30_000,
    });
    const d = Number.parseFloat(stdout.trim());
    return Number.isFinite(d) ? d : null;
  } catch {
    return null;
  }
}

/** Ken Burns clip (slow zoom) from a still image: the mock video and the export's stills. */
export function kenBurnsArgs(input, output, { seconds, aspect, fps = 30, zoomIn = true }) {
  const { w, h } = frameSize(aspect);
  const frames = Math.max(1, Math.round(seconds * fps));
  // Zoom factor per frame, eased in and out so the move starts and stops softly.
  const p = `(0.5-0.5*cos(PI*min(in/${Math.max(1, frames - 1)},1)))`;
  const z = zoomIn ? `(1+0.12*${p})` : `(1.12-0.12*${p})`;
  // perspective samples the source at sub-pixel corners (cubic), so the picture glides; zoompan
  // crops whole pixels and made the frame tremble. Worked at twice the size, then scaled down.
  const W = w * 2;
  const H = h * 2;
  const c = (sx, sy) => [`${W / 2}${sx}${W / 2}/${z}`, `${H / 2}${sy}${H / 2}/${z}`];
  const [x0, y0] = c("-", "-");
  const [x1, y1] = c("+", "-");
  const [x2, y2] = c("-", "+");
  const [x3, y3] = c("+", "+");
  const vf = [
    `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos`,
    `crop=${W}:${H}`,
    `perspective=x0='${x0}':y0='${y0}':x1='${x1}':y1='${y1}':x2='${x2}':y2='${y2}':x3='${x3}':y3='${y3}':interpolation=cubic:eval=frame`,
    `scale=${w}:${h}:flags=lanczos`,
    "format=yuv420p",
  ].join(",");
  return ["-loop", "1", "-framerate", String(fps), "-i", input, "-vf", vf, "-frames:v", String(frames), "-r", String(fps), "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-an", output];
}

// --- uploads and edits ---------------------------------------------------------------------

export const IMAGE_TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
export const VIDEO_TYPES = { "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm", "video/x-matroska": "mkv" };
export const UPLOAD_TYPES = { ...IMAGE_TYPES, ...VIDEO_TYPES };

/** Kind of a media type: "image", "video" or null. */
export function mediaKind(mime) {
  if (IMAGE_TYPES[mime]) return "image";
  if (VIDEO_TYPES[mime]) return "video";
  return null;
}

/**
 * Re-encodes any video to H.264/AAC MP4 with even dimensions (what every video API accepts).
 * `start`/`length` cut a segment; `maxSeconds` caps the length.
 */
export async function toMp4(input, output, { start = 0, length = null, maxSeconds = null } = {}) {
  let len = length && length > 0 ? length : null;
  if (maxSeconds) len = Math.min(len ?? maxSeconds, maxSeconds);
  const args = [];
  if (start > 0) args.push("-ss", String(start));
  args.push("-i", input);
  if (len) args.push("-t", String(len));
  args.push(
    "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
    "-c:a", "aac", "-b:a", "160k",
    "-movflags", "+faststart",
    output,
  );
  await ffmpeg(args);
}

/** A JPEG still from a video (for thumbnails and as an image reference). */
export async function posterFrame(input, output, at = 0.5) {
  const d = await probeDuration(input);
  const t = d && d > at * 2 ? at : 0;
  await ffmpeg(["-ss", String(t), "-i", input, "-frames:v", "1", "-vf", "scale='min(1280,iw)':-2", "-q:v", "3", output]);
}
