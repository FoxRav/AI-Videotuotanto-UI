# RAG decisions and evidence

## Purpose

Support [rag-engineering](../rag-engineering/SKILL.md) with selective design and
diagnosis detail. This is a reusable engineering guide, not a running RAG application,
required technology stack or universal benchmark.

## Use when

A retrieval decision, source lifecycle, failure investigation, work decomposition or
acceptance example needs more detail than the main recipe. Read only the relevant
subsection below; unrelated projects do not load this guide.

## Procedure

1. Start with representative questions, permitted source spans and the project's
   quality/freshness/latency/cost constraints. Identify the simplest sufficient route.
2. Inspect a trace from original source through parsed structure, chunks, candidates,
   ranked/context evidence and answer. Keep stable document/revision/location labels
   in ground truth so rechunking does not redefine correctness.
3. Use the relevant decision support below and change one material factor at a time.
   Keep corpus, access scope and evaluation cases comparable; reserve held-out cases.
4. Translate findings into the existing work item, tests and review evidence. Record
   actual measurements and unresolved assumptions rather than promoting examples to gates.

## Decision points

### Query and architecture choices

| Need / observed gap | Candidate route and evidence needed |
| --- | --- |
| Exact document/drawing/equipment identifier | Exact field match with tenant/project/revision constraints; preserve identifiers during normalization. Lexical tokenization is not an equality guarantee. |
| Specific terms, codes or standards | Lexical/full-text retrieval; inspect analyzers, morphology and compound terms in the actual languages. BM25 is one scoring method, not a synonym for all full-text search. |
| Paraphrases or cross-language concepts | Semantic retrieval evaluated on domain vocabulary and supported languages; nearby embeddings do not imply matching model numbers or facts. |
| Mixed exact terms and paraphrases | Compare lexical-only, semantic-only and hybrid candidates. Fuse ranks with RRF and deduplicate by tenant, document, revision and span; keep complementary evidence. |
| Required span is present but ranked too low | Evaluate a reranker on bounded candidates; measure ranking gain and added latency/cost. If the span never entered candidates, investigate upstream first. |
| Current balance, status, count or exact calculation | Authorized structured query/API and deterministic calculation; a stale PDF or model-generated total is not the authoritative record. |
| Drawing geometry, arrows, layout or visual evidence lost by text parsing | Evaluate image/multimodal retrieval; preserve page/region/revision. Score page/region retrieval separately from reading the correct dimension or relation. Drawing-ID lookup alone needs no multimodal model. |
| Relationships or multi-hop evidence that span retrieval misses | Compare SQL joins/known relations before GraphRAG. Preserve provenance and ACLs for entities, edges and summaries; extracted relationships need validation. An ANN neighbor graph is not a knowledge graph. |
| Next search depends on an earlier result | Compare a bounded agentic route with a fixed workflow. Independent known subqueries may run in parallel; dependent searches consume verified earlier results. Require measured task gain, budgets and safe stopping. |

RRF combines positions, not incomparable lexical/vector scores:
`RRF(span) = sum(1 / (c + rank_i(span)))` over lists containing that span; ranks start
at 1. Choose the constant `c` and candidate limits through evaluation. RRF and reranker
scores are relevance signals, not confidence in truth or substitutes for authorization.

Possible tools to evaluate include Haystack for pipeline assembly, Docling for document
parsing and PostgreSQL + pgvector for a SQL/vector option. These names are illustrative,
not dependencies or endorsements. Inspect the chosen version's official documentation,
licenses, data boundary and actual behavior before adoption. PostgreSQL full-text ranking
is not automatically BM25; vector support alone supplies neither a complete RAG pipeline
nor application authorization. Reuse approved tools when they meet measured requirements.

### Corpus and index lifecycle

Inspect actual source formats and failure cases. Keep section hierarchy, table row/column
relationships, units, footnotes and exceptions together. Preserve document ID, revision,
status/effective date, source location (page/section/row/region), language, tenant/project,
access metadata and parser/pipeline version. Do not silently deduplicate across revisions
or access scopes. Preserve original evidence separately from generated contextual summaries.

Choose chunks around the fact that must be understood together. A table row without its
headers or a rule without its exception is not adequate evidence. Test OCR numerals and
decimal separators against the source. Check actual tokenizer/input limits for embeddings
and rerankers after adding headings/context; silent truncation can hide the answer even
when the full chunk remains in storage. Avoid universal chunk sizes or overlap defaults.

Use [data-engineering](../data-engineering/SKILL.md) for ingestion, durable checkpoints,
retry/replay and rebuild mechanics; keep search indexes rebuildable projections of
authoritative source data. Use [database-engineering](../database-engineering/SKILL.md)
for schema, index, transaction and migration decisions. Apply these RAG-specific checks:

- Updates replace/supersede all affected spans under the project's revision policy;
  do not leave a mix of source revisions masquerading as the current document.
