// ffmpeg helpers: availability, running, probing, and frame sizes per aspect ratio.
import { spawn } from "node:child_process";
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

export function run(cmd, args, { cwd, timeout = 30 * 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, windowsHide: true });
    let stderr = "";
    let stdout = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeout);
    child.stdout.on("data", (d) => (stdout += d));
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
      if (code === 0) resolve({ stdout, stderr });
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
  const z = zoomIn ? `min(1+0.12*on/${frames},1.12)` : `max(1.12-0.12*on/${frames},1)`;
  const vf = [
    `scale=${w * 2}:${h * 2}:force_original_aspect_ratio=increase`,
    `crop=${w * 2}:${h * 2}`,
    `zoompan=z='${z}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${w}x${h}:fps=${fps}`,
    "format=yuv420p",
  ].join(",");
  return ["-loop", "1", "-i", input, "-vf", vf, "-frames:v", String(frames), "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-an", output];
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
