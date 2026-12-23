# WP-001 — First live runs with real API keys

Status: ready. Owner: implementing agent. Reviewer: Product Owner. Updated: 2026-12-23.
Authority: Product Owner request 2026-12-23 (build the editor, Product Owner fetches keys).
Every paid generation needs the Product Owner's go-ahead.
Risk: non-trivial — spends money; provider APIs drift.
Relevant recipes: [ai-systems](../../skills/ai-systems/SKILL.md).

## Goal and context

The editor works end to end in test mode. The adapters for real providers are written from
current docs but most have never been called. Goal: one verified scene per provider the
Product Owner uses, recorded in [PROJECT.md](../PROJECT.md#api-pintojen-tila).

## Scope

- Product Owner adds keys to `.env` (see `.env.example`); fix the OpenAI key that returns 401.
- For each chosen provider: *Hae mallit* (free), then one image/clip/voice with the cheapest model.
- Fix adapter mismatches found; add a regression test for each fix where possible.

Out of scope: new UI features.

## Acceptance

- Script from Anthropic (claude-opus-5-5) for a 6-scene brief.
- xAI image + image→video clip for one scene; export with that clip.
- xAI image with a reference picture (`henkilö1`) and one xAI video edit of a library clip
  (≤ 8.7 s, grok-imagine-video), confirming the `/videos/edits` body.
- Each tried provider has a dated live result (works / error text) in PROJECT.md.

## Checkpoint / handoff

2026-12-23: keys present in the OS environment for xAI (works, models listed), DeepSeek
(works) and OpenAI (401). No paid generation has been run.
