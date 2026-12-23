// Greeting text that bursts out of a firework (scene.titleCard = { text, at, y }): a warm glow
// flash at the burst point, then the text grows out of it with a slight overshoot and stays.
// Drawn over a rendered scene segment; the export's fade to black then takes it down.
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { ffmpeg } from "./media.js";

const FONTS = [
  "C:/Windows/Fonts/georgiab.ttf",
  "/System/Library/Fonts/Supplemental/Georgia Bold.ttf",
  "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf",
  "/usr/share/fonts/dejavu/DejaVuSerif-Bold.ttf",
];
export const titleFont = () => FONTS.find((f) => fs.existsSync(f)) ?? null;

/** Seconds the text takes to grow to full size. */
export const GROW = 0.7;

/** The scene's card as { lines, at, y }, or null when it has no text. */
export function titleCardOf(scene) {
  const lines = String(scene?.titleCard?.text ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 4);
  if (!lines.length) return null;
  const at = Math.max(0, Number(scene.titleCard.at) || 0);
  const y = Math.min(0.85, Math.max(0.15, Number(scene.titleCard.y) || 0.42));
  return { lines, at, y };
}

const filterPath = (p) => p.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");

/** Draws the card over `input` (a finished segment) into `output`. */
export async function applyTitleCard(input, output, card, { w, h, fps, seconds }) {
  const font = titleFont();
  if (!font) throw new Error("lopputekstin fonttia ei löytynyt (Georgia tai DejaVu Serif)");
  const dir = path.dirname(output);
  const stem = path.basename(output, ".mp4");
  const k = h / 720;
  const size = Math.round(68 * k);
  const step = Math.round(size * 1.3);
  const top = Math.round(h / 2 - ((card.lines.length - 1) * step + size) / 2);
  // Each line from its own file: the user's text never passes through filter-graph escaping.
  const files = [];
  for (const [i, line] of card.lines.entries()) {
    const f = `${stem}-tc${i}.txt`;
    await fsp.writeFile(path.join(dir, f), line, "utf8");
    files.push(f);
  }
  const draw = (colour, extra = "", dy = 0) =>
    files.map((f, i) => `drawtext=fontfile='${filterPath(font)}':textfile='${f}':fontsize=${size}:fontcolor=${colour}:y_align=font:x=(w-text_w)/2:y=${top + i * step + dy}${extra}`).join(",");
  const title = `${stem}-tc.png`;
  const flash = `${stem}-tcf.png`;
  const blur = (r) => Math.max(1, Math.round(r * k));
  await ffmpeg(
    [
      "-f", "lavfi", "-i", `color=c=black@0.0:s=${w}x${h},format=rgba`, "-frames:v", "1",
      "-filter_complex",
      // Layers, bottom up: a soft dark shadow (keeps the text readable over a bright picture),
      // a wide orange glow, a tight golden glow, the cream text with a thin dark-gold edge.
      `[0:v]split=4[s][a][b][c];[s]${draw("0x000000@0.75", "", Math.round(3 * k))},boxblur=${blur(10)}:2[sh];` +
        `[a]${draw("0xFF9A1F")},boxblur=${blur(22)}:3[g1];[b]${draw("0xFFD060")},boxblur=${blur(6)}:1[g2];` +
        `[c]${draw("0xFFF6DA", `:borderw=${Math.max(1, Math.round(2 * k))}:bordercolor=0x9A6400`)}[t];[sh][g1]overlay=format=auto[g0];[g0][g2]overlay=format=auto[g];[g][t]overlay=format=auto,format=rgba`,
      title,
    ],
    { cwd: dir },
  );
  // Warm, soft bloom: the light of the burst the text comes out of.
  const fs_ = Math.round(h * 0.9);
  await ffmpeg(
    ["-f", "lavfi", "-i", `color=c=black:s=${fs_}x${fs_},format=rgba`, "-frames:v", "1", "-vf", `geq=r=255:g=214:b=140:a='235*exp(-((X-W/2)*(X-W/2)+(Y-H/2)*(Y-H/2))/(2*(W/7)*(W/7)))'`, flash],
    { cwd: dir },
  );
  const at = card.at.toFixed(3);
  const p = `min(1\\,max(0\\,(n/${fps}-${at})/${GROW}))`;
  const ease = `(1+2.2*pow(${p}-1\\,3)+1.2*pow(${p}-1\\,2))`; // ease-out, about 5 % overshoot
  const fp = `min(1\\,max(0\\,(n/${fps}-${at})/0.6))`;
  const cy = (card.y * h).toFixed(1);
  const graph = [
    `[1:v]format=rgba,scale=w='2*trunc(iw*(0.12+0.88*${ease})/2)':h=-2:eval=frame,fade=t=in:st=${at}:d=0.25:alpha=1[t]`,
    `[2:v]format=rgba,scale=w='2*trunc(iw*(0.25+1.15*${fp})/2)':h=-2:eval=frame,fade=t=in:st=${at}:d=0.06:alpha=1,fade=t=out:st=${(card.at + 0.12).toFixed(3)}:d=0.8:alpha=1[f]`,
    `[0:v][f]overlay=x='(W-w)/2':y='${cy}-h/2':eval=frame[vf]`,
    `[vf][t]overlay=x='(W-w)/2':y='${cy}-h/2':eval=frame,format=yuv420p[v]`,
  ].join(";");
  await ffmpeg(
    [
      "-i", input,
      "-loop", "1", "-framerate", String(fps), "-t", String(seconds), "-i", title,
      "-loop", "1", "-framerate", String(fps), "-t", String(seconds), "-i", flash,
      "-filter_complex", graph, "-map", "[v]", "-map", "0:a?", "-t", String(seconds),
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-r", String(fps), "-c:a", "copy", "-movflags", "+faststart",
      output,
    ],
    { cwd: dir, timeout: 300_000 },
  );
  await Promise.all([...files, title, flash].map((f) => fsp.rm(path.join(dir, f), { force: true })));
}
