// The production plan and the cost gate: the plan shows the exact prompts and an estimate,
// a prompt saved on a scene is the one sent, and a batch on paid providers is refused until
// the cost is confirmed. No paid call is made: the refused batch never reaches a provider.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const hasFfmpeg = spawnSync(FFMPEG, ["-version"], { windowsHide: true }).status === 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("production plan, saved prompts and the paid-batch gate", { skip: !hasFfmpeg && "ffmpeg puuttuu", timeout: 120_000 }, async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "vt-plan-"));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, ["server/index.js"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), DATA_DIR: data, HOST: "127.0.0.1" },
    windowsHide: true,
  });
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
  try {
    for (let i = 0; i < 50; i++) {
      try {
        await fetch(`${base}/api/catalog`);
        break;
      } catch {
        await sleep(100);
      }
    }
    const p = await call("POST", "/api/projects", { name: "Suunnitelma" });
    await call("PATCH", `/api/projects/${p.id}`, { presets: { ...p.presets, mode: "image2video", sound: [] } });
    const script = {
      title: "T",
      logline: "",
      styleBible: "",
      characters: [],
      scenes: [
        { title: "A", seconds: 5, visual: "a red barn", motion: "slow pan", camera: "wide", narration: "", caption: "", dialogue: [] },
        { title: "B", seconds: 4, visual: "a blue lake", motion: "ripples", camera: "static", narration: "", caption: "", dialogue: [], prompts: { image: "OWN IMAGE PROMPT" } },
      ],
    };
    let x = await call("PUT", `/api/projects/${p.id}/script`, { script });
    const [a, b] = x.script.scenes;

    // Test mode: plan costs nothing; the saved prompt is the effective one.
    let plan = await call("GET", `/api/projects/${p.id}/plan`);
    assert.equal(plan.scenes.length, 2);
    assert.equal(plan.total, 0);
    assert.ok(plan.scenes[0].prompts.image.effective.includes("a red barn"));
    assert.equal(plan.scenes[1].prompts.image.effective, "OWN IMAGE PROMPT");
    assert.equal(plan.scenes[1].prompts.image.saved, "OWN IMAGE PROMPT");
    assert.equal((await call("GET", `/api/projects/${p.id}/scenes/${b.id}/prompts`)).image, "OWN IMAGE PROMPT");

    // Paid engines: the plan prices them; a batch without confirmation is refused, nothing starts.
    await call("PATCH", `/api/projects/${p.id}`, {
      providers: { ...x.providers, image: [{ provider: "xai", model: "grok-imagine-image-2.0" }], video: [{ provider: "xai", model: "grok-imagine-video-1.5" }] },
    });
    plan = await call("GET", `/api/projects/${p.id}/plan`);
    assert.ok(Math.abs(plan.total - (2 * 0.04 + 9 * 0.14)) < 1e-9, `total ${plan.total}`); // 720p video
    const dry = await call("POST", `/api/projects/${p.id}/generate-all`, { dryRun: true });
    assert.equal(dry.images, 2);
    assert.equal(dry.videos, 2);
    assert.equal(dry.paid, true);
    assert.equal(dry.started, 0);
    const refused = await raw("POST", `/api/projects/${p.id}/generate-all`, {});
    assert.equal(refused.status, 409);
    x = await call("GET", `/api/projects/${p.id}`);
    assert.equal(Object.values(x.assets).flatMap((s) => [...(s.images ?? []), ...(s.videos ?? [])]).length, 0, "nothing started");

    // Only checked scenes: none checked → nothing to do; one checked → only that one.
    assert.equal((await call("POST", `/api/projects/${p.id}/generate-all`, { dryRun: true, onlyApproved: true })).jobs, 0);
    script.scenes = x.script.scenes.map((s) => ({ ...s, approved: s.id === a.id }));
    await call("PUT", `/api/projects/${p.id}/script`, { script });
    assert.equal((await call("POST", `/api/projects/${p.id}/generate-all`, { dryRun: true, onlyApproved: true })).jobs, 2);

    // Back in test mode the saved prompt is what the image job sends.
    await call("PATCH", `/api/projects/${p.id}`, { providers: { ...x.providers, image: [{ provider: "mock", model: "mock-gradient" }] } });
    const { item } = await call("POST", `/api/projects/${p.id}/scenes/${b.id}/image`, { provider: "mock", model: "mock-gradient" });
    assert.equal(item.prompt, "OWN IMAGE PROMPT");
  } finally {
    server.kill();
    await sleep(300);
    fs.rmSync(data, { recursive: true, force: true });
  }
});
