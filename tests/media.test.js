// Still-picture motion: the Ken Burns move must glide, not tremble (no frame steps backwards).
// The burst title must stay hidden until its moment, grow out and stay.
// Joined scenes keep sound and picture together at every cut.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FFMPEG } from "../server/env.js";
import { kenBurnsArgs } from "../server/media.js";
import { joinSegments } from "../server/render.js";
import { applyTitleCard, titleCardOf, titleFont } from "../server/titlecard.js";

const hasFfmpeg = spawnSync(FFMPEG, ["-version"], { windowsHide: true }).status === 0;

test("Ken Burns zoom moves smoothly frame to frame", { skip: !hasFfmpeg && "ffmpeg puuttuu", timeout: 120_000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vt-kb-"));
  try {
    const img = path.join(dir, "edge.png");
    const out = path.join(dir, "kb.mp4");
    // Dark left part, light right part: the edge moves outwards as the picture zooms in.
    spawnSync(FFMPEG, ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=0x202020:s=1536x864,drawbox=x=480:y=0:w=1056:h=864:c=0xe0e0e0:t=fill", "-frames:v", "1", img], { windowsHide: true });
    const r = spawnSync(FFMPEG, ["-y", "-v", "error", ...kenBurnsArgs(img, out, { seconds: 2, aspect: "16:9", fps: 30, zoomIn: true })], { windowsHide: true });
    assert.equal(r.status, 0, String(r.stderr));
    const raw = spawnSync(FFMPEG, ["-v", "error", "-i", out, "-vf", "format=gray,crop=1280:2:0:360,scale=1280:1", "-f", "rawvideo", "-"], { windowsHide: true, maxBuffer: 1 << 26 }).stdout;
    const pos = [];
    for (let f = 0; (f + 1) * 1280 <= raw.length; f++) {
      const row = raw.subarray(f * 1280, f * 1280 + 1280);
      let dark = 0;
      for (let x = 100; x < 1000; x++) dark += 1 - (row[x] - 0x20) / (0xe0 - 0x20);
      pos.push(dark); // edge position in pixels, sub-pixel precise
    }
    assert.equal(pos.length, 60);
    const steps = pos.slice(1).map((p, i) => p - pos[i]);
    const backwards = steps.filter((d) => d > 0.1).length; // zooming in only moves the edge left (0.1: encoder noise)
    const jerk = Math.max(...steps.slice(1).map((d, i) => Math.abs(d - steps[i])));
    assert.equal(backwards, 0, `steps ${steps.map((d) => d.toFixed(2)).join(" ")}`);
    assert.ok(jerk < 0.4, `jerk ${jerk.toFixed(2)} px`);
    assert.ok(pos[0] - pos.at(-1) > 15, "the picture zooms");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("burst title: hidden before its moment, grows out, then stays", { skip: (!hasFfmpeg || !titleFont()) && "ffmpeg tai fontti puuttuu", timeout: 120_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vt-tc-"));
  try {
    const src = path.join(dir, "in.mp4");
    const out = path.join(dir, "out.mp4");
    spawnSync(FFMPEG, ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=0x0a1030:s=640x360:r=30:d=3", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", "3", "-c:v", "libx264", "-c:a", "aac", "-shortest", src], { windowsHide: true });
    const card = titleCardOf({ titleCard: { text: "Hyvää joulua\nja hyvää vuotta!", at: 1 } });
    assert.deepEqual(card, { lines: ["Hyvää joulua", "ja hyvää vuotta!"], at: 1, y: 0.42 });
    assert.equal(titleCardOf({ titleCard: { text: "  \n " } }), null);
    await applyTitleCard(src, out, card, { w: 640, h: 360, fps: 30, seconds: 3 });
    // Bright text pixels in a band through the card: how many, and how wide the text is.
    const look = (t) => {
      const raw = spawnSync(FFMPEG, ["-v", "error", "-ss", String(t), "-i", out, "-frames:v", "1", "-vf", "format=gray", "-f", "rawvideo", "-"], { windowsHide: true, maxBuffer: 1 << 24 }).stdout;
      let n = 0, x0 = 640, x1 = 0;
      for (let y = 100; y < 200; y++) for (let x = 0; x < 640; x++) if (raw[y * 640 + x] > 200) { n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
      return { n, width: n ? x1 - x0 : 0 };
    };
    const before = look(0.5), growing = look(1.15), full = look(2.6);
    assert.equal(before.n, 0, "nothing before the burst");
    assert.ok(full.n > 500, `text drawn (${full.n} px)`);
    assert.ok(growing.width > 0 && growing.width < full.width * 0.9, `grows: ${growing.width} → ${full.width}`);
    assert.ok(full.width < 600, "fits the frame");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("joined scenes keep the sound on the picture's clock at every cut", { skip: !hasFfmpeg && "ffmpeg puuttuu", timeout: 120_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vt-join-"));
  try {
    // Segments made like the export makes them (H.264 + AAC), each with a click at its start.
    const durs = [1.3, 22 / 30, 1.1, 0.8];
    const parts = [];
    for (const [i, d] of durs.entries()) {
      const f = path.join(dir, `seg${i}.mp4`);
      const r = spawnSync(FFMPEG, ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=320x180:r=30", "-f", "lavfi", "-i", `aevalsrc=0.5*sin(2*PI*1000*t)*lt(t\\,0.03):s=48000:d=${d}`, "-t", String(d), "-ac", "2", "-c:v", "libx264", "-preset", "veryfast", "-r", "30", "-c:a", "aac", "-b:a", "160k", f], { windowsHide: true });
      assert.equal(r.status, 0, String(r.stderr));
      parts.push(f);
    }
    await joinSegments(dir, parts, durs);
    const pcm = spawnSync(FFMPEG, ["-v", "error", "-i", path.join(dir, "joined.mp4"), "-ac", "1", "-ar", "48000", "-f", "s16le", "-"], { windowsHide: true, maxBuffer: 1 << 26 }).stdout;
    const x = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length >> 1);
    const total = durs.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(x.length / 48000 - total) < 0.03, `sound ${(x.length / 48000).toFixed(3)} s, picture ${total.toFixed(3)} s`);
    // Click onsets: first 2 ms window above the threshold after a quiet stretch.
    const onsets = [];
    let quiet = 1e9;
    for (let i = 0; i + 96 <= x.length; i += 96) {
      let e = 0;
      for (let j = i; j < i + 96; j++) e = Math.max(e, Math.abs(x[j]));
      if (e > 3000 && quiet > 0.2 * 48000) onsets.push(i / 48000);
      quiet = e > 3000 ? 0 : quiet + 96;
    }
    let t = 0;
    const want = durs.map((d) => ((t += d), t - d));
    assert.equal(onsets.length, want.length, `onsets ${onsets.map((o) => o.toFixed(3))}`);
    for (const [i, o] of onsets.entries()) assert.ok(Math.abs(o - want[i]) < 0.012, `cut ${i}: sound at ${o.toFixed(3)} s, picture at ${want[i].toFixed(3)} s`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
