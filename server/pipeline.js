// From story + pre-selections to a script, and from a script scene to image/video prompts.
import { has, option, sceneCount } from "./presets.js";
import { REF_KINDS, refsIn } from "./library.js";
import { performance } from "./voice.js";

const T = { type: "string" };

export const SCRIPT_SCHEMA = {
  type: "object",
  properties: {
    title: T,
    logline: T,
    styleBible: T,
    characters: {
      type: "array",
      items: {
        type: "object",
        properties: { name: T, look: T },
        required: ["name", "look"],
        additionalProperties: false,
      },
    },
    scenes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: T,
          visual: T,
          motion: T,
          camera: T,
          narration: T,
          caption: T,
          dialogue: {
            type: "array",
            items: {
              type: "object",
              properties: { speaker: T, line: T },
              required: ["speaker", "line"],
              additionalProperties: false,
            },
          },
          seconds: { type: "integer" },
        },
        required: ["title", "visual", "motion", "camera", "narration", "caption", "dialogue", "seconds"],
        additionalProperties: false,
      },
    },
  },
  required: ["title", "logline", "styleBible", "characters", "scenes"],
  additionalProperties: false,
};

export const WRITER_SYSTEM = `You are the head writer and storyboard artist of a small AI video studio.
You turn a user's story into a production script for AI image and video models.

Rules:
- Write exactly the number of scenes requested, in order. Each scene is one continuous shot.
- "visual" is what an image model must draw for the scene's key frame, in English, 2–4 concrete
  sentences: setting, who is where, what they do, composition, foreground/background. Name the
  characters exactly as in "characters". Never describe the art style here; the studio adds it.
- "motion" is, in English, the one clear movement that happens during the shot (for a video model).
- "camera" is the camera move in English, short.
- "narration" is the voice-over for the scene in the requested language; it must fit in the
  scene's seconds at a calm pace (about 2.5 words per second). Empty string if no narration.
- "caption" is an optional on-screen caption in the requested language (at most 6 words) or "".
- "dialogue" holds short spoken lines in the requested language when dialogue was requested,
  otherwise an empty array.
- "seconds" is the scene's length; the scene lengths add up to the requested total duration.
- "characters": every recurring character with a precise, drawable look (age, build, face,
  hair, clothing, colours) so that they look identical in every scene.
- "styleBible": 2–3 English sentences fixing palette, lighting, recurring locations and props.
- "references" (if given) are real people, objects, places or styles that the studio has
  reference pictures of. Use each reference's name verbatim (for example henkilö1), as the
  character name in "characters" and inside "visual"/"motion" of every scene where it appears,
  so the studio can attach the pictures. Never invent a face or body for a person reference;
  describe only clothing, expression and action.
- Only fictional people unless the story is clearly about a public figure or a person the
  user supplied as a reference; never sexual content involving minors; no real brand logos.
Reply with the JSON object only.`;

export function writerInput(project, refs) {
  const p = project.presets;
  const mentioned = refsIn(`${project.story}\n${p.extra ?? ""}`, refs);
  const style = option("style", p.style);
  const structure = option("structure", p.structure);
  const count = sceneCount(p);
  const total = Number(p.duration) || count * 5;
  const pick = (group) => (p[group] ?? []).map((id) => option(group, id)?.prompt).filter(Boolean);
  return {
    title: project.name,
    story: project.story,
    sceneCount: count,
    durationSeconds: total,
    language: option("language", p.language)?.prompt ?? "Finnish",
    style: { label: style?.label, prompt: style?.prompt },
    structure: structure?.prompt,
    tone: pick("tone"),
    camera: pick("camera").join(", "),
    light: option("light", p.light)?.prompt,
    narration: has(p, "sound", "narration"),
    dialogue: has(p, "sound", "dialogue"),
    rules: pick("rules"),
    extraNotes: p.extra || undefined,
    references: mentioned.length
      ? mentioned.map((r) => ({ name: r.name, kind: REF_KINDS[r.kind] ?? r.kind, description: r.description || undefined }))
      : undefined,
  };
}

