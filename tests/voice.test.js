// Own voice recordings on dialogue lines: placement inside a scene, survival of a stale script
// save, cleanup on upload, and the recording heard at its place in the export. Needs ffmpeg.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { keepVoices, lineTimes } from "../server/voice.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const hasFfmpeg = spawnSync(FFMPEG, ["-version"], { windowsHide: true }).status === 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("lines follow each other; a recording sets its own length; `at` fixes a start", () => {
  const scene = {
    dialogue: [
      { speaker: "A", line: "x".repeat(14), voice: { file: "media/a.wav", duration: 2 } },
      { speaker: "B", line: "x".repeat(28) }, // no recording: 2 s + 0.3 s reserved
      { speaker: "A", line: "y", at: 9, voice: { file: "media/c.wav", duration: 1 } },
    ],
  };
  const t = lineTimes(scene);
  assert.deepEqual(t.map((x) => Math.round(x.at * 100) / 100), [0.3, 2.55, 9]);
  assert.equal(t[1].seconds, 2.3);
});

test("a stale script save keeps the recording of the same line only", () => {
  const voice = { file: "media/v.wav", duration: 1 };
  const prev = { scenes: [{ id: "s1", dialogue: [{ speaker: "A", line: "Hei", voice }, { speaker: "B", line: "Moi" }] }] };
  const next = { scenes: [{ id: "s1", dialogue: [{ speaker: "B", line: "Moi" }, { speaker: "A", line: "Hei" }, { speaker: "A", line: "Muuta" }] }] };
  keepVoices(prev, next);
  assert.deepEqual(next.scenes[0].dialogue.map((d) => d.voice ?? null), [null, voice, null]);
  const cv = { provider: "mock", voiceId: "mock" };
  const chars = { characters: [{ name: "A" }, { name: "B", voice: null }], scenes: [] };
  keepVoices({ characters: [{ name: "A", voice: cv }, { name: "B", voice: cv }] }, chars);
  assert.deepEqual(chars.characters.map((c) => c.voice), [cv, null]);
  const removed = { scenes: [{ id: "s1", dialogue: [{ speaker: "A", line: "Hei", voice: null }] }] };
  keepVoices(prev, removed);
  assert.equal(removed.scenes[0].dialogue[0].voice, null);
});

