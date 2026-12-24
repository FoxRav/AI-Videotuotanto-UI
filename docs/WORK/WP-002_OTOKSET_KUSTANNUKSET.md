# WP-002 — Otokset, kustannukset ja Draft → Final (P0)

Status: ready for review. Owner: implementing agent. Reviewer: Product Owner (pending).
Updated: 2026-12-24.
Authority: Product Owner request 2026-12-24 (workflow update, items WP-01–WP-03 at P0). The
request explicitly asks for the new take fields, budget and draft/final flow, which covers the
additive `project.json` fields below. No paid runs, no commits or pushes.
Risk: non-trivial: new persistent fields (additive, optional; older projects load unchanged),
a new refusal path (budget 409) on every paid start, a new public API surface on the local server.
Relevant recipes: [ai-systems](../../skills/ai-systems/SKILL.md).
Gap analysis: [GAP-002](GAP-002_TUOTANTOPUTKI.md).

## Goal and context

Lower the cost of a take that ends up in the film without lowering quality: preview cheaply,
approve, and only then make the final; see what each take, model and scene has cost, against a
budget, with estimates and invoice-confirmed costs kept apart.

## Scope

- In scope: take metadata (`profile`, `parentId`, `params`, `negative`, `review`, `costActual`);
  review endpoint; deleted takes kept as records (`project.archive.takes`); draft/final profiles
  and per-model resolutions with prices; `op: "final"` from an approved draft; side-by-side
  comparison; project budget with enforcement on every paid start; confirmed costs; cost summary
  and per-model analytics in the production plan.
- Out of scope: upscaling service, seeds, shots below scene level, Resolve export, queue
  pause/resume (see [ROADMAP](../ROADMAP.md)).
- Affected: `server/costs.js` (new), `server/jobs.js`, `server/aivoices.js`, `server/index.js`,
  `server/providers/catalog.js`, `server/providers/video.js`, `web/js/{costs,inspector,plan,state,api}.js`,
  `web/styles.css`, `tests/takes.test.js` (new).
- Data (all optional, additive): take `{profile, parentId, params, negative, review, costActual}`;
  project `{budget: {limit, currency}, costsConfirmed: [], archive: {takes: []}}`.

## Current-state inspection — before implementation

Base `d8abf66`, only `.claude/launch.json` dirty (left alone). Takes already kept provider,
model, prompt, refs, an estimated `cost`, timestamps and a source link in three spellings
(`sourceId`, `source.id`, `fromImage`). Paid batches, soundtrack, character voices and lip sync
asked for cost confirmation; single image/clip starts did not. Every video adapter asked for
720p. "Poista" removed a take and its record. The visual design (tokens, dark surfaces, small
ghost buttons) was reused; no new components beyond a stat grid and a table.

## Acceptance criteria

- AC1: A draft clip defaults to the model's cheapest listed resolution; an unlisted resolution
  or profile is refused (400).
- AC2: "Tee lopullinen" works only on an approved draft and sends the draft's prompt, keyframe
  and references at the final resolution; the take records `parentId` and is shown beside its draft.
- AC3: Approve / reject (with reason) / back to pending on every finished take; a deleted take's
  record stays in the history and in the costs.
- AC4: With a budget set, any paid start that would exceed it, or whose price is unknown, is
  refused with 409 before anything is queued or sent; the UI asks and resends with the overrun confirmed.
- AC5: The cost summary shows spent (estimate), running, remaining, forecast, confirmed costs,
  per used shot, per approved take, per finished second, per model (approval rate) and draft vs
  final; requests refused before any work are not counted as spend.
- AC6: Existing projects and the free test mode behave as before; all earlier tests pass.

## Plan, risks and approvals

Done in this order: cost module and catalog resolutions → job wiring (profile, budget,
final) → routes → UI → tests → docs. Risks in [GAP-002](GAP-002_TUOTANTOPUTKI.md#riskit).
Approvals: additive schema fields — covered by the request; upscaling provider, seeds, currency
conversion and the Resolve export format — pending Product Owner decision (not implemented).

## Validation plan

| Criterion/risk | Check | Expected | When |
| --- | --- | --- | --- |
| AC1–AC4 | `node --test tests/takes.test.js` | 5/5 pass | targeted |
| AC5 | same, unit tests on `summary()`; real project via `GET /api/projects/p-3993e45e40de/costs` | numbers add up; refused not counted | targeted |
| AC6 | `npm test`, `npm run check` | all pass | final |
| UI | browser: plan view cost panel, inspector review buttons | renders, no console errors | final |

## Checkpoint / handoff

2026-12-24: implemented. `node --test tests/takes.test.js` 5/5. `npm test`: first full run
44/47 (pipeline, soundtrack and voice server tests failed at ~7.5 s each; all three pass alone
and two following full runs were 47/47 — not reproduced, cause not captured); `npm run check`
52/52. Browser: cost panel and review buttons render on the Christmas project, no new console
errors; review/final buttons were exercised through the API test, not clicked on the real project.
Christmas project figures: $12.10 estimated, $1.28 / used shot, 5.4 generations / used shot.
Live 2026-12-24 (Product Owner approved one run, ≈ $0.40): xAI grok-imagine-video-1.5, profile
draft, text → video 5 s in a separate test project (`Testi 480p-luonnos`, no reference pictures)
→ 848×480, 24 fps, H.264, 5.04 s, 4.0 MB, done in 29 s; the take recorded `params.resolution`
480p and cost $0.40. Billed amount not yet compared with the xAI console. 720p final from it not run.
