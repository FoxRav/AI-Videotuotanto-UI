---
name: anti-ai-slop
description: "Plan, build, restyle or audit web UI so it is derived from the user's task and real data instead of generic AI defaults; use when UI looks generic or AI-made, a reference product is adapted, style directions are compared, a theme needs cleanup, or a product-explainer scroll animation is added."
---

# anti-ai-slop

## Purpose

Prevent and remove generic "AI slop" interfaces: output assembled from unreasoned
defaults (gradient, three feature cards, marketing copy, invented data) instead of a
structure derived from the user's task, real content and verified behavior. Style is
applied only after the core task path works, and every claim about the UI states how
it was verified.

## Use when

Visual web work where generic appearance is the concern or risk: a review of UI that
"looks AI-made", a new view built from a reference product or template, a restyle with
compared directions, theme/token cleanup (hard-coded colors, dark-mode contrast), or a
scroll-driven product-explainer animation. Load it together with
[ui-design](../ui-design/SKILL.md) for implementation or
[visual-review](../visual-review/SKILL.md) for review; this recipe adds the
anti-generic procedure, it does not replace them.

## Do not use when

Work has no visual impact, or the project design baseline itself is unresolved (use
[design-brief](../design-brief/SKILL.md) first). Do not use it to justify an
unsolicited redesign of an approved interface or to override recorded deliberate
exceptions in design context.

## Required context

Read the work item, [project context](../../docs/PROJECT.md), applicable instructions,
[testing commands](../../docs/TESTING.md), [manifest](../../design/manifest.json),
[DESIGN.md](../../design/DESIGN.md) (especially its anti-generic rules and negative
references), [tokens](../../design/tokens.css), the
[reference index](../../design/references/README.md) and the existing UI and code of
the affected route.

## Inputs

Target user and the decision the view supports, real data shape and source (or the
authorized sample data), tech stack, V1 scope, one verifiable task path, any reference
product/template or example video, supported themes and viewports.

## Process

1. Establish the task. Identify who uses the view, which decision they make and how
   they see success; confirm data source, tech stack and V1 scope. Ask one precise
   question at a time only when the answer changes the implementation. Write one
   verifiable path, e.g. "operator selects a target language, starts captions and
   sees connection state". When definition is in scope, record each decision with its
   reason as it is made and a summary specification in the project's existing
   documents (or a decisions log plus spec when none exist).
2. Map the reference by structure, not brand. Choose a working product, view or
   open-source template that serves the same task. Record a mapping: reference part →
   own product data → user action, covering list and detail views. Drop reference
   elements that do not help the task. Do not copy logos, copy text, imagery or a
   recognizable visual identity. If a reference is re-implemented first, keep it as a
   frozen baseline in its own directory and build the product version in a copy. A
   component library identified from the reference is a dependency proposal subject
   to approval and license check; a screenshot does not identify a library.
3. Build the working path before style. Wire lists, details, selection and return to
   real routes or events; no placeholder links or dead controls. Use product
   vocabulary, real units and realistic data with varied lengths, never lorem ipsum.
   Implement the relevant empty, loading and error states. Walk the path (selecting a
   row opens that item; a zero-result filter shows a clear empty state) and keep this
   version as the comparison baseline.
4. Give the product its own expression. Choose one visible primary emphasis derived
   from the task and set typography, density, spacing and grouping around it. Test
   every repeated card, large heading and highlight: does it help read data or take
   the next action? When directions are requested, separate light (color and type),
   medium (also surfaces and rhythm) and broad (also composition within the agreed
   path) changes, optionally plus one free interpretation. Routes, pages, data and
   states stay unchanged during a restyle. Isolated variants may use separate Git
   worktrees on separate local ports showing the same route and data; check each in
   every supported theme. Integrating the chosen variant and removing the others are
   Product Owner decisions.
5. Run the anti-generic check. Compare the result with the DESIGN.md anti-generic rules
   and these heuristics, flagging an item only when it lacks a task or brand reason:
   decorative blue-purple gradients or gradient text; one font weight everywhere and
   numeric columns without tabular figures; identical three-card feature grids;
   decorative emoji or mixed icon sets; everything rounded, shadowed or glassy;
   marketing filler copy; invented names and round numbers; a large centered hero
   above a daily-use tool; decorative charts or sparklines that support no decision;
   happy-path-only UI; badges and emphasis on everything; uniform spacing with no
   grouping; landing-page density in a work tool; motion as decoration.
