// Unit tests: run with `npm test` (node --test). No network, no API keys.
import { test } from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { parseEnv } from "../server/env.js";
import { PRESET_GROUPS, QUICK_PRESETS, DEFAULT_PRESETS, option, sceneCount } from "../server/presets.js";
import { SCRIPT_SCHEMA, fittedSeconds, imagePrompt, normaliseScript, srt, videoPrompt, writerInput } from "../server/pipeline.js";
import { PROVIDERS, estimateCost } from "../server/providers/catalog.js";
import { describe as describeError, redact } from "../server/providers/http.js";
import { byteplusBody, replicateVideoInput } from "../server/providers/video.js";
import { gradientPng, mockText } from "../server/providers/mock.js";
import { imageSize } from "../server/media.js";
import { projectFile } from "../server/store.js";
import { folderName, nextNumber, notes, publishPath, slug } from "../server/publish.js";

const project = (presets = {}) => ({
  name: "Testi",
  story: "Martta herää. Kissa kaataa kupin. Martta nauraa.",
  presets: { ...structuredClone(DEFAULT_PRESETS), ...presets },
  script: null,
});

test("parseEnv handles comments, quotes and export", () => {
  const env = parseEnv('# c\nA=1\nexport B="two words"\nC=x # tail\nD=\'q\'\n=bad\n');
  assert.deepEqual(env, { A: "1", B: "two words", C: "x", D: "q" });
});

test("an empty key with a trailing comment stays empty (.env.example lines)", () => {
  assert.deepEqual(parseEnv("XAI_API_KEY=        # https://console.x.ai\n"), { XAI_API_KEY: "" });
});

test("every quick preset refers to existing options", () => {
  for (const q of QUICK_PRESETS) {
    for (const [group, value] of Object.entries(q.values)) {
      const g = PRESET_GROUPS.find((x) => x.id === group);
      assert.ok(g, `${q.id}: group ${group}`);
      for (const v of [value].flat()) assert.ok(option(group, v), `${q.id}: ${group}=${v}`);
    }
  }
});

test("scene count: explicit, then 6-panel strip, then duration", () => {
  assert.equal(sceneCount({ ...DEFAULT_PRESETS, duration: "60" }), 10);
  assert.equal(sceneCount({ ...DEFAULT_PRESETS, duration: "60", structure: "comic6" }), 6);
  assert.equal(sceneCount({ ...DEFAULT_PRESETS, sceneCount: 4, structure: "comic6" }), 4);
  assert.equal(sceneCount({ ...DEFAULT_PRESETS, sceneCount: 99 }), 30);
});

test("script schema is strict: every object closes and requires all its properties", () => {
  const walk = (s, path) => {
    if (s.type === "object") {
      assert.equal(s.additionalProperties, false, path);
      assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort(), path);
      for (const [k, v] of Object.entries(s.properties)) walk(v, `${path}.${k}`);
    }
    if (s.type === "array") walk(s.items, `${path}[]`);
  };
  walk(SCRIPT_SCHEMA, "script");
});

test("mock writer + normaliseScript give the requested scenes summing to the duration", () => {
  const p = project({ duration: "30", structure: "comic6" });
  const out = mockText({ prompt: `Brief:\n${JSON.stringify(writerInput(p))}`, schema: SCRIPT_SCHEMA });
  const script = normaliseScript(out.json, p);
  assert.equal(script.scenes.length, 6);
  assert.equal(script.scenes.reduce((s, x) => s + x.seconds, 0), 30);
  assert.equal(new Set(script.scenes.map((s) => s.id)).size, 6);
});

test("prompts carry style, characters and rules; image→video keeps the picture", () => {
  const p = project({ style: "caricature", rules: ["notext"], structure: "comic6" });
  p.script = { title: "", logline: "", styleBible: "Muted palette.", characters: [{ name: "Martta", look: "grey bun, red cardigan" }], scenes: [] };
  const scene = { id: "s1", visual: "Martta at the laptop.", motion: "She types.", camera: "", narration: "", caption: "", dialogue: [], seconds: 5 };
  const img = imagePrompt(p, scene);
  assert.match(img, /caricature/);
  assert.match(img, /Martta — grey bun/);
  assert.match(img, /No written text/);
  assert.match(img, /comic panel/);
  assert.match(videoPrompt(p, scene, { fromImage: true }), /^Animate this exact image/);
  assert.match(videoPrompt(p, scene, { fromImage: false }), /caricature/);
});

test("srt timing follows scene lengths and skips empty text", () => {
  const out = srt([
    { seconds: 5, text: "Yksi" },
    { seconds: 3, text: "" },
    { seconds: 4, text: "Kolme" },
  ]);
  assert.match(out, /^1\n00:00:00,100 --> 00:00:04,900\nYksi/);
  assert.match(out, /2\n00:00:08,100 --> 00:00:11,900\nKolme/);
});