test("upload cleans the recording and the export plays it at its place", { skip: !hasFfmpeg && "ffmpeg puuttuu", timeout: 180_000 }, async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "vt-vo-"));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, env: { ...process.env, PORT: String(port), DATA_DIR: data, HOST: "127.0.0.1" }, windowsHide: true });
  const base = `http://127.0.0.1:${port}`;
  const raw = async (method, url, body, type = "application/json") => {
    const res = await fetch(base + url, { method, headers: body ? { "Content-Type": type } : {}, body: body && type === "application/json" ? JSON.stringify(body) : body });
    return { status: res.status, json: await res.json() };
  };
  const call = async (method, url, body, type) => {
    const r = await raw(method, url, body, type);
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
    const p = await call("POST", "/api/projects", { name: "Puhe" });
    await call("PATCH", `/api/projects/${p.id}`, { presets: { ...p.presets, mode: "stills", sound: ["dialogue"] } });
    const scene = (title, dialogue) => ({ title, seconds: 3, visual: title, motion: "", camera: "", narration: "", caption: "", dialogue });
    let x = await call("PUT", `/api/projects/${p.id}/script`, { script: { title: "T", logline: "", styleBible: "", characters: [], scenes: [scene("a", []), scene("b", [{ speaker: "A", line: "Hei" }])] } });
    const stale = structuredClone(x.script);
    const b = x.script.scenes[1];

    // A quiet recording: 1 s silence, 1 s tone, 1 s silence.
    const wav = path.join(data, "in.wav");
    spawnSync(FFMPEG, ["-y", "-f", "lavfi", "-i", "aevalsrc=0.03*sin(2*PI*440*t)*between(t\\,1\\,2):s=48000:d=3", "-c:a", "pcm_s16le", wav], { windowsHide: true });
    const url = `/api/projects/${p.id}/scenes/${b.id}/dialogue/0/voice`;
    assert.equal((await raw("POST", url, fs.readFileSync(wav), "image/png")).status, 415);
    assert.equal((await raw("POST", `/api/projects/${p.id}/scenes/${b.id}/dialogue/5/voice`, fs.readFileSync(wav), "audio/wav")).status, 404);
    x = await call("POST", url, fs.readFileSync(wav), "audio/wav");
    const v = x.script.scenes[1].dialogue[0].voice;
    assert.ok(v.duration > 1 && v.duration < 1.6, `trimmed length ${v.duration}`);
    const cleaned = path.join(data, "projects", p.id, v.file);
    assert.ok(fs.existsSync(cleaned) && fs.existsSync(path.join(data, "projects", p.id, v.original)));
    const loud = spawnSync(FFMPEG, ["-i", cleaned, "-af", "ebur128", "-f", "null", "-"], { windowsHide: true, encoding: "utf8" }).stderr;
    const lufs = Number(/I:\s+(-?[\d.]+) LUFS/.exec(loud.slice(loud.lastIndexOf("Integrated loudness")))?.[1]);
    assert.ok(Math.abs(lufs + 16) < 2.5, `loudness ${lufs} LUFS`);

    // The browser's older copy of the script does not drop the recording.
    x = await call("PUT", `/api/projects/${p.id}/script`, { script: stale });
    assert.equal(x.script.scenes[1].dialogue[0].voice?.file, v.file);

    await call("POST", `/api/projects/${p.id}/generate-all`, { kinds: ["image"] });
    await waitFor(async () => {
      const y = await call("GET", `/api/projects/${p.id}`);
      return y.script.scenes.every((s) => y.assets[s.id]?.images?.some((i) => i.status === "done"));
    });
    const { export: ex } = await call("POST", `/api/projects/${p.id}/export`, { burnSubtitles: false });
    const done = await waitFor(async () => (await call("GET", `/api/projects/${p.id}`)).exports.find((e) => e.id === ex.id && e.status !== "running"));
    assert.equal(done.status, "done", done.error);
    const file = path.join(data, "projects", p.id, done.file);
    const mean = (from, len) => {
      const out = spawnSync(FFMPEG, ["-ss", String(from), "-t", String(len), "-i", file, "-af", "volumedetect", "-f", "null", "-"], { windowsHide: true, encoding: "utf8" }).stderr;
      return Number(/mean_volume: (-?[\d.]+) dB/.exec(out)?.[1] ?? -91);
    };
    // Scene b starts at 3 s; the line at 0.3 s into it, the tone ~0.12 s after that.
    assert.ok(mean(3.6, 0.6) > -35, `voice ${mean(3.6, 0.6)} dB`);
    assert.ok(mean(0.5, 2) < -60, `silence before ${mean(0.5, 2)} dB`);

    x = await call("DELETE", url);
    assert.equal(x.script.scenes[1].dialogue[0].voice, undefined);
    assert.ok(!fs.existsSync(cleaned));
  } finally {
    server.kill();
    await sleep(300);
    fs.rmSync(data, { recursive: true, force: true });
  }
});

