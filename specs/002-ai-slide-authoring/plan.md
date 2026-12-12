# Feature 002 implementation plan — proposed, not started

Entry gate: final F001-19 review/merge; approved S04/S05 Web and Flutter authoring flows; clarify provider, data handling, quotas/limits, importer sandbox and draft conflict UX. Keep one feature branch/PR at a time; no provider keys in repo. Dependency contracts: existing OIDC+entitlement and room ownership; immutable approved revisions, session pinning, released-only API; existing typed clients.

| Phase | Goal | Dependencies / exit evidence |
|---|---|---|
| A — Clarify and design | Data model, authoring endpoints, version/approval, templates, UI/UX, threat model | R01–R05,R08; signed-off wireflows and API/DB constraints; explicit provider choice/limits |
| B — Authoring backend | Owner-only draft CRUD/clone, ordered slides, templates, optimistic concurrency and atomic approve | A; real PostgreSQL and cross-room/revision negative tests; live revision unchanged |
| C — Web and Flutter editor | Paste/manual, template selection, outline, preview, save/conflict/retry | B; production browser and native widget/device evidence; no draft leak |
| D — PPTX | Isolated parser, private temporary storage, fidelity warning, text import draft | A/B; synthetic valid/malformed/oversized/external-ref ZIP fixtures, cleanup and permission tests |
| E — AI | Server-only provider adapter, strict schema and bounded generation/condense/rewrite | A/B; unit/error and actual provider request response with sanitized metadata; draft provenance and stale response guard |
| F — Integrated acceptance | Both contexts, import/edit/AI suggestions/approve/new session, old live unaffected | C/D/E; T01 and T14 scoped, all Feature 001 gates and screenshots, PRD matrix update |

Proposed API design and resource limits must be reviewed in A; no implementation or approved architecture change is claimed. Treat provider credentials, imported files and generated text as sensitive. Track estimated token cost/latency without publishing fabricated metrics. If provider access missing, mark real-provider acceptance BLOCKED, not PASS. Avoid broad dependency upgrades until justified.

F002-01: proposed limits, contract and UI wireflows are in [clarification](clarification.md); user approval is required before phases B–F. Do not claim real AI or PPTX parsing from mock tests.

F002-01 design/initial limits approved, PR21 merged bc918c5. Phase B begins with additive migration 006 and versioned private DTO contract; [schema-contract](schema-contract.md). Provider model/account evaluation still required before F002-08.

F002-02 schema accepted PR22. F002-03 implements private opt-in authoring HTTP with full transaction CAS, owner locks, explicit approval and clone; [HTTP acceptance](draft-api.md). Authoring flag defaults false until trusted deployment and client integration. No new migration; preserve 001–006 checksums. Next F002-04 only after exact-head acceptance and merge.

F002-03 accepted in API scope, merged 37d1b9f. F002-04 implementation and WE-01–10 submitted after approved S04/S05 design. [Web editor contract](web-slide-editor.md). Client/bridge flags default off, real browser evidence required. F002-05 starts only after Web acceptance; all existing regression gates retained.

F002-04 accepted and merged PR24 774809c, 10/10 CI. F002-05 native UI, strict DTO/CAS reconciliation, real Phone/Tablet backend E2E and separate real Android editor IME gate submitted. [Native editor acceptance](native-slide-editor.md). No new migrations/dependencies. F002-06 after F002-05 review/merge; iOS/physical device and accessibility gates remain.

F002-05 accepted and merged PR25 df31eba with 103 PNGs and 19 manifests; FIX-40–44 closed. F002-06 isolated Python ZIP/OPC/XML parser and container acceptance submitted. Keep runtime private/no network, no API or UI upload until F002-07; [parser contract](secure-pptx-parser.md). Existing Web/native/DB regression remains mandatory.

F002-06 accepted/merged PR26 c77d18a. F002-07 additive migration 007, private loopback broker, actual isolated worker, owner/version-bound review candidate and explicit append/replace atomic apply. [Private import contract](private-pptx-import.md). Require new exact-head 11-job CI plus all prior and new evidence. F002-08 begins after review and merge; provider key remains outside repo.
