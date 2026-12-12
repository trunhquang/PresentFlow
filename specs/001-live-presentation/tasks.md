# Tasks — feature 001

Foundation and auth source-level acceptance recorded in merged PR #4 and #5. Deployment/device/integration gates remain in later tasks. PR #2 prototype QA passed (run 48497823683) and merged. Specification reviewed and clarified; implement each task on feature branches. Each task must link tests and PR evidence.

## Phase 0: contracts and foundation
- [x] F001-01 Confirm Node/TypeScript, Fastify + Socket.IO compatibility, PostgreSQL, Flutter/Next client versions; pin dependencies and document ADR.
- [x] F001-02 Initialize apps/api, apps/web, apps/mobile and contracts; CI lint/typecheck/test; local PostgreSQL dev container and env example without credentials.
- [x] F001-03 Implement migrations for rooms/memberships/revisions/slides/assets/sessions/releases/receipts/notes/outbox, constraints and synthetic deck fixtures.
- [x] F001-04 Implement identity adapter, host/guest membership credentials, join rate limits, session-scoped role policy and error handling; test unauthorized/cross-room requests.
Evidence: PR #4 locked-install CI 48504766903; PR #5 combined CI 48505182561. Flutter wrappers and physical device builds: F001-15; real IdP/client setup and transactional authorization integration: F001-05/07/08/13/17.

## Phase 1: host commands and server
- [x] F001-05 Room creation, join, start/end session and authorized snapshots (US1/US5).
  Evidence: PR #6 merged a73dd07, CI 48506204321 (40 API tests, Web/Mobile green).
- [x] F001-06 Atomic next/previous/jump, release-set invariant, expected sequence, idempotent command receipts (US2).
  Evidence: PR #7 merged 1209ca2, CI 48508713791 (49 API tests, Web/Mobile green).
- [x] F001-07 Authorized slide and asset retrieval, private host notes/preview DTO; no deck preload (US6).
  Evidence: PR #8 merged 147bee8, CI 48511912583 (59 API tests) and main push 48512419928 green. Cloud storage/import remain follow-up.
- [x] F001-08 Socket authenticated subscription, minimal event after commit, outbox recovery, session-scoped reconnect; socket cross-room/auth negative tests.
  Evidence: PR #9 merged e2c94b8, CI 48514121330 (68 API tests, Web/Mobile green). Single instance; client integration later.
- [x] F001-09 Notes API with membership isolation, version conflict and local retry semantics.
## Phase 2: web
  Evidence: PR #10 merged 2ff39a6; CI 48515543774 (79 API tests), main 48516681141 green.
- [x] F001-10 Build responsive teacher room/session and presenter navigation using DESIGN.md; use API rather than prototype localStorage.
  Evidence: PR #11 merged a5846d2, PR CI 48518283062 (80 API tests and real Chromium Presenter E2E; artifact 16390317441).
- [x] F001-11 Implement participant join/live/review with released-only navigation, pinned collapsible mini-stage, Go Live, offline and stale-event recovery.
  Evidence: PR #12 merged b53f181; PR CI 48520530422 (80 API tests, 3 Web state tests and multi-context Chromium, artifact 16392081637).
- [x] F001-12 Integrate notes/materials with draft preservation, loading/error/empty states; keyboard/touch/responsive tests.
  Evidence: PR #13 merged fadbec3; CI 48522841724 (80 API tests, 7 Web state tests, 3 Chromium E2E flows, artifact 16393621651).
## Phase 3: Flutter
- [x] F001-13 Flutter typed HTTP/Socket.IO adapters, auth/session handling, reconnect/release reducer tests.
  Evidence: PR #14 merged 61542dc; PR CI 48529328837 (11 Flutter tests including live native VM integration, 80 API, 7 Web state and all 3 browser flows).
- [x] F001-14 Native teacher and participant routes, local review cursor, pinned mini-stage, keyboard-safe collapse, notes and materials.
  Evidence: PR #15 merged 9c864d9, CI 48690347304 (17 Flutter tests, 80 API, 7 web state, all 3 browser flows; widget artifact 16476177129).
- [x] F001-15 SDK-generated Android/iOS wrappers, debug APK build/install, native Android phone/tablet integration_test, device screenshots/logs; education and non-education workshop; no WebView. iOS compile and physical devices remain separate gates.
  Evidence: PR #16 merged 07d5237; PR CI 48755929083 (4/4) and 48755929007 (6/6), APK artifact 16508036070, Phone evidence 16507648880, Tablet evidence 16507687683, matrix 16508087536. 22 acceptance PNGs + 2 manifests + 4 resource diagnostics. Android emulator only; iOS compile, physical devices, production and native export remain separate.
## Phase 4: acceptance
- [x] F001-16 DB transaction tests for jump/skip, backtracking, duplicate receipt, stale concurrent command, ended session.
  Evidence: PR #17 merged ad2da73; Foundation CI 48760363007 (90/90 API tests, 9/9 transaction cases, 6/6 observed lock queues), Android CI 48760363029 (6/6) and acceptance artifact 16509607373. Android matrix 16510858254; no production/physical-device claims.
- [x] F001-17 API/socket/asset negative tests for direct ID guessing, wrong role/room, unpublished slides/thumbnails, speaker notes and other learner notes.
  Evidence: PR #18 merged ea41972, Foundation 48764963112 (103 API tests, 12/12 security groups; 225 denied HTTP, 59 denied asset lookups before storage read, 0 unauthorized storage reads); Android 48764963171 attempt 2 (6/6, matrix 16594632187). Initial Tablet VM-service connection failure did not recur on same commit; root cause unconfirmed. Security artifact 16511749563.
- [x] F001-18 Two-room multi-client E2E, late join, disconnect/reconnect, event gap, personal review and note draft; web/Flutter screen evidence.
  Evidence: PR #19 merged 5611957; Foundation 48926525084 4/4, Android 48926525093 attempt 3 6/6; 9 MC groups per profile, 50 required PNGs and 5 device manifests; Phone 16596828580, Tablet 16598840130, matrix 16598382849. Same checkout 5b08bdb. CI emulator/Chromium only.
- [x] F001-19 Record actual T03/T06/T10-slide/T12 results, review unresolved risks, update PRD traceability and converge. Do not claim full quiz-answer or full demo acceptance yet.
  Acceptance package submitted: [report](../../docs/implementation/F001-19-final-acceptance.md), [traceability](../../docs/implementation/traceability.md), [Feature 002 scope](../002-ai-slide-authoring/spec.md). F001-19 closed: PR #20 merged fb784d1 after Foundation 48933286933 (4/4), Android 48933286959 (6/6), traceability PASS, 50 PNGs and 5 device manifests. Review comment 7645243077; [RK-06 recurrence](../../docs/implementation/RK-06-ci-reliability.md) remains open. T06/T10 full remain partial; no full MVP or production claim.
