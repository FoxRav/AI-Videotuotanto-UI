// Takes, review, draft → final and the budget. Unit checks of server/costs.js, then the whole
// flow through the server in test mode: a 480p draft, its approval, a 720p final made from it,
// the comparison link, a deleted take kept in the history, and a paid start refused by the
// budget before any request leaves the machine. Needs ffmpeg for the test clips.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { budgetValue, checkBudget, confirmedEntry, reviewPatch, summary, takes } from "../server/costs.js";
import { estimateCost, resolutionsOf } from "../server/providers/catalog.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const hasFfmpeg = spawnSync(FFMPEG, ["-version"], { windowsHide: true }).status === 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const take = (fields) => ({ id: fields.id, provider: "xai", model: "grok-imagine-video-1.5", status: "done", op: "generate", ...fields });

function project() {
  return {
    presets: { mode: "image2video" },
    providers: { video: [{ provider: "xai", model: "grok-imagine-video-1.5" }], image: [{ provider: "xai", model: "grok-imagine-image" }] },
    script: { scenes: [{ id: "s1", seconds: 5 }, { id: "s2", seconds: 5 }, { id: "s3", seconds: 4, include: false }] },
    assets: {
      s1: {
        images: [take({ id: "i1", model: "grok-imagine-image", cost: 0.02, review: { state: "approved" } })],
        videos: [
          take({ id: "v1", profile: "draft", cost: 0.4, review: { state: "rejected", reason: "kädet" } }),
          take({ id: "v2", profile: "draft", cost: 0.4, review: { state: "approved" } }),
          take({ id: "v3", profile: "final", parentId: "v2", cost: 0.7, review: { state: "approved" } }),
          take({ id: "v4", status: "error", cost: 0.7 }),
          take({ id: "v5", status: "running", cost: 0.7 }),
          take({ id: "v7", status: "error", cost: 0.7, error: "xAI: HTTP 403 Your team has either used all available credits" }),
          { id: "v6", provider: "mock", model: "mock-kenburns", status: "done", cost: 0 },
        ],
        audio: [],
        selected: { video: "v3", image: "i1" },
      },
    },
    archive: { takes: [take({ id: "v0", sceneId: "s1", kind: "video", profile: "draft", cost: 0.4, deletedAt: "2026-12-24T10:00:00Z" })] },
    soundtrackMedia: { music: [take({ id: "m1", provider: "elevenlabs", model: "music_v2_5", cost: 0.2 })], selectedMusic: "m1", effects: { f1: [take({ id: "x1", provider: "elevenlabs", model: "eleven_text_to_sound_v2", cost: 0.01 })] } },
    costsConfirmed: [{ id: "c1", amount: 2.5 }],
  };
}

test("catalog: draft resolutions and their prices", () => {
  assert.deepEqual(resolutionsOf("xai", "grok-imagine-video-1.5").map((r) => r.resolution), ["480p", "720p"]);
  assert.ok(Math.abs(estimateCost("xai", "video", "grok-imagine-video-1.5", { seconds: 5, resolution: "480p" }) - 0.4) < 1e-9);
  assert.ok(Math.abs(estimateCost("xai", "video", "grok-imagine-video-1.5", { seconds: 5, resolution: "720p" }) - 0.7) < 1e-9);
  assert.ok(Math.abs(estimateCost("xai", "video", "grok-imagine-video-1.5", { seconds: 5 }) - 0.7) < 1e-9, "no resolution = the standard 720p price");
  assert.equal(estimateCost("xai", "video", "grok-imagine-video-1.5", { seconds: 5, resolution: "1080p" }), null, "an unlisted resolution has no price");
  assert.deepEqual(resolutionsOf("xai", "grok-imagine-video").map((r) => r.resolution), ["720p"], "models without a list keep 720p only");
});

