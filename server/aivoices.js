// Character voices: a script character with `voice` settings has its dialogue lines spoken by
// a text-to-speech engine, then given a "digital" colour with ffmpeg (free to redo, the raw
// take is kept). A chorus line ("Kaikki yhdessä") with a recorded voice gets one layer per
// voiced character, gently stretched towards the recording and placed so everyone ends together.
//
// character.voice = { provider, model, voiceId, voiceName, fx, pan, stability }
// line.voice = { file, original, duration, generated: { provider, model, voiceId, chars } }
// line.layers = [{ speaker, file, original, duration, offset, generated }]  offset: s after the lead starts

import fsp from "node:fs/promises";
import { ffmpeg, loudness, probeDuration } from "./media.js";
import { estimateCost } from "./providers/catalog.js";
import { checkBudget } from "./costs.js";
import { generateSpeech } from "./providers/audio.js";
import * as store from "./store.js";
import { removeSpaced } from "./voicefx.js";

export const CHORUS = /^kaikki\b/i;

/** Digital colours. Each keeps the words clear; a short data chirp leads the line. */
export const FX = {
  // No bit-crusher or phaser: under music they made Grok's words hard to make out.
  crystal: { name: "Kristalli (kirkas, kimalteleva)", chain: "chorus=0.7:0.9:30|45:0.3|0.25:0.3|0.5:1.5|1.2,treble=g=3", chirp: [1600, 5200] },
  // No echoes here (aecho, flanger): repeated copies made the voices sound like they were in a
  // pipe. The space comes from the scene's shared reverb at export (voicefx.js).
  calm: { name: "Rauhallinen (pehmeä)", chain: "chorus=0.8:0.9:20:0.25:0.4:1,treble=g=2", chirp: [900, 2600] },
  warm: { name: "Lämmin (hehku)", chain: "chorus=0.8:0.9:25:0.2:0.3:1.2,bass=g=1", chirp: [700, 1900] },
  deep: { name: "Syvä (vellova)", chain: "chorus=0.85:0.9:35:0.25:0.25:0.8,bass=g=2,lowpass=f=7500", chirp: [300, 1100] },
  none: { name: "Ei käsittelyä", chain: "anull", chirp: null },
};

const fail = (status, message) => Object.assign(new Error(message), { status });

const characterOf = (project, speaker) => project.script?.characters?.find((c) => c.name === speaker);
const voiced = (c) => Boolean(c?.voice?.provider && c.voice.voiceId);

/** Lines (and chorus layers) that need a generated voice. → [{ scene, k, line, character, layer }] */
export function pendingLines(project, { all = false } = {}) {
  const out = [];
  const chars = (project.script?.characters ?? []).filter(voiced);
  for (const scene of project.script?.scenes ?? []) {
    for (const [k, line] of (scene.dialogue ?? []).entries()) {
      if (CHORUS.test(line.speaker)) {
        for (const c of chars) if (all || !line.layers?.some((l) => l.speaker === c.name)) out.push({ scene, k, line, character: c, layer: true });
        continue;
      }
      const c = characterOf(project, line.speaker);
      if (voiced(c) && line.line.trim() && (all || !line.voice?.file)) out.push({ scene, k, line, character: c, layer: false });
    }
  }
  return out;
}

export function voicePlan(project) {
  const items = pendingLines(project).map((x) => {
    const chars = x.line.line.length;
    const v = x.character.voice;
    return { sceneId: x.scene.id, k: x.k, speaker: x.character.name, layer: x.layer, chars, provider: v.provider, model: v.model, cost: estimateCost(v.provider, "audio", v.model, { chars }) };
  });
  const known = items.filter((i) => i.cost !== null);
  return {
    items,
    chars: items.reduce((n, i) => n + i.chars, 0),
    cost: known.reduce((n, i) => n + i.cost, 0),
    unknownCost: items.length - known.length,
    paid: items.some((i) => i.provider !== "mock"),
  };
}

/** Raw take → coloured stereo WAV: end silences cut, chirp, effect chain, pan, steady loudness,
 * optional length. */
/** Loudness of the character voices: the same as the user's own recordings. */
const VOICE_LUFS = -16;

