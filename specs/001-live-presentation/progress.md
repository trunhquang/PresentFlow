# Feature 001 progress

Date: 2026-12-10.
- Prototype QA prerequisite: PR #2 merged after verified CI success, run 48497823683.
- Specification prerequisite: PR #3 reviewed, clarified and merged.
- F001-01: In progress — dependency candidates pinned, ADR authored, Fastify/Socket.IO tests and Flutter package selection. Lock artifacts and actual results pending.
- F001-02: In progress — initial three app shells, JSON Schema baseline, Compose and environment template, CI. No production auth/room API yet; lint, platform wrappers and lock reproducibility pending.
- F001-03: In progress — initial SQL migration, checksum runner and synthetic DB fixture/negative tests. Awaiting real database CI and further review of approved revision immutability.
- F001-04: In progress — identity verifier, scoped opaque credentials, database rate limiter and shared authorization policy, protected auth/me and socket handshake; tests submitted. F001-05 through F001-19: Not started. No task is marked complete until evidence satisfies its acceptance criteria.

All evidence comes from CI results, not inferred from committed code. This is the first implementation slice, not release-ready software.

Initial foundation CI 48499483992: Web PASS; API typecheck and 4/4 tests PASS, npm audit FAIL (transitive ws high); Mobile dependency install PASS, analyzer FAIL (two deprecated Material imports; widget test did not run). Fixes submitted for ws and Material migration; matching CI verification pending. No completion claims yet.

Foundation CI 48499790112 on 11f0f43 passed all three jobs (API/PostgreSQL, Next.js, Flutter). Lock artifacts available; foundation still draft pending lockfile, lint and immutability acceptance. Authentication branch is stacked on foundation. F001-04 CI and independent review pending; no room/live/resource routes opened.

Foundation follow-up accepted: PR #4 merged be2bf2c; run 48504766903 passed locked npm/pub installs, lint, and approved revision/slide/asset metadata immutability. PR #5 synchronizes those changes; jose integrity is taken from actual PR #5 lock artifact 16381151940. Auth fixtures approve after insert and retain immutable synthetic revisions only in a disposable test database. Combined CI required.

## F001-05
PR #4 foundation merged be2bf2c (locked-install CI 48504766903); PR #5 auth merged 45db884 (combined CI 48505182561). F001-01–04 accepted for source scope; deployment and actual device/issuer gates remain. F001-05 implementation: transactional create/start/join/snapshot/end, strict schemas, capability checks and default-off route flag. Await matching CI and review; no completion claim until verified. F001-06 onward remain open.

## F001-06 — Slide release
PR #6 merged a73dd07 after CI 48506204321 (40/40 API tests, Web and Mobile PASS). F001-05 accepted for source scope. Implement slide commands with transactional release, sequence, idempotency and outbox; matching CI/review pending. No arbitrary resource route or outbox delivery yet.

## F001-07 — Slide and asset access
PR #7 merged 1209ca2, CI 48508713791 passed 49 API tests and Web/Mobile. F001-06 accepted in source scope. F001-07 adds separately gated single-slide and private presenter DTO routes, authorized byte retrieval through bounded local content-addressed storage, integrity verification, no-store and media guards. Matching CI pending. S3 deployment adapter and original document conversion/sanitization remain integration gates; PDF pages served as per-page raster output only.

## F001-08 — Realtime synchronization
PR #8 merged 147bee8; PR CI 48511912583 and main CI 48512419928 passed. F001-07 source scope accepted, with cloud adapter/ingestion follow-ups. Realtime dispatcher and socket subscriptions implemented, exact matching CI pending. Single API instance, explicit default-off flag, metadata-only hints, snapshot recovery. F001-09 onward remain open.

## F001-09 — Private Notes
PR #9 merged e2c94b8 after PR CI 48514121330 (68/68 API tests, Web/Mobile PASS). F001-08 source scope accepted. F001-09 uses existing membership/release-constrained notes table, atomic version compare-and-set, safe convergent retry and independent default-off API. Matching CI pending. Web/Flutter local draft UI remains F001-12/14/15.

