// Loads API keys and settings from .env (and .env.local) in the project root.
// Keys stay on the server: the browser only ever sees whether a key is set.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function parseEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim().replace(/^export\s+/, "");
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else if (value.startsWith("#")) {
      value = ""; // KEY=   # comment  → empty
    } else {
      const hash = value.indexOf(" #");
      if (hash >= 0) value = value.slice(0, hash).trim();
    }
    out[key] = value;
  }
  return out;
}

let cache = null;

/** Merged settings: process.env wins over .env.local, which wins over .env. */
export function settings() {
  if (cache) return cache;
  const merged = {};
  for (const name of [".env", ".env.local"]) {
    const file = path.join(ROOT, name);
    if (fs.existsSync(file)) Object.assign(merged, parseEnv(fs.readFileSync(file, "utf8")));
  }
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && v !== "") merged[k] = v;
  cache = merged;
  return cache;
}

export function reloadSettings() {
  cache = null;
  return settings();
}

export function env(name, fallback = undefined) {
  const v = settings()[name];
  return v === undefined || v === "" ? fallback : v;
}

export const DATA_DIR = path.resolve(ROOT, env("DATA_DIR", "local-data"));
export const PORT = Number(env("PORT", "5173"));
export const HOST = env("HOST", "127.0.0.1");
export const FFMPEG = env("FFMPEG_PATH", "ffmpeg");
export const FFPROBE = env("FFPROBE_PATH", "ffprobe");
