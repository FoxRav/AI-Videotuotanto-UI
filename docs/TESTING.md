# Validation — Videotuotanto

Owner: Product Owner. Verified: 2026-12-23 on Windows 11, Node 24.15.0, ffmpeg N-119192 (2025-04-09).
This is the command registry for [the universal quality model](../PROJECT_BOOTSTRAP.md#5-one-quality-and-completion-model).

## Normal validation

Run from the repository root after `npm install`. No network, API keys or cost.

| Layer / trigger | Exact command | Expected result |
| --- | --- | --- |
| Syntax of every JS file; after any code change | `npm run check` | Exit 0, `N/N tiedostoa OK` |
| Unit + end-to-end tests; before completion | `npm test` | Exit 0; all tests pass. The pipeline test starts the real server on a random port with a temporary data folder and runs story → script → images → clips → narration → MP4 + SRT in test mode. The references test uploads a picture and a video to the library, checks that the name reaches the script and image jobs, turns the video into a scene, edits and extends it, and checks the upload/type/traversal guards. The plan test checks the production plan's prompts and estimate, that a saved prompt is the one sent, and that a paid batch is refused without cost confirmation (no paid call is made). The soundtrack test checks section/effect timing, the ElevenLabs request plan, the paid gate, and that test-mode music and an effect end up mixed in an exported MP4. The voice test checks line placement, that a stale script save keeps a recording, that an upload is cleaned to dialogue loudness and refused for a wrong type or line, and that the recording is heard at its place in the export. It also makes test-mode character voices and a chorus layer that ends with the recording, recolours them, and checks that a paid voice engine is refused without cost confirmation. A voice-space test checks the reverb stays 8–20 dB under the voice and that cached space copies are reused and removed. A background-loop test checks each loop spans its scenes and is never generated longer than it plays (≤ 30 s). A borrowed effect (`source`, `rate`) gets its own time, is left out of the cost and is never generated, and the export that mixes it succeeds (that it is heard at its moment was checked by measuring a real export, not by the test). An imported clip within 0.1 s of its scene keeps the scene's fractional length. A chorus layer is fitted on its words, not on the raw take's silences. A camera-room test checks the room tail stays clearly under the voice in the speech band. Laugh tests check a marked laugh stays out of the lip-sync window (or becomes a hole where the filmed face shows) and that the clip prompt times the talking and the laugh. Lip-sync tests check that a focus box becomes an even pixel box inside the frame (too small: none), the speech window (own recordings only, on the clip's clock), that the drive audio starts on time, and that only the speaker's patch of the synced picture returns to the clip (another changed face stays as filmed). A studio-treatment test gives a dull, band-limited take more air (over 8 dB) without pushing 5–9 kHz past the target, at dialogue loudness, cached and removed with the recording. `tests/media.test.js` tracks an edge through a Ken Burns zoom and fails if the picture steps backwards or jerks (the old zoompan did). It also checks that a burst title stays hidden before its moment, grows and fits the frame, and that joined scenes keep the sound on the picture's clock at every cut (a click at each scene start must land within 12 ms; the old plain concat drifted 20–109 ms over four scenes). Publishing (in the soundtrack test) copies the export whole into `julkaisut/01-<slug>/` with platform notes, keeps the folder on a second publish and refuses an unfinished export; a unit test checks readable names, numbering, a refused folder outside the publications folder and the WhatsApp size note. The soundtrack test also checks that the music v2 chunk plan carries the global styles into every chunk. All are skipped (reported as skipped, not passed) when ffmpeg is missing. |
| UI in a browser; after UI changes | `npm start`, open <http://127.0.0.1:5173>, walk: write story → quick preset → Kirjoita käsikirjoitus → Tuota kaikki puuttuvat → Esikatsele → Vie MP4; Viitteet: add a picture and a video → mention the name in the story → chips on scenes → Uusi kohtaus tästä → Muokkaa videota / Jatka videota | Every step completes in test mode; no console errors; check ~1440 px and ~375 px widths and keyboard use (tabs, dialogs close with Esc). |
| Git inspection; before a Product Owner commit | `git status --short`, `git diff --check`, `git diff` | No whitespace errors, no `.env` or `local-data/` staged |

## Live provider checks (cost money — only with the Product Owner's go-ahead)

Free check of a key: `GET /api/providers/<id>/models` (the *Hae mallit* button). A real
generation costs from a few cents (one xAI image ≈ $0.02) to dollars (video). Record the
result in [PROJECT.md](PROJECT.md#api-pintojen-tila) with date, provider, model and outcome.

## Not applicable now

No linter/type checker (plain JS, `node --check` only), no CI, no database or migrations,
no deployment. These are omissions, not passes.
