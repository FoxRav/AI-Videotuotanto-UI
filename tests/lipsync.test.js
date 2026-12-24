// Lip sync: only the speech is sent, the drive audio sits on the window's clock, and only the
// speaker's patch of the synced picture comes back into the clip (another face the service
// also touched stays as filmed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FFMPEG } from "../server/env.js";
import { changedRegion, compositeSynced, cropFocus, driveAudio, focusBox, ownLines, parseFocus, placeFocus, speechWindow } from "../server/lipsync.js";
import { timingLine } from "../server/pipeline.js";

const hasFfmpeg = spawnSync(FFMPEG, ["-version"], { windowsHide: true }).status === 0;
const ff = (args) => {
  const r = spawnSync(FFMPEG, ["-y", "-v", "error", ...args], { windowsHide: true });
  assert.equal(r.status, 0, String(r.stderr));
};
/** Mean luma of a box at time t. */
function luma(file, t, { x, y, w, h }) {
  const r = spawnSync(FFMPEG, ["-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", "-vf", `crop=${w}:${h}:${x}:${y},format=gray`, "-f", "rawvideo", "-"], { windowsHide: true });
  const b = r.stdout;
  return b.reduce((s, v) => s + v, 0) / b.length;
}

test("speech window: the speech plus air, running to a clip edge when close", () => {
  const scene = {
    trim: 0.5,
    dialogue: [
      { line: "Hei", at: 1, voice: { file: "a.wav", duration: 1.5 } },
      { line: "AI", at: 3, voice: { file: "b.wav", duration: 1, generated: true } },
    ],
  };
  const lines = ownLines(scene);
  assert.deepEqual(lines.map((l) => [l.file, l.at]), [["a.wav", 1.5]], "own recordings only, on the clip's clock");
  assert.deepEqual(speechWindow(lines, 10), { start: 1.1, end: 3.4, length: 2.3, whole: false });
  assert.equal(speechWindow([{ at: 0.5, seconds: 7.2 }], 8).whole, true);
  assert.equal(speechWindow([], 8), null);
});

test("a marked laugh is not lip-synced and the clip is told to laugh then", () => {
  // K1: words 0–3.4 s of the take, then "ho ho ho" 4.2–6.6 s; the take starts 0.5 s into an 8 s clip.
  const scene = { dialogue: [{ speaker: "henkilö1", line: "Hyvää joulua!", at: 0.5, laughs: [{ from: 4.2, to: 6.6 }], voice: { file: "a.wav", duration: 6.6 } }] };
  const w = speechWindow(ownLines(scene), 8);
  assert.deepEqual(w, { start: 0, end: 5.1, length: 5.1, whole: false, holes: [[4.7, 5.1]] }, "only the words go to the service");
  // A laugh between words stays in the window as a hole, where the filmed laugh shows.
  const mid = { dialogue: [{ speaker: "henkilö1", line: "Ho ho, tervetuloa!", at: 0.5, laughs: [{ from: 1, to: 2.5 }], voice: { file: "a.wav", duration: 6 } }] };
  assert.deepEqual(speechWindow(ownLines(mid), 10).holes, [[1.5, 3]]);
  const t = timingLine(scene);
  assert.match(t, /henkilö1 talks 0\.5–4\.7/);
  assert.match(t, /henkilö1 laughs heartily 4\.7–7\.1/);
  assert.match(t, /mouth closed/);
});

test("focus box: fractions of the frame become an even pixel box inside it", () => {
  assert.equal(parseFocus(undefined), undefined);
  assert.deepEqual(parseFocus({ x: 0.336, y: 0.25, w: 0.328, h: 0.583, extra: 1 }), { x: 0.336, y: 0.25, w: 0.328, h: 0.583 });
  assert.throws(() => parseFocus({ x: 0.5, y: 0.2, w: 0.7, h: 0.5 }), /ulkopuolelle/);
  assert.throws(() => parseFocus({ x: "0.1", y: 0.2, w: 0.3, h: 0.4 }), /osuuksia/);
  assert.throws(() => parseFocus("koko kuva"), /osuuksia/);
  // K6: Santa's head, 420×420 at (430, 180) in a 1280×720 frame.
  assert.deepEqual(focusBox({ x: 430 / 1280, y: 180 / 720, w: 420 / 1280, h: 420 / 720 }, 1280, 720), { x: 430, y: 180, w: 420, h: 420 });
  assert.deepEqual(focusBox({ x: 0.9, y: 0.9, w: 0.1, h: 0.1 }, 1281, 721), { x: 1152, y: 648, w: 128, h: 72 }, "even and inside an odd frame");
  assert.equal(focusBox({ x: 0, y: 0, w: 0.02, h: 0.02 }, 1280, 720), null, "too small to sync");
});

