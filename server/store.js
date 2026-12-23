// Projects on disk: local-data/projects/<id>/project.json plus media/ and exports/.
// Every change goes through update(), which serialises writes per project.
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { DATA_DIR } from "./env.js";
import { DEFAULT_PRESETS } from "./presets.js";

const PROJECTS = path.join(DATA_DIR, "projects");
const ID_RE = /^[a-z0-9-]{6,64}$/;

export function newId(prefix = "") {
  return prefix + crypto.randomBytes(6).toString("hex");
}

export function projectDir(id) {
  if (!ID_RE.test(id)) throw Object.assign(new Error("virheellinen projektitunnus"), { status: 400 });
  return path.join(PROJECTS, id);
}

export const mediaDir = (id) => path.join(projectDir(id), "media");
export const exportDir = (id) => path.join(projectDir(id), "exports");

export const DEFAULT_PROVIDERS = {
  text: { provider: "mock", model: "mock-writer", effort: "high" },
  image: [{ provider: "mock", model: "mock-gradient" }],
  video: [{ provider: "mock", model: "mock-kenburns" }],
  audio: { provider: "mock", model: "mock-tone", voice: "" },
};

export function blankProject(name = "Uusi video") {
  const now = new Date().toISOString();
  return {
    id: newId("p-"),
    version: 1,
    name,
    createdAt: now,
    updatedAt: now,
    story: "",
    presets: structuredClone(DEFAULT_PRESETS),
    providers: structuredClone(DEFAULT_PROVIDERS),
    script: null,
    scriptStatus: null,
    assets: {},
    exports: [],
  };
}

let tmpSeq = 0;
export async function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.${++tmpSeq}.tmp`;
  await fsp.writeFile(tmp, data);
  // On Windows a concurrent reader makes rename fail with EPERM/EBUSY for a moment: retry.
  for (let attempt = 0; ; attempt++) {
    try {
      await fsp.rename(tmp, file);
      return;
    } catch (err) {
      if (!["EPERM", "EBUSY", "EACCES"].includes(err.code) || attempt >= 20) {
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw err;
      }
      await new Promise((r) => setTimeout(r, 15 + attempt * 15));
    }
  }
}

export async function list() {
  if (!fs.existsSync(PROJECTS)) return [];
  const out = [];
  for (const id of await fsp.readdir(PROJECTS)) {
    try {
      const p = JSON.parse(await fsp.readFile(path.join(PROJECTS, id, "project.json"), "utf8"));
      out.push({ id: p.id, name: p.name, updatedAt: p.updatedAt, scenes: p.script?.scenes?.length ?? 0, style: p.presets?.style });
    } catch {
      /* skip broken folders */
    }
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function read(id) {
  try {
    return JSON.parse(await fsp.readFile(path.join(projectDir(id), "project.json"), "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") throw Object.assign(new Error("projektia ei löydy"), { status: 404 });
    throw err;
  }
}

export async function create(name) {
  const p = blankProject(name);
  await fsp.mkdir(mediaDir(p.id), { recursive: true });
  await fsp.mkdir(exportDir(p.id), { recursive: true });
  await writeAtomic(path.join(projectDir(p.id), "project.json"), JSON.stringify(p, null, 2));
  return p;
}

const locks = new Map();

/** Applies `fn(project)` (which may mutate it or return a replacement) under a per-project lock. */
export function update(id, fn) {
  const prev = locks.get(id) ?? Promise.resolve();
  const next = prev.then(async () => {
    const p = await read(id);
    const result = (await fn(p)) ?? p;
    result.updatedAt = new Date().toISOString();
    await writeAtomic(path.join(projectDir(id), "project.json"), JSON.stringify(result, null, 2));
    return result;
  });
  locks.set(
    id,
    next.catch(() => {}),
  );
  return next;
}

export async function remove(id) {
  await fsp.rm(projectDir(id), { recursive: true, force: true });
}

export async function saveMedia(id, name, buffer) {
  await fsp.mkdir(mediaDir(id), { recursive: true });
  await fsp.writeFile(path.join(mediaDir(id), name), buffer);
  return `media/${name}`;
}

/** Resolves a project-relative file (media/x.png, exports/y.mp4) safely inside the project. */
export function projectFile(id, rel) {
  const dir = projectDir(id);
  const file = path.resolve(dir, rel);
  if (!file.startsWith(dir + path.sep)) throw Object.assign(new Error("polku ei kelpaa"), { status: 400 });
  return file;
}

/** After a restart, nothing is running: mark interrupted work as failed. */
export async function recoverInterrupted() {
  for (const { id } of await list()) {
    await update(id, (p) => {
      if (p.scriptStatus?.state === "running" || p.scriptStatus?.state === "queued") {
        p.scriptStatus = { state: "error", error: "keskeytyi: palvelin käynnistyi uudelleen" };
      }
      for (const a of Object.values(p.assets)) {
        for (const kind of ["images", "videos", "audio"]) {
          for (const item of a[kind] ?? []) {
            if (item.status === "running" || item.status === "queued") {
              item.status = "error";
              item.error = "keskeytyi: palvelin käynnistyi uudelleen";
            }
          }
        }
      }
      for (const e of p.exports) if (e.status === "running") Object.assign(e, { status: "error", error: "keskeytyi" });
    });
  }
}