test("character voices: test-mode lines, chorus layers fitted to the recording, paid gate", { skip: !hasFfmpeg && "ffmpeg puuttuu", timeout: 180_000 }, async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "vt-cv-"));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, env: { ...process.env, PORT: String(port), DATA_DIR: data, HOST: "127.0.0.1" }, windowsHide: true });
  const base = `http://127.0.0.1:${port}`;
  const raw = async (method, url, body, type = "application/json") => {
    const res = await fetch(base + url, { method, headers: body ? { "Content-Type": type } : {}, body: body && type === "application/json" ? JSON.stringify(body) : body });
    return { status: res.status, json: await res.json() };
  };
  const call = async (method, url, body, type) => {
    const r = await raw(method, url, body, type);
    assert.ok(r.status < 300, `${method} ${url}: ${r.json.error}`);
    return r.json;
  };
  try {
    for (let i = 0; i < 50 && !(await fetch(`${base}/api/catalog`).then(() => true).catch(() => false)); i++) await sleep(200);
    const p = await call("POST", "/api/projects", { name: "Kuoro" });
    const scene = (title, dialogue) => ({ title, seconds: 4, visual: title, motion: "", camera: "", narration: "", caption: "", dialogue });
    const characters = [
      { name: "Pukki", look: "" },
      { name: "Botti", look: "", voice: { provider: "mock", model: "mock-tone", voiceId: "mock", fx: "crystal", pan: 0.5 } },
    ];
    let x = await call("PUT", `/api/projects/${p.id}/script`, {
      script: { title: "T", logline: "", styleBible: "", characters, scenes: [scene("a", [{ speaker: "Botti", line: "Hei pukki, tässä dataa." }, { speaker: "Pukki", line: "Moi" }]), scene("b", [{ speaker: "Kaikki yhdessä", line: "Hyvää joulua!" }])] },
    });
    const [a, b] = x.script.scenes;
    const wav = path.join(data, "in.wav");
    spawnSync(FFMPEG, ["-y", "-f", "lavfi", "-i", "aevalsrc=0.05*sin(2*PI*300*t):s=48000:d=2.5", "-c:a", "pcm_s16le", wav], { windowsHide: true });
    x = await call("POST", `/api/projects/${p.id}/scenes/${b.id}/dialogue/0/voice`, fs.readFileSync(wav), "audio/wav");
    const lead = x.script.scenes[1].dialogue[0].voice.duration;

    const plan = (await call("GET", `/api/projects/${p.id}/plan`)).voices;
    assert.deepEqual(plan.items.map((i) => [i.speaker, i.layer]), [["Botti", false], ["Botti", true]]);
    assert.equal(plan.paid, false);
    const r = await call("POST", `/api/projects/${p.id}/voices/generate`, {});
    assert.deepEqual(r.errors, []);
    const line = r.project.script.scenes[0].dialogue[0];
    assert.ok(line.voice.generated && line.voice.duration > 1, `line ${line.voice.duration}`);
    const layer = r.project.script.scenes[1].dialogue[0].layers[0];
    assert.equal(layer.speaker, "Botti");
    assert.ok(layer.duration < lead && layer.duration > 1, `layer ${layer.duration} vs lead ${lead}`);
    assert.ok(Math.abs(layer.offset + layer.duration - lead) < 0.01, `layer ends ${layer.offset + layer.duration} vs lead ${lead}`);
    const probe = spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=channels", "-of", "csv=p=0", path.join(data, "projects", p.id, line.voice.file)], { windowsHide: true, encoding: "utf8" });
    if (probe.status === 0) assert.equal(probe.stdout.trim(), "2");
    // Character voices sit at the same loudness as the user's own recordings (−16 LUFS).
    const { loudness } = await import("../server/media.js");
    const lufs = await loudness(path.join(data, "projects", p.id, line.voice.file));
    assert.ok(Math.abs(lufs + 16) < 1, `character voice ${lufs} LUFS`);
    assert.equal((await call("GET", `/api/projects/${p.id}/plan`)).voices.items.length, 0);

    // Recolouring is free and keeps the takes; the export plays lead + layer.
    x = await call("POST", `/api/projects/${p.id}/voices/recolour`, {});
    assert.ok(fs.existsSync(path.join(data, "projects", p.id, x.script.scenes[0].dialogue[0].voice.file)));

    // A paid engine is refused without confirmation, before any call.
    const sc = structuredClone(x.script);
    sc.characters[0].voice = { provider: "elevenlabs", model: "eleven_v4", voiceId: "JBFqnCBsd6RMkjVDRZzb", fx: "warm" };
    x = await call("PUT", `/api/projects/${p.id}/script`, { script: sc });
    const pricey = (await call("GET", `/api/projects/${p.id}/plan`)).voices;
    assert.ok(pricey.paid && Math.abs(pricey.cost - (("Moi".length + "Hyvää joulua!".length) * 0.08) / 1000) < 1e-9, JSON.stringify(pricey));
    assert.equal((await raw("POST", `/api/projects/${p.id}/voices/generate`, {})).status, 409);

    x = await call("DELETE", `/api/projects/${p.id}/scenes/${b.id}/dialogue/0/generated`);
    assert.equal(x.script.scenes[1].dialogue[0].layers, undefined);
    assert.ok(x.script.scenes[1].dialogue[0].voice.file, "own recording stays");
    assert.ok(a.id);
  } finally {
    server.kill();
    await sleep(300);
    fs.rmSync(data, { recursive: true, force: true });
  }
});