test("costs: spent, failed, running, archive, per used shot and per model", () => {
  const p = project();
  const all = takes(p);
  assert.ok(all.some((t) => t.id === "v0" && t.deleted), "a deleted take stays in the history");
  assert.equal(all.find((t) => t.id === "v3").parentId, "v2");
  const s = summary(p);
  // done paid: i1 .02 + v1 .4 + v2 .4 + v3 .7 + v0 .4 + m1 .2 + x1 .01 = 2.13; failed v4 .7 → 2.83
  assert.equal(s.spent, 2.83);
  assert.equal(s.committed, 0.7);
  assert.deepEqual(s.failed, { takes: 1, estimate: 0.7 });
  assert.equal(s.refused, 1, "a request refused before any work (no credit) is not spend");
  assert.equal(s.byModel["xai · grok-imagine-video-1.5"].refused, 1);
  assert.equal(s.confirmed, 2.5);
  assert.equal(s.byProfile.draft.takes, 3);
  assert.equal(s.byProfile.final.estimate, 0.7);
  // visual spend: .02 + .4 + .4 + .7 + .7 (failed) + .4 (archived) = 2.62 over one used shot (s1; s2 empty, s3 excluded)
  assert.equal(s.takes.usedShots, 1);
  assert.equal(s.takes.perUsedShot, 2.62);
  assert.equal(s.takes.approved, 3);
  assert.equal(s.takes.rejected, 1);
  assert.equal(s.film.seconds, 10);
  assert.equal(s.forecast.missingScenes, 1);
  assert.equal(s.forecast.basis, "toteutunut kustannus / käytetty otos");
  assert.equal(s.forecast.total, Math.round((2.83 + 0.7 + 2.62) * 100) / 100);
  const m = s.byModel["xai · grok-imagine-video-1.5"];
  assert.equal(m.approved, 2);
  assert.equal(m.rejected, 1);
  assert.equal(m.approvalRate, 0.67);
  assert.equal(s.byModel["mock · mock-kenburns"], undefined, "the free test mode is not a cost");
});

test("budget: refuses an overrun or an unknown price unless confirmed", () => {
  const p = project();
  assert.doesNotThrow(() => checkBudget(p, 100), "no budget, no limit");
  p.budget = { limit: 4 };
  assert.doesNotThrow(() => checkBudget(p, 0.4)); // 2.83 + 0.7 + 0.4 = 3.93
  assert.throws(() => checkBudget(p, 0.7), (e) => e.status === 409 && /Budjetti \$4\.00 ylittyy/.test(e.message));
  assert.throws(() => checkBudget(p, null), (e) => e.status === 409 && /Hinta ei ole tiedossa/.test(e.message));
  assert.doesNotThrow(() => checkBudget(p, 0.7, { confirmBudget: true }));
  assert.equal(summary(p).remaining, 0.47);
});

test("review, budget and confirmed cost input are validated", () => {
  assert.equal(reviewPatch({ state: "rejected", reason: "kädet sulautuvat" }).review.reason, "kädet sulautuvat");
  assert.throws(() => reviewPatch({ state: "maybe" }), /tuntematon/);
  assert.equal(reviewPatch({ costActual: "0.55" }).costActual, 0.55);
  assert.equal(reviewPatch({ costActual: null }).costActual, null);
  assert.throws(() => reviewPatch({ costActual: -1 }), /virheellinen/);
  assert.deepEqual(budgetValue({ limit: "25" }), { limit: 25, currency: "USD" });
  assert.equal(budgetValue({ limit: null }), null);
  assert.throws(() => budgetValue({ limit: "paljon" }), /virheellinen/);
  assert.equal(confirmedEntry({ amount: 3.333, provider: "xAI", date: "2026-12-24" }).amount, 3.33);
  assert.throws(() => confirmedEntry({ amount: "x" }), /virheellinen/);
});

