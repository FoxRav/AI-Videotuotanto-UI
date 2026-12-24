# Project context — Videotuotanto

Status: current. Owner: Product Owner (see [runtime mapping](RUNTIME.md)). Last verified: 2026-12-24 (on top of commit d8abf66).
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

Production plan ("Tuotantosuunnitelma", 2026-12-23): every scene's exact image and video
prompts, references, engines and estimated cost on one page, editable and saved on the scene
(`scene.prompts`), with a per-scene "Tarkistettu" mark (`scene.approved`). Batches can be
limited to checked scenes; a batch on paid providers is refused (409) unless the request
confirms the cost the UI showed from a dry run.

Soundtrack ("Ääniraita", 2026-12-23): music sections tied to a starting scene (length follows
the scenes, 3–120 s each) and sound effects at scene + offset, in `project.soundtrack`;
generated takes in `project.soundtrackMedia`. One ElevenLabs `music_v1` composition plan per
take (`POST /v1/music`), effects via `POST /v1/sound-generation`; prices from the API price
list read 2026-12-23 (music $0.15/min, effects $0.12/min). Neither is run live yet. The export
lays the chosen take under the film with sidechain ducking and drops effects at their real
scene starts. Paid soundtrack jobs, like batches, need the confirmed cost.

Own voice ("Oma ääni", 2026-12-23): a recording uploaded for a dialogue line is kept as the
original plus a cleaned 48 kHz/24-bit mono WAV (high-pass, light denoise, small presence lift,
gentle compression, end silences trimmed, two-pass loudnorm to −16 LUFS; no pitch or timbre
change), linked as `dialogue[k].voice` (`server/voice.js`). Lines in a scene follow each other
from 0.3 s (a line without a recording reserves room for its text; `at` fixes a start). The
export lays recordings under the film before the music, so the music ducks under them, and
turns a clip's own sound down to 0.2 in a scene with a recording. A browser save of an older
script keeps a recording on the same speaker + text.

Character voices (2026-12-23, `server/aivoices.js`): a script character with `voice`
(provider, model, voiceId, fx, pan) speaks its lines by text-to-speech (ElevenLabs
`/v1/text-to-speech`, `eleven_v4`, `language_code: fi`); the raw take is kept and coloured with
ffmpeg (fx preset + short data chirp, stereo pan, −18 LUFS), so the colour can be redone for
free. A chorus line (speaker "Kaikki …") gets one layer per voiced character, stretched at most
±25 % and placed to end with the recorded lead voice, mixed at 0.6 under it. Paid generation
needs the confirmed cost (409 otherwise). ElevenLabs key set up 2026-12-23 with the CLI
(`onboard init`, Starter plan, key in `.env`); the app keeps its REST adapters, no SDK added.
Voice list, key check and speech were run live 2026-12-23: 9 eleven_v4 takes in Finnish (474 characters) without errors.

Voice space (2026-12-23, `server/voicefx.js`): each scene's `space` (cabin, space, spacewide)
puts all its voices, recorded and generated, into one shared reverb at export: a convolution
with a generated, echo-free impulse response, mixed 10–13 dB under the voice, cached as
`<file>-sp-<preset>-<signature>.wav`. Lessons from the first listening round: pitch-shifting the
user's speech (−2/−3 semitones) and discrete echoes (aecho, flanger, early-reflection spikes)
sounded artificial and pipe-like; a reverb at nearly the voice's own level sounded far too wet.
Effects are brought to −21 LUFS each before mixing (generated takes varied by 6 dB). Music ducking has a light mode (`soundtrack.duck: "light"`, ratio 2.5) for music in the
lead; the Christmas video uses it with level 0.5 (music alone ≈ −16 LUFS, as loud as speech),
and its line starts (`at`) are set on the music's beats (92.15 BPM, measured from the track).
Music engine (2026-12-23): ElevenLabs `music_v2_5` by default; the app's v1-style plan is turned
into v2 `chunks` with the global styles in every chunk (`chunksFromPlan`). `music_v1` is removed
on 2027-01-31. The v2 price was not in the docs read; the estimate uses the v1 rate. Export fades
picture and sound to black over the last `script.fadeOut` seconds. Character voices are measured
and gained to −16 LUFS like the user's recordings (single-pass loudnorm had left Grok at −22 and
it drowned under the music); the crystal colour lost its bit-crusher and phaser for the same reason.