test("a focus crop goes out enlarged and its synced mouth lands back in place", { skip: !hasFfmpeg && "ffmpeg puuttuu", timeout: 120_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vt-lips-f-"));
  try {
    const cut = path.join(dir, "cut.mp4");
    ff(["-f", "lavfi", "-i", "color=c=0x203050:s=640x360:r=25:d=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", cut]);
    const box = focusBox({ x: 0.5, y: 0.25, w: 0.25, h: 0.5 }, 640, 360); // 160×180 at (320, 90)
    const sent = path.join(dir, "focus.mp4");
    await cropFocus(cut, box, sent);
    const probe = spawnSync(FFMPEG, ["-i", sent], { windowsHide: true, encoding: "utf8" }).stderr;
    assert.match(probe, /854x960|852x960/, "the head is enlarged to 960 px tall");
    // "Synced": the service drew a mouth in the middle of the crop it got.
    const synced = path.join(dir, "synced-focus.mp4");
    ff(["-i", sent, "-vf", "drawbox=x=327:y=600:w=200:h=100:color=white:t=fill", "-c:v", "libx264", "-pix_fmt", "yuv420p", synced]);
    const back = path.join(dir, "synced.mp4");
    await placeFocus(cut, synced, box, back);
    // 200×100 at (327, 600) in the 854×960 crop is about 37×19 at (381, 202) in the frame.
    assert.ok(luma(back, 1, { x: 386, y: 206, w: 24, h: 10 }) > 200, "the mouth is back where the head is");
    assert.ok(luma(back, 1, { x: 100, y: 100, w: 40, h: 40 }) < 80, "the rest of the frame is the original");
    const region = await changedRegion(cut, back);
    assert.ok(region && region.x >= box.x - 40 && region.x + region.w <= box.x + box.w + 40, `region inside the head: ${JSON.stringify(region)}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("drive audio puts the line at its moment on the window's clock", { skip: !hasFfmpeg && "ffmpeg puuttuu", timeout: 60_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vt-lips-a-"));
  try {
    const line = path.join(dir, "line.wav");
    ff(["-f", "lavfi", "-i", "sine=f=440:d=1:r=48000", line]);
    const out = path.join(dir, "drive.wav");
    const window = { start: 1, end: 4, length: 3 };
    await driveAudio([line], [{ at: 2, seconds: 1 }], window, out);
    const r = spawnSync(FFMPEG, ["-v", "error", "-i", out, "-f", "s16le", "-ac", "1", "-ar", "48000", "-"], { windowsHide: true });
    const s = new Int16Array(r.stdout.buffer, r.stdout.byteOffset, r.stdout.length / 2);
    assert.ok(Math.abs(s.length / 48000 - 3) < 0.02, `length ${s.length / 48000}`);
    const onset = s.findIndex((v) => Math.abs(v) > 1000) / 48000;
    assert.ok(Math.abs(onset - 1) < 0.01, `line starts at ${onset} s (expected 1 s into the window)`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("only the speaker's patch of the synced picture comes back", { skip: !hasFfmpeg && "ffmpeg puuttuu", timeout: 120_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vt-lips-v-"));
  try {
    const clip = path.join(dir, "clip.mp4");
    ff(["-f", "lavfi", "-i", "color=c=0x203050:s=640x360:r=25:d=4", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", "4", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", clip]);
    // The window 1–3 s, as the service gets it.
    const cut = path.join(dir, "cut.mp4");
    ff(["-ss", "1", "-i", clip, "-t", "2", "-c:v", "libx264", "-pix_fmt", "yuv420p", cut]);
    // "Synced": a big mouth patch on the speaker and a small change on someone else.
    const synced = path.join(dir, "synced.mp4");
    ff(["-i", cut, "-vf", "drawbox=x=280:y=220:w=80:h=40:color=white:t=fill,drawbox=x=40:y=40:w=16:h=16:color=white:t=fill", "-c:v", "libx264", "-pix_fmt", "yuv420p", synced]);
    const region = await changedRegion(cut, synced);
    assert.ok(region, "a change was found");
    assert.ok(region.x <= 280 && region.y <= 220 && region.x + region.w >= 360 && region.y + region.h >= 260, `region covers the mouth: ${JSON.stringify(region)}`);
    assert.ok(region.x > 60, "the other face is not in the region");
    const out = path.join(dir, "out.mp4");
    await compositeSynced(clip, synced, region, { start: 1, end: 3, length: 2 }, out);
    const mouth = { x: 300, y: 230, w: 40, h: 20 };
    const other = { x: 42, y: 42, w: 12, h: 12 };
    assert.ok(luma(out, 0.5, mouth) < 80, "before the window: original mouth");
    assert.ok(luma(out, 2, mouth) > 200, "inside the window: synced mouth");
    assert.ok(luma(out, 3.6, mouth) < 80, "after the window: original mouth");
    assert.ok(luma(out, 2, other) < 80, "the other face keeps the original");
    // A laugh 0.8–1.4 s into the window: the filmed face shows there.
    const laughing = path.join(dir, "laugh.mp4");
    await compositeSynced(clip, synced, region, { start: 1, end: 3, length: 2, holes: [[0.8, 1.4]] }, laughing);
    assert.ok(luma(laughing, 2.1, mouth) < 80, "inside the laugh: the filmed mouth");
    assert.ok(luma(laughing, 1.4, mouth) > 200, "before the laugh: synced");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