test("catalogue: unique ids, every provider has a kind, prices only where known", () => {
  const ids = PROVIDERS.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const p of PROVIDERS) assert.ok(Object.keys(p.kinds).length, p.id);
  assert.equal(estimateCost("xai", "video", "grok-imagine-video-1.5-lite", { seconds: 5 }), 0.1);
  assert.equal(estimateCost("runway", "video", "gen4.5", { seconds: 5 }), null);
  assert.equal(estimateCost("mock", "image", "mock-gradient"), 0);
  assert.ok(!PROVIDERS.find((p) => p.id === "openai").kinds.video, "Sora API was shut down 2026-09-24");
});

test("Seedance 2.0 (ModelArk): first-frame body, whole seconds 4–15, silent, price per second", () => {
  const png = gradientPng(64, 36, "k6");
  const body = byteplusBody({ model: "dreamina-seedance-2-0-260128", prompt: "Pukki hymyilee.", image: png, seconds: 12, aspect: "16:9", audio: false });
  assert.equal(body.content[0].type, "text");
  assert.equal(body.content[1].role, "first_frame");
  assert.match(body.content[1].image_url.url, /^data:image\/png;base64,/);
  assert.equal(body.duration, 12);
  assert.equal(body.ratio, "16:9");
  assert.equal(body.resolution, "720p");
  assert.equal(body.generate_audio, false);
  assert.equal(body.watermark, false);
  assert.equal(byteplusBody({ model: "m", prompt: "p", seconds: 2.14, aspect: "4:5" }).duration, 4);
  assert.equal(byteplusBody({ model: "m", prompt: "p", seconds: 9.73, aspect: "4:5" }).duration, 10);
  assert.equal(byteplusBody({ model: "m", prompt: "p", seconds: 20, aspect: "4:5" }).ratio, "adaptive");
  assert.equal(byteplusBody({ model: "m", prompt: "p", seconds: 20 }).duration, 15);
  assert.equal(byteplusBody({ model: "m", prompt: "p", seconds: 5 }).content.length, 1);
  assert.ok(Math.abs(estimateCost("byteplus", "video", "dreamina-seedance-2-0-260128", { seconds: 12 }) - 1.8144) < 1e-9);
});

test("Replicate video input: Grok 1.5 and Seedance 2.0 get whole seconds, 720p and the keyframe", () => {
  const grok = replicateVideoInput({ model: "xai/grok-imagine-video-1.5", prompt: "p", imageUrl: "data:image/jpeg;base64,AA", seconds: 12, aspect: "16:9", audio: false });
  assert.deepEqual(grok, { prompt: "p", duration: 12, resolution: "720p", aspect_ratio: "16:9", image: "data:image/jpeg;base64,AA" });
  assert.equal(replicateVideoInput({ model: "xai/grok-imagine-video-1.5", prompt: "p", seconds: 2.14, aspect: "4:5" }).duration, 3);
  assert.equal(replicateVideoInput({ model: "xai/grok-imagine-video-1.5", prompt: "p", seconds: 2.14, aspect: "4:5" }).aspect_ratio, "auto");
  const sd = replicateVideoInput({ model: "bytedance/seedance-2.0", prompt: "x".repeat(5000), imageUrl: "u", seconds: 2.14, aspect: "16:9", audio: false });
  assert.equal(sd.duration, 4);
  assert.equal(sd.prompt.length, 4000);
  assert.equal(sd.generate_audio, false);
  assert.equal(sd.image, "u");
  assert.equal(replicateVideoInput({ model: "minimax/video-01", prompt: "p", imageUrl: "u", seconds: 5, aspect: "16:9" }).first_frame_image, "u");
  assert.ok(Math.abs(estimateCost("replicate", "video", "xai/grok-imagine-video-1.5", { seconds: 12 }) - 0.96) < 1e-9);
});

test("API keys never reach error messages", () => {
  assert.equal(redact("bad key sk-proj-abcdef1234567890"), "bad key sk-…");
  assert.equal(redact("token xai-ABCDEFGHIJ was rejected"), "token xai-… was rejected");
  assert.equal(describeError({ error: { message: "Incorrect API key provided: sk-proj-****-0QA." } }), "Incorrect API key provided: sk-…");
});