Ending and sync (2026-12-23): scene lengths are kept to hundredths (cuts on the music's beats) and
rendered as whole frames. `scene.titleCard = { text, at, y }` draws a greeting that bursts out of
a warm flash and grows (slight overshoot) at `at` seconds into the scene (`server/titlecard.js`,
Georgia Bold / DejaVu Serif Bold). Segments are joined with each scene's sound decoded and cut to
its exact length (`joinSegments`): a plain concat of AAC segments kept every segment's encoder
priming and the mixed sound ran ~30 ms ahead of the picture per cut (0.24 s by the end of the
Christmas film) — fatal for lip-sync. Music can be lengthened for free by repeating whole bars
at a spot where the repeat is least audible (spectral match on the beat grid, 40 ms crossfade);
the Christmas film's music has two bars (59.44–63.73 s) repeated so its final chord lands on the
fade to black.

Clips that already fit (2026-12-24): an uploaded or imported clip within 0.1 s of its scene's
length (`fittedSeconds` in `server/pipeline.js`) keeps the scene's own length, fractions
included. Rounding a 9.73 s scene to 10 s shifted every later scene against the soundtrack.

Borrowed effect takes (2026-12-24): a soundtrack effect may play another effect's finished take
(`source`: that effect's id) at its own moment and level, optionally faster or slower (`rate`
0.67–1.5, pitch moving with it). It is never generated and costs nothing (`borrowsTake` in
`server/soundtrack.js`). This repaired three poor firework bangs without paying for new takes.
The mix ends in a limiter at 0.95; AAC can still overshoot by about 1 dB, so check the true peak
(`ebur128=peak=true`) after raising a loud effect and keep it under 0 dBTP.

Publications (2026-12-24): each video is its own project; a finished export is published
(`POST /api/projects/:id/exports/:eid/publish`, the **Julkaise** button) by copying it into
`local-data/julkaisut/NN-slug/slug.mp4` with `tiedot.txt`. The first published project gets 01,
the next 02; the number is kept in `project.publish` and survives a rename (the older file is
removed). One file serves WhatsApp and Facebook: MP4, H.264 High + AAC, 1280×720 16:9. WhatsApp
sends a video of up to 100 MB at 720p (HD from the phone only; bigger files go as documents);
Facebook takes the file as it is. Sharing is done by the user: the app uploads nothing.

Firework words (2026-12-24): `scripts/firework-words.js` renders a silent clip over a still
background in which one firework burst per word throws its sparks into that word's letters,
which then stay in the sky twinkling, crackling and dripping sparks. The letter shapes come from
a font's outline as a stencil (ffmpeg drawtext mask), but nothing on screen is drawn as text.
Node and ffmpeg only, seeded (the same render every time), about 45 s for 8.5 s at 24 fps. The
Christmas film's K9 was made this way: eight bursts on the music's beats, the soundtrack's bangs
placed at the same moments. Run `node scripts/firework-words.js <spec.json>` (the spec format is
at the top of the file; `--frame <s> <out.png>` renders one frame for checking).

Takes, costs and draft → final (2026-12-24, [WP-002](WORK/WP-002_OTOKSET_KUSTANNUKSET.md)):
every generated image and clip is a take with an optional `profile` ("draft" = cheap preview,
"final"), `parentId` (the take it was made from), `params` (resolution, aspect), a `review`
(approved / rejected with a reason / pending) and an estimated `cost`; `costActual` and the
project's `costsConfirmed` hold invoice-confirmed sums apart from estimates. A draft clip asks
for the model's cheapest resolution listed in the catalog (`kinds.video.resolutions`; xAI
grok-imagine-video-1.5: 480p $0.08/s, 720p $0.14/s; 480p run live 2026-12-24: a 5 s text → video draft
came back as 848×480, 24 fps, H.264 in 29 s, estimate $0.40, billed amount not yet checked); "Tee lopullinen"
on an approved draft sends the draft's prompt, keyframe and references (by name) again at the
final resolution. It is a new take, not an upscale: no adapter sends a seed, so it will differ.
"Poista" keeps the take's record in `project.archive.takes`. `server/costs.js` derives the cost
summary from all of this (`derived.costs`, `GET /costs`): spent, running, remaining against
`project.budget`, forecast, per used shot / approved take / finished second, per model with its
approval rate, draft vs final. Requests refused before any work (HTTP 400/401/402/403/404/413/415/422/429)
are not counted as spend; other failures are. With a budget, every paid start that would go over
it, or whose price is unknown, is refused (409 "vahvista budjetti") until the user confirms.
The first measurement (Christmas film, estimates): $12.10, $1.28 per used shot, 5.4 generations
per used shot; the external reference is 5.81 € per used shot. Gap analysis and open decisions:
[GAP-002](WORK/GAP-002_TUOTANTOPUTKI.md); plan: [ROADMAP](ROADMAP.md).