export async function colour(input, output, { fx = "none", pan = 0, fitSeconds = null } = {}) {
  const f = FX[fx] ?? FX.none;
  const p = Math.max(-1, Math.min(1, Number(pan) || 0));
  const l = (1 - p) / 2 + 0.5 * (1 - Math.abs(p));
  const r = (1 + p) / 2 + 0.5 * (1 - Math.abs(p));
  const parts = [];
  let voiceIn = "[0:a]";
  const args = ["-i", input];
  const chirp = f.chirp && !fitSeconds; // a chorus layer starts with the words, no chirp
  if (chirp) {
    const [a, b] = f.chirp;
    // 0.16 s rising sine sweep, soft envelope, then 0.06 s of air before the words.
    args.push("-f", "lavfi", "-i", `aevalsrc=0.25*sin(2*PI*(${a}+${(b - a) / 0.32}*t)*t)*sin(PI*t/0.16):s=48000:d=0.16`);
    args.push("-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono:d=0.06");
  }
  const trim = "silenceremove=start_periods=1:start_duration=0.05:start_threshold=-45dB:start_silence=0.03";
  parts.push(`${voiceIn}aresample=48000,aformat=channel_layouts=mono,${trim},areverse,${trim},areverse,highpass=f=90,${f.chain}[v0]`);
  voiceIn = "[v0]";
  if (fitSeconds) {
    // Measured on the words alone: the raw take's own silences are cut above, so its file
    // length would leave the layer short and starting late (a chorus a second behind the lead).
    const words = `${output}.words.wav`;
    await ffmpeg(["-i", input, "-af", `aresample=48000,aformat=channel_layouts=mono,${trim},areverse,${trim},areverse`, "-c:a", "pcm_f32le", words], { timeout: 120_000 });
    const d = await probeDuration(words);
    await fsp.rm(words, { force: true });
    // A chorus follows the lead's pace, and an engine says a greeting about 1.5 times faster
    // than a person does: slowed down that far the words still sit in unison with the lead.
    // Speeding up stays gentle. What is left is evened out by placing the layer so it ends
    // with the lead voice (see `offset`).
    const ratio = d && fitSeconds ? Math.max(0.6, Math.min(1.33, d / fitSeconds)) : 1;
    parts.push(`${voiceIn}atempo=${ratio.toFixed(4)}[v1]`);
    voiceIn = "[v1]";
  }
  if (chirp) {
    parts.push(`[1:a]aformat=channel_layouts=mono[c];[2:a]aformat=channel_layouts=mono[s];[c][s]${voiceIn}concat=n=3:v=0:a=1[v2]`);
    voiceIn = "[v2]";
  }
  parts.push(`${voiceIn}aformat=channel_layouts=mono,pan=stereo|c0=${l.toFixed(3)}*c0|c1=${r.toFixed(3)}*c0,aresample=48000[out]`);
  const raw = `${output}.tmp.wav`;
  await ffmpeg([...args, "-filter_complex", parts.join(";"), "-map", "[out]", "-c:a", "pcm_f32le", raw], { timeout: 120_000 });
  // Measured, then one gain: single-pass loudnorm on a few seconds of speech landed 2–4 dB
  // low (Grok came out at −22 LUFS and drowned under the music). VOICE_LUFS matches the
  // user's own cleaned recordings.
  const lufs = await loudness(raw);
  const gain = lufs === null ? 1 : Math.pow(10, (VOICE_LUFS - lufs) / 20);
  await ffmpeg(["-i", raw, "-af", `volume=${gain.toFixed(4)},alimiter=limit=0.84:level=false`, "-c:a", "pcm_s24le", output], { timeout: 120_000 });
  await fsp.rm(raw, { force: true });
  return probeDuration(output);
}

async function speak(projectId, x) {
  const v = x.character.voice;
  const lang = "fi";
  const { buffer, ext } = await generateSpeech(v.provider, { model: v.model, voice: v.voiceId, text: x.line.line, language: lang, stability: v.stability ?? 0.5 });
  const stem = `ai-${x.scene.id}-${x.k}-${x.layer ? `${x.character.name.toLowerCase()}-` : ""}${store.newId()}`;
  const original = await store.saveMedia(projectId, `${stem}-raw.${ext}`, buffer);
  const file = `media/${stem}.wav`;
  const fit = x.layer ? (x.line.voice?.duration ?? null) : null;
  const duration = await colour(store.projectFile(projectId, original), store.projectFile(projectId, file), { fx: v.fx, pan: v.pan, fitSeconds: fit });
  const generated = { provider: v.provider, model: v.model, voiceId: v.voiceId, chars: x.line.line.length };
  const d = Math.round((duration ?? 0) * 1000) / 1000;
  return { file, original, duration: d, ...(fit ? { offset: endOffset(fit, d) } : {}), generated };
}

