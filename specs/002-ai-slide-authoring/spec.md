# Feature 002 — AI slide authoring (draft scope for review)

Status: approved F002-01 design; P0, F002-02 schema/contract accepted and merged; F002-03 owner-only HTTP accepted and merged; F002-04 Web text editor accepted and merged; F002-05 native Flutter editor accepted and merged; F002-06 isolated PPTX parser accepted and merged; F002-07 private upload/review implementation submitted, pending CI. PRD v3 ownership R01, R02, R03, R04, R05, R08. Depends on Feature 001's [verified acceptance baseline](../../docs/implementation/F001-19-final-acceptance.md) and final review/merge, design approval, provider choice and secure import contract. Keep all original P0, Web + native Flutter first class. Education TicketBox and Product Workshop examples are mandatory scenarios, not product boundaries.

## Goal and user stories

A provisioned Presenter creates and owns a presentation within their Room, edits a draft, receives optional AI suggestions and explicitly approves an immutable revision. Participants and projector never read drafts, original PPTX, raw provider output or unpublished slides. Existing live sessions remain pinned to the old approved revision even when the Presenter creates a new draft.

| Story | Requirements | Proposed acceptance |
|---|---|---|
| AU1 Manual/paste | R01 | Paste/type Unicode text, split into editable slides, edit title/body/speaker notes, reorder, insert/remove; retain changes on rejected save, clear version/conflict states |
| AU2 AI assist | R02 | User chooses existing draft text, real provider returns validated condensed/split slides and suggested notes; preview/diff, accept/reject/edit, no silent overwrite or publication |
| AU3 Generate from topic | R03 | Enter topic, audience, slide count; validate bounded count and structured response; exactly requested count or explicit error/retry; human review/edit/approve |
| AU4 PPTX import | R04 | Validate type/archive before parse, extract editable titles/text, record unsupported layout warnings, review before apply; original file remains private and never served through live endpoints |
| AU5 Rewrite/extend | R05 | Select imported/draft text, generate suggestion bound to draft version/source; explicit merge or rejection; stale result cannot overwrite newer edit |
| AU6 Templates | R08 | Title/content/quiz placeholder templates and responsive preview; quiz template does not implement quiz answer generation/lifecycle; hand off to 003/005 |

## Revision and security rules (proposed implementation contract)

- Reuse rooms/decks/deck_revisions/slides/assets; inspect migrations 001 and 003. Approved revision, slide and asset metadata are immutable; session foreign key pins revision. Draft create/edit/copy must be owner+entitled; approve is atomic, nonempty, version-checked, immutable after approval. New edits clone to a new unapproved revision, not modify approved. No change to existing Feature 001 DTOs or legacy entitlement fields without separately tested migration.
- Define explicit authoring DTOs, template enum, bounded title/body/notes and slide count, per-draft version optimistic concurrency, consistent error schema. Do not use client-local data as authority. Draft UI private; existing teacher workspace lists only approved revisions eligible for start.
- AI is optional, server-side provider adapter, one actual provider for MVP, strict structured output validation, source draft revision/version and provenance; no arbitrary tools/remote URL retrieval, no sensitive participant data or provider key in clients/logs. Prompt/output treated as untrusted text. Timeout/rate limit/cancel/retry and cost budget; reject stale result; only explicit human application of suggestion and separate revision approval. Mock provider only unit/error tests; real provider response required for R02/R03/R05/T01 and later R23/T02. Provider/model/quotas not selected by this scope.
- PPTX importer isolated from API process; bounded compressed/uncompressed bytes, entry count, parse time, XML depth, slide count and memory (final limits defined in clarify). Reject malformed ZIP, path traversal, duplicate/conflicting entries, zip bombs, external entities, external relationships/network fetch, macros/active content, encrypted/unsupported format; no shell execution of user files. Extract plain editable titles/body, optional notes only if deliberately supported, flag fidelity gaps rather than fake conversion. Source files private with retention/cleanup; no raw deck download in participant/projector routes. No full PowerPoint fidelity or PDF conversion promised.
- Web editor outline/canvas/inspector/AI suggestion panel; Flutter adaptive outline/edit/preview and mobile keyboard-safe controls. Use S04/S05 in design map and Focus Presentation; all strings context-neutral, Vietnamese-first. UI/UX review gate before coding.
- All changes must preserve Feature 001 103 API tests, 9 TX/12 SEC groups, Web E2E and real Phone/Tablet multi-client matrix. Add owner/cross-room/draft ID guessing/revision conflict/approve/start race tests, malformed import and provider outage tests, actual browser + native authoring screenshot evidence.

## Scope exclusions
Structured AI quiz with correct answer/explanation/source is 003. Independent projector/QR is 004. Quiz/question/feedback lifecycle is 005/006. Full physical demo and real AI end-to-end is 007. No billing, org tenancy, concurrent collaborative editing, full visual PPTX fidelity, AI auto-publication or arbitrary code execution.

## Release criteria
T01 full authoring (manual paste/topic with six slides/PPTX editable/warnings/edit/rewrite/template preview), T14 import + AI safety portions (malformed/oversized/active content, provider outage, no unsafe publish), backward-compatible Feature 001 regression, actual real provider response with sanitized evidence, education and non-education workflows on both clients. P0 requirement IDs R01/R02/R03/R04/R05/R08 must each trace to real tests/evidence before marking complete. No fabricated provider success. See [plan](plan.md) and [tasks](tasks.md). Review proposal and decide provider, limits, storage, UI flows and test evidence before starting implementation.

## F002-01 design review
[Clarifications, proposed limits, API and review gate](clarification.md) · [Native Flutter wireflow](flutter-wireflow.md) · [Browser authoring prototype](../../prototype/web/authoring/index.html). Feature001 PR20 merged. All design choices proposed, no production authoring code. Actual provider selection/account and design approval remain pending.

F002-01 closed in PR21 bc918c5 after 6/6 user review, Prototype 2/2, Foundation 4/4. [F002-02 schema and version contract](schema-contract.md) pending CI. Preserve all Feature001 gates.

F002-02 accepted/merged PR22 0d39d3b after exact-head 10/10 CI; [F002-03 HTTP design/implementation](draft-api.md). Full R01/R08 and T01/T14 remain unaccepted until client and later integration gates.

F002-03 merged 37d1b9f after exact-head 10/10; see [API closure](draft-api.md). F002-04 implements S04/S05 Web manual/paste/preview with version reconciliation and explicit approval; [editor](web-slide-editor.md). R01/R08 client-specific evidence pending. AI and import remain P0, not simulated or accepted.

F002-04 merged 774809c after WE-01–10 and 13 actual Web screenshots review. [F002-05 native editor scope](native-slide-editor.md). No actual AI/PPTX; keep all P0.

F002-05 merged df31eba after FIX-40–44 and 10/10 CI; [closure](native-slide-editor.md#f002-05-closure). F002-06 implements isolated text extraction and hard archive/XML/relationship/resource gates only. [Secure parser](secure-pptx-parser.md). R04/T14 remain partial until private upload/import review, cleanup and integration in F002-07/11. AI remains P0.

F002-06 merged c77d18a after PX-01–46 and sandbox proof, 11/11 CI and verified artifacts. F002-07 implements owner-scoped private import, raw-source non-persistence, expiring review candidates, explicit append/replace CAS and Web/native review. [Contract and acceptance gate](private-pptx-import.md). R04/T14 acceptance awaits new CI/evidence; no AI provider calls or auto-publication.
