# F002-01 — Requirements clarification, contracts and UI/UX review

Status: APPROVED by user, F002-01 merged in PR #21 (bc918c5). Feature 001 closure accepted on PR20. R01/R02/R03/R04/R05/R08, T01 and T14 scoped. General-purpose Presenter/Participant vocabulary. Education (TicketBox lesson) and Product Workshop (product launch) remain two mandatory synthetic contexts. No real AI call, PPTX parser, new production routes or migration in this PR.

## Approved design decisions (recorded proposals)

| Decision | Proposal | Rationale / constraint |
|---|---|---|
| D01 | Three creation sources: manual/paste, topic/audience/count, PPTX | One shared draft editor; no separate products |
| D02 | Web desktop outline + preview/editor + inspector; mobile Flutter separate outline/edit/preview and AI/import sheets; tablet two pane | Keep 16:9 slide and editing controls usable; avoid squeezing three columns on phone |
| D03 | Owner + explicit presenter entitlement for every draft operation, separate approval from start | Preserve Feature001 server authority; no new guest editing |
| D04 | One server-side provider candidate: OpenAI Responses API with Structured Outputs; model configurable and pinned after quality/cost eval | No provider choice committed, paid key or API call; no tools/network retrieval by model |
| D05 | PPTX text-first importer in isolated worker, strict limits, no original file sent to participants or AI | Human reviews warnings and editable extraction; no full-fidelity promise |
| D06 | Save acknowledgement + optimistic version, AI/import suggestion tied to source version; dirty/offline draft kept in memory with explicit leave warning | No silently overwriting newer edits, no promise of persistence after process death |
| D07 | Approval freezes complete nonempty draft transactionally; new edits clone to new revision; active live session pinned | Never modify approved or live revision, approval does not publish/start |
| D08 | Initial budgets below as configurable hard ceilings for evaluation, not commercial plan | Product/security approval before implementation |

### Approved initial caps (configuration ceilings, not measured or commercial guarantees)
- Draft: 1–60 slides, title 200 Unicode scalars, body 8,000, speaker notes 8,000 per slide; deck title 200, pasted text 40,000. AI generate 1–20 requested slides, exact count; allow manual add to 60. Normalize/validate Unicode, preserve line breaks, explicit errors; never silently truncate.
- AI: only user-selected plain text or topic/audience, <= 24,000 input characters per request, output <= 8,000 tokens, one concurrent job per presenter, 10 requests per presenter per hour, proposed 30/day, one active generation per draft; 60-second provider timeout and one bounded retry for transient failure only (honor Retry-After; no unbounded repeat or auto retry after ambiguous billable completion). Reserve budget before calls. Proposed hard cap USD 0.20/request and USD 2/day/presenter, estimate from pinned model prices and token ceiling; if cannot enforce, block rather than exceed. Confirm real rates/account limits and organization-level cap before enabling. No live pricing or performance guarantee. No provider secrets in apps/repo/logs.
- Import: .pptx only, <= 20 MiB compressed, <= 100 MiB actual decompressed bytes total, <= 1,500 entries, <= 20 MiB per entry, <= 100:1 ratio plus absolute bound, <= 60 slides, XML depth <= 64; 30s wall deadline, 256 MiB memory proposed worker limit; no network, no arbitrary executable content, no XML DTD/entities, no traversal/duplicate entries, no encrypted/macros/OLE/external rel fetching. Reject entire archive on hard policy violation; warn unsupported layout/animation/charts/SmartArt/media/fonts, do not fetch external references. Source temporary private storage <= 24h max, delete on success/cancel/failure and cleanup abandoned jobs; preserve extracted draft only after explicit apply. Bounds must be proven by adversarial tests and may be adjusted before approval.
- MVP text rendering: title, content and quiz-placeholder templates (no answers/quiz execution). No rich editable PowerPoint shape fidelity; note extraction optional only if deliberately verified, otherwise warning.

## Design states and walkthroughs (S04/S05)

| ID | User task | Web | Flutter native target | Acceptance |
|---|---|---|---|---|
| UX-A01 | Choose source | Room-scoped create page, 3 choices | Full screen source cards | Invalid/empty and loading visible; return preserves unsaved input |
| UX-A02 | Paste/manual | Outline, 16:9 preview, edit fields, template | Outline list; tap slide; Edit/Preview tabs | Add/remove/reorder, title/body/notes, template, save & conflict; visible focus |
| UX-A03 | Generate from topic | Topic/audience/count panel, progress, cancel | Bottom sheet or full screen with keyboard-safe fields | Exact count or explicit refusal/error; no overwrite or auto approve |
| UX-A04 | AI compare/apply | Inspector with original vs suggestion, apply/reject, source version | Full screen compare with sticky action row | Only apply selected suggestion after version check; stale conflict visible |
| UX-A05 | PPTX choose/review | Upload selection and warning summary, extracted slide list | File picker -> progress -> review route | Reject invalid/oversized, unsupported warnings, cancel, preview/import confirmation; no original exposed |
| UX-A06 | Save/recover | Visible Saved/Unsaved/Saving/Offline/Conflict; retry | Same semantic states with accessible labels | Server ack only; no write on failure; compare latest version, retry, preserve local draft |
| UX-A07 | Approve revision | Confirmation with slide count, template/warnings, save prerequisite | Full screen confirmation, bottom action | Separate explicit approval; immutable, not live; blocked dirty/conflict/import/AI busy |
| UX-A08 | Start from approved | Read-only revision and clone edit action, separate start entry | Approved summary and clone/new session actions | Session stays pinned; cloning creates new draft, cannot mutate approved revision |

