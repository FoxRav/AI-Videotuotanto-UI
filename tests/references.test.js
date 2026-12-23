// End-to-end test of the reference library and inference edits in test mode: named
// references are found in the story and scenes, attached to image jobs, a library video
// becomes a scene, and that clip is edited (video → video) and extended. Needs ffmpeg.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gradientPng } from "../server/providers/mock.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const hasFfmpeg = spawnSync(FFMPEG, ["-version"], { windowsHide: true }).status === 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("reference library, image edit, video edit and extend in test mode", { skip: !hasFfmpeg && "ffmpeg puuttuu", timeout: 180_000 }, async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "vt-ref-"));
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
  const upload = async (url, buffer, type) => {
    const res = await fetch(base + url, { method: "POST", headers: { "Content-Type": type }, body: buffer });
    const json = await res.json();
    assert.ok(res.ok, `upload ${url}: ${json.error}`);
    return json;
  };
  const waitFor = async (fn, ms = 120_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() > end) throw new Error(`aikakatkaisu\n${log}`);
      await sleep(400);
    }
  };
  const doneItem = (list, id) => {
    const it = list.find((x) => x.id === id);
    if (it?.status === "error") throw new Error(`epäonnistui: ${it.error}`);
    return it?.status === "done" ? it : null;
  };

  try {
    await waitFor(() => log.includes("käynnissä"), 15_000);

    // A person reference with a picture, and a video reference.
    const { ref: person } = await call("POST", "/api/library", { name: "henkilö1", kind: "person", description: "nainen, punainen takki" });
    await upload(`/api/library/${person.id}/media`, gradientPng(64, 64, "kasvot"), "image/png");
    const clipFile = path.join(data, "car.mp4");
    spawnSync(FFMPEG, ["-y", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=25", "-t", "3", "-pix_fmt", "yuv420p", clipFile], { windowsHide: true });
    const { ref: car } = await call("POST", "/api/library", { name: "autovideo", kind: "object", description: "auto ajaa tiellä" });
    const withVideo = (await upload(`/api/library/${car.id}/media`, fs.readFileSync(clipFile), "video/mp4")).ref;
    assert.equal(withVideo.media[0].type, "video");
    assert.ok(withVideo.media[0].poster, "video reference has a poster frame");

    // Guards: duplicate names, wrong upload type, traversal in library file paths.
    const dup = await fetch(`${base}/api/library`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "HENKILÖ1" }) });
    assert.equal(dup.status, 409);
    const wrong = await fetch(`${base}/api/library/${person.id}/media`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: "x" });
    assert.equal(wrong.status, 415);
    const trav = await fetch(`${base}/files/library/media/..%2F..%2Fpackage.json`);
    assert.notEqual(trav.status, 200);

    // The story names the reference: the writer keeps it, scenes pick up its pictures.
    const p = await call("POST", "/api/projects", { name: "Viitetesti" });
    await call("PATCH", `/api/projects/${p.id}`, {
      story: "henkilö1 kävelee rannalla. Lokit lentävät. henkilö1:n takki liehuu.",
      presets: { ...p.presets, duration: "15", mode: "image2video", sound: [] },
    });
    await call("POST", `/api/projects/${p.id}/script/generate`, {});
    const scripted = await waitFor(async () => {
      const x = await call("GET", `/api/projects/${p.id}`);
      return x.scriptStatus?.state === "done" && x;
    });
    assert.deepEqual(scripted.derived.storyRefs, [person.id]);
    assert.ok(scripted.script.characters.some((c) => c.name === "henkilö1"));
    const s1 = scripted.script.scenes[0];
    assert.deepEqual(scripted.derived.sceneRefs[s1.id].map((r) => r.name), ["henkilö1"]);

    const { item: img } = await call("POST", `/api/projects/${p.id}/scenes/${s1.id}/image`, { provider: "mock", model: "mock-gradient" });
    assert.deepEqual(img.refs, ["henkilö1"]);
    await waitFor(async () => doneItem((await call("GET", `/api/projects/${p.id}`)).assets[s1.id].images, img.id));

    // Image edit: changes the chosen picture according to an instruction.
    const { item: edit } = await call("POST", `/api/projects/${p.id}/scenes/${s1.id}/image`, { provider: "mock", model: "mock-gradient", op: "edit", prompt: "vaihda takki siniseksi" });
    assert.equal(edit.sourceId, img.id);
    await waitFor(async () => doneItem((await call("GET", `/api/projects/${p.id}`)).assets[s1.id].images, edit.id));

    // A library video becomes a scene; then edit it and extend it.
    const { sceneId } = await call("POST", `/api/projects/${p.id}/scenes/from-ref`, { refId: car.id });
    let x = await call("GET", `/api/projects/${p.id}`);
    const imported = x.assets[sceneId].videos[0];
    assert.equal(imported.op, "import");
    assert.equal(x.script.scenes.find((s) => s.id === sceneId).seconds, 3);

    const { item: vEdit } = await call("POST", `/api/projects/${p.id}/scenes/${sceneId}/video`, {
      provider: "mock",
      model: "mock-kenburns",
      op: "edit",
      assetId: imported.id,
      prompt: "auto on punainen Ferrari 458, kaikki muu ennallaan",
    });
    const edited = await waitFor(async () => doneItem((await call("GET", `/api/projects/${p.id}`)).assets[sceneId].videos, vEdit.id));
    assert.ok(Math.abs(edited.duration - 3) < 0.3, `edit keeps length: ${edited.duration}`);

    const { item: vExt } = await call("POST", `/api/projects/${p.id}/scenes/${sceneId}/video`, {
      provider: "mock",
      model: "mock-kenburns",
      op: "extend",
      refId: car.id,
      addSeconds: 2,
      prompt: "auto kaartaa vasemmalle",
    });
    const extended = await waitFor(async () => doneItem((await call("GET", `/api/projects/${p.id}`)).assets[sceneId].videos, vExt.id));
    assert.ok(Math.abs(extended.duration - 5) < 0.4, `extend adds 2 s: ${extended.duration}`);

    // A provider without video editing is refused with a clear message.
    const refused = await fetch(`${base}/api/projects/${p.id}/scenes/${sceneId}/video`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "luma", model: "ray-2", op: "edit", prompt: "x" }),
    });
    assert.equal(refused.status, 400);

    // Own file straight into a scene.
    x = await upload(`/api/projects/${p.id}/scenes/${s1.id}/upload`, gradientPng(80, 45, "oma"), "image/png");
    assert.equal(x.assets[s1.id].images.at(-1).op, "import");
  } finally {
    server.kill();
    await sleep(300);
    fs.rmSync(data, { recursive: true, force: true });
  }
});