const endOffset = (lead, layer) => Math.round(Math.max(0, lead - layer) * 1000) / 1000;

async function removeFiles(projectId, entries) {
  for (const e of entries) {
    if (e?.file) await removeSpaced(store.projectFile(projectId, e.file));
    for (const rel of [e?.file, e?.original]) if (rel) await fsp.rm(store.projectFile(projectId, rel), { force: true });
  }
}

/**
 * Speaks every pending line. A paid engine needs confirmCost (the estimate is in the 409).
 * dryRun returns the plan only. Lines are done one by one; each is saved as it finishes.
 */
export async function generateAll(projectId, { dryRun = false, confirmCost = false, confirmBudget = false } = {}) {
  const project = await store.read(projectId);
  const plan = voicePlan(project);
  if (dryRun || !plan.items.length) return { plan, project };
  if (plan.paid && !confirmCost) throw fail(409, `Hahmojen äänet (${plan.chars} merkkiä) maksavat arviolta $${plan.cost.toFixed(2)}: vahvista kustannus ensin.`);
  if (plan.paid) checkBudget(project, plan.items.some((i) => i.cost === null && i.provider !== "mock") ? null : plan.cost, { confirmBudget });
  let latest = project;
  const errors = [];
  for (const x of pendingLines(project)) {
    try {
      const made = await speak(projectId, x);
      let old = [];
      latest = await store.update(projectId, (p) => {
        const line = p.script.scenes.find((s) => s.id === x.scene.id)?.dialogue?.[x.k];
        if (!line || line.line !== x.line.line) {
          old = [made]; // the line changed meanwhile: drop the take
          return;
        }
        if (x.layer) {
          old = (line.layers ?? []).filter((l) => l.speaker === x.character.name);
          line.layers = [...(line.layers ?? []).filter((l) => l.speaker !== x.character.name), { speaker: x.character.name, ...made }];
        } else {
          old = line.voice ? [line.voice] : [];
          line.voice = made;
        }
      });
      await removeFiles(projectId, old);
    } catch (err) {
      errors.push(`${x.character.name}: ${err.message}`);
    }
  }
  return { plan, project: latest, errors };
}

/** Re-colours generated takes from their raw files after a change of colour or pan (free). */
export async function recolourAll(projectId) {
  const project = await store.read(projectId);
  const jobs = [];
  for (const scene of project.script?.scenes ?? []) {
    for (const [k, line] of (scene.dialogue ?? []).entries()) {
      if (line.voice?.generated) jobs.push({ scene, k, entry: line.voice, speaker: line.speaker, fit: null });
      for (const l of line.layers ?? []) jobs.push({ scene, k, entry: l, speaker: l.speaker, fit: line.voice?.duration ?? null });
    }
  }
  const done = new Map();
  for (const j of jobs) {
    const v = characterOf(project, j.speaker)?.voice ?? {};
    const duration = await colour(store.projectFile(projectId, j.entry.original), store.projectFile(projectId, j.entry.file), { fx: v.fx, pan: v.pan, fitSeconds: j.fit });
    done.set(j.entry.file, Math.round((duration ?? 0) * 1000) / 1000);
  }
  return store.update(projectId, (p) => {
    for (const scene of p.script?.scenes ?? []) {
      for (const line of scene.dialogue ?? []) {
        if (line.voice && done.has(line.voice.file)) line.voice.duration = done.get(line.voice.file);
        for (const l of line.layers ?? []) {
          if (!done.has(l.file)) continue;
          l.duration = done.get(l.file);
          l.offset = endOffset(line.voice?.duration ?? l.duration, l.duration);
        }
      }
    }
  });
}

/** Removes a generated take (or every chorus layer) of line k. */
export async function removeGenerated(projectId, sceneId, k) {
  let old = [];
  const project = await store.update(projectId, (p) => {
    const line = p.script?.scenes.find((s) => s.id === sceneId)?.dialogue?.[k];
    if (!line) throw fail(404, "repliikkiä ei löydy");
    if (line.layers?.length) {
      old = line.layers;
      delete line.layers;
    } else if (line.voice?.generated) {
      old = [line.voice];
      delete line.voice;
    }
  });
  await removeFiles(projectId, old);
  return project;
}
