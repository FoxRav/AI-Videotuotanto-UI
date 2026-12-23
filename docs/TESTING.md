# Validation — Videotuotanto

Owner: Product Owner. Verified: 2026-12-23 on Windows 11, Node 24.15.0, ffmpeg N-119192 (2025-04-09).
This is the command registry for [the universal quality model](../PROJECT_BOOTSTRAP.md#5-one-quality-and-completion-model).

## Normal validation

Run from the repository root after `npm install`. No network, API keys or cost.

| Layer / trigger | Exact command | Expected result |
| --- | --- | --- |
| Syntax of every JS file; after any code change | `npm run check` | Exit 0, `N/N tiedostoa OK` |
| Unit + end-to-end tests; before completion | `npm test` | Exit 0; all tests pass. The pipeline test starts the real server on a random port with a temporary data folder and runs story → script → images → clips → narration → MP4 + SRT in test mode. The references test uploads a picture and a video to the library, checks that the name reaches the script and image jobs, turns the video into a scene, edits and extends it, and checks the upload/type/traversal guards. Both are skipped (reported as skipped, not passed) when ffmpeg is missing. |
| UI in a browser; after UI changes | `npm start`, open <http://127.0.0.1:5173>, walk: write story → quick preset → Kirjoita käsikirjoitus → Tuota kaikki puuttuvat → Esikatsele → Vie MP4; Viitteet: add a picture and a video → mention the name in the story → chips on scenes → Uusi kohtaus tästä → Muokkaa videota / Jatka videota | Every step completes in test mode; no console errors; check ~1440 px and ~375 px widths and keyboard use (tabs, dialogs close with Esc). |
| Git inspection; before a Product Owner commit | `git status --short`, `git diff --check`, `git diff` | No whitespace errors, no `.env` or `local-data/` staged |

## Live provider checks (cost money — only with the Product Owner's go-ahead)

Free check of a key: `GET /api/providers/<id>/models` (the *Hae mallit* button). A real
generation costs from a few cents (one xAI image ≈ $0.02) to dollars (video). Record the
result in [PROJECT.md](PROJECT.md#api-pintojen-tila) with date, provider, model and outcome.

## Not applicable now

No linter/type checker (plain JS, `node --check` only), no CI, no database or migrations,
no deployment. These are omissions, not passes.
