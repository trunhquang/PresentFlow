# F002-03 — Draft CRUD, Clone, Approve & Authorization

Status: accepted and merged in API scope via PR23. R01/R08 and R25 regression; T01/T14 remain partial until real Web/Flutter/import/AI flows. Feature 002 is general purpose, with synthetic Education and Product Workshop coverage required later. F002-02 accepted PR22, merge 0d39d3b6f2e2919044fabbc085a257fa1c38fd36. [Closure](https://github.com/trunhquang/PresentFlow/pull/22#issuecomment-7647705184).

## Enablement and endpoints
The authoring plugin is disabled by default (ENABLE_AUTHORING_API=false). Requires existing room/session flag, trusted OIDC and DB migration 006. Existing F001 HTTP/Socket.IO payloads and flags unchanged. Only the authoring PUT has a 12 MiB body limit; global 64 KiB unchanged. All requests authenticate before body parsing; require server-side presenter entitlement and room owner under transaction locks. No guest authoring, no role/owner supplied by clients. All success/error responses use Cache-Control: no-store; errors are {code,message}, no SQL/token details.

| Method and path | Request | Success |
|---|---|---|
| POST /v1/rooms/:roomId/decks | {title} | 201 DraftView, empty, version 1 |
| GET /v1/rooms/:roomId/decks?cursor=UUID | optional cursor only | 200 DraftPage: revisions (max 50 DraftSummary), nextCursor/null |
| GET /v1/drafts/:revisionId | no query/body | 200 DraftView with ordered private slide content |
| PUT /v1/drafts/:revisionId | {title,expectedDraftVersion,slides} | 200 acknowledged full DraftView, version+1 |
| POST /v1/drafts/:revisionId/approve | {expectedDraftVersion} | 200 immutable saved revision, same version |
| POST /v1/drafts/:revisionId/clone | {expectedDraftVersion} | 201 new draft with fresh UUIDs, version 1 and lineage |
| DELETE /v1/drafts/:revisionId | JSON {expectedDraftVersion} | 204 empty, only unapproved text-only draft |

See contracts/authoring.schema.json for request/response definitions; DraftSummary is DraftView minus slides plus slideCount. List uses keyset pagination in revision UUID order (not chronological); nextCursor is last item if more exist. No draft content/notes in list. Detail GET required. Cursor is a position, not authorization. No stable snapshot across pages; refresh on changes. Existing F001 approved legacy revisions remain available through the F001 workspace/start flow; legacy authoring GET/clone/save/delete/approve return 404 and list excludes them. No implicit data conversion. Text-only managed revisions only. Delete is an additional explicit CRUD operation: never delete deck/room/approved history; retained catalog rows may be cleaned in a future policy. Clone revision ordinal uses highest surviving revision + 1, so a deleted unapproved ordinal can be reused; UUID is authoritative.

## Authorization and atomicity
- 401 invalid/expired/missing credential, 403 guest/projector/non-entitled user, 404 missing/foreign/legacy revision or supplied foreign slide ID. Re-read and lock entitlement and room ownership in the same transaction, check credential expiry again before commit. 422 malformed/unknown fields/duplicates/invalid UUID/Unicode; 413 body limit; 415 non-JSON.
- Lock order: entitled user FOR SHARE, room FOR SHARE, deck FOR UPDATE only for revision allocation, revision FOR UPDATE for mutations (FOR SHARE for detail), children. Recheck owner after waits. PUT validates same-draft retained IDs, 1..60 ordered slides, all limits. Delete/reinsert only text-only unapproved child rows in one transaction to avoid non-deferrable ordinal collisions; retain supplied valid existing slide UUIDs, generate new UUIDs for null. CAS increments exactly once; rollback on any failure, no partial revision. 409 STALE_DRAFT; approved edits/deletes return REVISION_APPROVED. Overflow rejected. No implicit retries or merge of conflicting user changes. Refetch and reconcile after lost response.
- Approve requires nonempty contiguous valid saved content and expected version, no session start/outbox event. Existing approved revisions immutable at DB boundary. Clone only approved managed source, same deck/room, source lineage, new slide UUIDs, text/template/notes copied. Allocate next revision under deck lock. Clone creates new draft; lost clone/create response can produce another draft if retried; no idempotency receipt yet. UI must refetch/review before retrying creation. Asset-bearing managed save/approve/delete rejected with DRAFT_UNSUPPORTED_ASSETS; clone CLONE_UNSUPPORTED_ASSETS. Original metadata intact; no shared-asset model or import added.
- No draft or speaker notes through participant/projector/socket DTOs. Session start remains existing API, pinned to approved revision; no modification of session, releases, outbox, command receipts or private notes from authoring operations. No migration changes.
- Before exposed deployment configure gateway 12 MiB only for PUT, timeout and per-identity rate/concurrency/resource limits; current route cap and auth are not a full DoS defense. Keep flag off until reviewed. AI/import jobs and approval blockers for unresolved warnings are future tasks and must share revision locks and version checks. Existing clients have not implemented these routes.

## Exact-head acceptance
| Case | Expected verification |
|---|---|
| AC-01 | Opt-in disabled by default, create/read/list; unapproved empty approve/clone/start denied |
| AC-02 | All seven routes deny missing/invalid, foreign, non-entitled, participant and projector credentials; entitlement rechecked |
| AC-03 | Ordered atomic save/reorder/add/remove; stable IDs and foreign/duplicate IDs denied, private DTO allowlist |
| AC-04 | Actual full 60-slide escaped Unicode request, 12 MiB PUT-only limit, invalid JSON/fields/content-type and query rejection |
| AC-05 | Stale save conflict; isolated DB trigger failure after child deletion rolls back version/title/content |
| AC-06 | Two actual HTTP save transactions queue behind PostgreSQL row lock; one 200 and one stale 409 |
| AC-07 | Save vs approve actual lock queue; exactly one 200 and one 409, no stale approval |
| AC-08 | Approved mutations denied; clone/edit/approve new revision, real live HTTP snapshot and old ledger unchanged, cross-session guest denied |
| AC-09 | Concurrent clone actual deck lock queue, both 201 with separate revisions and new slide IDs |
| AC-10 | Asset-bearing and legacy write/clone fail closed; legacy presentation still starts |
| AC-11 | Versioned delete, 50+3 keyset pages, no slide content in list |
| AC-12 | Ownership changed during room lock wait: HTTP 404, no mutation |

Tests use real Fastify inject + signed test OIDC and real disposable PostgreSQL (not public network/real provider), synthetic fixtures only. Four observed lock queue scenarios must exist in exact-checkout draft-api-acceptance.json; existing AS/TX/SEC evidence gates remain. Tests use trusted SQL only for isolated fault/authorization/lock fixtures, not in lieu of authoring HTTP calls. Foundation artifact f002-03-draft-api-acceptance required and verified; full Android/IME/recovery/multi-client matrix regression required. No UI screenshots new to F002-03 because this is API-only. RK-06 remains mitigated/monitoring with residual open risk.

## F002-03 closure
F002-03 accepted in API scope, PR23 merged 37d1b9f781a7e5a199b9f3319f444a367342f5ab. Exact head adbf1fa006c063f2d3dd3a5e2e10ca4af6594473 / tested checkout 23e2f6a9de27b67ffe40fe050a215379f906b618; [Foundation 48949948442](https://github.com/trunhquang/PresentFlow/actions/runs/48949948442) 4/4 and [Android 48949948260](https://github.com/trunhquang/PresentFlow/actions/runs/48949948260) 6/6, both attempt 1. 116+13 passing tests, zero failures/skips; AC-01–12, 50 allowed and 81 expected denied HTTP responses, 4 observed lock queues (AC-06 200/409, AC-07 200/409, AC-09 201/201, AC-12 404), atomic rollback, asset safety, live pin. AS 8, TX 9, SEC 12. [Acceptance comment](https://github.com/trunhquang/PresentFlow/pull/23#issuecomment-7648540784). Artifact IDs: draft API 16606646270, schema 16605979641, TX 16606581447, SEC 16606845877, phone 16606902026, tablet 16607365255, matrix 16606249999. Seven archives checked CRC, checkout; all 50 required PNGs decoded and verified against lengths, dimensions and SHA-256; preflight/transport hash binding. 9 device and 4 API manifests. Phone/tablet ZIP SHA-256 ffab33f94d82de71b2480dbbd127c35bf78d4373520d26c4d0a26bf2d1a2eebb / 541a5f9da46393229381c74ae1910741644b53deeecc503046c963f285daed33. No visual review, full T01/T14, AI, import or native authoring claim.

F002-04 uses this contract through the opt-in Web bridge: [Web editor](web-slide-editor.md). Existing asset/legacy and deployment restrictions remain.
