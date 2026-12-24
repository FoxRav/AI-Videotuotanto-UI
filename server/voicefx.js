// Space for recorded dialogue: the voice itself stays as recorded (no pitch shifting: it makes
// speech sound artificial), and the space comes from a reverb mixed in low, the way dialogue is
// placed in a scene in film mixing.
//
// - cabin: a small furnished room, short smooth reverb well under the voice.
// - space: the bit-space, a wide, long, soft reverb with a long pre-delay (keeps the words clear)
//   and a faint octave-up "shimmer" inside the reverb only.
// - spacewide: as space, plus a faint doubled voice a few cents off, slightly larger than life.
// - camera: heard through a handheld camera's microphone in a furnished log room (Tonttula):
//   a narrower band with the camera mic's mid lift, the camera's levelling, and a short, warm,
//   dark room tail (more than voice-over has, far from a hall). Filmed, not narrated.
//
// The reverb is a convolution (ffmpeg afir) with an impulse response made here: dense noise
// that blooms in smoothly and decays, darker over time, different on left and right. No
// discrete echoes: those are what made the voice sound like it was in a pipe.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ffmpeg, loudness } from "./media.js";

/** Spaces: reverb time (s), how softly the reverb blooms in (ms), tone of the tail (Hz). */
export const ROOMS = {
  cabin: { rt60: 0.35, attackMs: 4, tone: 5000 },
  space: { rt60: 2.4, attackMs: 40, tone: 3800 },
  // A furnished 10 × 10 m log room (260 m³, rugs, sofas, people): Sabine from published wood
  // absorption gives RT60 0.8 s at 125 Hz, 0.65 s at 1 kHz, 0.5 s at 4 kHz. Wood soaks up the top,
  // so the tail is warm and dark, never bright.
  camroom: { rt60: 0.55, attackMs: 3, tone: 2200 },
};

/**
 * Voice presets. wetDb: reverb level against the voice (−14 dB is clearly a room, still under
 * the words). predelayMs: gap before the reverb. shimmerDb: octave-up layer inside the reverb.
 * double: a faint copy `cents` off on each side, `db` under the voice.
 */
export const VOICE_PRESETS = {
  near: { name: "Ennallaan" },
  cabin: { name: "Tupa", room: "cabin", wetDb: -16, predelayMs: 5, sendHighpass: 150, airDb: -1.5 },
  space: { name: "Bittiavaruus, hienovarainen", room: "space", wetDb: -17, predelayMs: 70, sendHighpass: 250, shimmerDb: -10 },
  camera: {
    name: "Käsikamera tuvassa",
    room: "camroom",
    // Late room: a little under what Sabine gives for a furnished room (a brighter, −8 dB
    // version was heard as echoing). The reverb's top is cut: wood and soft furnishings swallow it.
    // No separate delayed copies of the voice: short ones (3–40 ms) comb-filter it and it turns
    // metallic. That was tried and heard at once.
    wetDb: -13,
    predelayMs: 4,
    sendHighpass: 100,
    sendLowpass: 3800,
    // Camera mic: less chest (distance), a lift around 2 kHz, no top above ~11 kHz, quick levelling.
    dry: "highpass=f=130,lowshelf=f=250:g=-3,equalizer=f=2000:t=q:w=1.2:g=2.5,lowpass=f=11000,acompressor=threshold=0.12:ratio=3:attack=3:release=200:makeup=1.2",
  },
  spacewide: { name: "Bittiavaruus, vahvempi", room: "space", wetDb: -14, predelayMs: 70, sendHighpass: 250, shimmerDb: -8, double: { cents: 9, db: -16 } },
};

const RATE = 48000;

