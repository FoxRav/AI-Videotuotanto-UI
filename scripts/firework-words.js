// Firework words: over a still background, one firework burst per word. Each burst flashes,
// lights up the sky, throws sparks that fall away, and sends the rest of its sparks into the
// letters of its word, which then stay in the sky twinkling, crackling and dripping sparks.
// Renders a silent MP4 for a scene; its sounds (one bang per word) live in the soundtrack.
//
// Run: node scripts/firework-words.js <spec.json> [--frame <seconds> <out.png>]
//
// spec: { background, out, width, height, fps, seconds, font, maxLineWidth, lineGap, top,
//         seed, words: [{ text, line, at, color: [r,g,b] | "multi", size?: "small"|"big" }] }
// Colours are 0–1 floats. `top` is the centre height of the first line, in pixels.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const FFMPEG = process.env.FFMPEG || "ffmpeg";
const MULTI = [
  [1.0, 0.78, 0.3],
  [1.0, 0.25, 0.2],
  [0.3, 1.0, 0.4],
  [0.35, 0.6, 1.0],
  [0.9, 0.4, 1.0],
  [1.0, 0.55, 0.15],
  [1.0, 1.0, 1.0],
];

/** Small seeded random generator (mulberry32), so a render is the same every time. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const esc = (p) => p.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");

function ffmpegSync(args) {
  const r = spawnSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", ...args], { maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`ffmpeg: ${r.stderr}`);
  return r.stdout;
}

/** The text drawn white on black at (x, y) (drawtext's top-left), as a grey bitmap. */
function textMask(text, { font, size, x, y, w, h, tmp }) {
  const file = path.join(tmp, `t${Math.random().toString(36).slice(2)}.txt`);
  fs.writeFileSync(file, text, "utf8");
  const draw = `drawtext=fontfile='${esc(font)}':textfile='${esc(file)}':fontsize=${size}:fontcolor=white:x=${x}:y=${y}`;
  const out = ffmpegSync(["-f", "lavfi", "-i", `color=c=black:s=${w}x${h}`, "-vf", draw, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-"]);
  fs.rmSync(file, { force: true });
  return out;
}

function bbox(mask, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (mask[y * w + x] > 100) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return x1 < 0 ? null : { x0, y0, x1, y1, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Places every word: font size from the widest line, lines centred, words at their real advance. */
function layout(spec, tmp) {
  const { width: W, height: H, font } = spec;
  const lines = [];
  for (const wd of spec.words) (lines[wd.line] ??= []).push(wd);
  const probe = (text, size) => bbox(textMask(text, { font, size, x: 40, y: 40, w: 3000, h: 400, tmp }), 3000, 400);
  const widest = Math.max(...lines.map((ws) => probe(ws.map((x) => x.text).join(" "), 100).w));
  const size = Math.floor((100 * spec.maxLineWidth) / widest);
  const space = probe("H H", size).w - 2 * probe("H", size).w;
  const cap = probe("H", size);
  const placed = [];
  lines.forEach((ws, li) => {
    const boxes = ws.map((wd) => ({ wd, b: probe(wd.text, size) }));
    const total = boxes.reduce((n, x) => n + x.b.w, 0) + space * (boxes.length - 1);
    let cursor = (W - total) / 2;
    const centreY = spec.top + li * size * spec.lineGap;
    const y = Math.round(centreY - (cap.y0 - 40 + cap.h / 2));
    for (const { wd, b } of boxes) {
      const x = Math.round(cursor - (b.x0 - 40));
      const mask = textMask(wd.text, { font, size, x, y, w: W, h: H, tmp });
      placed.push({ ...wd, mask, box: bbox(mask, W, H) });
      cursor += b.w + space;
    }
  });
  return { size, placed };
}

/** Points on the letters: a jittered grid over the bright pixels of the word's mask. */
function letterPoints(mask, W, box, step, rand) {
  const pts = [];
  for (let y = box.y0; y <= box.y1; y += step)
    for (let x = box.x0; x <= box.x1; x += step) {
      const px = Math.round(x + (rand() - 0.5) * step * 0.8);
      const py = Math.round(y + (rand() - 0.5) * step * 0.8);
      if (mask[py * W + px] > 140) pts.push([px + (rand() - 0.5), py + (rand() - 0.5)]);
    }
  return pts;
}

/** Everything that happens, worked out once: bursts with their letter sparks, debris and drips. */
function plan(spec, placed) {
  const rand = rng(spec.seed ?? 7);
  return placed.map((wd, i) => {
    const big = wd.size === "big";
    const small = wd.size === "small";
    const colourOf = () => (wd.color === "multi" ? MULTI[Math.floor(rand() * MULTI.length)] : wd.color);
    const cx = (wd.box.x0 + wd.box.x1) / 2;
    const cy = (wd.box.y0 + wd.box.y1) / 2;
    const letters = letterPoints(wd.mask, spec.width, wd.box, spec.step ?? 3, rand).map(([x, y]) => {
      const dx = x - cx, dy = y - cy;
      const d = Math.hypot(dx, dy) || 1;
      return {
        x, y,
        sx: cx + (rand() - 0.5) * 8,
        sy: cy + (rand() - 0.5) * 8,
        nx: -dy / d, ny: dx / d,
        arc: (rand() - 0.5) * 0.35 * d,
        delay: rand() * 0.07,
        fly: 0.42 + rand() * 0.3,
        c: colourOf(),
        f: 3 + rand() * 7,
        ph: rand() * Math.PI * 2,
        glints: Array.from({ length: 3 }, () => wd.at + 0.6 + rand() * (spec.seconds - wd.at)),
        size: 0.8 + rand() * 0.5,
      };
    });
    const debris = Array.from({ length: big ? 700 : small ? 140 : 300 }, () => {
      const a = rand() * Math.PI * 2;
      const v = (big ? 320 : small ? 180 : 240) + rand() * (big ? 480 : small ? 200 : 320);
      return { vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.6 + rand() * (big ? 1.4 : 0.9), c: colourOf(), crackle: rand() < 0.35, f: 10 + rand() * 20 };
    });
    const drips = [];
    const rate = big ? 30 : 10 + Math.min(10, letters.length / 60);
    for (let t = wd.at + 0.7; t < spec.seconds; t += -Math.log(1 - rand() * 0.999) / rate) {
      const p = letters[Math.floor(rand() * letters.length)];
      if (p) drips.push({ t0: t, x: p.x, y: p.y, vx: (rand() - 0.5) * 30, vy: 15 + rand() * 45, life: 0.5 + rand() * 0.7, c: p.c });
    }
    return { ...wd, i, cx, cy, big, small, letters, debris, drips };
  });
}

const easeOutBack = (u) => {
  const s = 0.9;
  const v = u - 1;
  return 1 + v * v * ((s + 1) * v + s);
};

/** One frame at time t: sky lit by the flashes, sparks splatted, bloomed and screened on top. */
function renderFrame(t, bursts, bg, spec) {
  const { width: W, height: H } = spec;
  const P = new Float32Array(W * H * 3);
  const splat = (x, y, c, k, r = 1) => {
    const xi = Math.round(x), yi = Math.round(y);
    if (xi < 2 || yi < 2 || xi >= W - 2 || yi >= H - 2 || k <= 0) return;
    const rr = r <= 1 ? 1 : 2;
    for (let dy = -rr; dy <= rr; dy++)
      for (let dx = -rr; dx <= rr; dx++) {
        const wgt = k * Math.exp(-(dx * dx + dy * dy) / (0.9 * r * r));
        const o = ((yi + dy) * W + xi + dx) * 3;
        P[o] += c[0] * wgt;
        P[o + 1] += c[1] * wgt;
        P[o + 2] += c[2] * wgt;
      }
  };
  const glow = (x, y, c, k, radius) => {
    const r = Math.ceil(radius * 3.5);
    for (let yy = Math.max(0, Math.round(y) - r); yy < Math.min(H, Math.round(y) + r); yy++)
      for (let xx = Math.max(0, Math.round(x) - r); xx < Math.min(W, Math.round(x) + r); xx++) {
        const d2 = (xx - x) ** 2 + (yy - y) ** 2;
        const wgt = k * Math.exp(-d2 / (2 * radius * radius));
        if (wgt < 0.003) continue;
        const o = (yy * W + xx) * 3;
        P[o] += c[0] * wgt;
        P[o + 1] += c[1] * wgt;
        P[o + 2] += c[2] * wgt;
      }
  };
  const WHITE = [1, 0.97, 0.9];
  const light = [];
  for (const b of bursts) {
    const age = t - b.at;
    if (age < 0) continue;
    const tint = b.color === "multi" ? [1, 0.9, 0.8] : b.color;
    // Flash: a white-hot core and a wide soft glow, and the sky lit around the burst.
    if (age < 0.3) glow(b.cx, b.cy, WHITE, (b.big ? 3.5 : 2.2) * Math.exp(-age / 0.04), b.big ? 18 : 11);
    if (age < 1.5) light.push({ x: b.cx, y: b.cy, k: (b.big ? 0.6 : b.small ? 0.2 : 0.32) * Math.exp(-age / 0.28), c: tint });
    // Debris: thrown out, slowed by the air, pulled down, crackling out at the end.
    for (const d of b.debris) {
      if (age > d.life) continue;
      const drag = 2.2;
      for (let s = 0; s < 6; s++) {
        const a = Math.max(0, age - s * 0.016);
        const e = (1 - Math.exp(-drag * a)) / drag;
        const x = b.cx + d.vx * e;
        const y = b.cy + d.vy * e + 0.5 * 160 * a * a;
        const fade = 1 - a / d.life;
        let k = (age < 0.15 ? 1.4 : 1.3) * fade * (1 - s * 0.15);
        if (d.crackle && a > d.life * 0.6) k *= Math.sin(a * d.f * 6.28) > 0.3 ? 2.2 : 0.15;
        const c = age < 0.12 ? WHITE : d.c;
        splat(x, y, c, k * 0.6, 1);
      }
    }
    // Letter sparks: from the burst along a slight curve into their place, white-hot to colour.
    for (const p of b.letters) {
      const u = Math.min(1, Math.max(0, (age - p.delay) / p.fly));
      if (age < p.delay) continue;
      const hot = Math.max(0, 1 - u * 1.6);
      const c = [p.c[0] + (WHITE[0] - p.c[0]) * hot, p.c[1] + (WHITE[1] - p.c[1]) * hot, p.c[2] + (WHITE[2] - p.c[2]) * hot];
      if (u < 1) {
        for (let s = 0; s < 6; s++) {
          const us = Math.max(0, Math.min(1, (age - p.delay - s * 0.014) / p.fly));
          const e = easeOutBack(us);
          const x = p.sx + (p.x - p.sx) * e + p.nx * p.arc * Math.sin(Math.PI * Math.min(1, e));
          const y = p.sy + (p.y - p.sy) * e + p.ny * p.arc * Math.sin(Math.PI * Math.min(1, e));
          splat(x, y, c, 0.36 * (1 - s * 0.15), 1);
        }
      } else {
        const settle = Math.max(0, 1 - (age - p.delay - p.fly) / 0.5);
        let k = (0.82 + 0.22 * Math.sin(t * p.f * 6.28 + p.ph)) * (1 + 0.6 * settle);
        for (const g of p.glints) if (t >= g && t < g + 0.09) k += 2.4 * (1 - (t - g) / 0.09);
        splat(p.x, p.y, k > 1.8 ? WHITE : c, k * 1.25 * p.size, 1);
      }
    }
    // Drips: sparks falling off the letters.
    for (const d of b.drips) {
      const a = t - d.t0;
      if (a < 0 || a > d.life) continue;
      for (let s = 0; s < 3; s++) {
        const as = Math.max(0, a - s * 0.02);
        splat(d.x + d.vx * as, d.y + d.vy * as + 0.5 * 220 * as * as, d.c, 0.7 * (1 - a / d.life) * (1 - s * 0.3), 1);
      }
    }
  }
  bloom(P, W, H);
  // Sky lit by the flashes, then the sparks screened over it.
  const out = Buffer.alloc(W * H * 3);
  for (let y = 0, o = 0; y < H; y++)
    for (let x = 0; x < W; x++, o += 3) {
      let lr = 0, lg = 0, lb = 0;
      for (const l of light) {
        const f = l.k / (1 + ((x - l.x) ** 2 + (y - l.y) ** 2) / (420 * 420));
        lr += f * l.c[0];
        lg += f * l.c[1];
        lb += f * l.c[2];
      }
      for (let ch = 0; ch < 3; ch++) {
        const L = ch === 0 ? lr : ch === 1 ? lg : lb;
        const base = Math.min(1, (bg[o + ch] / 255) * (1 + 1.6 * L) + 0.05 * L);
        const spark = 1 - Math.exp(-P[o + ch] * 1.15);
        out[o + ch] = Math.round(255 * (1 - (1 - base) * (1 - spark)));
      }
    }
  return out;
}

/** Bloom: a blurred copy of the sparks (quarter size, two widths) added back, so they glow. */
function bloom(P, W, H) {
  const w = W >> 2, h = H >> 2;
  const small = new Float32Array(w * h * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 3, s = ((y >> 2) * w + (x >> 2)) * 3;
      small[s] += P[o] / 16;
      small[s + 1] += P[o + 1] / 16;
      small[s + 2] += P[o + 2] / 16;
    }
  const blur = (src, sigma) => {
    const r = Math.ceil(sigma * 3);
    const k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
    const sum = k.reduce((a, b) => a + b, 0);
    const tmp = new Float32Array(src.length), dst = new Float32Array(src.length);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        for (let ch = 0; ch < 3; ch++) {
          let a = 0;
          for (let i = -r; i <= r; i++) a += src[(y * w + Math.min(w - 1, Math.max(0, x + i))) * 3 + ch] * k[i + r];
          tmp[(y * w + x) * 3 + ch] = a / sum;
        }
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        for (let ch = 0; ch < 3; ch++) {
          let a = 0;
          for (let i = -r; i <= r; i++) a += tmp[(Math.min(h - 1, Math.max(0, y + i)) * w + x) * 3 + ch] * k[i + r];
          dst[(y * w + x) * 3 + ch] = a / sum;
        }
    return dst;
  };
  const near = blur(small, 1.2);
  const far = blur(small, 5);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 3;
      // Bilinear lookup in the quarter-size buffers.
      const fx = Math.min(w - 1.001, Math.max(0, x / 4 - 0.375)), fy = Math.min(h - 1.001, Math.max(0, y / 4 - 0.375));
      const x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0;
      for (let ch = 0; ch < 3; ch++) {
        const at = (buf, xx, yy) => buf[(yy * w + xx) * 3 + ch];
        const lerp = (buf) =>
          (at(buf, x0, y0) * (1 - ax) + at(buf, x0 + 1, y0) * ax) * (1 - ay) + (at(buf, x0, y0 + 1) * (1 - ax) + at(buf, x0 + 1, y0 + 1) * ax) * ay;
        P[o + ch] += 2.2 * lerp(near) + 2.6 * lerp(far);
      }
    }
}

async function main() {
  const [specFile, flag, at, png] = process.argv.slice(2);
  const spec = { width: 1280, height: 720, fps: 24, lineGap: 1.3, ...JSON.parse(fs.readFileSync(specFile, "utf8")) };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fwords-"));
  try {
    const { size, placed } = layout(spec, tmp);
    const bursts = plan(spec, placed);
    console.log(`font ${size}px, sparks per word: ${bursts.map((b) => `${b.text} ${b.letters.length}`).join(", ")}`);
    const bg = ffmpegSync(["-i", spec.background, "-vf", `scale=${spec.width}:${spec.height}`, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
    if (flag === "--frame") {
      const frame = renderFrame(Number(at), bursts, bg, spec);
      const raw = path.join(tmp, "f.rgb");
      fs.writeFileSync(raw, frame);
      ffmpegSync(["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${spec.width}x${spec.height}`, "-i", raw, png]);
      return;
    }
    const frames = Math.round(spec.seconds * spec.fps);
    const enc = spawn(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${spec.width}x${spec.height}`, "-r", String(spec.fps), "-i", "-",
      "-c:v", "libx264", "-preset", "slow", "-crf", "14", "-pix_fmt", "yuv420p", spec.out], { stdio: ["pipe", "inherit", "inherit"] });
    for (let n = 0; n < frames; n++) {
      const frame = renderFrame(n / spec.fps, bursts, bg, spec);
      if (!enc.stdin.write(frame)) await new Promise((r) => enc.stdin.once("drain", r));
    }
    enc.stdin.end();
    await new Promise((r, j) => enc.on("close", (code) => (code === 0 ? r() : j(new Error(`ffmpeg ${code}`)))));
    console.log(`${frames} frames → ${spec.out}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
