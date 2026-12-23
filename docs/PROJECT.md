# Project context — Videotuotanto

Status: current. Owner: Product Owner (see [runtime mapping](RUNTIME.md)). Last verified: 2026-12-23, first baseline (no Git revision yet).
Adopted bootstrap: 2.6.1 from <https://github.com/FoxRav/project-bootstrap>, revision
`b1ca82fa02398dffa61bd4eb067fbed884e95f29`, copied without `.git`. Local deviations: the
template's `scripts/bootstrap.py` and its `tests/` were removed (they validate the template
only); the bootstrap changelog moved to [BOOTSTRAP_CHANGELOG.md](BOOTSTRAP_CHANGELOG.md).

## Product intent

A personal browser-based AI video editor. The Product Owner writes a story, fixes the
video's basic parameters with pre-selections (tickboxes: style, structure, aspect ratio,
duration, production mode, tone, camera, light, sound, language, rules), and chooses with
tickboxes which API surface does each job: text inference (script), image inference
(keyframes), video inference (clips) and speech (narration). The editor then produces the
script, assets per scene and a finished MP4.

In scope (v0.1): story → structured script; per-scene images, clips and narration from any
selected provider, several providers side by side for comparison; editable scenes, prompts,
characters and style bible; choosing the version per scene; ordering, lengths and inclusion;
sequential preview; MP4 export with SRT and optional burnt subtitles; a cost-free test mode.

Added 2026-12-23 (Product Owner request): a **reference library** ("Viitteet") and **editing
by inference**. A reference is a named picture set or video (e.g. a photo of the Product Owner
named `henkilö1`). Wherever a story or scene text mentions the name, its pictures are attached
to image and video inference for that scene; the script writer is told to keep the names.
Editing tools per scene: generate, edit the chosen image by instruction, edit a clip
(video → video, e.g. a library video of a car + "the car is a red Ferrari 458"), extend a clip,
import a library item or an own file as a scene or a variant.

Non-goals for now: multi-user use or login, cloud hosting, frame-accurate NLE editing
(transitions, multiple tracks, keyframes), music generation, automatic upload to platforms.

Acceptance (met 2026-12-23, test mode): a story becomes a script with the requested scene
count; "Tuota kaikki puuttuvat" produces images, clips and narration for every scene; export
gives an MP4 of the target length with subtitles. References: a name in the story reaches the
script and the scene's image jobs; a library video becomes a scene and is edited and extended.
See [TESTING.md](TESTING.md).

## Architecture and implementation map

Local Node.js server (no framework) + static vanilla JS UI, one dependency
(`@anthropic-ai/sdk`, the official SDK for Claude). All other providers are called over HTTPS
with Node's `fetch`. ffmpeg does test clips, stills-with-zoom and export.

- [server/index.js](../server/index.js): HTTP server, JSON API, file serving with Range.
- [server/presets.js](../server/presets.js): pre-selection groups and quick presets with the prompt text each option adds.
- [server/pipeline.js](../server/pipeline.js): strict script JSON schema, writer system prompt, image/video prompt composition, SRT.
- [server/providers/](../server/providers/): `catalog.js` (providers, kinds, suggested models, known prices), `text.js`, `image.js`, `video.js`, `audio.js`, `mock.js` (test mode), `http.js`, `keys.js`.
- [server/jobs.js](../server/jobs.js): background jobs (default 3 in parallel); state lives in `project.json`, the UI polls.
- [server/render.js](../server/render.js): timeline → normalised segments → concat → optional subtitle burn.
- [server/store.js](../server/store.js): `local-data/projects/<id>/{project.json,media/,exports/}`, per-project serialised atomic writes.
- [server/library.js](../server/library.js): reference library `local-data/library/{library.json,media/}` shared by all projects; name matching (`mentions`, `sceneRefs`: mentioned unless `scene.refOff`, plus pinned `scene.refIds`); uploads normalised (videos → H.264 MP4 + poster).
- [server/providers/refs.js](../server/providers/refs.js): packs source + reference pictures into each provider's input limit and writes the sentence that names each picture.
- [web/](../web/): `index.html`, `styles.css`, `js/` (state, brief, refs, engines, storyboard, inspector, timeline).

Data flow: story + presets → text provider with `SCRIPT_SCHEMA` → `project.script` →
per scene `imagePrompt` → image provider → `media/` → `videoPrompt` (+ keyframe in
image→video mode) → video provider → `media/` → narration → `media/` → `render.js` →
`exports/<id>.mp4` (+ `.srt`). Edits: source picture/clip (cut to the provider's limit with
ffmpeg) + instruction + scene references → provider → new variant of the same scene.

Decisions (Product Owner request 2026-12-23, recorded here rather than in ADRs):
no build step and no UI framework (a single local user; easy to change); keys only in
`.env`/environment, never sent to the browser; providers behind small adapters so adding one
touches `catalog.js` + one adapter; model IDs are suggestions, always editable, because they
change monthly.

### API-pintojen tila

Checked 2026-12-23. "Docs" = request shape compared with the provider's current docs; "live" =
called with a real key from this machine.

| Provider | Kinds | State |
|---|---|---|
| Test mode | all | live, covered by `npm test` |
| Anthropic | text | SDK per Claude API skill; no key on this machine yet, not run |
| xAI | text, image, video | docs (docs.grok.com); key works, `/v1/models` lists grok-4.7 and all Imagine models; no generation run yet |
| OpenAI | text, image, speech | models page read (IDs inferred); the key in the environment returns **401** |
| Google | text, image, video | docs (Interactions API for image/video); not run |
| Runway, Luma, BFL | video / image | docs; not run |
| DeepSeek | text | key works, `/models` lists deepseek-v4-pro, deepseek-flash; no generation run |
| Stability, fal, Replicate, ElevenLabs, OpenRouter, Mistral, Groq | various | written from known API shapes, **not checked this week**, not run |