Own recordings (2026-12-23): the user's takes were recorded at phone/headset quality — every
original stops at 7.3–8.5 kHz (16 kHz sampling) — which is what sounded amateur next to the music.
`script.voicePolish = "studio"` gives them a studio treatment in the export (`polished` in
`server/voicefx.js`): mud cut, gentle levelling, the missing top made from the voice's own upper
harmonics (exciter, no pitch change), de-esser when needed. Settings are chosen per take toward
a target a little under the ElevenLabs studio voices (2–5 kHz −16, 5–9 kHz −22, 9–16 kHz −30 dB
relative): one fixed amount suited the dullest take and made the brighter ones hiss. Re-recording
with a proper microphone (phone voice-memo app, USB mic; not a Bluetooth headset) beats any
treatment.

Lip sync (2026-12-23): a scene clip is made first (Grok Imagine 1.5 at 720p, $0.14/s, whole
seconds, model sound off), then `POST /scenes/:sid/lipsync {assetId, confirmCost}` (`server/lipsync.js`)
sends ElevenLabs Lipsync (`eleven_lipsync_v1`, about $3.30/min) only the stretch with the user's own
recordings (plus 0.4 s of air; the whole clip when speech fills 60 % of it), driven by those
recordings on the window's clock (studio-treated when `voicePolish` is on). The model cannot be
told who speaks, so only the strongest patch of change (the speaker's mouth and jaw, found by
differencing the sent and returned window) is laid back over the original clip, feathered in
space and faded at the window edges; other faces stay as filmed. The job is deleted from the
service after download (the clip shows the user's face). The result is a new clip variant and is
selected at once. The API key needs the Lipsync (write) permission. When the speaker's face is
small in a busy frame, the service may leave the mouth unchanged; `focus: {x, y, w, h}`
(fractions of the frame, API only) then sends only that head, enlarged, and lays the result back
in place.

Chorus layers (2026-12-24): when the AI friends say a line together with the user, each
generated layer is fitted to the lead's length measured on its words alone (the raw take's own
silences cut first), slowed down to 0.6× at most. Fitting on the file length left the chorus a
second behind the lead. Every character whose mouth moves must also be heard.

Laughs (2026-12-23): a recorded laugh mouthed as words looked wrong. A line may mark its laughs
(`dialogue[k].laughs: [{from, to}]`, seconds of the recording, "Nauru (s)" in the plan). The lip
sync window covers only the talking, a laugh inside it is a hole where the filmed face shows
(0.2 s ramps), and with the model's own sound off the clip prompt gets a timing line (who talks
and who laughs when, on the clip's clock; mouth closed in a smile otherwise) so the video model
acts the laugh with the body. Windows run to a clip edge only when within 0.6 s of it.