## F001-10 — Web Presenter
PR #10 merged 2ff39a6, main CI 48516681141 green. F001-09 source accepted. F001-10 adds scoped workspace API and production Next teacher UI, fixed authenticated API proxy, memory-only provisioned OIDC token, polling sequence reconciliation and exact-command retry. Production browser CI and screenshots pending. Provider login, QR/projector, AI/import, participant UI and actual Web socket subscription deferred as documented.

## F001-11 — Web Participant
PR #11 merged a5846d2, PR CI 48518283062 green. F001-11 production /join, authorized released-only review/mini live, actual Socket.IO invalidation transport, strict snapshot/sequence recovery, HTTP fallback, privacy cleanup. Unit and multi-context Chromium evidence pending exact head CI. Notes/materials F001-12; device persistence, IdP and deployment gateway remain later gates.

## F001-12 — Web Notes & Materials
PR #12 merged b53f181 after green PR CI 48520530422. F001-12 integrates private per-slide note state, debounce, CAS conflict/recovery, memory-only drafts, released material preview/download and keyboard-safe mini stage. Matching CI pending. No durable cross-reload drafts, device/IdP or full acceptance claims.

## F001-13 — Flutter API & Socket.IO
PR #13 merged fadbec3; PR CI 48522841724 passed. Native Dart VM typed API, credentials, Socket.IO transport, independent release reducer, lifecycle reconciliation and note draft state. Exact-head Flutter tests/live integration pending. Native UI/device wrappers remain F001-14/15.

## F001-14 — Flutter Native UI
PR #14 merged 61542dc; PR CI 48529328837 green. Native teacher/participant routes and real API bindings, host receipt floor and retry, review/mini, note scheduler and released materials. Widget tests and existing real backend VM regressions pending exact CI. Physical device builds and native storage/export remain open.

## F001-15 — Mobile platform and device acceptance
PR #15 merged 9c864d9; main CI 48698927029 green. Platform wrappers generated from Flutter 3.50.2, locked integration_test, Android emulator matrix and APK evidence; exact-head device and regression CI pending. Product Vision broadened to all presenters/participants; education remains mandatory case, existing authorization unchanged. iOS source only, no physical-device or native export claim.

### F001-15 recovery gate
Device run 48700391014 cancelled at boot without artifacts; prior exact-head regression CI 48700390832 passed. Revised independent APK upload, exact-checkout checksum on both profiles, bounded KVM/ADB boot, immediate diagnostic artifacts and strict device screenshot/result gate. New exact-head CI pending; no device acceptance yet.

### F001-15 — confirmed QEMU runtime blocker
At d72ae84: APK artifact 16493860745 uploaded and validated by both profiles; regressions 48727283232 PASS. Device run 48727283228 failed before emulator boot: missing libpulse.so.0 (127), not an established application/KVM failure. Boot diagnostics preserved. Add libpulse0 dependency and rerun both profiles; no device acceptance yet.

### F001-15 — KVM confirmed, AVD discovery
8288b3d: regression 48729297787 PASS, device run 48729297756 APK artifact 16493173145 verified both profiles, libpulse0 fix PASS, KVM accel-check PASS. Both boot preflights failed before actual emulator start, no AVD enumerated. Use explicit shared AVD home/path, verify generated metadata and collect separate listing logs; exact-head CI pending. No Android integration acceptance yet.

### F001-15 — Android boots, display mismatch
98dd124: regression 48730875646 PASS; Android 48730875604 APK artifact 16494518516 verified; both KVM and AVD passed; real API 35 Android boot in ~32–34s and reverse ports ready. Final display checks failed because override heights were 1920 rather than requested 2400/2560. Align matrix to confirmed actual 1080x1920/440 and 1600x1920/320, keep strict checks. No APK install or native integration evidence yet; original taller profiles remain unverified.

