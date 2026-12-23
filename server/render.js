// Export: the timeline (scenes in order, the chosen clip of each) into one MP4 with ffmpeg.
// Each scene becomes a normalised segment (same size, fps, codecs), then the segments are
// joined with the concat demuxer, and subtitles are burnt in when chosen.
import fs from "node:fs/promises";
import path from "node:path";
import { ffmpeg, ffmpegAvailable, frameSize, kenBurnsArgs, probeDuration, run } from "./media.js";
import { FFPROBE } from "./env.js";
import { has } from "./presets.js";
import { srt } from "./pipeline.js";
import * as store from "./store.js";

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
  const seconds = Math.max(minSeconds, item.scene.seconds, narrLen ? narrLen + 0.4 : 0);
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
    aParts.push(`[0:a]aresample=48000,volume=${narr ? 0.35 : 1}[an]`);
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
  return { seconds };
}

function subtitleText(project, scene) {
  if (has(project.presets, "sound", "narration") && scene.narration) return scene.narration;
  if (scene.caption) return scene.caption;
  if (scene.dialogue?.length) return scene.dialogue.map((d) => `${d.speaker}: ${d.line}`).join("\n");
  return "";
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
      for (const [i, item] of items.entries()) {
        const out = path.join(work, `seg${String(i).padStart(3, "0")}.mp4`);
        const r = await segment(projectId, item, out, {
          aspect: project.presets.format,
          nativeAudio: has(project.presets, "sound", "nativeAudio"),
          minSeconds: 1,
        });
        if (!r) continue;
        parts.push(out);
        subs.push({ seconds: r.seconds, text: subtitleText(project, item.scene) });
        await store.update(projectId, (p) => {
          const e = p.exports.find((x) => x.id === id);
          if (e) e.progress = `${i + 1}/${items.length}`;
        });
      }
      const list = path.join(work, "list.txt");
      await fs.writeFile(list, parts.map((f) => `file '${path.basename(f)}'`).join("\n"));
      const joined = path.join(work, "joined.mp4");
      await ffmpeg(["-f", "concat", "-safe", "0", "-i", "list.txt", "-c", "copy", "-movflags", "+faststart", "joined.mp4"], { cwd: work });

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