test("draft → approve → final through the server; budget refusal sends nothing", { skip: !hasFfmpeg && "ffmpeg puuttuu", timeout: 120_000 }, async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "vt-takes-"));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, env: { ...process.env, PORT: String(port), DATA_DIR: data, HOST: "127.0.0.1" }, windowsHide: true });
  const base = `http://127.0.0.1:${port}`;
  const raw = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json() };
  };
  const call = async (method, url, body) => {
    const r = await raw(method, url, body);
    assert.ok(r.status < 300, `${method} ${url}: ${r.json.error}`);
    return r.json;
  };
  const waitFor = async (fn, ms = 60_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const v = await fn();
      if (v) return v;
      await sleep(300);
    }
    throw new Error("timeout");
  };
  try {
    await waitFor(async () => fetch(`${base}/api/catalog`).then(() => true).catch(() => false), 10_000);
    const p = await call("POST", "/api/projects", { name: "Otokset" });
    await call("PATCH", `/api/projects/${p.id}`, { presets: { ...p.presets, mode: "text2video", sound: [] } });
    const x = await call("PUT", `/api/projects/${p.id}/script`, { script: { title: "T", logline: "", styleBible: "", characters: [], scenes: [{ title: "a", seconds: 2, visual: "a", motion: "", camera: "", narration: "", caption: "", dialogue: [] }] } });
    const sid = x.script.scenes[0].id;
    const scene = `/api/projects/${p.id}/scenes/${sid}`;
    const videos = async () => (await call("GET", `/api/projects/${p.id}`)).assets[sid].videos;
    const done = (id) => waitFor(async () => (await videos()).find((v) => v.id === id && v.status === "done"));

    // A draft defaults to the model's cheapest resolution; a resolution it lacks is refused.
    assert.equal((await raw("POST", `${scene}/video`, { provider: "mock", model: "mock-kenburns", profile: "draft", resolution: "4k" })).status, 400);
    assert.equal((await raw("POST", `${scene}/video`, { provider: "mock", model: "mock-kenburns", profile: "luonnos" })).status, 400);
    const draft = (await call("POST", `${scene}/video`, { provider: "mock", model: "mock-kenburns", profile: "draft" })).item;
    assert.equal(draft.params.resolution, "480p");
    await done(draft.id);

    // The final needs an approved draft.
    assert.equal((await raw("POST", `${scene}/video`, { op: "final", parentId: draft.id })).status, 400);
    assert.equal((await raw("POST", `${scene}/assets/${draft.id}/review`, { state: "ok" })).status, 400);
    let view = await call("POST", `${scene}/assets/${draft.id}/review`, { state: "approved" });
    assert.equal(view.assets[sid].videos[0].review.state, "approved");
    assert.equal(view.derived.costs.takes.approved, 0, "the test mode is not counted as spend");

    const final = (await call("POST", `${scene}/video`, { op: "final", parentId: draft.id })).item;
    assert.equal(final.profile, "final");
    assert.equal(final.parentId, draft.id);
    assert.equal(final.params.resolution, "720p");
    assert.equal(final.prompt, draft.prompt, "the draft's prompt is kept");
    await done(final.id);

    // Reject with a reason, then delete: the file goes, the record stays in the history.
    view = await call("POST", `${scene}/assets/${final.id}/review`, { state: "rejected", reason: "liian tumma" });
    assert.equal(view.assets[sid].videos[1].review.reason, "liian tumma");
    view = await call("DELETE", `${scene}/assets/${final.id}`);
    assert.equal(view.assets[sid].videos.length, 1);
    assert.equal(view.archive.takes[0].id, final.id);
    assert.equal(view.archive.takes[0].file, undefined);
    const costs = await call("GET", `/api/projects/${p.id}/costs`);
    assert.ok(costs.takes.some((t) => t.id === final.id && t.deleted && t.review === "rejected"));

    // Budget: a paid start over the limit is refused before anything is queued or sent.
    await call("PUT", `/api/projects/${p.id}/budget`, { limit: 0.01 });
    const refused = await raw("POST", `/api/projects/${p.id}/scenes/${sid}/image`, { provider: "xai", model: "grok-imagine-image" });
    assert.equal(refused.status, 409);
    assert.match(refused.json.error, /vahvista budjetti/i);
    assert.equal((await call("GET", `/api/projects/${p.id}`)).assets[sid].images.length, 0);
    const confirmed = await call("POST", `/api/projects/${p.id}/costs/confirmed`, { amount: 0.4, provider: "xAI", note: "lasku" });
    assert.equal(confirmed.derived.costs.confirmed, 0.4);
    assert.equal((await call("PUT", `/api/projects/${p.id}/budget`, { limit: null })).budget, null);
  } finally {
    server.kill();
    await sleep(200);
    fs.rmSync(data, { recursive: true, force: true });
  }
});