### F001-15 — APK installed, native launch timeout
889d797: regressions 48732056496 PASS; APK 16496035673 verified and installed on both Android profiles after strict boot/display checks passed. am start -W timed out (124), emulator console subsequently refused connection; root cause unconfirmed. Explicit SwiftShader/GLES CI renderer compatibility experiment plus pre-launch/host/emulator logs and strict launch status/resumed activity/screenshot gates; new exact-head CI pending. No integration acceptance.

### F001-15 — standalone APK runs, integration harness blocked
1d82180: regressions 48734619668 PASS; APK 16495238917 verified; both emulators booted, installed and launched the exact standalone app, with MainActivity/PID and screenshot smoke checks PASS. Device workflow 48734619704 failed at integration fixture HTTP request; flutter_test default HTTP mock warning and 16-minute driver timeout. Eager integration binding initialization before testWidgets, binding identity check, bounded real fixture response validation and drive timeout added. Both actual application integration flows still unaccepted.

### F001-15 — integration starts, presenter retry blocked
2e40553: all regressions PASS, APK 16498147351 and both smoke tests PASS; integration binding and real fixture HTTP 200 confirmed on both. Device test fails at entitled presenter workspace after unentitled denial. Added input commit/keyboard/button state checks, bounded UI action diagnostics, real companion workspace check and safe CI-only API response status logging; no bypass. Acceptance remains pending.

### F001-15 — Android emulator acceptance and merge
PR #16 moved from Draft to Ready for Review and merged into main at 07d5237 after exact-head 8ffcaa8 Foundation CI 48755929083 (4/4) and Android CI 48755929007 (6/6) passed. Both isolated input tests reproduced legacy focus loss and passed controlled synthetic input and native Android IME/ADB input. Material Panel regression and both real Fastify/PostgreSQL/Socket.IO Education + Product Workshop device E2Es passed. Matrix artifact 16508087536 confirms 22 named acceptance PNGs, 2 acceptance.json, 4 additional resource PNGs; device artifacts 16507648880 and 16507687683. APK 16508036070. Accepted F001-15 for Android emulator scope only; no iOS compile, physical device, pixel-level ripple, or production claim.

## F001-16 — Database transaction acceptance
Started on merged main 07d5237. Existing F001-06 release suite retained. New independent PostgreSQL acceptance suite tests nine cases, including six races with real lock wait queues observed via pg_stat_activity/pg_blocking_pids, both orderings of move/end, immutable receipt/release/outbox ledger, independent room progress, rollback at final outbox insert, and deferred constraint rejection at COMMIT. Signed synthetic identities use actual Fastify routes, no production changes or auth bypass. See docs/implementation/F001-16-db-transactions.md. New exact-head CI and transaction-acceptance.json required before checking F001-16 complete. F001-17–19 remain open.

### F001-16 — Accepted and merged
PR #17 exact head dc02380 passed Foundation CI 48760363007 (90/90 API tests, zero failures/skips; nine dedicated transaction cases and six observed real lock queues) and Android CI 48760363029 (all six jobs). Evidence artifact 16509607373 and Android matrix 16510858254. Ready for Review and merge completed at ad2da73. Accepted database transaction scope.

## F001-17 — API, Socket and Asset Security
Started from merged main ad2da73. Keep existing module/security and F001-16 transaction tests. Add 12 cross-surface security groups on a fresh isolated PostgreSQL schema, actual loopback Fastify HTTP + WebSocket, signed local synthetic JWT/guest credentials and real private file storage. Test unauthorized and out-of-scope identities, role/room/session and pinned-revision isolation, unreleased IDs/thumbnails, exact DTOs, authorized file bytes and denied storage reads, note ownership, forged client events, revocation/expiry/lost entitlement before delivery, terminal cleanup and default-off/raw deck routes. Run after other test files to avoid DB-wide realtime advisory-lock contention. No production authorization or migration change proposed. Await exact-head security-acceptance.json, all CI regression and review before marking F001-17 complete. F001-18 and F001-19 remain open.

