// Soundtrack ("Ääniraita"): background music in sections tied to scenes, plus sound effects
// at points in scenes. The spec lives in project.soundtrack (edited in the production plan);
// generated files live in project.soundtrackMedia (written by the server only).
//
// A music section starts at a scene and runs until the next section's scene, so its length
// follows the scene lengths; the whole plan becomes one ElevenLabs composition plan
// (music_v1 "sections") or one test-mode track. The export lays the music under the film,
// ducked under speech, and drops each effect at its scene's start + offset.
import { estimateCost } from "./providers/catalog.js";

export const SECTION_MIN = 3;
export const SECTION_MAX = 120;

export function defaultSoundtrack() {
  return {
    enabled: false,
    provider: "mock",
    model: "music_v1",
    sfxModel: "eleven_text_to_sound_v2",
    level: 0.3,
    duck: true,
    styles: "",
    avoid: "vocals, singing, lyrics",
    sections: [],
    effects: [],
  };
}

export const soundtrackOf = (p) => ({ ...defaultSoundtrack(), ...(p.soundtrack ?? {}) });

/** Splits "a, b, c" into ["a", "b", "c"]. */
export const styleList = (text) =>
  String(text ?? "")
    .split(/[,;\n]/)
    .map((x) => x.trim())
    .filter(Boolean);

/** Start time of every included scene, in seconds, from the planned scene lengths. */
export function sceneStarts(project) {
  const starts = new Map();
  let t = 0;
  for (const s of project.script?.scenes ?? []) {
    if (s.include === false) continue;
    starts.set(s.id, t);
    t += s.seconds;
  }
  return { starts, total: t };
}

/**
 * Sections with their times: [{...section, start, seconds, problem}]. Sections whose scene is
 * gone or left out are dropped; the first kept one starts at 0 whatever its scene.
 */
export function sectionTimes(project) {
  const { starts, total } = sceneStarts(project);
  const st = soundtrackOf(project);
  const kept = st.sections
    .filter((s) => starts.has(s.fromScene))
    .map((s) => ({ ...s, start: starts.get(s.fromScene) }))
    .sort((a, b) => a.start - b.start);
  if (kept.length) kept[0].start = 0;
  return kept.map((s, i) => {
    const end = i + 1 < kept.length ? kept[i + 1].start : total;
    const seconds = end - s.start;
    let problem = "";
    if (seconds < SECTION_MIN) problem = `Liian lyhyt (${seconds} s): osion pitää kestää vähintään ${SECTION_MIN} s.`;
    if (seconds > SECTION_MAX) problem = `Liian pitkä (${seconds} s): enintään ${SECTION_MAX} s.`;
    return { ...s, seconds, problem };
  });
}

/** Longest take ElevenLabs makes (a background loop is this long at most, then repeats). */
export const EFFECT_MAX = 30;

/** The seconds to generate: an effect's own length; a background loop's, capped by its span. */
export const takeSeconds = (e) => Math.min(EFFECT_MAX, Math.max(0.5, Number(e.seconds) || 2, 0), e.span ? Math.max(0.5, e.span) : EFFECT_MAX);

/**
 * An effect may play another effect's finished take (`source`: that effect's id) instead of one
 * of its own: the same bang again at another moment, say. It is never generated and costs nothing.
 */
export const borrowsTake = (e) => typeof e?.source === "string" && e.source !== "" && e.source !== e.id;

/** Playback speed of an effect's take, its pitch moving with it (a borrowed bang a little higher): 0.67–1.5. */
export const effectRate = (e) => Math.min(1.5, Math.max(0.67, Number(e?.rate) || 1));

/**
 * Effects with their absolute times: [{...effect, time, span}] (scene start + offset). A
 * background (`bed`: true) runs as a seamless loop from its scene to the end of `untilSceneId`
 * (its own scene when unset or earlier): `span` is that length.
 */
export function effectTimes(project) {
  const { starts } = sceneStarts(project);
  const ends = new Map((project.script?.scenes ?? []).filter((s) => starts.has(s.id)).map((s) => [s.id, starts.get(s.id) + s.seconds]));
  return soundtrackOf(project)
    .effects.filter((e) => starts.has(e.sceneId))
    .map((e) => {
      const time = starts.get(e.sceneId) + Math.max(0, Number(e.at) || 0);
      if (!e.bed) return { ...e, time };
      const end = Math.max(ends.get(e.sceneId), ends.get(e.untilSceneId) ?? 0);
      return { ...e, time, span: Math.max(0.5, Math.round((end - time) * 100) / 100) };
    });
}

/** The ElevenLabs music_v1 composition plan for the current sections. */
export function compositionPlan(project) {
  const st = soundtrackOf(project);
  return {
    positive_global_styles: styleList(st.styles),
    negative_global_styles: styleList(st.avoid),
    sections: sectionTimes(project).map((s) => ({
      section_name: String(s.name || "Osio").slice(0, 100),
      positive_local_styles: styleList(s.styles),
      negative_local_styles: styleList(s.avoid),
      duration_ms: Math.round(s.seconds * 1000),
      lines: [],
    })),
  };
}

/** What the plan view shows: times, problems and estimated costs. Starts nothing. */
export function soundtrackPlan(project) {
  const st = soundtrackOf(project);
  const sections = sectionTimes(project);
  const effects = effectTimes(project);
  const { total } = sceneStarts(project);
  const musicSeconds = sections.reduce((n, s) => n + s.seconds, 0);
  const musicCost = estimateCost(st.provider, "music", st.model, { seconds: musicSeconds });
  const effectCost = effects.filter((e) => !borrowsTake(e)).reduce((n, e) => {
    const c = estimateCost(st.provider, "sfx", st.sfxModel, { seconds: takeSeconds(e) });
    return c === null || n === null ? null : n + c;
  }, 0);
  const problems = sections.filter((s) => s.problem).map((s) => `${s.name}: ${s.problem}`);
  if (sections.length && Math.abs(musicSeconds - total) > 0.01) problems.push("Osiot eivät kata koko videota.");
  return {
    enabled: st.enabled,
    total,
    sections: sections.map(({ id, start, seconds, problem }) => ({ id, start, seconds, problem })),
    effects: effects.map(({ id, time, span }) => ({ id, time, span })),
    musicSeconds,
    musicCost,
    effectCost,
    problems,
    request: compositionPlan(project),
  };
}