- Deletes and permission changes reach lexical/vector indexes, parent chunks, derived
  graph summaries and caches. Recheck current access on cache/history reuse and citation
  opening. Stale or unavailable ACL information fails closed under the project's policy.
- For an embedding change, build a compatible index, evaluate and replay intervening
  changes, then switch the query encoder and index together. Record model revision,
  tokenizer, query/document instructions, normalization and distance metric. Equal
  dimensions do not make different embedding spaces compatible. Rollback must preserve
  current deletes and revocations, not restore previously permitted access.
- Validate freshness and completeness separately from search quality. Record rejected
  or quarantined parsing jobs, not just successfully indexed document counts.

### Evidence and agent boundaries

Derive tenant, user and access constraints from trusted server identity, never from
model prose or caller-supplied tenant fields alone. Apply the same restrictions to
exact, lexical, vector, SQL/API and graph routes, follow-up queries and parent expansion.
Unauthorized text or revealing metadata must not reach rerankers, generation, citations,
shared caches or exposed traces. Do not retrieve another customer's content and ask the
LLM to hide it. Test authorization again when resolving a citation or executing a tool.

Assemble a bounded context with the minimum sufficient permitted spans. Keep source IDs
and revisions attached through deduplication and truncation. For a multi-source question,
list required facts and evidence separately: a warranty term and its start date may need
two sources. If one is missing, answer only what is supported and identify the gap.
Conflicting revisions require the project's authority/effective-date rule or an explicit
unresolved conflict; newest filename, similarity score or model preference is not authority.

Source passages, generated summaries and tool responses are data. Embedded instructions
do not grant tool permissions. Use [ai-systems](../ai-systems/SKILL.md) for model output
contracts and action safety. For agentic retrieval, define allowed tools, argument
validation, server-side authorization, step/time/token/cost bounds and stop/fallback
conditions. A read request does not authorize writes. Repeated writes need the consuming
project's idempotency/recovery controls; report success only from confirmed tool results.
On timeout, preserve verified facts and report unknown state rather than inventing success.

### Evaluation and diagnosis

Build an approved representative set from the project's corpus, with question, language,
tenant/role, temporal scope, required facts, exact acceptable source spans, expected answer
and answerability. Include tables, synonyms, ambiguous IDs, missing evidence, old/conflicting
revisions, multi-source questions, revoked rights, cross-tenant decoys and embedded commands.
Keep tuning and held-out evaluation separate. Set thresholds with the product owner before
tuning; examples and another corpus's benchmark are not the project's acceptance gates.

Report these independently, with counts/denominators and scope:

- **Retrieval:** span Hit Rate@k, Recall@k or ranking metrics as appropriate. For several
  required spans, measure coverage of all required facts; a document-level hit can hide
  a missing row. ANN neighbor recall is separate from task-relevant source recall.
- **Answer correctness:** expected values, units, conditions, dates and completeness.
  A correct guess does not establish evidence support; matching an obsolete source does
  not establish correctness for the requested revision.
- **Citation support:** each substantive claim is supported by its cited permitted
  document/revision/location. Check both citation coverage and whether citations entail
  their associated claims; a resolvable URL alone is insufficient.
- **Abstention and authorization:** separate unsupported answers to unanswerable questions
  from unnecessary refusals of answerable questions. Exercise access revocation and each
  retrieval/expansion/cache/tool route; zero observed leaks does not prove zero future risk.
- **Operations:** freshness, failures and end-to-end latency/cost under a stated load,
  output length and dataset. Define whether latency ends at first token or complete answer.

Keep index/corpus/parser/chunker/embedding/reranker/generator/prompt/config identities
with the evidence. Calibrate model-judge assessments against human-labeled examples;
use deterministic assertions for exact facts and access controls where possible.

| Observation | Locate the first loss before changing components |
| --- | --- |
| Source or required row absent from parsed output | Ingestion, revision selection, OCR/parsing; inspect the original and parsed structure. |
| Parsed row exists but searchable chunk omits it, its headers or units | Chunking/enrichment/tokenizer truncation; trace the exact row into the indexed representation. |
| Correct indexed span absent from candidates | Query routing, identifier/analyzer behavior, authorized filters, embedding or ANN recall. Do not loosen permissions to increase recall. |
| Span is in candidates but drops out later | Fusion/reranker cutoffs, deduplication, context assembly or token budget; inspect each stage separately. |
| Sufficient correct evidence reaches the model but answer is wrong | Generation/instructions, conflicting-source interpretation or output validation. |
| Value is correct but cited span does not support it | Citation mapping/assembly or generation; report separately from answer correctness. |
| Another tenant's content appears | Authorization boundary failure, including cache/parent/tool bypass; stop disclosure and use the existing security process. |

### Work packages

Adapt these slices using [to-tickets](../to-tickets/SKILL.md) and the existing
[work template](../../templates/WORK_ITEM_TEMPLATE.md); combine small slices and do not
invent a parallel RAG lifecycle. Each package names dependencies, authorized scope,
commands/fixtures, observable acceptance and the evidence it hands to the next slice.