References and edits (docs read 2026-12-23, none run live):

| Provider | Reference pictures | Image edit | Video edit | Extend | Uncertain |
|---|---|---|---|---|---|
| xAI | image 5 (`/images/edits`, `images:[{url}]`, `<IMAGE_n>`); video 14 on 1.5, 7 on classic (`reference_images`) | ✓ | `/videos/edits` grok-imagine-video, source ≤ 8.7 s | `/videos/extensions` +2–10 s | edit REST body inferred from the SDK call; reference lists `output.upload_url` as required (not sent) |
| Google | image 14; video 6 (3 per character) | ✓ | Omni Flash, source ≤ 15 s | – | uploaded-video editing **not available in the EEA** (Finland) |
| Runway | gen4_image 3 by `@tag` | ✓ (as reference) | `/video_to_video` aleph2 ≤ 30 s; gemini_omni_flash_1.2 with 5 refs | – | aleph2 ratio values not listed |
| OpenAI | 10 (`image[]` multipart) | ✓ | – | – | multipart shape from a summary; max count not stated |
| BFL | 8 (`input_image`, `input_image_2`…) | ✓ | – | – | base64 input and names above `_2` unverified |
| Others | described in words only | – | – | – | |

## Local conventions and hazards

Visual applicability: yes — this is a web UI. [Manifest](../design/manifest.json) status
`draft`; intent in [DESIGN.md](../design/DESIGN.md); tokens in [tokens.css](../design/tokens.css)
mirror `web/styles.css`. Renderer: current Chromium-based browsers.

Stack: Node.js ≥ 22 (developed on 24.15), ESM, no TypeScript, no bundler; ffmpeg 7+ with
libx264, aac, zoompan and libass. UI text is Finnish; code comments English.

Hazards:
- Provider model IDs and endpoints drift (Sora and Veo 3.1 Preview were shut down in autumn 2026). Re-check the table above before relying on a provider.
- Generation costs real money. Prices are shown only where known (xAI); others show none.
- Windows: concurrent readers make `rename` fail briefly; `store.writeAtomic` retries.
- The server has no login: keep `HOST=127.0.0.1`. A Host-header check and JSON-only writes guard against DNS rebinding and cross-site forms.
- Error messages from providers are redacted for key-like strings before they reach the UI.
- Reference names match whole words, case-insensitive, optional `@`, Finnish endings after a colon (`henkilö1:n`). A plain word as a name (e.g. `auto`) also matches ordinary text: prefer names like `henkilö1`. Renaming a reference does not rewrite scene texts.
- Uploads are raw request bodies with an image/video content type (that type forces a CORS preflight, so cross-site forms still cannot post). Limit 400 MB; videos are re-encoded.

Skills: route UI work through [ui-design](../skills/ui-design/SKILL.md) and the optional
[anti-ai-slop](../skills/anti-ai-slop/SKILL.md); provider/AI work through
[ai-systems](../skills/ai-systems/SKILL.md); security changes through
[security-review](../skills/security-review/SKILL.md).

## Knowledge map and active work

| Topic | Canonical location/status |
| --- | --- |
| Product requirements | This file |
| Architecture / accepted ADRs | This file; no ADRs yet |
| Test commands and applicability | [TESTING.md](TESTING.md) |
| Security / operations | This file, below |
| Glossary | This file, below |
| Active work | [WP-001 first live provider runs](WORK/WP-001_LIVE_PROVIDER_RUNS.md) |

## Domain terminology

**Brief:** story + pre-selections. **Esivalinnat (pre-selections):** tickbox groups in
[presets.js](../server/presets.js). **Pikavalinta (quick preset):** one click sets several
groups. **API-pinta (API surface):** a provider in the catalogue. **Kohtaus (scene):** one
shot of the script. **Avainkuva (keyframe):** the scene's image, used as the first frame in
image→video mode. **Versio (variant):** one generated image/clip/voice; one per scene is
*käytössä* (selected). **Tyylikirja (style bible):** palette/locations shared by all prompts.
**Viite (reference):** a named picture set or video in the shared library, attached to
inference wherever its name appears. **Muokkaus (edit):** a new variant made from an existing
picture or clip and an instruction. **Jatko (extend):** a clip continued by a provider.

## Security and operations

Data: the Product Owner's own stories, generated media and reference pictures in
`local-data/` (git-ignored). Reference photos of real people are personal data: they stay on
this machine except when sent to the provider chosen for a job.
Secrets: `.env`, `.env.local` or OS environment variables; never committed, never sent to
the browser, redacted from errors. Network: outbound HTTPS only to the providers chosen in the
UI. The server listens on 127.0.0.1 by default. Backups: none; `local-data/` is the only copy.

## Delivery and release

Run: `npm install`, `npm start`. Version 0.1.0 in `package.json`; no changelog for the app
yet. The Product Owner initialises Git and performs commits and pushes manually; agents
prepare messages and commands under the bootstrap's Git authority rule. Remote: <https://github.com/FoxRav/AI-Videotuotanto-UI> (private), branch `main`; the
first commit and push were made by the agent on the Product Owner's explicit request (2026-12-23).

## Open questions

- Which providers does the Product Owner want as defaults once keys exist? (blocks nothing; test mode is the default)
- Should a 6-panel strip also be produced as one image (EuroNyt-style 3×2 grid) in addition to per-panel scenes? (future feature)
- Music track generation, and which provider? (future feature)