### F001-17 accepted and merged
PR #18 merged ea41972; Foundation 48764963112 PASS (103 API tests; SEC-01–12 PASS; 225 denied HTTP, 59 asset denials before storage read, 0 unauthorized reads). Android 48764963171 attempt 2 PASS 6/6, evidence matrix 16594632187. Same-commit Tablet rerun recovered from a VM-service transport failure; no root-cause claim or production change.

## F001-18 — Concurrent cross-platform acceptance
Branch from ea41972. Extend both existing Android profile jobs with real Chromium + shared disposable API/PostgreSQL/Socket.IO, two concurrent rooms, real UI control, independent review, private draft, native TCP loss and browser offline, event gap, reconnect, late join and independent terminal state. Nine case groups per profile, 24 additional screenshots and two exact-checkout manifests; original F001-15 gates retained. See docs/implementation/F001-18-multi-client.md. Pending new CI and evidence. F001-19 remains open.

### F001-18 accepted and merged
PR #19 exact head 9a0742dc90d88dda3809b088f3dfb462ff9629cf, checkout 5b08bdb33f92cc9de7a09131b60703b45739dc7b; Foundation 48926525084 PASS 4/4, Android 48926525093 attempt 3 PASS 6/6. Attempt 1 Phone IME failure blocked dependent jobs; attempt 2 Phone PASS, Tablet driver RequestData/ADB offline after assertions, missing native evidence failed gate; attempt 3 same commit Tablet and matrix PASS. 9 MC groups per profile, 50 PNGs, five device manifests verified. Phone 16596828580 (attempt 2), Tablet 16598840130 (attempt 3), matrix 16598382849. Ready for Review and merged 56119574f15b32aa0398067c6447f0af79c780cd. No production or physical/iOS claim.

## F001-19 — Final acceptance package
Reverified exact PR19 transaction/security manifests (16595892546,16595512880) and complete device/matrix archives; 103/103 API tests, 9 TX, 12 SEC, 18 MC profile-case results, 50 required PNGs and 5 device manifests. Record T03/T12 PASS_CI, T06-notes and T10-slide scoped PASS_CI; full T06/T10 remain PARTIAL. PRD traceability 25 rows, 3 PASS_CI/6 PARTIAL/16 NOT_IMPLEMENTED; QA 14 rows, residual risks, Feature 002 draft spec/plan/tasks. New structural traceability validator runs in Foundation; no production code or regression gates weakened. F001-19 pending documentation PR CI/review/merge, not yet closed; Feature 002 not started.

## F001-19 final closure — 2026-12-12
PR #20 was moved Ready for Review and merged at fb784d1492d3f9dbee2292ef4e5bb5945b96e0b6 after exact head 8c2a6cff858787b598e0c83ce8cd1c956067ea5d / tested checkout 1b9445c45d732f0017c63c2f8df8de5ba9926cd6 passed Foundation 48933286933 (4/4) and Android 48933286959 (6/6), both first attempt. Logs confirmed PF_TRACEABILITY_PASS (25 PRD, 14 QA, 12 evidence records), 103 API tests, nine TX, twelve SEC, eighteen MC profile-case results, fifty PNGs and five device manifests. Latest acceptance artifact IDs: TX 16598902004, SEC 16598712164, Phone 16599182482, Tablet 16598499015, matrix 16599697909. The historical PR19 traceability baseline is intentionally preserved; new evidence is an additional validation, not a relabel of historical artifacts. User-authorized closure recorded in [PR20 review comment](https://github.com/trunhquang/PresentFlow/pull/20#issuecomment-7645243077). All 19 tasks accepted/merged for Feature 001 CI scope. Main after PR19 reproduced Tablet driver/ADB teardown failure; see [RK-06 recurrence](../../docs/implementation/RK-06-ci-reliability.md). Full T06/T10 and R15/R25 partial; no production/iOS/physical/full MVP claim. F002-01 design review started; no authoring production code yet.