6. Clean theme residue. Bind color to semantic tokens. Inspect every page for charts,
   close and social icons, pills, disabled buttons, toggles, dialogs and popovers in
   each theme. An off-theme color usually signals a hard-coded value; search outside
   the token file (for example `rg -n '#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(' src`) and
   replace matches with tokens. Convey important state with text, symbol or line
   style as well as color.
7. Add a scroll-driven explainer only when motion explains the product. State in one
   sentence what the user understands afterwards; place it on a presentation page,
   not inside a work tool. For an example video, extract frames (for example with
   `ffmpeg`, if already available) and record events as start → change → consequence
   → end, mapped to product concepts; propose two or three short concepts. Choose
   from inexpensive storyboard images (for example six frames in a 2 × 3 grid) before
   any video generation, and state the cost estimate first. Cut segments with wrong
   generated text, logos, events or invented faces that appear to depict real people.
   Keep UI text as real HTML. Tie progress to the section's own scroll range so that
   scrolling back restores state and the page continues normally; keep calls to
   action usable throughout. Provide a still image and text for
   `prefers-reduced-motion: reduce` or failed media; video plays muted, so sound
   carries no content. Check that media does not delay the rest of the page.
8. Verify in the rendered product. Walk the agreed path in the running app at
   supported narrow and wide sizes (for example 375 px and 1440 px), with keyboard
   order, visible focus, Escape closing dialogs and focus returning to the opener,
   contrast of at least 4.5:1 for body text and 3:1 for large text and UI components
   (WCAG 2.2 AA) in every theme, and the affected loading, empty and error states.
   Label each observation as seen in a render, confirmed in code, verified in the
   browser, or an assumption. Name anything left unverified.
9. When the task includes a frontend publication that the Product Owner has
   authorized, follow [delivery-engineering](../delivery-engineering/SKILL.md): run
   the production build, check the actual output directory, and on the returned URL
   test the start route plus a directly opened and reloaded inner route (a 404
   indicates missing SPA fallback), media and styles. Service sign-in (for example
   `npx wrangler login`) is performed by the user. A loaded page proves only frontend
   availability.

## Decision points

Generic is defined relative to the task and approved design, not personal taste: a
faithful adaptation of a working product's structure is not slop, an unreasoned
default is. Honor deliberate exceptions recorded in DESIGN.md. When a heuristic
conflicts with brand or approved identity, record the conflict and resolve it through
Bootstrap authority rather than restyling. Without render access, report visual
results as NOT RUN or BLOCKED.

## Approval boundaries

Apply the [shared contract](../README.md#shared-contract). New dependencies or
component libraries, identity replacement, media generation with cost, external
publication and reserved Git operations (including merging a chosen worktree branch)
follow existing approval boundaries. This recipe authorizes none of them and does not
make an author's self-review independent.

## Outputs

For review: findings ordered by impact, each with location, observation and its
verification level, user impact, smallest correction and acceptance condition, using
the existing BLOCKER/MAJOR/MINOR/NOTE model. For implementation: a working path,
token-bound styling, before/after evidence on the same route, data, theme and width,
and a list of sample data and incomplete integrations.

## Completion criteria

The agreed task path works in the rendered product, the anti-generic check and theme
residue search have been applied to the changed scope, accessibility checks for the
changed views are evidenced, and unverified areas are stated explicitly under the
normal completion model.

## Evidence

Record revision, commands and results, routes, viewports, themes and states inspected,
the reference mapping, rejected generic patterns with their replacements, theme search
results, media sources and rights, limitations and review findings in the existing
review record. Use synthetic or redacted data in retained evidence.

## Handoff

Give [visual-review](../visual-review/SKILL.md) the implemented scope, rendered output
and evidence, and give the Product Owner prepared Git commands rather than performing
reserved operations. Provenance: adapted from a user-supplied course transcript and
draft skill; see [skill sources](../../docs/SKILL_SOURCES.md).
