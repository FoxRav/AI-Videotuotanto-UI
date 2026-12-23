---
name: handoff
description: "Prepare or recover work across handoff, compaction, interruption or context loss using canonical state, evidence and the next authorized action."
---

# handoff

## Purpose

Make work resumable without dependence on conversation memory.

## Use when

A session pauses, ownership changes, review begins, context may be compacted, or work
must resume after interruption or unexpected context loss.

## Do not use when

No transfer or recovery is needed and the existing checkpoint is current. Do not create
a second competing work record, mandatory memory file or entire conversation dump.

## Required context

Read the active work item and its [checkpoint](../../templates/WORK_ITEM_TEMPLATE.md#checkpoint--handoff),
[project context](../../docs/PROJECT.md), applicable instructions, actual content/status,
decision/approval sources and relevant checks/review findings. Apply
[authority](../../PROJECT_BOOTSTRAP.md#1-authority-and-evidence) and
[living knowledge](../../PROJECT_BOOTSTRAP.md#7-living-knowledge-git-and-versions).

## Inputs

Goal, destination role, current state, completed/remaining scope and available evidence.

## Process

### Prepare a transition

1. Inspect the actual revision and dirty/untracked work; without Git, identify the file
   inventory/content and disclose the limit. Reconcile any material unrecorded progress.
2. Update the existing checkpoint with the active work item/goal, canonical requirement
   and unchanged-constraint references, authorized scope and approval sources/conditions.
   Record requirement changes and superseded decisions in their existing sections;
   link them rather than creating a second active requirement list.
3. Record implementation progress, relevant decisions/source references, checks with
   tested content identity and actual results, outstanding validation and review status.
   Distinguish stale evidence, unknown outcomes and checks not run.
4. Name blockers and the exact next action, prerequisites and owner; link the minimum
   artifacts needed. Check that the summary matches the canonical record and files.
   Refresh before a predictable transition when possible; do not assume the runtime
   exposes a compaction event. Unexpected loss uses recovery below.

### Recover and resume

1. Read the existing checkpoint. If missing or stale, reconstruct it from canonical
   requirements, decision/approval sources and inspectable evidence in that same record.
2. Reload applicable canonical instructions, requirements and acceptance criteria,
   including later authorized changes and constraints the summary may omit.
3. Verify current repository/content state against the checkpoint, including dirty and
   untracked changes. Reconcile completed work before planning more edits.
4. Compare any generated summary with those sources. Retrieve exact evidence from its
   identified source/artifact, checking revision, freshness and current access. Mark
   missing facts unknown; never invent evidence or promote summary text to approval.
5. Confirm remaining work and applicable authorization boundaries. Recheck approval
   scope/conditions and invalidate results affected by changed content; retain valid
   completed work and evidence. Resolve consequential gaps before the dependent action.
6. Update the checkpoint and resume at the next authorized action without replaying
   completed stages unnecessarily. If a prior side effect has an unknown outcome,
   inspect its actual result before retrying it.

## Decision points

Link durable decisions rather than retelling discussion. Use the repository directly for review; choose a frozen package only when an applicable handoff need or explicit request makes it useful.

## Approval boundaries

Read and apply the [shared contract](../README.md#shared-contract). Preparing a handoff does not authorize sending it externally, publishing, releasing or executing reserved Git operations.

## Outputs

One concise handoff/checkpoint containing goal, state/identity, decisions, files, checks/failures, blockers, open questions, next action and context links.

## Completion criteria

A fresh agent can identify what to do next and what it may not yet do, with no hidden dependence on chat history.

## Evidence

Record inspected status/content identity and links to actual validation/review results; disclose any evidence-only edits after testing.

## Handoff

The receiving person or selected skill resumes at the stated next action after confirming the current state; it need not replay completed stages.
