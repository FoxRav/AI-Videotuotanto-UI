// Soundtrack in test mode: sections follow scene lengths, music and effects are generated
// (free mock engine), the export mixes them under the film, and a paid engine is refused
// without cost confirmation (no paid call is made). Needs ffmpeg.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const hasFfmpeg = spawnSync(FFMPEG, ["-version"], { windowsHide: true }).status === 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("soundtrack sections, music, effects and mixed export in test mode", { skip: !hasFfmpeg && "ffmpeg puuttuu", timeout: 180_000 }, async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "vt-st-"));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, env: { ...process.env, PORT: String(port), DATA_DIR: data, PUBLISH_DIR: path.join(data, "julkaisut"), HOST: "127.0.0.1" }, windowsHide: true });
  const base = `http://127.0.0.1:${port}`;
  const raw = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json() };
  };
  const call = async (method, url, body) => {
    const r = await raw(method, url, body);
    assert.ok(r.status < 300, `${method} ${url}: ${r.json.error}`);
    return r.json;
  };
  const waitFor = async (fn, ms = 90_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const v = await fn();
      if (v) return v;
      await sleep(400);
    }
    throw new Error("timeout");
  };
  try {
    await waitFor(async () => fetch(`${base}/api/catalog`).then(() => true).catch(() => false), 10_000);
    const p = await call("POST", "/api/projects", { name: "Ääni" });
    await call("PATCH", `/api/projects/${p.id}`, { presets: { ...p.presets, mode: "stills", sound: [] } });
    const scene = (title, seconds) => ({ title, seconds, visual: title, motion: "", camera: "", narration: "", caption: "", dialogue: [] });
    let x = await call("PUT", `/api/projects/${p.id}/script`, { script: { title: "T", logline: "", styleBible: "", characters: [], scenes: [scene("a", 3), scene("b", 2), scene("c", 3)] } });
    const [a, , c] = x.script.scenes;
    const soundtrack = {
      enabled: true, provider: "mock", model: "mock-chords", sfxModel: "mock-sweep", level: 0.4, duck: true,
      styles: "warm, celesta", avoid: "vocals",
      sections: [
        { id: "m1", name: "Alku", fromScene: a.id, styles: "cosy", avoid: "" },
        { id: "m2", name: "Loppu", fromScene: c.id, styles: "bright", avoid: "" },
      ],
      effects: [
        { id: "f1", sceneId: c.id, at: 1, seconds: 1, text: "pop" },
        // The same pop again a second later, a little higher: plays f1's take, never generated.
        { id: "f2", sceneId: c.id, at: 2, seconds: 1, text: "pop", source: "f1", rate: 1.2 },
      ],
    };
    await call("PATCH", `/api/projects/${p.id}`, { soundtrack });

    const plan = (await call("GET", `/api/projects/${p.id}/plan`)).soundtrack;
    assert.deepEqual(plan.sections.map((s) => [s.start, s.seconds]), [[0, 5], [5, 3]]);
    assert.deepEqual(plan.effects.map((e) => e.time), [6, 7]);
    assert.deepEqual(plan.request.sections.map((s) => s.duration_ms), [5000, 3000]);
    assert.deepEqual(plan.request.negative_global_styles, ["vocals"]);
    assert.equal(plan.problems.length, 0);

    // Paid engine: refused without confirmation, nothing queued.
    await call("PATCH", `/api/projects/${p.id}`, { soundtrack: { ...soundtrack, provider: "elevenlabs", model: "music_v1", sfxModel: "eleven_text_to_sound_v2" } });
    const pricey = (await call("GET", `/api/projects/${p.id}/plan`)).soundtrack;
    assert.ok(Math.abs(pricey.musicCost - (8 * 0.15) / 60) < 1e-9);
    assert.ok(Math.abs(pricey.effectCost - (1 * 0.12) / 60) < 1e-9, `only f1 is paid for: ${pricey.effectCost}`);
    assert.equal((await raw("POST", `/api/projects/${p.id}/soundtrack/music`, {})).status, 409);
    assert.equal((await raw("POST", `/api/projects/${p.id}/soundtrack/effects`, {})).status, 409);
    assert.equal((await call("GET", `/api/projects/${p.id}`)).soundtrackMedia, undefined);

    // Test mode: music + effect + stills → export with the soundtrack mixed in.
    await call("PATCH", `/api/projects/${p.id}`, { soundtrack });
    await call("POST", `/api/projects/${p.id}/soundtrack/music`, {});
    await call("POST", `/api/projects/${p.id}/soundtrack/effects`, {});
    await call("POST", `/api/projects/${p.id}/generate-all`, { kinds: ["image"] });
    x = await waitFor(async () => {
      const y = await call("GET", `/api/projects/${p.id}`);
      const m = y.soundtrackMedia?.music?.[0];
      const f = y.soundtrackMedia?.effects?.f1?.[0];
      const imgs = y.script.scenes.every((s) => y.assets[s.id]?.images?.some((i) => i.status === "done"));
      return m?.status === "done" && f?.status === "done" && imgs ? y : null;
    });
    assert.ok(Math.abs(x.soundtrackMedia.music[0].duration - 8) < 0.2, `music ${x.soundtrackMedia.music[0].duration}`);
    assert.equal(x.soundtrackMedia.selectedMusic, x.soundtrackMedia.music[0].id);
    assert.equal(x.soundtrackMedia.effects.f2, undefined, "a borrowing effect is not generated");

    const { export: ex } = await call("POST", `/api/projects/${p.id}/export`, { burnSubtitles: false });
    const done = await waitFor(async () => (await call("GET", `/api/projects/${p.id}`)).exports.find((e) => e.id === ex.id && e.status !== "running"));
    assert.equal(done.status, "done", done.error);
    assert.ok(Math.abs(done.duration - 8) < 0.4, `export ${done.duration}`);
    const file = path.join(data, "projects", p.id, done.file);
    // The mixed track is audible (silent film + music → mean volume well above silence).
    const vol = spawnSync(FFMPEG, ["-i", file, "-af", "volumedetect", "-f", "null", "-"], { windowsHide: true, encoding: "utf8" }).stderr;
    const mean = Number(/mean_volume: (-?[\d.]+) dB/.exec(vol)?.[1]);
    assert.ok(mean > -45, `mean volume ${mean} dB`);

    // Publishing copies the export into a numbered folder with a readable name; again keeps it.
    const out = path.join(data, "julkaisut", "01-t");
    const pub = (await call("POST", `/api/projects/${p.id}/exports/${ex.id}/publish`, {})).publish;
    assert.equal(pub.folder, "01-t");
    assert.equal(fs.statSync(path.join(out, "t.mp4")).size, fs.statSync(file).size, "the export, copied whole");
    assert.match(fs.readFileSync(path.join(out, "tiedot.txt"), "utf8"), /WhatsApp: .*HD[\s\S]*Facebook/);
    assert.equal((await call("POST", `/api/projects/${p.id}/exports/${ex.id}/publish`, {})).publish.folder, "01-t", "publishing again keeps the folder");
    assert.equal((await call("GET", `/api/projects/${p.id}`)).derived.publishPath, out);
    assert.equal((await raw("POST", `/api/projects/${p.id}/exports/nope/publish`, {})).status, 400, "only a finished export");
  } finally {
    server.kill();
    await sleep(300);
    fs.rmSync(data, { recursive: true, force: true });
  }
});

