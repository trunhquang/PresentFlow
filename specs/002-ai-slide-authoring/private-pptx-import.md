# F002-07 — Private PPTX upload & import review

Status: implementation submitted; pending exact-head CI and evidence review. Depends on F002-06 accepted/merged PR26. R04/T14 scoped import work, not full Feature 002 or production readiness.

## Architecture and decisions

- Same authenticated owner/presenter entitlement and draft authorization as manual editor. No public upload, source download, participant/projector DTO change, provider call or automatic publication.
- Deliberate contract refinement: raw binary POST with exact PPTX MIME and X-PF-Draft-Version instead of multipart. Avoid multipart dependencies and retaining original filename. Clients check extension/size; worker validates actual package bytes and subtype. Route-specific 20 MiB compressed limit, bounded upload and parser time, one active upload/worker per API/bridge instance, at most three pending candidates per owner and one per draft. Owner quota serialized in PostgreSQL. Broker is single-worker, loopback-only, shared random secret, fixed image ID, no user-controlled commands/paths. API does not access Docker socket. Worker inherits existing isolation and limits.
- No raw source persisted by application. The upload is bounded in memory, sent only to local broker/worker, discarded when handling ends; no raw file, filename or notes in logs. Rejected parse stores no candidate. No guarantee of forensic memory erasure. Worker output independently validated against exact plain-text/warnings/stats contract and authoring limits.
- Additive 007 creates UNLOGGED private_pptx_imports, foreign keys/unique draft, owner, source version, creation/expiry timestamps and bounded JSON candidate. No raw PPTX column. Private candidate may be lost on DB crash (acceptable temporary review). Keep table out of backups/exports and restrict DB access. Expiry is an absolute 24h logical access cutoff: GET/apply cannot use expired rows. Startup cleanup and 60s periodic deletion when import enabled; independent cleanup CLI for deployment scheduler even when feature disabled. Physical deletion may lag to next sweep or startup during outage; no assertion of guaranteed disk/backup erasure at exactly 24h. Schedule every minute, monitor failure/backlog, and purge before taking storage offline. Apply/cancel/delete draft removes candidate transactionally. Source bytes never persisted in this implementation.
- Before parser start and after actual worker response, recheck owner, entitlement, draft version, mutable revision and text-only support. No DB transaction held during parse. Candidate bound to revision+source version. Apply under existing owner/draft locks, CAS current and source version, exact candidate ID, unexpired and unapproved, allowed slide count. Append preserves existing slide IDs and assigns new IDs to imported slides; replace creates new IDs. Reuse normal save transaction and remove candidate in same transaction; rollback on failure, never approve/start. Pending candidate blocks approve. Normal edits may stale candidate; no auto-rebase. Unknown response: check server, never blindly retry.
- Web/Flutter: independent default-off flags; choose file, text-only preview, private notes, per-slide and deck fidelity warnings, explicit append or replace plus confirmation, stale/expired/cancel/reject states. Back reloads authoritative draft, apply resets editor to committed version. No persistent local token/source cache. Native Android ACTION_OPEN_DOCUMENT and iOS UIDocumentPicker code; no broad storage permission, no persistent URI, bounded read. Actual Android OS picker and iOS compilation/device remain separate unverified gates.

## Private HTTP contract

| Method | Path (relative to /v1/drafts/:revisionId) | Contract |
|---|---|---|
| POST | /import-jobs | MIME application/vnd.openxmlformats-officedocument.presentationml.presentation, X-PF-Draft-Version; raw bytes; 201 {candidate} |
| GET | /import-jobs | 200 {candidate} or {candidate:null}; owner only |
| DELETE | /import-jobs | {importId}; 204 |
| POST | /import-jobs/apply | {importId,expectedDraftVersion,mode:append or replace}; 200 committed Draft DTO |

All private no-store. No raw retrieval endpoint. Foreign revision 404; missing authentication 401, no entitlement/guest 403. Strict request shape; rejected archives stable PPTX_* error; stale/approved/pending 409, oversized 413, wrong type 415, busy/quota 429, worker unavailable/timeout bounded 503. Client input does not replace server candidate on apply. Errors and uncertain responses require server refresh. Maximum resulting 60 slides, existing authoring title/body/notes limits.

## Acceptance matrix (planned, not PASS)

| Gate | Cases | Required evidence |
|---|---|---|
| API + real PostgreSQL + isolated worker | PI-01–13: flags/auth/pre-worker denial; invalid/oversize; review+TTL; foreign/pending approve; cancel; append+replay; stale/replace; expiry/prune; revalidate after parse; concurrent save/apply; atomic rollback; approved/assets/guest/live pin; quota/cascade | Actual test assertions and f002-07-pptx-import-api-evidence manifest |
| Chromium | WI-01–06: Education upload/review; explicit apply; stale/cancel; mobile Workshop replace; rejected file; foreign bridge and logout | 6 PNGs (375/1440) + web-pptx acceptance manifest |
| Flutter Phone and Tablet | NI-01–04 per profile: Education review/apply; Workshop stale/cancel/replace; invalid parser rejection | 4 PNGs/profile and native-pptx manifest, real API/worker; deterministic synthetic file bytes through picker channel seam only |
| Existing full regression | Foundation 5 jobs (including PX46), Android 6 jobs, all existing API/Web/Flutter/IME/scale/transport checks | 103 prior PNGs + 14 new =117; 20 prior manifests + 4 new =24; exact checkout and SHA256 verification |

Expiry test advances database timestamps into past, then proves denial and actual deletion, not a real 24h wait. Synthetic fixture archives are not real Microsoft Office-authored samples. Browser file selection is automated, native picker seam is not OS-picker evidence. Preserve prior actual OS IME and accessibility gates. Review new screenshots and artifacts after CI. No physical/iOS/full Office compatibility/production claim. Before public enablement: verify real Office samples, OS picker lifecycle/permission on devices and iOS, resource abuse/rate controls at gateway, isolated deployment (dedicated/rootless broker, audited runtime digest and CVE scan), backup/retention policy and reliable independent cleanup, security audit. AI remains F002-08 and later.