/** Deterministic pseudo-random numbers, so the same room always sounds the same. */
function prng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Writes a stereo 32-bit float WAV impulse response for `room` (unit energy per side). */
export function writeRoomIR(file, room = "cabin") {
  const r = ROOMS[room] ?? ROOMS.cabin;
  const length = Math.round(RATE * Math.min(4, r.rt60 * 1.3));
  const tau = r.rt60 / 6.91; // amplitude falls 60 dB in rt60
  const attack = (r.attackMs / 1000) * RATE;
  const chans = [new Float32Array(length), new Float32Array(length)];
  chans.forEach((ch, c) => {
    const rnd = prng(c === 0 ? 1234 : 98765);
    let lp = 0;
    for (let n = 0; n < length; n++) {
      const t = n / RATE;
      // Gaussian-like noise (sum of uniforms) through a one-pole low-pass whose cut-off falls
      // with time: the tail gets darker as it dies, like a real room.
      const noise = rnd() + rnd() + rnd() - 1.5;
      const cutoff = r.tone * Math.exp(-t / (r.rt60 * 0.5)) + 400;
      const a = 1 - Math.exp((-2 * Math.PI * cutoff) / RATE);
      lp += a * (noise - lp);
      const bloom = n < attack ? 0.5 - 0.5 * Math.cos((Math.PI * n) / attack) : 1;
      ch[n] = lp * bloom * Math.exp(-t / tau);
    }
    const e = Math.sqrt(ch.reduce((sum, v) => sum + v * v, 0)) || 1;
    for (let n = 0; n < length; n++) ch[n] /= e;
  });
  return writeStereoWav(file, chans);
}

function writeStereoWav(file, chans) {
  const length = chans[0].length;
  const data = Buffer.alloc(length * 8);
  for (let n = 0; n < length; n++) {
    data.writeFloatLE(chans[0][n], n * 8);
    data.writeFloatLE(chans[1][n], n * 8 + 4);
  }
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write("WAVE", 8);
  head.write("fmt ", 12);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(3, 20); // IEEE float
  head.writeUInt16LE(2, 22);
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 8, 28);
  head.writeUInt16LE(8, 32);
  head.writeUInt16LE(32, 34);
  head.write("data", 36);
  head.writeUInt32LE(data.length, 40);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([head, data]));
  return file;
}

const gain = (db) => Math.pow(10, db / 20).toFixed(4);
const panTo = (p) => `pan=stereo|c0=${Math.min(1, 1 - p).toFixed(3)}*c0|c1=${Math.min(1, 1 + p).toFixed(3)}*c0`;

/**
 * Applies a voice preset: recording → stereo WAV (−16 LUFS when `normalise`), with room for the
 * reverb to ring out after the last word. `irFile` from writeRoomIR for the preset's room.
 * `stems` ({ dry, wet, double }: false to leave a part out) is for measuring the balance.
 */
