// End-to-end test with the test engine: script → images → clips → narration → MP4 export,
// through the real HTTP server on a free port with a temporary data folder. Needs ffmpeg;
// skipped when it is missing. No network, no API keys, no cost.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const hasFfmpeg = await new Promise((resolve) => {
  const p = spawn(process.env.FFMPEG_PATH || "ffmpeg", ["-version"], { windowsHide: true });
  p.on("error", () => resolve(false));
  p.on("close", (code) => resolve(code === 0));
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("whole pipeline in test mode produces an MP4", { skip: !hasFfmpeg && "ffmpeg puuttuu", timeout: 180_000 }, async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "vt-test-"));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, ["server/index.js"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), DATA_DIR: data, HOST: "127.0.0.1" },
    windowsHide: true,
  });
  let log = "";
  server.stdout.on("data", (d) => (log += d));
  server.stderr.on("data", (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    const json = await res.json();
    assert.ok(res.ok, `${method} ${url}: ${json.error}`);
    return json;
  };
  const waitFor = async (fn, ms = 120_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() > end) throw new Error(`aikakatkaisu\n${log}`);
      await sleep(500);
    }
  };
  try {
    await waitFor(() => log.includes("käynnissä"), 15_000);

    // State changes must be JSON (cross-site form guard).
    const form = await fetch(`${base}/api/projects`, { method: "POST", body: "name=x", headers: { "Content-Type": "application/x-www-form-urlencoded" } });
    assert.equal(form.status, 415);

    const p = await call("POST", "/api/projects", { name: "Testi" });
    await call("PATCH", `/api/projects/${p.id}`, {
      story: "Martta herää. Kissa kaataa kupin. Martta nauraa. Kylä juhlii.",
      presets: { ...p.presets, duration: "15", mode: "image2video", sound: ["narration", "subtitles"] },
    });
    await call("POST", `/api/projects/${p.id}/script/generate`, {});
    const scripted = await waitFor(async () => {
      const x = await call("GET", `/api/projects/${p.id}`);
      return x.scriptStatus?.state === "done" && x;
    });
    assert.equal(scripted.script.scenes.length, 3);

    await call("POST", `/api/projects/${p.id}/generate-all`, { kinds: ["image", "video", "audio"] });
    const produced = await waitFor(async () => {
      const x = await call("GET", `/api/projects/${p.id}`);
      const all = Object.values(x.assets);
      const ok = all.length === 3 && all.every((a) => a.images.some((i) => i.status === "done") && a.videos.some((v) => v.status === "done") && a.audio.some((v) => v.status === "done"));
      const failed = all.flatMap((a) => [...a.images, ...a.videos, ...a.audio]).find((i) => i.status === "error");
      if (failed) throw new Error(`generointi epäonnistui: ${failed.error}`);
      return ok && x;
    });
    assert.equal(produced.derived.timeline.length, 3);

    await call("POST", `/api/projects/${p.id}/export`, { burnSubtitles: true });
    const done = await waitFor(async () => {
      const x = await call("GET", `/api/projects/${p.id}`);
      const e = x.exports[0];
      if (e?.status === "error") throw new Error(e.error);
      return e?.status === "done" && e;
    });
    assert.ok(done.duration >= 14, `kesto ${done.duration}`);
    const mp4 = await fetch(`${base}/files/${p.id}/${done.file}`, { headers: { Range: "bytes=0-99" } });
    assert.equal(mp4.status, 206);
    const head = Buffer.from(await mp4.arrayBuffer());
    assert.equal(head.slice(4, 8).toString("ascii"), "ftyp");
    const subs = await (await fetch(`${base}/files/${p.id}/${done.srt}`)).text();
    assert.match(subs, /Martta herää/);

    const traversal = await fetch(`${base}/files/${p.id}/media/..%2F..%2Fproject.json`);
    assert.notEqual(traversal.status, 200);
  } finally {
    server.kill();
    await sleep(300);
    fs.rmSync(data, { recursive: true, force: true });
  }
});