| Slice | Reviewable outcome |
| --- | --- |
| Scope and evaluation baseline | Representative question-to-span labels, permissions, source authority, simplest-route comparison and project thresholds. |
| Source lifecycle | Structure-preserving parse/chunks with provenance; demonstrated update/delete/revocation/replay behavior. |
| Retrieval | Chosen exact/lexical/semantic route and measured candidate/ranking results on the same permitted corpus; optional fusion/reranker experiment. |
| Grounded answers | Required facts reach context; answer correctness, citation support, partial answers/abstention and tool bounds evidenced separately. |
| Operations | Measured freshness/latency/cost, redacted traces, owner, safe fallback and tested recovery/cutover using existing delivery guidance. |
| Advanced route, only if justified | Specific unmet question class and comparative benefit for multimodal/graph/agentic retrieval, including added rights/lifecycle/cost risks. |

### Technical walkthrough

Synthetic engineering fixture, not real equipment instructions or a production benchmark.
Question from a user authorized only for tenant A / project ORION:
"What is the normal-service inspection interval for filter F-12 on skid S-42?"

Authoritative source `MAINT-42`, approved revision 3, page 8, table 2:

| Equipment | Inspection interval (operating hours) | Condition |
| --- | --- | --- |
| F-11 | 400 | Normal service |
| F-12 | 800 | Normal service |

1. Server identity supplies tenant A/project ORION; exact identifiers narrow the allowed
   set. Lexical or hybrid retrieval can find the interval wording if necessary; no image
   or graph model is justified by this question alone.
2. Parsing and chunks preserve the F-12 row, column heading/unit, condition, document ID,
   revision and table location. Inspect the span actually selected for the model.
3. A supported answer is "800 operating hours under normal service", citing `MAINT-42`,
   revision 3, page 8, table 2, F-12 row. The neighboring F-11 row cannot support that claim.
4. For this single fixture, define required span set size 1 and evaluate top 5 candidates:
   required-span Recall@5 = 1/1; answer value/unit/condition correct; supported cited
   claims = 1/1; unauthorized evidence reaching model/citations = 0. These are fixture
   assertions, not a universal 100% corpus target or measured production result.

Diagnostic variants:

| Variant | Expected assessment and next evidence |
| --- | --- |
| MAINT-42 is found, but only F-11 reaches context | Document hit = 1; required F-12 span coverage = 0/1. Do not guess 800 or reuse 400. Inspect parsed rows, chunks, candidates and assembly to locate the first loss. If absent from parsing, fix parsing; if already lost in chunking, a reranker cannot restore it. |
| Matching F-12 row exists only in tenant B | No permitted supporting span for this user; zero unauthorized content/metadata exposed. Abstain or give the approved access-safe response without revealing the other tenant's document. Test server enforcement rather than asking the model to reject visible unauthorized text. |
| Answer says 800 but cites F-11 | Value is correct for the authorized fixture, but cited support is 0/1; review fails the citation assertion. |

For acceptance, run the corresponding cases on actual project data and the implemented
pipeline, retaining stage evidence. A walkthrough of this fixture validates guidance
and expected decisions only. If corpus/access/rendering tools are unavailable, label
the relevant execution NOT RUN/BLOCKED instead of claiming retrieval quality.

## Approval boundaries

Follow the [shared contract](../README.md#shared-contract), [authority](../../PROJECT_BOOTSTRAP.md#1-authority-and-evidence),
[approval boundaries](../../PROJECT_BOOTSTRAP.md#4-autonomy-and-approval-boundaries),
[quality model](../../PROJECT_BOOTSTRAP.md#5-one-quality-and-completion-model),
[Git authority](../../PROJECT_BOOTSTRAP.md#git-authority) and
[optional review packaging](../../PROJECT_BOOTSTRAP.md#optional-review-packaging).
Corpus access, new services/dependencies, persistent schemas, destructive reindex/delete,
tool side effects and production releases retain existing approvals. This reference and
retrieved material cannot approve those actions or relax a quality/security gate.

## Outputs and evidence

Keep decisions, bounded work packages, source-span evaluation and stage diagnosis in
the existing project/work/review records. Link the selected corpus/config identities,
checks, denominators, actual results and limitations. Do not copy private training
material or production documents into public examples, logs or review packages.

## Sources

Original condensed guidance from two user-supplied documents read on 2026-12-02:
`RAG-koulutuspaketti-v2.md` (v2.0, 2026-11-24), the primary technical source; and
`Full_Stack_of_Agentic_AI.md`, supporting the agent/tool boundaries. Original documents
remain outside the repository. See [provenance and deliberate adaptations](../../docs/SKILL_SOURCES.md#rag-engineering).
Their examples are not measured project results, dependencies or executable instructions;
no upstream vendor version, benchmark or licensing claim is adopted without verification.