export async function applyVoicePreset(input, output, presetId, { irFile, stems = {}, normalise = true } = {}) {
  const p = VOICE_PRESETS[presetId] ?? VOICE_PRESETS.near;
  const roomed = Boolean(p.room && irFile);
  const on = (k) => stems[k] !== false;
  const tail = roomed ? Math.min(2, ROOMS[p.room].rt60 * 0.8) : 0;
  const branches = ["d", ...(roomed ? ["r"] : []), ...(roomed && p.shimmerDb !== undefined ? ["sh"] : []), ...(p.double ? ["u", "w"] : [])];
  // Mono recordings and stereo (panned) character voices alike: the voice keeps its stereo
  // place, the reverb and the doubles are fed from the mono sum.
  const mono = "pan=mono|c0=0.5*c0+0.5*c1";
  const parts = [`[0:a]aresample=${RATE},aformat=channel_layouts=stereo${tail ? `,apad=pad_dur=${tail.toFixed(2)}` : ""},asplit=${branches.length}${branches.map((b) => `[${b}]`).join("")}`];
  const mix = [];

  // The voice itself: only a gentle low cut and, in the room, a slightly softer top.
  const air = p.airDb ? `,treble=g=${p.airDb}:f=7000:w=0.7` : "";
  parts.push(`[d]highpass=f=70${air}${p.dry ? `,${p.dry}` : ""},volume=${on("dry") ? 1 : 0}[dry]`);
  mix.push("[dry]");

  if (roomed) {
    // Reverb send: no bass into the room, pre-delay; shimmer (octave up) goes into the same
    // reverb only, never on the voice itself, so its artefacts disappear into the tail.
    let send = "[r1]";
    const sendFilters = [p.sendHighpass === 0 ? null : `highpass=f=${p.sendHighpass ?? 150}`, p.sendLowpass === 0 ? null : `lowpass=f=${p.sendLowpass ?? 7000}`].filter(Boolean);
    parts.push(`[r]${[mono, ...sendFilters].join(",")}[r1]`);
    if (p.shimmerDb !== undefined) {
      parts.push(`[sh]${mono},highpass=f=300,rubberband=pitch=2:formant=shifted:pitchq=quality,lowpass=f=9000,volume=${gain(p.shimmerDb)}[sh1]`);
      parts.push(`[r1][sh1]amix=inputs=2:normalize=0:dropout_transition=0[r2]`);
      send = "[r2]";
    }
    const ms = Math.round(p.predelayMs ?? 0);
    parts.push(`${send}adelay=${ms},${panTo(0)}[rs]`);
    parts.push(`[rs][1:a]afir=dry=1:wet=1:irnorm=-1[rv]`);
    parts.push(`[rv]volume=${on("wet") ? gain(p.wetDb ?? -14) : 0}[wet]`);
    mix.push("[wet]");
  }

  if (p.double) {
    // Two faint copies, a few cents up and down, a few ms late, left and right.
    const { cents, db } = p.double;
    const ratio = (c) => Math.pow(2, c / 1200).toFixed(6);
    parts.push(`[u]${mono},rubberband=pitch=${ratio(cents)}:formant=preserved:pitchq=quality,adelay=13,volume=${on("double") ? gain(db) : 0},${panTo(-0.6)}[du]`);
    parts.push(`[w]${mono},rubberband=pitch=${ratio(-cents)}:formant=preserved:pitchq=quality,adelay=21,volume=${on("double") ? gain(db) : 0},${panTo(0.6)}[dw]`);
    mix.push("[du]", "[dw]");
  }

  // Normalised for listening samples; in the export the voice keeps its level (the reverb adds
  // a fraction of a dB) and a limiter catches the odd peak.
  const norm = normalise ? ",loudnorm=I=-16:TP=-1.5:LRA=11" : ",alimiter=limit=0.89:level=false";
  parts.push(`${mix.join("")}amix=inputs=${mix.length}:normalize=0:dropout_transition=0${norm},aresample=${RATE}[out]`);
  const args = ["-y", "-i", input];
  if (roomed) args.push("-i", irFile);
  args.push("-filter_complex", parts.join(";"), "-map", "[out]", "-c:a", "pcm_s24le", "-ar", String(RATE), output);
  await ffmpeg(args);
  return output;
}

/** Short signature of a preset and its room, so changed settings never reuse an old copy. */
const signature = (presetId) => {
  const p = VOICE_PRESETS[presetId];
  return crypto.createHash("sha1").update(JSON.stringify({ p, room: ROOMS[p.room], v: 1 })).digest("hex").slice(0, 8);
};

/**
 * The export's copy of a voice file in a scene's space, cached beside it as
 * `<name>-sp-<preset>-<signature>.wav`. `irDir` holds the room responses.
 */
export async function spaced(file, presetId, irDir) {
  const p = VOICE_PRESETS[presetId];
  if (!p?.room) return file;
  const out = file.replace(/\.[a-z0-9]+$/i, `-sp-${presetId}-${signature(presetId)}.wav`);
  if (fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(file).mtimeMs) return out;
  const roomSig = crypto.createHash("sha1").update(JSON.stringify({ r: ROOMS[p.room], v: 1 })).digest("hex").slice(0, 8);
  const ir = path.join(irDir, `ir-${p.room}-${roomSig}.wav`);
  if (!fs.existsSync(ir)) writeRoomIR(ir, p.room);
  await removeSpaced(file); // older copies of this file
  await applyVoicePreset(file, out, presetId, { irFile: ir, normalise: false });
  return out;
}

/**
 * Studio treatment for the user's own recordings (script.voicePolish = "studio"). Recordings
 * made through a headset or phone stop at about 8 kHz (16 kHz sampling): no clarity or air,
 * which is what makes them sound amateur next to the music and the studio voices. The chain
 * clears a little mud, levels gently, and makes the missing top from the voice's own upper
 * harmonics (an exciter; no pitch change), with a de-esser when the s-sounds get too strong.
 * Each recording gets its own settings: the ones whose top lands nearest TARGET, a little
 * under the ElevenLabs studio voices measured the same way (2–5 kHz −16.5, 5–9 kHz −21.5,
 * 9–16 kHz −24 dB). One fixed amount made the dull takes fine and the brighter ones hiss.
 */