export function writerPrompt(project, refs) {
  return `Write the production script for this video. Brief (JSON):\n${JSON.stringify(writerInput(project, refs), null, 2)}`;
}

/** Normalises a model's script: ids, seconds summing to the target, no missing fields. */
export function normaliseScript(raw, project) {
  const count = sceneCount(project.presets);
  const total = Number(project.presets.duration) || count * 5;
  const scenes = (raw.scenes ?? []).slice(0, 30).map((s, i) => ({
    id: `s${Date.now().toString(36)}${i}`,
    title: String(s.title ?? `Kohtaus ${i + 1}`),
    visual: String(s.visual ?? ""),
    motion: String(s.motion ?? ""),
    camera: String(s.camera ?? ""),
    narration: String(s.narration ?? ""),
    caption: String(s.caption ?? ""),
    dialogue: Array.isArray(s.dialogue) ? s.dialogue.map((d) => ({ speaker: String(d.speaker ?? ""), line: String(d.line ?? "") })) : [],
    seconds: Math.max(1, Math.round(Number(s.seconds) || total / Math.max(1, count))),
  }));
  return {
    title: String(raw.title ?? project.name ?? ""),
    logline: String(raw.logline ?? ""),
    styleBible: String(raw.styleBible ?? ""),
    characters: Array.isArray(raw.characters) ? raw.characters.map((c) => ({ name: String(c.name ?? ""), look: String(c.look ?? "") })) : [],
    scenes,
  };
}

function charactersIn(script, scene) {
  const text = `${scene.visual} ${scene.motion}`.toLowerCase();
  const named = script.characters.filter((c) => c.name && text.includes(c.name.toLowerCase()));
  // A scene that names nobody (a landscape, an effect shot) gets no character descriptions,
  // unless the script has a single character, who is then most likely the one in view.
  return named.length || script.characters.length !== 1 ? named : script.characters;
}

export function imagePrompt(project, scene) {
  const p = project.presets;
  const script = project.script;
  const lines = [option("style", p.style)?.prompt];
  if (p.structure === "comic6") lines.push("A single comic panel with a thin black border.");
  if (script.styleBible) lines.push(script.styleBible);
  const light = option("light", p.light)?.prompt;
  if (light) lines.push(`Lighting: ${light}.`);
  const chars = charactersIn(script, scene);
  if (chars.length) lines.push(`Characters: ${chars.map((c) => `${c.name} — ${c.look}`).join("; ")}.`);
  lines.push(`Scene: ${scene.visual}`);
  if (has(p, "sound", "dialogue") && p.structure === "comic6" && scene.dialogue.length && !has(p, "rules", "notext")) {
    lines.push(`Speech balloons: ${scene.dialogue.map((d) => `${d.speaker}: "${d.line}"`).join(" ")}`);
  }
  for (const id of p.rules ?? []) {
    const r = option("rules", id)?.prompt;
    if (r) lines.push(r);
  }
  if (p.extra) lines.push(p.extra);
  return lines.filter(Boolean).join("\n");
}