test("mock PNG is a valid image of the requested size", () => {
  const png = gradientPng(64, 36, "seed");
  assert.deepEqual([...png.slice(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(png.readUInt32BE(16), 64);
  assert.equal(png.readUInt32BE(20), 36);
  const idat = png.indexOf("IDAT");
  const len = png.readUInt32BE(idat - 4);
  assert.equal(zlib.inflateSync(png.slice(idat + 4, idat + 4 + len)).length, (64 * 3 + 1) * 36);
});

test("image sizes are multiples of 32 with the right orientation", () => {
  const land = imageSize("16:9");
  const port = imageSize("9:16");
  assert.equal(land.width % 32, 0);
  assert.ok(land.width > land.height);
  assert.ok(port.height > port.width);
});

test("project files cannot escape the project folder", () => {
  assert.throws(() => projectFile("p-abcdef123456", "../../etc/passwd"), /polku/);
  assert.throws(() => projectFile("../evil", "media/x.png"), /projektitunnus/);
  assert.ok(projectFile("p-abcdef123456", "media/x.png").endsWith("x.png"));
});

test("reference names are found as whole words, with @ and Finnish case endings", async () => {
  const { mentions, tagOf, sceneRefs } = await import("../server/library.js");
  assert.ok(mentions("henkilö1 kävelee", "henkilö1"));
  assert.ok(mentions("Kuvassa HENKILÖ1:n takki", "henkilö1"));
  assert.ok(mentions("katso @henkilö1.", "henkilö1"));
  assert.ok(!mentions("henkilö12 kävelee", "henkilö1"));
  assert.ok(!mentions("xhenkilö1", "henkilö1"));
  assert.equal(tagOf("henkilö1"), "henkilo1");
  assert.equal(tagOf("1auto"), "r1auto");
  const refs = [
    { id: "r-a", name: "henkilö1" },
    { id: "r-b", name: "auto" },
  ];
  const scene = { title: "", visual: "henkilö1 ja auto", motion: "", camera: "", caption: "", dialogue: [], refOff: ["r-b"], refIds: ["r-b"] };
  // Switched off as a mention, but pinned by hand: counts once, as pinned.
  assert.deepEqual(sceneRefs(scene, refs).map((x) => [x.ref.name, x.auto]), [["henkilö1", true], ["auto", false]]);
});

test("reference pictures are packed within the provider limit and named in the prompt", async () => {
  const { packInputs, tagNames } = await import("../server/providers/refs.js");
  const img = Buffer.from("x");
  const refs = [
    { name: "henkilö1", tag: "henkilo1", kind: "person", description: "punainen takki", images: [img, img, img] },
    { name: "auto", tag: "auto", kind: "object", description: "", images: [img] },
  ];
  const pack = packInputs({ source: img, refs, max: 3, label: (i) => `<IMAGE_${i}>` });
  assert.equal(pack.images.length, 3);
  assert.match(pack.note, /<IMAGE_0> is the image to edit/);
  assert.match(pack.note, /<IMAGE_1>, <IMAGE_2> show "henkilö1"/);
  assert.deepEqual(pack.dropped, ["auto"]);
  assert.equal(tagNames("henkilö1 ajaa autoa ja auto:n ovi", refs), "@henkilo1 ajaa autoa ja @auto:n ovi");
});

test("packInputs lists what each captioned reference picture shows", async () => {
  const { packInputs } = await import("../server/providers/refs.js");
  const png = Buffer.from("x");
  const { images, note } = packInputs({
    refs: [{ name: "henkilö1", kind: "person", description: "", images: [png, png, png], captions: ["face", "right palm tattoo", ""] }],
    max: 2,
    label: (i) => `<IMAGE_${i}>`,
  });
  assert.equal(images.length, 2);
  assert.match(note, /- <IMAGE_0>: face/);
  assert.match(note, /- <IMAGE_1>: right palm tattoo/);
  assert.doesNotMatch(note, /IMAGE_2/);
  // Without captions the old one-line form stays.
  const plain = packInputs({ refs: [{ name: "auto", kind: "object", description: "", images: [png] }], max: 3 });
  assert.match(plain.note, /image 1 shows "auto"/);
});

test("an imported clip that already fits keeps the scene's fractional length", () => {
  assert.equal(fittedSeconds(9.73, 9.75), 9.73, "a frame over: the soundtrack timing stays");
  assert.equal(fittedSeconds(9.73, 9.708), 9.73, "a frame short");
  assert.equal(fittedSeconds(12, 12.064), 12, "a model's extra frames");
  assert.equal(fittedSeconds(9.73, 12.04), 12, "a clip of another length still sets the scene");
  assert.equal(fittedSeconds(5, 0.4), 1, "never under a second");
  assert.equal(fittedSeconds(5, 90), 60, "never over a minute");
  assert.equal(fittedSeconds(undefined, 7.2), 7, "no length yet");
});

test("publications: readable names, a number per project, notes for each platform", () => {
  assert.equal(slug("Hyvää joulua 2027"), "hyvaa-joulua-2027");
  assert.equal(slug("Onnellista uutta vuotta 2027!"), "onnellista-uutta-vuotta-2027");
  assert.equal(slug("  ??  "), "video");
  assert.equal(nextNumber([]), 1);
  assert.equal(nextNumber(["01-hyvaa-joulua-2027", "02-uusi-vuosi", "muistiinpanot.txt"]), 3);
  assert.equal(folderName(1, "Hyvää joulua 2027"), "01-hyvaa-joulua-2027");
  assert.equal(publishPath({ publish: { folder: "../../muualle" } }), null, "a folder outside the publications folder is refused");
  assert.equal(publishPath({}), null);
  const when = new Date("2026-12-24T08:00:00Z");
  const small = notes({ title: "Hyvää joulua 2027", exportId: "e1", seconds: 74.4, bytes: 31e6, when });
  assert.match(small, /Kesto 1:14, koko 31\.0 Mt/);
  assert.match(small, /valitse HD/);
  assert.match(notes({ title: "x", exportId: "e1", seconds: 59.6, bytes: 1e6, when }), /Kesto 1:00/, "no 0:60");
  assert.match(notes({ title: "x", exportId: "e1", seconds: 600, bytes: 150e6, when }), /dokumenttina/, "over 100 MB goes to WhatsApp as a document");
});