test("music v2 chunks carry the global styles into every section", async () => {
  const { chunksFromPlan } = await import("../server/providers/music.js");
  const r = chunksFromPlan({
    positive_global_styles: ["joyful", "sleigh bells"],
    negative_global_styles: ["vocals"],
    sections: [
      { section_name: "Tupa", positive_local_styles: ["celesta"], negative_local_styles: [], duration_ms: 15000, lines: [] },
      { section_name: "Loppu", positive_local_styles: ["joyful", "fanfare"], negative_local_styles: ["drums"], duration_ms: 7000, lines: ["Hei"] },
    ],
  });
  assert.deepEqual(r.chunks[0], { text: "[Tupa]\n{instrumental}", duration_ms: 15000, positive_styles: ["joyful", "sleigh bells", "celesta"], negative_styles: ["vocals"] });
  assert.deepEqual(r.chunks[1].positive_styles, ["joyful", "sleigh bells", "fanfare"]);
  assert.equal(r.chunks[1].text, "[Loppu]\nHei");
});

test("a background loop runs from its scene to the end of the chosen scene", async () => {
  const { effectTimes, takeSeconds } = await import("../server/soundtrack.js");
  const project = {
    script: { scenes: [{ id: "a", seconds: 8 }, { id: "b", seconds: 7 }, { id: "c", seconds: 6, include: false }, { id: "d", seconds: 11 }] },
    soundtrack: {
      effects: [
        { id: "elves", sceneId: "a", untilSceneId: "b", bed: true, at: 0, seconds: 20 },
        { id: "hum", sceneId: "d", bed: true, at: 1, seconds: 30 },
        { id: "pop", sceneId: "b", at: 2, seconds: 3 },
      ],
    },
  };
  const t = Object.fromEntries(effectTimes(project).map((e) => [e.id, e]));
  assert.deepEqual([t.elves.time, t.elves.span], [0, 15], "0–15 s: scenes a and b");
  assert.deepEqual([t.hum.time, t.hum.span], [16, 10], "its own scene when no end scene");
  assert.equal(t.pop.span, undefined, "a plain effect has no span");
  assert.equal(takeSeconds(t.elves), 15, "the loop is never generated longer than it plays");
  assert.equal(takeSeconds(t.hum), 10);
  assert.equal(takeSeconds({ seconds: 45 }), 30, "ElevenLabs makes 30 s at most");
});
