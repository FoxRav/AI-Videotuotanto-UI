// Publishing: a finished export of a project is copied into the publications folder, one numbered
// folder per project (01-hyvaa-joulua-2027, 02-…), under a name people can read, ready to be
// shared by hand (WhatsApp, Facebook). Nothing is uploaded anywhere. Publishing again replaces
// the project's video with the newer export; the folder keeps its number.
import { spawn } from "node:child_process";
import fsp from "node:fs/promises";
import path from "node:path";
import { DATA_DIR, ROOT, env } from "./env.js";
import * as store from "./store.js";

export const PUBLISH_DIR = path.resolve(ROOT, env("PUBLISH_DIR", path.join(DATA_DIR, "julkaisut")));

/** WhatsApp sends a video of up to 100 MB as a video (at 720p); a bigger one only as a document. */
const WHATSAPP_VIDEO_MB = 100;
const FOLDER = /^\d{2,}-[a-z0-9-]+$/;

function fail(status, message) {
  return Object.assign(new Error(message), { status });
}

/** "Hyvää joulua 2027" → "hyvaa-joulua-2027": a file and folder name without accents or spaces. */
export function slug(name) {
  const s = String(name ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return s || "video";
}

/** The next free number after the numbered folders already there (01, 02, …). */
export function nextNumber(names) {
  const used = names.map((n) => /^(\d+)-/.exec(n)?.[1]).filter(Boolean).map(Number);
  return (used.length ? Math.max(...used) : 0) + 1;
}

export const folderName = (number, title) => `${String(number).padStart(2, "0")}-${slug(title)}`;

/** The project's publications folder, or null when it has none yet (or a tampered name). */
export function publishPath(project) {
  const folder = project?.publish?.folder;
  return typeof folder === "string" && FOLDER.test(folder) ? path.join(PUBLISH_DIR, folder) : null;
}

const clock = (s) => {
  const t = Math.round(s);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};

/** The note beside the video: what it is and how to share it on each platform. */
export function notes({ title, exportId, seconds, bytes, when }) {
  const mb = bytes / 1_000_000;
  const stamp = when.toLocaleString("fi-FI", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Helsinki" });
  return [
    title,
    `Julkaistu ${stamp} (vienti ${exportId})`,
    `Kesto ${clock(seconds)}, koko ${mb.toFixed(1)} Mt, MP4 (H.264 + AAC)`,
    "",
    "Sama tiedosto käy sekä WhatsAppiin että Facebookiin.",
    "",
    mb <= WHATSAPP_VIDEO_MB
      ? "WhatsApp: lähetä puhelimesta ja valitse HD, niin kuvaa pakataan vähiten. Tietokoneen WhatsApp ei tarjoa HD-valintaa."
      : `WhatsApp: tiedosto on yli ${WHATSAPP_VIDEO_MB} Mt, joten se menee vain dokumenttina (ei toistu suoraan keskustelussa).`,
    "Facebook: lisää tiedosto sellaisenaan julkaisuun tai ryhmän postaukseen.",
    "",
  ].join("\r\n");
}

let queue = Promise.resolve();

/**
 * Copies export `exportId` of a project into its publications folder (made on first publish).
 * → { folder, file, exportId, publishedAt, path }
 */
export function publishExport(projectId, exportId) {
  const run = queue.then(async () => {
    const p = await store.read(projectId);
    const ex = (p.exports ?? []).find((e) => e.id === exportId);
    if (!ex || ex.status !== "done" || !ex.file) throw fail(400, "Vienti ei ole valmis.");
    const title = p.script?.title || p.name || "video";
    await fsp.mkdir(PUBLISH_DIR, { recursive: true });
    const folder = publishPath(p) ? p.publish.folder : folderName(nextNumber(await fsp.readdir(PUBLISH_DIR)), title);
    const dir = path.join(PUBLISH_DIR, folder);
    await fsp.mkdir(dir, { recursive: true });
    const file = `${slug(title)}.mp4`;
    const target = path.join(dir, file);
    await fsp.copyFile(store.projectFile(projectId, ex.file), target);
    // A renamed project leaves no older copy behind to be shared by mistake.
    const old = p.publish?.file;
    if (old && old !== file && path.basename(old) === old) await fsp.rm(path.join(dir, old), { force: true });
    const when = new Date();
    const { size } = await fsp.stat(target);
    await fsp.writeFile(path.join(dir, "tiedot.txt"), notes({ title, exportId, seconds: ex.duration ?? 0, bytes: size, when }));
    const publish = { folder, file, exportId, publishedAt: when.toISOString() };
    await store.update(projectId, (x) => {
      x.publish = publish;
    });
    return { ...publish, path: dir };
  });
  queue = run.catch(() => {});
  return run;
}

/** Opens the project's publications folder in the file manager of this machine. */
export async function openFolder(projectId) {
  const dir = publishPath(await store.read(projectId));
  if (!dir) throw fail(400, "Projektia ei ole vielä julkaistu.");
  await fsp.access(dir).catch(() => {
    throw fail(404, "Julkaisukansiota ei löydy (se on ehkä siirretty tai poistettu).");
  });
  const [cmd, args] = process.platform === "win32" ? ["explorer.exe", [dir]] : process.platform === "darwin" ? ["open", [dir]] : ["xdg-open", [dir]];
  // Explorer exits with 1 even when it opened the folder: nothing to wait for.
  const child = spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: false });
  child.on("error", () => {}); // no file manager here: the path is still shown in the app
  child.unref();
  return { path: dir };
}