export function videoPrompt(project, scene, { fromImage }) {
  const p = project.presets;
  const lines = [];
  if (fromImage) {
    lines.push("Animate this exact image: keep the art style, characters and composition unchanged.");
  } else {
    lines.push(option("style", p.style)?.prompt);
    if (project.script.styleBible) lines.push(project.script.styleBible);
    const chars = charactersIn(project.script, scene);
    if (chars.length) lines.push(`Characters: ${chars.map((c) => `${c.name} — ${c.look}`).join("; ")}.`);
    lines.push(`Scene: ${scene.visual}`);
  }
  if (scene.motion) lines.push(`Action: ${scene.motion}`);
  const cam = scene.camera || (p.camera ?? []).map((id) => option("camera", id)?.prompt).filter(Boolean).join(", ");
  if (cam) lines.push(`Camera: ${cam}.`);
  const tone = (p.tone ?? []).map((id) => option("tone", id)?.prompt).filter(Boolean);
  if (tone.length) lines.push(`Mood: ${tone.join(", ")}.`);
  // With the video model's own sound on, spoken lines go into the prompt so it can voice them.
  if (has(p, "sound", "nativeAudio") && scene.dialogue?.length) {
    const lang = option("language", p.language)?.prompt ?? "Finnish";
    lines.push(`Spoken lines, in ${lang}, lip-synced: ${scene.dialogue.map((d) => `${d.speaker}: "${d.line}"`).join(" ")}`);
  }
  // Recorded voices are laid in at export: the clip acts them out on their clock.
  if (!has(p, "sound", "nativeAudio")) {
    const timing = timingLine(scene);
    if (timing) lines.push(timing);
  }
  // The score is laid in at export: the clip's own sound must not bring music of its own.
  if (has(p, "sound", "nativeAudio") && project.soundtrack?.enabled) lines.push("Audio: speech and natural sound effects only, no background music.");
  if (has(p, "rules", "notext")) lines.push("No on-screen text.");
  return lines.filter(Boolean).join("\n");
}

const span = ([a, b]) => `${a.toFixed(1)}–${b.toFixed(1)}`;

/** When each voice in the scene talks or laughs, for the video model to act out (clip seconds). */
export function timingLine(scene) {
  const parts = [];
  const people = new Set();
  for (const x of performance(scene)) {
    if (x.own) {
      people.add(x.speaker);
      if (x.talk.length) parts.push(`${x.speaker} talks ${x.talk.map(span).join(" and ")}`);
      if (x.laugh.length) parts.push(`${x.speaker} laughs heartily ${x.laugh.map(span).join(" and ")} (head tips back, shoulders and belly shake, eyes crinkle, mouth wide open in laughter)`);
    } else {
      parts.push(`${x.speaker} glows and pulses while it speaks ${x.talk.map(span).join(" and ")}`);
    }
  }
  if (!parts.length) return "";
  const rest = people.size ? ` Outside those moments ${[...people].join(" and ")} keeps the mouth closed in a warm smile.` : "";
  return `Timing (seconds from the start of the clip): ${parts.join("; ")}.${rest}`;
}

/** Clips this close to the scene's length (a frame or two, or a model's extra few frames) fit it as they are. */
const FIT_TOLERANCE = 0.1;

/**
 * The scene length after an imported clip of `duration` seconds. A clip that already fits keeps
 * the scene's own length, fractions included: the soundtrack is timed to it, and rounding a
 * 9.73 s scene to 10 would shift every later scene against the sound.
 */
export function fittedSeconds(current, duration) {
  const now = Number(current);
  if (Number.isFinite(now) && Math.abs(duration - now) <= FIT_TOLERANCE) return now;
  return Math.max(1, Math.min(60, Math.round(duration)));
}

export function narrationText(scene) {
  return scene.narration?.trim() || "";
}

/** SRT subtitles from the timeline (narration, else caption, else dialogue). */
export function srt(items) {
  const ts = (t) => {
    const ms = Math.round(t * 1000);
    const h = String(Math.floor(ms / 3600000)).padStart(2, "0");
    const m = String(Math.floor((ms % 3600000) / 60000)).padStart(2, "0");
    const s = String(Math.floor((ms % 60000) / 1000)).padStart(2, "0");
    return `${h}:${m}:${s},${String(ms % 1000).padStart(3, "0")}`;
  };
  let t = 0;
  let n = 0;
  const out = [];
  for (const it of items) {
    const text = it.text?.trim();
    if (text) out.push(`${++n}\n${ts(t + 0.1)} --> ${ts(t + it.seconds - 0.1)}\n${text}\n`);
    t += it.seconds;
  }
  return out.join("\n");
}
