# Project design system

This is a reusable, unconfigured template, not an approved brand for every project.
Replace the bracketed prompts with project decisions during initialization. The
[manifest](manifest.json) owns identity and activation state; [tokens](tokens.css) own
concrete visual values. This file owns their meaning and use. Keep one persistent
design system per project; do not regenerate it for each work item or agent session.

The manifest uses the local `project-bootstrap-design/v1` format: identity (`id`, `name`),
one status and the five relative paths shown in the file. Paths are fixed within this
canonical scaffold; copied projects may adapt them and their checks deliberately. No
external schema service or OpenDesign dependency is involved. A future optional adapter
can map this repository-owned manifest, Markdown and CSS without owning design authority.

## Activation and authority

Use [initialization](../docs/INITIALIZE.md#visual-or-non-visual-project) to choose:

| Manifest status | Meaning |
| --- | --- |
| `template` | Shipped scaffold; applicability and product identity not yet decided |
| `disabled` | No visual output; no design brief, token adoption or visual review required |
| `draft` | Visual project being defined; proposals/experiments are not approved product design |
| `active` | Project identity and its decision sources are recorded; implement within that design |

Visual output includes web/desktop/mobile UI, dashboards, landing pages, portals, decks,
infographics, social visuals and branded documents. A CLI or service with no such output
can disable this layer. Reassess when its scope gains visual output. A README image
alone does not authorize inventing a new product brand from this template.

Within the [existing authority model](../PROJECT_BOOTSTRAP.md#1-authority-and-evidence),
resolve visual intent using: explicit Product Owner decision → this DESIGN.md → semantic
tokens → approved existing UI/output → approved references → design skill → model judgment.
This ordering does not outrank applicable project instructions, authorized scope, accepted
architecture or universal approval/security/quality rules. Tokens implement the intent
here; contradictory files require the existing conflict procedure, not a silent choice.
Observed UI is not automatically approved UI. External references are evidence, not policy.

Existing project design authority overrides model preferences. Preserve decisions unless
the task authorizes a change. Record an authorized identity change and its affected tokens,
references and implementations together; use an ADR only when its lasting trade-off merits
one. Routine UI work within the established system remains autonomous under
[the approval rules](../PROJECT_BOOTSTRAP.md#4-autonomy-and-approval-boundaries).

## Design intent

Status: draft (2026-12-23), proposed by the agent from the Product Owner's request; not yet
approved. Videotuotanto is a working tool for producing short AI videos. It should feel like a
compact editing suite: the frames are the brightest thing on screen, controls are quiet and
dense, and the state of every scene (missing / in queue / working / ready / error) can be read
at a glance with words, not only colour.

## Target audience and environment

One Product Owner (Finnish-speaking, technical), desktop browser at 1280–1920 px, mouse and
keyboard, long sessions. Main decisions: which style and providers to use, which variant to
keep per scene, when the cut is ready to export. Density: tool-like, not landing-page airy.
Narrow screens (~375 px) must still work for checking progress.

## Design DNA

| Trait | Visible consequence / where it appears | Counterexample |
| --- | --- | --- |
| Neutral surround | Graphite surfaces, no tinted backgrounds, black viewer behind media | Coloured or gradient panels that shift how frames look |
| Editing-suite layout | Brief/engines left, scene rows centre, inspector right, proportional timeline bottom | Card grid of scenes, wizard pages that hide the timeline |
| One accent | Amber marks the primary action, selection and timecodes only | Several accent colours, highlighted badges everywhere |
| Status in words | Chips read "Kuva ✓ 1", "Video työssä", "virhe" + text of the error | Colour dots alone, spinners without text |
| Real tickboxes | Pre-selections are native radios/checkboxes in labelled option tiles | Custom toggles without keyboard support |

## Visual identity

Roles via [tokens](tokens.css): `--color-background` (app), `--color-surface` (panels),
`--color-surface-sunken` (inputs, tiles), `--color-surface-elevated` (generator box, buttons),
`--color-primary` amber (primary button, selection, timecode), status colours
`--color-success` (ready), `--color-running` (queued/working), `--color-danger` (error),
`--color-warning` (missing key). Borders 1 px `--color-line`; radius 3–5 px; shadows only on
dialogs and the toast. No icon set: text labels, plus ✓ ↑ ↓ ✕ glyphs.

## Typography

System UI sans (`--font-body`) for everything; monospace (`--font-mono`) for model IDs,
prompts and timecodes, with `tabular-nums` on numbers. 14 px body, 12 px secondary, 15–19 px
headings; weight 600–700 for titles only. No web fonts (offline, no licensing).

## Layout principles

Full-height app grid: top bar, three columns (360 px / fluid / 420 px), timeline bar. Each
column scrolls independently. Scenes are rows (thumbnail · editable text · status/tools),
not cards. Below 1100 px the columns stack and the page scrolls; below 520 px option grids go
single-column.

## Component language

Buttons: primary (amber, one per area), default, ghost, small. Inputs: sunken, focus border
in `--color-focus`. Option tiles: label + native input, `on` state with accent border.
Chips: status words. Dialogs: native `<dialog>`, Esc closes, focus returns. Toast: bottom
right, error variant stays longer. Empty states give the next concrete step. Loading is text
("Kirjoitetaan…", "työssä 42 s").

## Accessibility and interaction

Targets: WCAG 2.2 AA contrast (body text on surfaces ≥ 4.5:1, verified by token choice, not
measured yet), visible focus ring on every control, tabs with arrow-key navigation, labels on
all inputs, status in words, `prefers-reduced-motion` stops the pulse and Ken Burns preview.
Verified in the browser 2026-12-23: Esc closes the key dialog and focus returns; full
contrast measurement and screen-reader pass are not done yet.

## Anti-Generic AI Design Rules

Do not make an interface look "AI-like". Design for the actual product domain.
The following are forbidden by default unless an explicit, recorded project design
decision justifies the exception and its scope:

- Gratuitous blue-purple gradients, random gradient text or decorative glow effects.
- Glassmorphism without a functional/design justification.
- Oversized rounded SaaS cards, excessive pill controls or unnecessary floating cards.
- Generic AI sparkle icons, generic hero art or unrelated stock illustrations.
- The default centered hero + CTA + three feature cards arrangement without a task reason.
- Excess whitespace whose only rationale is to look premium.
- Styling copied from generic AI/SaaS landing pages or arbitrary unbranded colors.
- Arbitrary font changes; choosing Inter/system fonts merely because they are familiar defaults.

These are constraints on unreasoned choices, not a ban on a legitimate product domain.
An established, approved interface is not a license for unsolicited redesign. Surface a
conflict with these defaults and resolve its authority/scope before changing that identity.

## This Product Must Not Look Like

- A generic AI SaaS landing page (hero, gradient, three feature cards).
- A chat shell where the video is a side effect of a conversation.
- A consumer social feed or a gaming dashboard with neon accents.

## References and assets

Use the [reference index](references/README.md) for source, approval, intended use and
"do not copy" limits. Read relevant references before implementation, not every image.
Store approved production assets under `assets/`; keep their source/rights and intended
uses in this section or the reference index. No prompts need updating when a reference
is added to the index. Unindexed material has no design authority.

## Technical constraints

Plain HTML/CSS/ES modules served by the local Node server; no build step or UI library.
`web/styles.css` holds the live values and mirrors the semantic names in [tokens.css](tokens.css);
change both together.

## Decision record and maintenance

2026-12-23: draft identity proposed with the first build; awaiting Product Owner review.
Design owner: Product Owner. Open: confirm the amber accent and the dark-only theme.

Design brief establishes this once, revisiting only actual changes. Implementation consumes
it; [visual review](qa/visual-review.md) tests the result. Record findings in the existing
work/review evidence rather than creating another lifecycle or default report store.
