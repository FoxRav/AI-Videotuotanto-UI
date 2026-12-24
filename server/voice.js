// Own voice recordings for dialogue lines: a recording is cleaned up the same way every time
// (gentle, so the voice stays the speaker's own), stored beside the project's media and laid
// on the timeline at export. A line's recording lives on the line itself: dialogue[k].voice.

import fsp from "node:fs/promises";
import { FFMPEG } from "./env.js";
import { ffmpeg, probeDuration, run } from "./media.js";
import * as store from "./store.js";
import { removeSpaced } from "./voicefx.js";

export const AUDIO_TYPES = {
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/wave": "wav",
  "audio/vnd.wave": "wav",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/aac": "aac",
  "audio/ogg": "ogg",
  "audio/webm": "webm",
  "audio/flac": "flac",
  "audio/x-flac": "flac",
};

// Speech rate used to reserve room for a line that has no recording yet.
const CHARS_PER_SECOND = 14;
const LEAD_IN = 0.3; // seconds from the scene start to its first line
const GAP = 0.25; // seconds between lines

/**
 * Cleanup chain: rumble cut, light denoise, a little presence, gentle compression, and the
 * silence at both ends trimmed to a short breath (a click shorter than 0.1 s does not stop the
 * trim). No pitch or timbre change.
 */
const CLEAN = [
  "highpass=f=70",
  "afftdn=nr=6:nf=-75",
  "equalizer=f=3000:t=q:w=1:g=2",
  "acompressor=threshold=-22dB:ratio=3:attack=5:release=120:makeup=2",
  "silenceremove=start_periods=1:start_duration=0.1:start_threshold=-50dB:start_silence=0.12",
  "areverse",
  "silenceremove=start_periods=1:start_duration=0.1:start_threshold=-50dB:start_silence=0.2",
  "areverse",
].join(",");

const LOUDNESS = "I=-16:TP=-1.5:LRA=11";

/** Cleans `input` into a 48 kHz 24-bit mono WAV at a steady dialogue loudness (two-pass). */
export async function cleanVoice(input, output) {
  const { stderr } = await run(FFMPEG, ["-hide_banner", "-nostats", "-i", input, "-af", `${CLEAN},loudnorm=${LOUDNESS}:print_format=json`, "-f", "null", "-"], {
    timeout: 120_000,
  });
  const json = stderr.slice(stderr.lastIndexOf("{"), stderr.lastIndexOf("}") + 1);
  let m = null;
  try {
    m = JSON.parse(json);
  } catch {
    /* no measurement: one-pass below */
  }
  const norm = m && Number.isFinite(Number(m.input_i))
    ? `loudnorm=${LOUDNESS}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`
    : `loudnorm=${LOUDNESS}`;
  await ffmpeg(["-i", input, "-af", `${CLEAN},${norm},aresample=48000`, "-ac", "1", "-c:a", "pcm_s24le", output], { timeout: 120_000 });
  return probeDuration(output);
}

function lineOf(project, sceneId, k) {
  const scene = project.script?.scenes.find((s) => s.id === sceneId);
  if (!scene) throw Object.assign(new Error("kohtausta ei löydy"), { status: 404 });
  const line = scene.dialogue?.[k];
  if (!line) throw Object.assign(new Error("repliikkiä ei löydy"), { status: 404 });
  return line;
}

async function removeFiles(projectId, voice) {
  if (voice?.file) await removeSpaced(store.projectFile(projectId, voice.file));
  for (const rel of [voice?.file, voice?.original]) if (rel) await fsp.rm(store.projectFile(projectId, rel), { force: true });
}

/** Saves a recording for dialogue line k of a scene, cleans it and links it to the line. */
export async function attach(projectId, sceneId, k, buffer, mime) {
  const ext = AUDIO_TYPES[mime];
  if (!ext) throw Object.assign(new Error("Tuetut äänitiedostot: WAV, MP3, M4A, AAC, OGG, WebM, FLAC"), { status: 415 });
  lineOf(await store.read(projectId), sceneId, k);
  const stem = `voice-${sceneId}-${k}-${store.newId()}`;
  const original = await store.saveMedia(projectId, `${stem}-orig.${ext}`, buffer);
  const file = `media/${stem}.wav`;
  let duration;
  try {
    duration = await cleanVoice(store.projectFile(projectId, original), store.projectFile(projectId, file));
  } catch (err) {
    await removeFiles(projectId, { original, file });
    throw Object.assign(new Error(`Äänen käsittely epäonnistui: ${err.message}`), { status: 422 });
  }
  let old = null;
  const project = await store.update(projectId, (p) => {
    const line = lineOf(p, sceneId, k);
    old = line.voice ?? null;
    line.voice = { file, original, duration: Math.round((duration ?? 0) * 1000) / 1000 };
  });
  await removeFiles(projectId, old);
  return project;
}

