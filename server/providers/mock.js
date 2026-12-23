// Test engine ("Testitila"): runs the whole pipeline without API calls or cost.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { ffmpeg, ffmpegAvailable, frameSize, kenBurnsArgs } from "../media.js";
import { ProviderError } from "./http.js";

// --- text: split the story into scenes --------------------------------------------------

function sentences(story) {
  return story
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function mockText({ prompt, schema }) {
  if (!schema) return { text: "Testitila: ei oikeaa tekstiä.", usage: { model: "mock-writer" } };
  const input = JSON.parse(prompt.slice(prompt.indexOf("{")));
  const count = input.sceneCount ?? 6;
  const parts = sentences(input.story || "Tarina puuttuu.");
  const per = Math.max(1, Math.ceil(parts.length / count));
  const seconds = Math.max(2, Math.round((input.durationSeconds ?? count * 5) / count));
  const scenes = Array.from({ length: count }, (_, i) => {
    const text = parts.slice(i * per, (i + 1) * per).join(" ") || parts[parts.length - 1] || "";
    return {
      title: `Kohtaus ${i + 1}`,
      visual: `${text} (${input.style?.label ?? "tyyli"})`,
      motion: "Hidas kameran zoomaus sisään, hahmot liikkuvat luontevasti.",
      camera: input.camera ?? "",
      narration: text,
      caption: "",
      dialogue: [],
      seconds,
    };
  });
  const json = {
    title: input.title || "Nimetön video",
    logline: parts[0] ?? "",
    styleBible: `Testitila. ${input.style?.prompt ?? ""}`.trim(),
    characters: input.references?.length
      ? input.references.map((r) => ({ name: r.name, look: r.description || "viitekuvien mukaan" }))
      : [{ name: "Päähenkilö", look: "Testihahmo, ei oikeaa kuvausta." }],
    scenes,
  };
  return { text: JSON.stringify(json), json, usage: { model: "mock-writer" } };
}

// --- image: a colour gradient PNG (pure JS) ---------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function hashHue(text) {
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h % 360;
}

function hsl(h, s, l) {
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

export function gradientPng(width, height, seedText = "") {
  const hue = hashHue(seedText);
  const a = hsl(hue, 0.45, 0.32);
  const b = hsl((hue + 40) % 360, 0.55, 0.62);
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const t = (x / width) * 0.6 + (y / height) * 0.4;
      // a soft disc in the middle so motion is visible
      const dx = x / width - 0.5;
      const dy = y / height - 0.5;
      const disc = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) * 4) * 0.35;
      for (let c = 0; c < 3; c++) {
        raw[row + 1 + x * 3 + c] = Math.min(255, Math.round(a[c] + (b[c] - a[c]) * t + 255 * disc));
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export function mockImage({ prompt, aspect }) {
  const { w, h } = frameSize(aspect);
  return gradientPng(Math.round(w / 2), Math.round(h / 2), prompt);
}

/**
 * Test-mode edits and references, so the flow can be checked without cost: an edited picture
 * gets a colour shift, and reference pictures appear as small insets along the bottom.
 */
export async function mockImageInputs({ prompt, aspect, refs = [], source }) {
  const base = source ?? mockImage({ prompt, aspect });
  const thumbs = refs.flatMap((r) => r.images.slice(0, 1)).slice(0, 4);
  if ((!source && !thumbs.length) || !(await ffmpegAvailable())) return base;
  const { w, h } = frameSize(aspect);
  const W = Math.round(w / 2 / 2) * 2;
  const H = Math.round(h / 2 / 2) * 2;
  const th = Math.round(H / 4 / 2) * 2;
  const tw = Math.round((th * 3) / 4 / 2) * 2;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vt-mockimg-"));
  try {
    const inputs = [];
    await fs.writeFile(path.join(dir, "base.img"), base);
    inputs.push("-i", path.join(dir, "base.img"));
    for (const [i, t] of thumbs.entries()) {
      await fs.writeFile(path.join(dir, `r${i}.img`), t);
      inputs.push("-i", path.join(dir, `r${i}.img`));
    }
    const parts = [`[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}${source ? ",hue=h=55:s=1.6,eq=contrast=1.08" : ""}[b0]`];
    thumbs.forEach((_, i) => {
      parts.push(`[${i + 1}:v]scale=${tw}:${th}:force_original_aspect_ratio=decrease,pad=${tw}:${th}:(ow-iw)/2:(oh-ih)/2:color=black[r${i}]`);
      parts.push(`[b${i}][r${i}]overlay=${10 + i * (tw + 8)}:${H - th - 10}[b${i + 1}]`);
    });
    const out = path.join(dir, "out.png");
    await ffmpeg([...inputs, "-filter_complex", parts.join(";"), "-map", `[b${thumbs.length}]`, "-frames:v", "1", out]);
    return await fs.readFile(out);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

// --- video: Ken Burns from the image -------------------------------------------------------

export async function mockVideo({ prompt, image, seconds, aspect }) {
  if (!(await ffmpegAvailable())) throw new ProviderError("Testitila", "ffmpeg puuttuu: testivideo vaatii ffmpegin");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vt-mock-"));
  try {
    const input = path.join(dir, "in.png");
    const output = path.join(dir, "out.mp4");
    await fs.writeFile(input, image ?? mockImage({ prompt, aspect }));
    await ffmpeg(kenBurnsArgs(input, output, { seconds, aspect, zoomIn: hashHue(prompt) % 2 === 0 }));
    return await fs.readFile(output);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** Test-mode video edit: colour shift over the source clip (keeps its length and audio). */
export async function mockVideoEdit({ video }) {
  if (!(await ffmpegAvailable())) throw new ProviderError("Testitila", "ffmpeg puuttuu");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vt-mockedit-"));
  try {
    const input = path.join(dir, "in.mp4");
    const output = path.join(dir, "out.mp4");
    await fs.writeFile(input, video);
    await ffmpeg(["-i", input, "-vf", "hue=h=55:s=1.6,eq=contrast=1.08,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-c:a", "copy", output]);
    return await fs.readFile(output);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** Test-mode extension: holds the last frame for `seconds` more. */
export async function mockVideoExtend({ video, seconds }) {
  if (!(await ffmpegAvailable())) throw new ProviderError("Testitila", "ffmpeg puuttuu");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vt-mockext-"));
  try {
    const input = path.join(dir, "in.mp4");
    const output = path.join(dir, "out.mp4");
    await fs.writeFile(input, video);
    await ffmpeg(["-i", input, "-vf", `tpad=stop_mode=clone:stop_duration=${seconds},format=yuv420p`, "-af", `apad=pad_dur=${seconds}`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-c:a", "aac", output]);
    return await fs.readFile(output);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

// --- audio: a quiet tone as long as the narration would take ------------------------------

export function mockSpeech({ text }) {
  const seconds = Math.min(30, Math.max(1, text.length / 15));
  const rate = 22050;
  const n = Math.round(seconds * rate);
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const env = Math.min(1, i / 2000, (n - i) / 2000);
    const s = Math.sin((2 * Math.PI * 220 * i) / rate) * 0.08 * env * (0.6 + 0.4 * Math.sin(i / 1800));
    data.writeInt16LE(Math.round(s * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return { buffer: Buffer.concat([header, data]), ext: "wav" };
}
