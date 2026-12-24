# Roadmap

Status: current. Owner: Product Owner. Updated: 2026-12-24.
Source: Product Owner workflow update 2026-12-24 and its gap analysis
([GAP-002](WORK/GAP-002_TUOTANTOPUTKI.md)). Business goal: the lowest total cost per take used
in the finished film at the highest visual quality, measured from our own production data.

Principles kept in every item: local-first, provider-agnostic, human-in-the-loop, cost-aware
(no paid run without the shown cost and, with a budget, without room in it), non-destructive
(history kept), backward-compatible projects, free test mode, no needless dependencies.

## Target production process

1. Story and production brief · 2. Script · 3. Scene/shot plan (Tuotantosuunnitelma) ·
4. Sound, speech and timing first (Ääniraita, own voice, character voices) · 5. References and
visual continuity (Viitteet) · 6. Keyframe approval · 7. **Draft takes** · 8. **Compare and
approve** · 9. **Final takes** · 10. Final QC · 11. Lip sync where needed · 12. Edit and post ·
13. Grade and mix · 14. Master export and publication (Julkaisu) · 15. **Production and cost
report** (Kustannukset). Bold = added 2026-12-24.

## Items

| ID | Priority | Outcome | State |
|---|---|---|---|
| [WP-001](WORK/WP-001_LIVE_PROVIDER_RUNS.md) | – | First live runs per provider | in progress (xAI, ElevenLabs live) |
| [WP-002](WORK/WP-002_OTOKSET_KUSTANNUKSET.md) | P0 | Takes with review, costs and budget, draft → final | ready for review |
| WP-003 | P0 | Upscaling as its own operation | **needs decision**: provider and price |
| WP-004 | P0 | Live check of draft resolution (xAI 480p) and real billed cost vs. estimate | 480p works (2026-12-24, 848×480); billed cost vs. estimate still to check in the xAI console |
| WP-005 | P1 | Visual continuity: previous scene's last frame as the next scene's reference; scene end frame; lock references before video | ready to plan |
| WP-006 | P1 | Queue control: per-model concurrency, pause/resume, re-attach interrupted paid jobs by provider job id, duplicate-request guard, prompt version history, video thumbnails | ready to plan |
| WP-007 | P1 | Post-production package for DaVinci Resolve/Fusion: approved original clips, speech/music/effects stems, intermediate codec, SRT, timeline, per-scene metadata | **needs decision**: timeline format (FCPXML/EDL/OTIO), codec |
| WP-008 | P2 | Production analytics across projects: generation times, model comparison, CSV export | ready to plan |

Open decisions are listed in [GAP-002](WORK/GAP-002_TUOTANTOPUTKI.md#päätökset-jotka-vaativat-product-ownerin).