export const POLISH = {
  studio: { target: { presence: -16, sibilance: -22, air: -30 }, excite: [0, 2, 4, 6, 8, 10], shelf: [0, 3], deess: [0, 0.3] },
};
const POLISH_LUFS = -16;

const polishChain = ({ excite, shelf, deess }) =>
  [
    "highpass=f=80",
    "equalizer=f=300:t=q:w=1:g=-2",
    "acompressor=threshold=0.1:ratio=2.5:attack=10:release=150:makeup=1.3",
    excite ? `aexciter=amount=${excite}:drive=${excite}:blend=0:freq=5000:ceil=18000` : null,
    shelf ? `highshelf=f=6000:g=${shelf}` : null,
    deess ? `deesser=i=${deess}:m=0.5:f=0.5` : null,
  ]
    .filter(Boolean)
    .join(",");

/** Energy of the top bands relative to the whole voice (dB). */
export async function topBalance(file) {
  const mean = async (bands) => {
    // volumedetect reports at info level, so this run lifts the wrapper's error-only log level.
    const { stderr } = await ffmpeg(["-loglevel", "info", "-i", file, "-af", `${bands}volumedetect`, "-f", "null", "-"], { timeout: 60_000 });
    return Number(/mean_volume: (-?[\d.]+) dB/.exec(stderr)?.[1] ?? -91);
  };
  const all = await mean("highpass=f=80,lowpass=f=16000,");
  return {
    presence: (await mean("highpass=f=2000,highpass=f=2000,lowpass=f=5000,lowpass=f=5000,")) - all,
    sibilance: (await mean("highpass=f=5000,highpass=f=5000,lowpass=f=9000,lowpass=f=9000,")) - all,
    air: (await mean("highpass=f=9000,highpass=f=9000,lowpass=f=16000,")) - all,
  };
}

/** The studio-treated copy of a recording, cached beside it as `<name>-pol-<signature>.wav`. */
export async function polished(file, mode = "studio") {
  const cfg = POLISH[mode];
  if (!cfg) return file;
  const sig = crypto.createHash("sha1").update(JSON.stringify({ cfg, chain: polishChain({ excite: 1, shelf: 1, deess: 1 }), POLISH_LUFS, v: 3 })).digest("hex").slice(0, 8);
  const out = file.replace(/\.[a-z0-9]+$/i, `-pol-${sig}.wav`);
  if (fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(file).mtimeMs) return out;
  await removeSpaced(file);
  const t = cfg.target;
  let best = null;
  for (const excite of cfg.excite)
    for (const shelf of cfg.shelf)
      for (const deess of cfg.deess) {
        if (!excite && shelf) continue; // a shelf on a band that is not there only lifts hiss
        const raw = `${out}.try.wav`;
        await ffmpeg(["-i", file, "-af", `${polishChain({ excite, shelf, deess })},aresample=${RATE}`, "-c:a", "pcm_f32le", raw], { timeout: 120_000 });
        const b = await topBalance(raw);
        const miss = Math.abs(b.sibilance - t.sibilance) + 0.7 * Math.abs(b.air - t.air) + 0.5 * Math.abs(b.presence - t.presence);
        if (!best || miss < best.miss) {
          if (best) fs.rmSync(best.raw, { force: true });
          const keep = `${out}.best.wav`;
          fs.renameSync(raw, keep);
          best = { raw: keep, miss, b, excite, shelf, deess };
        } else fs.rmSync(raw, { force: true });
      }
  const lufs = await loudness(best.raw);
  const gain = lufs === null ? 1 : Math.pow(10, (POLISH_LUFS - lufs) / 20);
  await ffmpeg(["-i", best.raw, "-af", `volume=${gain.toFixed(4)},alimiter=limit=0.89:level=false`, "-c:a", "pcm_s24le", out], { timeout: 120_000 });
  fs.rmSync(best.raw, { force: true });
  return out;
}

/** Removes the cached space and studio copies of a voice file (absolute path). */
export async function removeSpaced(file) {
  const dir = path.dirname(file);
  const base = path.basename(file).replace(/\.[a-z0-9]+$/i, "");
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  for (const n of names) if (n.startsWith(`${base}-sp-`) || n.startsWith(`${base}-pol-`)) fs.rmSync(path.join(dir, n), { force: true });
}