export async function detach(projectId, sceneId, k) {
  let old = null;
  const project = await store.update(projectId, (p) => {
    const line = lineOf(p, sceneId, k);
    old = line.voice ?? null;
    delete line.voice;
  });
  await removeFiles(projectId, old);
  return project;
}

/**
 * A saved script from the browser may predate a recording made meanwhile: a line that comes
 * back without a `voice` (or `layers`) key keeps those of the same line (same speaker and text).
 */
export function keepVoices(prev, next) {
  // Character voice settings likewise: removing one is an explicit `voice: null`.
  for (const c of next?.characters ?? []) {
    const before = prev?.characters?.find((x) => x.name === c.name);
    if (c.voice === undefined && before?.voice) c.voice = before.voice;
  }
  for (const scene of next?.scenes ?? []) {
    const before = prev?.scenes?.find((s) => s.id === scene.id);
    if (!before) continue;
    for (const line of scene.dialogue ?? []) {
      const same = before.dialogue?.find((d) => d.speaker === line.speaker && d.line === line.line);
      if (line.voice === undefined && same?.voice) line.voice = same.voice;
      if (line.layers === undefined && same?.layers) line.layers = same.layers;
    }
  }
}

/**
 * Where each line falls inside its scene: one after another from LEAD_IN, a line without a
 * recording reserving room for its text, `at` (seconds) fixing a line's own start.
 * → [{ line, k, at, seconds }]
 */
export function lineTimes(scene) {
  let cursor = LEAD_IN;
  return (scene.dialogue ?? []).map((line, k) => {
    const at = Number.isFinite(Number(line.at)) && line.at !== "" && line.at !== null ? Math.max(0, Number(line.at)) : cursor;
    const seconds = line.voice?.duration || (line.line?.length ?? 0) / CHARS_PER_SECOND + 0.3;
    cursor = at + seconds + GAP;
    return { line, k, at, seconds };
  });
}

/** Laughs marked on a line, seconds from the start of its recording: [{ from, to }]. */
export function laughsOf(line) {
  return (Array.isArray(line.laughs) ? line.laughs : [])
    .map((l) => ({ from: Math.max(0, Number(l.from)), to: Number(l.to) }))
    .filter((l) => Number.isFinite(l.from) && Number.isFinite(l.to) && l.to > l.from);
}

const MIN_PART = 0.3; // shorter scraps of speech between laughs are breaths, not words

/**
 * What each voiced line does on the clip's clock (scene time + scene.trim): the stretches where
 * the speaker talks and where they laugh. A recorded laugh is acted with the body, not mouthed
 * as words. → [{ speaker, own, talk: [[a, b]], laugh: [[a, b]] }]
 */
export function performance(scene) {
  const trim = Math.max(0, Number(scene.trim) || 0);
  return lineTimes(scene)
    .filter((t) => t.line.voice?.file)
    .map((t) => {
      const start = t.at + trim;
      const end = start + (t.line.voice.duration || t.seconds);
      const laugh = laughsOf(t.line)
        .map((l) => [start + l.from, Math.min(end, start + l.to)])
        .filter(([a, b]) => b > a)
        .sort((x, y) => x[0] - y[0]);
      const talk = [];
      let cursor = start;
      for (const [a, b] of laugh) {
        if (a - cursor >= MIN_PART) talk.push([cursor, a]);
        cursor = Math.max(cursor, b);
      }
      if (end - cursor >= MIN_PART) talk.push([cursor, end]);
      return { speaker: t.line.speaker, own: !t.line.voice.generated, file: t.line.voice.file, start, seconds: end - start, talk, laugh };
    });
}

/** Recordings to mix, with their absolute start in the export. starts: scene id → seconds. */
export function voiceCues(project, starts) {
  const cues = [];
  for (const scene of project.script?.scenes ?? []) {
    if (!starts.has(scene.id)) continue;
    for (const t of lineTimes(scene)) {
      const time = starts.get(scene.id) + t.at;
      if (t.line.voice?.file) cues.push({ file: t.line.voice.file, time, gain: 1, sceneId: scene.id, k: t.k, own: !t.line.voice.generated });
      // Chorus layers (other voices saying the same line) sit a little under the lead voice and
      // end with it.
      for (const l of t.line.layers ?? []) if (l.file) cues.push({ file: l.file, time: time + (Number(l.offset) || 0), gain: 0.6, sceneId: scene.id, k: t.k });
    }
  }
  return cues;
}

export const sceneHasVoice = (scene) => (scene.dialogue ?? []).some((d) => d.voice?.file);