test("voice space: reverb stays well under the voice, copies are cached and removed", { skip: !hasFfmpeg && "ffmpeg puuttuu", timeout: 120_000 }, async () => {
  const { applyVoicePreset, removeSpaced, spaced, writeRoomIR } = await import("../server/voicefx.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vt-space-"));
  const mean = (f) => Number(String(spawnSync(FFMPEG, ["-hide_banner", "-nostats", "-i", f, "-af", "volumedetect", "-f", "null", "-"], { windowsHide: true }).stderr).match(/mean_volume: (-?[\d.]+)/)[1]);
  try {
    // Speech-like test signal: 2 s of pulsed, filtered noise.
    const src = path.join(dir, "v.wav");
    spawnSync(FFMPEG, ["-y", "-v", "error", "-f", "lavfi", "-i", "anoisesrc=d=2:c=pink:a=0.3,volume='0.3+0.7*gt(sin(2*PI*3*t),0)':eval=frame", "-ac", "1", "-ar", "48000", src], { windowsHide: true });
    const ir = writeRoomIR(path.join(dir, "ir.wav"), "cabin");
    const dry = path.join(dir, "dry.wav");
    const wet = path.join(dir, "wet.wav");
    await applyVoicePreset(src, dry, "cabin", { irFile: ir, normalise: false, stems: { wet: false } });
    await applyVoicePreset(src, wet, "cabin", { irFile: ir, normalise: false, stems: { dry: false } });
    const under = mean(dry) - mean(wet);
    assert.ok(under > 8 && under < 20, `reverb ${under.toFixed(1)} dB under the voice`);

    // Handheld camera in a log room: a short room tail that stays clearly under the voice,
    // compared in the speech band (0.5–2 kHz) where the ear judges echo.
    const camIr = writeRoomIR(path.join(dir, "ir-cam.wav"), "camroom");
    const camDry = path.join(dir, "cam-dry.wav");
    const camWet = path.join(dir, "cam-wet.wav");
    await applyVoicePreset(src, camDry, "camera", { irFile: camIr, normalise: false, stems: { wet: false } });
    await applyVoicePreset(src, camWet, "camera", { irFile: camIr, normalise: false, stems: { dry: false } });
    const speech = (f) => Number(String(spawnSync(FFMPEG, ["-hide_banner", "-nostats", "-i", f, "-af", "highpass=f=500,highpass=f=500,lowpass=f=2000,lowpass=f=2000,volumedetect", "-f", "null", "-"], { windowsHide: true }).stderr).match(/mean_volume: (-?[\d.]+)/)[1]);
    const tail = speech(camDry) - speech(camWet);
    assert.ok(tail > 6, `room tail ${tail.toFixed(1)} dB under the voice`);

    const a = await spaced(src, "space", dir);
    assert.match(path.basename(a), /^v-sp-space-[0-9a-f]{8}\.wav$/);
    const probe = spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=channels:format=duration", "-of", "csv=p=0", a], { windowsHide: true, encoding: "utf8" });
    if (probe.status === 0) assert.match(probe.stdout, /^2\s/m, "stereo");
    const t = fs.statSync(a).mtimeMs;
    assert.equal(await spaced(src, "space", dir), a);
    assert.equal(fs.statSync(a).mtimeMs, t, "cached copy reused");
    assert.equal(await spaced(src, undefined, dir), src, "no space: the file itself");
    await removeSpaced(src);
    assert.ok(!fs.existsSync(a));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("studio treatment brings a dull headset take near the studio balance, not past it", { skip: !hasFfmpeg && "ffmpeg puuttuu", timeout: 180_000 }, async () => {
  const { polished, removeSpaced, topBalance, POLISH } = await import("../server/voicefx.js");
  const { loudness } = await import("../server/media.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vt-pol-"));
  try {
    // A voice-like buzz with formants, recorded "through a headset": nothing above 7.5 kHz.
    const take = path.join(dir, "take.wav");
    const r = spawnSync(FFMPEG, ["-y", "-v", "error", "-f", "lavfi", "-i", "aevalsrc=0.3*sin(2*PI*(130+20*sin(2*PI*3*t))*t)*(1+0.5*sin(2*PI*4*t))*gt(sin(2*PI*1.2*t)\\,-0.3):s=48000:d=4", "-af", "asoftclip=type=hard:threshold=0.05,equalizer=f=700:t=q:w=1:g=10,equalizer=f=2500:t=q:w=1:g=8,lowpass=f=7500,lowpass=f=7500,lowpass=f=7500", "-c:a", "pcm_s16le", take], { windowsHide: true });
    assert.equal(r.status, 0, String(r.stderr));
    const before = await topBalance(take);
    const out = await polished(take, "studio");
    assert.ok(out !== take && fs.existsSync(out));
    const after = await topBalance(out);
    const t = POLISH.studio.target;
    assert.ok(after.air > before.air + 8, `air ${before.air.toFixed(1)} → ${after.air.toFixed(1)} dB`);
    assert.ok(after.sibilance < t.sibilance + 4, `not hissy: 5–9 kHz ${after.sibilance.toFixed(1)} dB`);
    assert.ok(Math.abs((await loudness(out)) + 16) < 1, "same loudness as the dialogue");
    assert.equal(await polished(take, "studio"), out, "cached copy reused");
    assert.equal(await polished(take, ""), take, "off leaves the take as it is");
    await removeSpaced(take);
    assert.ok(!fs.existsSync(out), "removed with the recording");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a chorus layer is fitted on its words, not on the raw take's silences", { skip: !hasFfmpeg && "ffmpeg puuttuu", timeout: 60_000 }, async () => {
  const { colour } = await import("../server/aivoices.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vt-fit-"));
  try {
    // 0.6 s of silence, 2 s of "speech", 0.6 s of silence: a raw take as the engines return it.
    const raw = path.join(dir, "raw.wav");
    spawnSync(FFMPEG, ["-y", "-f", "lavfi", "-i", "aevalsrc='if(between(t,0.6,2.6),0.3*sin(2*PI*220*t),0)':s=48000:d=3.2", "-c:a", "pcm_s16le", raw], { windowsHide: true });
    const lead = 2.3;
    const d = await colour(raw, path.join(dir, "layer.wav"), { fx: "none", fitSeconds: lead });
    // Measured on the 3.2 s file it came out ~1.5 s and started almost a second after the lead.
    assert.ok(Math.abs(d - lead) < 0.08, `layer ${d} s vs lead ${lead} s`);
    // A person says the greeting ~1.5 times slower than the engine: the layer follows that pace.
    const slow = await colour(raw, path.join(dir, "slow.wav"), { fx: "none", fitSeconds: 3.0 });
    assert.ok(Math.abs(slow - 3.0) < 0.1, `slowed layer ${slow} s vs lead 3.0 s`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