Filmed, not narrated (2026-12-23): the voice space `camera` ("Käsikamera tuvassa") makes the
user's voice sound picked up by a handheld camera's mic in the room: narrower band, a 2 kHz lift,
quick levelling and a short, warm room: a furnished 10 × 10 m log room computed with Sabine from published wood absorption (RT60 0.8 s at 125 Hz → 0.5 s at 4 kHz), reverb above 3.8 kHz cut; wet −13 dB). A brighter −8 dB first version was heard as echoing. Do not add separate short delayed copies of the voice (image-source "first reflections", 3–40 ms): they comb-filter it and the voice turns metallic; tried and rejected at once. Every extra stage on the user's voice must earn its place by ear. A fully computed camera chain (log-room response, raw take, camera AGC) was also tried and heard as sharp at word onsets; `camera` (version 3) is the final choice. What still sounded like commentary over the film was the mix, not the voice: in scenes with
space `camera` the voices and the background loops that start there are now mixed as one camera
recording (render.js: shared camera mic EQ and a gentle automatic gain, the room loop at −25 LUFS
instead of −30), so the room gives way a little under the words and comes back in the pauses.
The music ducks under the voices only, not under the room. Soundtrack effects can be background
loops (`bed: true`, `untilSceneId`): generated as seamless ElevenLabs loops (≤ 30 s), repeated over
their span, at −30 LUFS with 1.2 s / 2.5 s fades, so Tonttula's elves fade into the bit-space hum.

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
- [server/lipsync.js](../server/lipsync.js): lip sync of a scene clip to the user's own recordings (speech window, drive audio, ElevenLabs Lipsync, the speaker's patch laid back, focus crop).
- [server/costs.js](../server/costs.js): takes as flat records (scene variants, soundtrack, character voices, archive), the cost summary, the budget check, review/budget/confirmed-cost validation.
- [server/publish.js](../server/publish.js): publishing an export to `local-data/julkaisut/NN-slug/` (`PUBLISH_DIR`): a number per project kept in `project.publish`, a readable file name, `tiedot.txt` with platform notes; opens the folder in the file manager. Nothing is uploaded.
- [scripts/firework-words.js](../scripts/firework-words.js): stand-alone renderer of firework bursts that form words (a silent clip to import into a scene).
- [server/library.js](../server/library.js): reference library `local-data/library/{library.json,media/}` shared by all projects; name matching (`mentions`, `sceneRefs`: mentioned unless `scene.refOff`, plus pinned `scene.refIds`); uploads normalised (videos → H.264 MP4 + poster).
- [server/providers/refs.js](../server/providers/refs.js): packs source + reference pictures into each provider's input limit and writes the sentence that names each picture.
- [web/](../web/): `index.html`, `styles.css`, `js/` (state, brief, refs, engines, storyboard, inspector, timeline, plan, costs).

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
| BytePlus ModelArk | video (Seedance 2.0, fast, mini) | docs read in full (create/get task, pricing, limits); not run. Activation needs a ≥ USD 30 balance. Real human faces in an input image are refused (`InputImageSensitiveContentDetected`) unless the person is verified as a portrait asset (`asset://…`, documented as `reference_image`, not `first_frame`) |
| DeepSeek | text | key works, `/models` lists deepseek-v4-pro, deepseek-flash; no generation run |
| Replicate | video: `xai/grok-imagine-video-1.5` ($0.08/s flat), `bytedance/seedance-2.0` ($0.18/s at 720p) | input schemas read from the model pages 2026-12-23; keyframes over 700 kB go through `/v1/files`; not run. Prepaid credit, valid one year, not refundable |
| Stability, fal, ElevenLabs, OpenRouter, Mistral, Groq | various | written from known API shapes, **not checked this week**, not run |

References and edits (docs read 2026-12-23). **Live 2026-12-23:** xAI `grok-imagine-image-2.0`
via `/images/edits` with one reference photo produced 8/8 keyframes (≈ $0.32), no errors.
A shared style text that described two places made the model draw split screens; each scene
now names its own setting. Later the same day xAI took 5 captioned reference pictures (face
angles + tattoos) in one request without error; tattoos came through, facial likeness under a
full Santa beard stayed weak. OpenAI image edit: HTTP 401 (the key in `.env` was rejected),
so the adapter is still untested. Everything else in this table is still unrun:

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
| Active work | [ROADMAP](ROADMAP.md): [WP-001 first live provider runs](WORK/WP-001_LIVE_PROVIDER_RUNS.md), [WP-002 takes, costs, draft → final](WORK/WP-002_OTOKSET_KUSTANNUKSET.md) |
| Gap analysis (2026-12-24) | [GAP-002 production pipeline](WORK/GAP-002_TUOTANTOPUTKI.md) |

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
**Otos (take):** one generated image or clip of a scene, with its review and cost. **Luonnos
(draft):** a cheap preview take. **Lopullinen (final):** a take made for the film, usually from an
approved draft. **Käytetty otos (used shot):** the clip or image selected for an included scene.
**Budjetti:** the project's spending limit in USD (estimates).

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
prepare messages and commands under the bootstrap's Git authority rule. Remote: <https://github.com/FoxRav/AI-Videotuotanto-UI> (**public**, MIT), branch `main`; the
first commit and push were made by the agent on the Product Owner's explicit request (2026-12-23).

## Open questions

- Which providers does the Product Owner want as defaults once keys exist? (blocks nothing; test mode is the default)
- Should a 6-panel strip also be produced as one image (EuroNyt-style 3×2 grid) in addition to per-panel scenes? (future feature)
- Music track generation, and which provider? (future feature)