Wireflow and responsive interactive prototype: [authoring preview](../../prototype/web/authoring/index.html) (serve via local static server). It is a browser simulation of desktop and mobile interaction, NOT compiled Flutter, real parser, backend or AI. Native wireflow is [flutter-wireflow.md](flutter-wireflow.md). Original 18-screen prototypes remain historical references. S04/S05 review only; no production implementation or T01/T14 PASS until actual API/device/provider tests.

## Proposed API (final names/DTO to be frozen in F002-02)
- POST /v1/rooms/:roomId/decks -> create deck + unapproved revision; GET /v1/rooms/:roomId/decks -> owner-only list; GET /v1/drafts/:revisionId -> owner-only draft.
- PUT /v1/drafts/:revisionId -> complete ordered editable content and expectedDraftVersion, bounded payload; atomic revision lock + validation + bump; return new acknowledged version; 409 on stale, 404 on foreign IDs. No approved mutation. Use server-generated slide IDs for create/copy, stable IDs within draft; strict allowlists, no client owner/role/approved_at.
- POST /v1/drafts/:revisionId/clone and POST /v1/drafts/:revisionId/approve with expected version; approval under same lock as edit, validates nonempty/full content and warnings acknowledged; immutable after approval. Existing /v1/rooms/:roomId/sessions only accepts approved revision. Keep Feature001 wire compatibility.
- POST /v1/drafts/:revisionId/ai-jobs: operation (generate/condense/split/notes/rewrite/extend), sourceDraftVersion, selection IDs, bounded topic/audience/count. Return job ID/status; GET status, POST cancel, POST apply with expectedDraftVersion and suggestion ID. Persist job/suggestion provenance and normalized structured results separately from draft; use bounded idempotency key for retry and no duplicate application. Authorize every poll/apply/cancel. Source version mismatch -> 409 STALE_DRAFT; never overwrite. No tools or raw model response on participant routes.
- POST /v1/drafts/:revisionId/import-jobs (bounded multipart .pptx) -> status and private review DTO (extracted slides, warnings, sourceDraftVersion), apply/cancel with version. Worker not exposed publicly. Separate all import/AI job credentials and scope from participant session.
- Error taxonomy: 401/403 auth/entitlement, 404 foreign/missing, 409 stale/approved/invalid transition, 413 size, 415 type, 422 schema/content invalid, 429 rate/budget, 503 provider/worker unavailable. UI maps to clear recovery instructions. Exact error contract TBD.
- Proposed storage: new draft_version and template enum on existing revision/slide, separate ai/import job tables with room/revision/source version, requester, status, created/expires, usage metadata, validated payload; worker idempotency and cleanup. Preserve immutable trigger and FK invariants; no approved revision or asset mutation. Migrations and race proof in 002-02/03, not now.

### AI provider decision packet (2026-12-12)
Candidate OpenAI Responses API supports structured output via schema (official documentation: https://platform.openai.com/overview and https://platform.openai.com/docs/guides/structured-outputs). Use strict JSON schema (slide title/body/notes/template and optional source IDs; no HTML/URL/executable output); validate independently, exact count and bounds, handle refusal/incomplete/schema failure/timeout. No direct model network calls/tools. OpenAI API price reference https://platform.openai.com/pricing/; privacy/retention reference https://platform.openai.com/docs/guides/your-data. Verify actual account availability, data controls/retention terms, supported schema/model, regional policy, rate/budget and user disclosure; do not imply zero data retention or no charges. Project-level API key from secret store only, environment disabled by default, use synthetic education/workshop samples for real integration. Model selected after small evaluation: 20 synthetic requests across two contexts; Vietnamese coherence, schema validity, count, hallucination, cost and latency; report measured results, not fabricated. No paid requests in design phase.

## Acceptance checklist for design review, not product
- [x] Approve desktop and Flutter mobile/tablet wireflows, source chooser, editor, AI review, warning/error and approval states.
- [x] Approve proposed provider, model selection process, data transfer/retention and budgets; provide API credential through secret management only at implementation.
- [x] Approve import policy, resource limits, temporary storage cleanup, unsupported layout UX.
- [x] Approve draft version/approval/immutable contract and explicit offline limitation.
- [x] Design prototype CI with responsive screenshots and behavior assertions; actual device and real API/provider/parse remain F002-02–12.

Approval record: user approved 6/6 checklist items; [PR21 review](https://github.com/trunhquang/PresentFlow/pull/21#issuecomment-7645339982), Prototype 48935781656 and Foundation 48935781659 PASS. This authorizes OpenAI Responses API candidate as the first provider and proposed ceilings; no concrete model name was previously supplied, account availability/privacy and pinned model evaluation remain operational gates. See [F002-02 schema contract](schema-contract.md) for the frozen core request/response definitions. No actual AI, import or native authoring test yet.
