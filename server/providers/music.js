// Music and sound-effect inference.
// generateMusic(provider, { model, plan, seconds }) → { buffer, ext }
// generateEffect(provider, { model, text, seconds }) → { buffer, ext }
// ElevenLabs shapes from the API reference read 2026-12-23: POST /v1/music with a composition
// plan (v1 sections or v2 chunks, 3–120 s each, output_format as a query parameter, binary audio
// back; music_v1 is removed on 2027-01-31);
// POST /v1/sound-generation { text, duration_seconds 0.5–30, model_id }.
import { key } from "./keys.js";
import { ProviderError, requestBuffer } from "./http.js";

const ELEVEN = "https://api.elevenlabs.io/v1";

/**
 * music_v2 / music_v2_5 take `chunks` instead of the v1 sections (API reference read
 * 2026-12-23: chunk = { text: "[name]\nlyrics {directions}", duration_ms 3000–120000,
 * positive_styles, negative_styles }, no global styles). The global styles go into every chunk
 * so the same melody and instruments carry through.
 */
export function chunksFromPlan(plan) {
  const unique = (xs) => [...new Set(xs.filter(Boolean))].slice(0, 50);
  return {
    chunks: (plan.sections ?? []).map((s) => {
      const lines = (s.lines ?? []).filter(Boolean);
      return {
        text: `[${s.section_name || "Section"}]\n${lines.length ? lines.join("\n") : "{instrumental}"}`,
        duration_ms: s.duration_ms,
        positive_styles: unique([...(plan.positive_global_styles ?? []), ...(s.positive_local_styles ?? [])]),
        negative_styles: unique([...(plan.negative_global_styles ?? []), ...(s.negative_local_styles ?? [])]),
      };
    }),
  };
}

async function elevenMusic({ model, plan }) {
  const id = model || "music_v2_5";
  const body = id === "music_v1" ? { model_id: id, composition_plan: plan, respect_sections_durations: true } : { model_id: id, composition_plan: chunksFromPlan(plan) };
  const buffer = await requestBuffer("ElevenLabs", `${ELEVEN}/music?output_format=mp3_44100_128`, {
    headers: { "xi-api-key": key("elevenlabs"), Accept: "audio/mpeg" },
    json: body,
    timeout: 10 * 60_000,
  });
  return { buffer, ext: "mp3" };
}

async function elevenEffect({ model, text, seconds, loop = false }) {
  const buffer = await requestBuffer("ElevenLabs", `${ELEVEN}/sound-generation?output_format=mp3_44100_128`, {
    headers: { "xi-api-key": key("elevenlabs"), Accept: "audio/mpeg" },
    json: { text, duration_seconds: Math.min(30, Math.max(0.5, Number(seconds) || 2)), model_id: model || "eleven_text_to_sound_v2", prompt_influence: 0.5, ...(loop ? { loop: true } : {}) },
    timeout: 5 * 60_000,
  });
  return { buffer, ext: "mp3" };
}

/** 16-bit stereo WAV from a sample function f(t) → [l, r]. */
function wav(seconds, f, rate = 44100) {
  const n = Math.round(seconds * rate);
  const data = Buffer.alloc(n * 4);
  for (let i = 0; i < n; i++) {
    const [l, r] = f(i / rate);
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, l)) * 32767), i * 4);
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, r)) * 32767), i * 4 + 2);
  }
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(2, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 4, 28);
  h.writeUInt16LE(4, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

const ROOTS = [196, 220, 174.6, 246.9, 261.6, 293.7];

/** Test mode: one soft chord per section with an arpeggio, so section changes are audible. */
function mockMusic({ plan }) {
  const sections = plan.sections.length ? plan.sections : [{ duration_ms: 5000 }];
  const bounds = [];
  let t0 = 0;
  for (const [i, s] of sections.entries()) {
    bounds.push({ start: t0, end: t0 + s.duration_ms / 1000, root: ROOTS[i % ROOTS.length] });
    t0 += s.duration_ms / 1000;
  }
  const buffer = wav(t0, (t) => {
    const b = bounds.find((x) => t < x.end) ?? bounds.at(-1);
    const local = t - b.start;
    const env = Math.min(1, local / 0.3, (b.end - t) / 0.3);
    const chord = [1, 1.26, 1.5].reduce((sum, k) => sum + Math.sin(2 * Math.PI * b.root * k * t), 0) * 0.05;
    const step = Math.floor(local * 4) % 3;
    const arp = Math.sin(2 * Math.PI * b.root * 2 * [1, 1.26, 1.5][step] * t) * 0.04 * Math.exp(-((local * 4) % 1) * 4);
    const s = (chord + arp) * env;
    return [s, s];
  });
  return { buffer, ext: "wav" };
}

/** Test mode: a rising noisy sweep, length as asked. */
function mockEffect({ seconds }) {
  const len = Math.min(30, Math.max(0.5, Number(seconds) || 2));
  let seed = 1;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const buffer = wav(len, (t) => {
    const env = Math.min(1, t / 0.05) * Math.max(0, 1 - t / len);
    const s = (Math.sin(2 * Math.PI * (300 + 900 * (t / len)) * t) * 0.15 + noise() * 0.05) * env;
    return [s, s];
  });
  return { buffer, ext: "wav" };
}

export async function generateMusic(providerId, args) {
  switch (providerId) {
    case "mock":
      return mockMusic(args);
    case "elevenlabs":
      return elevenMusic(args);
    default:
      throw new ProviderError(providerId, "ei musiikkiadapteria");
  }
}

export async function generateEffect(providerId, args) {
  switch (providerId) {
    case "mock":
      return mockEffect(args);
    case "elevenlabs":
      return elevenEffect(args);
    default:
      throw new ProviderError(providerId, "ei ääniefektiadapteria");
  }
}
