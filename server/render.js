// Export: the timeline (scenes in order, the chosen clip of each) into one MP4 with ffmpeg.
// Each scene becomes a normalised segment (same size, fps, codecs), then the segments are
// joined with the concat demuxer, and subtitles are burnt in when chosen.
import fs from "node:fs/promises";
import path from "node:path";
import { ffmpeg, ffmpegAvailable, frameSize, kenBurnsArgs, loudness, probeDuration, run } from "./media.js";
import { FFPROBE } from "./env.js";
import { has } from "./presets.js";
import { srt } from "./pipeline.js";
import * as store from "./store.js";
import { borrowsTake, effectRate, soundtrackOf } from "./soundtrack.js";
import { sceneHasVoice, voiceCues } from "./voice.js";
import { applyTitleCard, titleCardOf } from "./titlecard.js";
import { polished, spaced } from "./voicefx.js";

const FPS = 30;

async function hasAudioStream(file) {
  try {
    const { stdout } = await run(FFPROBE, ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", file], { timeout: 30_000 });
    return stdout.trim().length > 0;
  } catch {
    return false;
  }
}

function pick(list, id) {
  return list?.find((x) => x.id === id && x.status === "done") ?? list?.find((x) => x.status === "done") ?? null;
}

/** The timeline as data: what each included scene will show and play. */
export function timeline(project) {
  const p = project;
  return (p.script?.scenes ?? [])
    .filter((s) => s.include !== false)
    .map((scene) => {
      const a = p.assets[scene.id] ?? {};
      const video = p.presets.mode === "stills" ? null : pick(a.videos, a.selected?.video);
      const image = pick(a.images, a.selected?.image);
      const audio = has(p.presets, "sound", "narration") ? pick(a.audio, a.selected?.audio) : null;
      return { scene, video, image, audio };
    });
}

async function segment(projectId, item, out, { aspect, nativeAudio, minSeconds }) {
  const { w, h } = frameSize(aspect);
  const dir = path.dirname(out);
  const narr = item.audio ? store.projectFile(projectId, item.audio.file) : null;
  const narrLen = narr ? (item.audio.duration ?? (await probeDuration(narr)) ?? 0) : 0;
  // Whole frames, so the picture and the sound laid by the export clock stay together.
  const seconds = Math.round(Math.max(minSeconds, item.scene.seconds, narrLen ? narrLen + 0.4 : 0) * FPS) / FPS;
  const trim = Math.max(0, Number(item.scene.trim) || 0);

  let visual;
  if (item.video) {
    visual = store.projectFile(projectId, item.video.file);
  } else if (item.image) {
    visual = path.join(dir, `${path.basename(out, ".mp4")}-still.mp4`);
    await ffmpeg(kenBurnsArgs(store.projectFile(projectId, item.image.file), visual, { seconds, aspect, fps: FPS, zoomIn: item.scene.id.charCodeAt(item.scene.id.length - 1) % 2 === 0 }));
  } else {
    return null;
  }

  const useNative = Boolean(item.video) && nativeAudio && (await hasAudioStream(visual));
  const args = ["-ss", String(trim), "-i", visual];
  if (narr) args.push("-i", narr);
  args.push("-f", "lavfi", "-t", String(seconds), "-i", "anullsrc=r=48000:cl=stereo");
  const silenceIdx = narr ? 2 : 1;

  const v = `[0:v]scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${FPS},tpad=stop_mode=clone:stop_duration=${seconds},trim=duration=${seconds},format=yuv420p[v]`;
  const aParts = [];
  const mix = [];
  if (useNative) {
    // A recorded voice replaces the clip's own speech: keep only a little of the clip's sound.
    const own = sceneHasVoice(item.scene) ? 0.2 : narr ? 0.35 : 1;
    aParts.push(`[0:a]aresample=48000,volume=${own}[an]`);
    mix.push("[an]");
  }
  if (narr) {
    aParts.push(`[1:a]aresample=48000,adelay=150|150[nr]`);
    mix.push("[nr]");
  }
  mix.push(`[${silenceIdx}:a]`);
  aParts.push(`${mix.join("")}amix=inputs=${mix.length}:duration=longest:normalize=0,atrim=duration=${seconds},aformat=sample_rates=48000:channel_layouts=stereo[a]`);

  await ffmpeg([
    ...args,
    "-filter_complex",
    [v, ...aParts].join(";"),
    "-map",
    "[v]",
    "-map",
    "[a]",
    "-t",
    String(seconds),
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "20",
    "-r",
    String(FPS),
    "-c:a",
    "aac",
    "-b:a",
    "160k",
    "-movflags",
    "+faststart",
    out,
  ]);
  const card = titleCardOf(item.scene);
  if (card) {
    const tmp = out.replace(/\.mp4$/, "-tc.mp4");
    await applyTitleCard(out, tmp, card, { w, h, fps: FPS, seconds });
    await fs.rename(tmp, out);
  }
  return { seconds };
}

/**
 * Lays own voice recordings (each line at its place in its scene) and the soundtrack under the
 * joined film: the chosen music from 0 (faded, padded or cut to
 * the film's length, ducked under the film's own sound when chosen) and each finished effect
 * at its scene's real start + offset. Returns the new file name, or null when there is nothing.
 */
// Sound effects sit at this loudness (dialogue is at −16 LUFS).
const EFFECT_LUFS = -21;
// Background loops (a room full of elves, the hum of the bit-space) sit well under the voices.
const BED_LUFS = -30;
const BED_FADE_IN = 1.2;
const BED_FADE_OUT = 2.5;
// Scenes filmed with a handheld camera (scene.space "camera"): the voices and the background
// loops that start there are one recording, not a voice laid over a backdrop. They share the
// camera's mic and its automatic gain, so the room gives way a little under the words and comes
// back in the pauses; and the room is clearly there, about 9 dB under the speech, not 14.
const CAMERA_BED_LUFS = -25;
const CAMERA_MIC = "highpass=f=130,equalizer=f=2000:t=q:w=1.2:g=2.5,lowpass=f=11000";
// Gentle: the speech keeps its level (measured on K1), the room rises about 2 dB in the pauses.
const CAMERA_AGC = "acompressor=threshold=0.125:ratio=2:attack=15:release=500:knee=4:makeup=1.25";

async function mixAudio(project, work, starts, total) {
  const st = soundtrackOf(project);
  const media = project.soundtrackMedia ?? {};
  const music = st.enabled ? pick(media.music, media.selectedMusic) : null;
  // Spans of background loops come from the real scene starts (as the effects' times do).
  const order = [...starts.values()].sort((x, y) => x - y);
  const endOf = (id) => order.find((t) => t > starts.get(id) + 1e-6) ?? total;
  const spanOf = (e) => {
    const from = starts.get(e.sceneId) + Math.max(0, Number(e.at) || 0);
    const to = Math.max(endOf(e.sceneId), starts.has(e.untilSceneId) ? endOf(e.untilSceneId) : 0);
    return Math.max(0.5, to - from);
  };
  const effects = st.enabled
    ? st.effects
        .filter((e) => starts.has(e.sceneId))
        .map((e) => ({ e, take: pick(media.effects?.[borrowsTake(e) ? e.source : e.id]) }))
        .filter((x) => x.take)
    : [];
  const voices = voiceCues(project, starts);
  if (!music && !effects.length && !voices.length) return null;
  const pid = project.id;
  const args = ["-i", "joined.mp4"];
  const filters = [];
  const mix = [];
  let idx = 1;
  // Own voice recordings join the film's sound first, so the music ducks under them too.
  let bus = "[0:a]";
  let key = null; // the voices alone: what the music gives way to
  const spaceOf = new Map((project.script?.scenes ?? []).map((sc) => [sc.id, sc.space]));
  const filmed = (sceneId) => spaceOf.get(sceneId) === "camera";
  const camera = []; // voices and loops of the filmed scenes, mixed as one camera recording
  if (voices.length) {
    const vo = [];
    const keys = [];
    // Every voice of a scene goes into that scene's space (scene.space: cabin, space, …), so
    // the recorded and the generated voices sound like they are in the same place.
    const irDir = store.projectFile(pid, "media");
    for (const [k, cue] of voices.entries()) {
      // The user's own recordings get the studio treatment first when chosen (script.voicePolish).
      let file = store.projectFile(pid, cue.file);
      const space = spaceOf.get(cue.sceneId);
      if (cue.own && project.script?.voicePolish) file = await polished(file, project.script.voicePolish);
      args.push("-i", await spaced(file, space, irDir));
      const ms = Math.round(cue.time * 1000);
      filters.push(`[${idx}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${cue.gain ?? 1},adelay=${ms}:all=1,asplit=2[vo${k}][vk${k}]`);
      (filmed(cue.sceneId) ? camera : vo).push(`[vo${k}]`);
      keys.push(`[vk${k}]`);
      idx++;
    }
    filters.push(`${keys.join("")}amix=inputs=${keys.length}:normalize=0[key]`);
    key = "[key]";
    if (vo.length) {
      filters.push(`[0:a]${vo.join("")}amix=inputs=${vo.length + 1}:duration=first:normalize=0[bus]`);
      bus = "[bus]";
    }
  }
  if (music) {
    args.push("-i", store.projectFile(pid, music.file));
    const level = Math.max(0, Math.min(1, Number(st.level) || 0.3));
    filters.push(
      `[${idx}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${level},afade=t=in:d=0.8,apad,atrim=duration=${total},afade=t=out:st=${Math.max(0, total - 1.5)}:d=1.5[mus]`,
    );
    idx++;
    if (st.duck) {
      // "light": the music stays in the lead and gives way a few dB; true: clearly under speech.
      const duck = st.duck === "light" ? "threshold=0.06:ratio=2.5:attack=40:release=700" : "threshold=0.02:ratio=6:attack=20:release=400";
      if (key) {
        filters.push(`[mus]${key}sidechaincompress=${duck}[duck]`);
        mix.push(bus, "[duck]");
      } else {
        filters.push(`${bus}asplit=2[film][side]`, `[mus][side]sidechaincompress=${duck}[duck]`);
        mix.push("[film]", "[duck]");
      }
    } else {
      mix.push(bus, "[mus]");
    }
  } else {
    mix.push(bus);
  }
  if (key && !(music && st.duck)) filters.push(`${key}anullsink`);
  for (const [k, { e, take }] of effects.entries()) {
    const ms = Math.round((starts.get(e.sceneId) + Math.max(0, Number(e.at) || 0)) * 1000);
    const file = store.projectFile(pid, take.file);
    args.push("-i", file);
    // Generated effects come out at very different levels (a firework 6 dB above a chime):
    // each is brought to EFFECT_LUFS, a few dB under the dialogue, then `volume` adjusts it.
    const lufs = await loudness(file);
    const span = e.bed ? spanOf(e) : null;
    const room = Boolean(span) && filmed(e.sceneId);
    const target = room ? CAMERA_BED_LUFS : span ? BED_LUFS : EFFECT_LUFS;
    const level = (lufs === null ? 0.5 : Math.pow(10, (target - lufs) / 20)) * (Number(e.volume) || 1);
    // A background repeats seamlessly over its span and fades in and out at its ends.
    const loop = span
      ? `aloop=loop=-1:size=2147483647,atrim=duration=${span.toFixed(3)},afade=t=in:d=${BED_FADE_IN},afade=t=out:st=${Math.max(0, span - BED_FADE_OUT).toFixed(3)}:d=${BED_FADE_OUT},`
      : "";
    const rate = effectRate(e);
    const speed = rate === 1 ? "" : `asetrate=${Math.round(48000 * rate)},aresample=48000,`;
    filters.push(`[${idx}:a]aresample=48000,${speed}aformat=channel_layouts=stereo,${loop}volume=${level.toFixed(4)}${room ? `,${CAMERA_MIC}` : ""},adelay=${ms}:all=1[fx${k}]`);
    (room ? camera : mix).push(`[fx${k}]`);
    idx++;
  }
  if (camera.length) {
    // One camera recording: voices and room together through the camera's automatic gain.
    filters.push(`${camera.join("")}amix=inputs=${camera.length}:normalize=0:duration=longest,${CAMERA_AGC}[cam]`);
    mix.push("[cam]");
  }
  filters.push(`${mix.join("")}amix=inputs=${mix.length}:duration=first:normalize=0,alimiter=limit=0.95[a]`);
  await ffmpeg([...args, "-filter_complex", filters.join(";"), "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "mixed.mp4"], { cwd: work });
  return "mixed.mp4";
}

function subtitleText(project, scene) {
  if (has(project.presets, "sound", "narration") && scene.narration) return scene.narration;
  if (scene.caption) return scene.caption;
  if (scene.dialogue?.length) return scene.dialogue.map((d) => `${d.speaker}: ${d.line}`).join("\n");
  return "";
}

/**
 * Joins the scene segments into `out`: the pictures as they are (frame-exact), the sound decoded
 * and cut to each segment's exact length. A plain concat of AAC segments keeps every segment's
 * encoder priming (~21 ms of extra samples), and the mixed sound then ran ahead of the picture
 * by about 30 ms at every cut: 0.24 s by the end of a nine-scene film.
 */
export async function joinSegments(work, parts, durations, out = "joined.mp4") {
  await fs.writeFile(path.join(work, "list.txt"), parts.map((f) => `file '${path.basename(f)}'`).join("\n"));
  const inputs = parts.flatMap((f) => ["-i", path.basename(f)]);
  const chains = parts.map((_, i) => `[${i + 1}:a]aresample=48000,aformat=channel_layouts=stereo,apad,atrim=duration=${durations[i].toFixed(6)}[a${i}]`);
  const graph = `${chains.join(";")};${parts.map((_, i) => `[a${i}]`).join("")}concat=n=${parts.length}:v=0:a=1[a]`;
  await ffmpeg(
    ["-f", "concat", "-safe", "0", "-i", "list.txt", ...inputs, "-filter_complex", graph, "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out],
    { cwd: work, timeout: 600_000 },
  );
}

export async function exportVideo(projectId, { burnSubtitles } = {}) {
  if (!(await ffmpegAvailable())) throw Object.assign(new Error("ffmpeg puuttuu: asenna ffmpeg tai aseta FFMPEG_PATH"), { status: 500 });
  const project = await store.read(projectId);
  const items = timeline(project).filter((x) => x.video || x.image);
  if (!items.length) throw Object.assign(new Error("Aikajanalla ei ole valmiita kuvia tai klippejä."), { status: 400 });

  const id = store.newId("e");
  const entry = { id, status: "running", createdAt: new Date().toISOString(), scenes: items.length };
  await store.update(projectId, (p) => void p.exports.unshift(entry));

  (async () => {
    const work = path.join(store.exportDir(projectId), `${id}-work`);
    await fs.mkdir(work, { recursive: true });
    try {
      const parts = [];
      const subs = [];
      const starts = new Map(); // scene id → real start in the export
      let clock = 0;
      for (const [i, item] of items.entries()) {
        const out = path.join(work, `seg${String(i).padStart(3, "0")}.mp4`);
        const r = await segment(projectId, item, out, {
          aspect: project.presets.format,
          nativeAudio: has(project.presets, "sound", "nativeAudio"),
          minSeconds: 1,
        });
        if (!r) continue;
        parts.push(out);
        starts.set(item.scene.id, clock);
        clock += r.seconds;
        subs.push({ seconds: r.seconds, text: subtitleText(project, item.scene) });
        await store.update(projectId, (p) => {
          const e = p.exports.find((x) => x.id === id);
          if (e) e.progress = `${i + 1}/${items.length}`;
        });
      }
      const joined = path.join(work, "joined.mp4");
      await joinSegments(work, parts, subs.map((x) => x.seconds));
      const mixed = await mixAudio(project, work, starts, clock);
      if (mixed) await fs.rename(path.join(work, mixed), joined);
      // Fade to black (picture and sound) over the last `script.fadeOut` seconds.
      const fade = Math.min(Number(project.script?.fadeOut) || 0, clock / 2);
      if (fade > 0) {
        const st = Math.max(0, clock - fade).toFixed(3);
        await ffmpeg(
          ["-i", "joined.mp4", "-vf", `fade=t=out:st=${st}:d=${fade}`, "-af", `afade=t=out:st=${st}:d=${fade}`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "faded.mp4"],
          { cwd: work },
        );
        await fs.rename(path.join(work, "faded.mp4"), joined);
      }

      const srtText = srt(subs);
      const base = `${id}`;
      const finalName = `${base}.mp4`;
      const finalPath = path.join(store.exportDir(projectId), finalName);
      let srtName = null;
      if (srtText) {
        srtName = `${base}.srt`;
        await fs.writeFile(path.join(store.exportDir(projectId), srtName), srtText);
      }
      if (srtText && burnSubtitles) {
        await fs.writeFile(path.join(work, "subs.srt"), srtText);
        // libass sizes are relative to a 288-line canvas, whatever the frame height.
        const vertical = project.presets.format === "9:16" || project.presets.format === "4:5";
        await ffmpeg(
          [
            "-i",
            "joined.mp4",
            "-vf",
            `subtitles=subs.srt:force_style='FontName=Arial,FontSize=${vertical ? 11 : 16},Outline=1.5,Shadow=0,MarginV=${vertical ? 40 : 18}'`,
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "20",
            "-c:a",
            "copy",
            "-movflags",
            "+faststart",
            "burnt.mp4",
          ],
          { cwd: work },
        );
        await fs.rename(path.join(work, "burnt.mp4"), finalPath);
      } else {
        await fs.rename(joined, finalPath);
      }
      const duration = await probeDuration(finalPath);
      await store.update(projectId, (p) => {
        const e = p.exports.find((x) => x.id === id);
        if (e) Object.assign(e, { status: "done", file: `exports/${finalName}`, srt: srtName ? `exports/${srtName}` : null, duration, finishedAt: new Date().toISOString() });
      });
    } catch (err) {
      await store.update(projectId, (p) => {
        const e = p.exports.find((x) => x.id === id);
        if (e) Object.assign(e, { status: "error", error: String(err.message).slice(0, 500) });
      });
    } finally {
      await fs.rm(work, { recursive: true, force: true }).catch(() => {});
    }
  })();
  return entry;
}
