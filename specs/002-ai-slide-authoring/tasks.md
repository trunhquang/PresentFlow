# Feature 002 proposed task checklist

F002-01 through F002-06 accepted and merged in scoped authoring/parser acceptance. FIX-40–44 accepted. F002-07 private import/review implementation submitted; exact-head acceptance pending. No real AI yet.

- [x] F002-01 Clarify R01–R05/R08, provider/model/privacy/budget, importer limits and review UI wireflows S04/S05 on Web + Flutter. (T01/T14)
  Review artifacts: [clarification](clarification.md), [Flutter wireflow](flutter-wireflow.md), [interactive browser mock](../../prototype/web/authoring/index.html). User approved 6/6; exact head 3f17c91, checkout acc3c79, Prototype 48935781656 (2/2), Foundation 48935781659 (4/4), artifact 16600041012; [approval](https://github.com/trunhquang/PresentFlow/pull/21#issuecomment-7645339982), merged bc918c5. OpenAI provider/limits approved; exact model selection after evaluation, no provider request yet.
- [x] F002-02 Authoring schema, draft version contract, templates and migrations; prove approved revision/session immutability. (R01/R08)
  Accepted: [schema contract and acceptance](schema-contract.md); migration 006, four pure contract tests, AS-01–08 and three lock proofs. PR22 d696d09 / checkout 154c29a, Foundation 48944881562 + Android 48944881398 PASS 10/10; merged 0d39d3b. [Closure](https://github.com/trunhquang/PresentFlow/pull/22#issuecomment-7647705184). RK-06 mitigated/monitoring, residual open.
- [x] F002-03 Owner/entitlement-scoped draft CRUD, ordered slides, clone, approve; DB races and negative cross-room/draft ID tests. (R01/R08)
  Accepted: [API contract and acceptance](draft-api.md). AC-01–12, four observed PostgreSQL lock queues, 50 allowed/81 expected denied responses; PR23 adbf1fa / checkout 23e2f6a, Foundation + Android 10/10 PASS, merged 37d1b9f. [Acceptance comment](https://github.com/trunhquang/PresentFlow/pull/23#issuecomment-7648540784).
- [x] F002-04 Web authoring manual/paste/template/preview/version conflict and retry. (R01/R08)
  Accepted: [Web editor contract and acceptance](web-slide-editor.md). WE-01–10, 13 visually reviewed Web PNGs, 5 widths, two contexts; PR24 head 3d51d1a / checkout 9b41c1e, 10/10 CI; merged 774809c. [Acceptance](https://github.com/trunhquang/PresentFlow/pull/24#issuecomment-7649091346).
- [x] F002-05 Native Flutter equivalent authoring and adaptive keyboard-safe editor. (R01/R08)
  Accepted: [Native editor closure](native-slide-editor.md). PR25 e027f2f / checkout 847bd7a, 10/10 CI, 16 FE, 103 PNGs / 19 manifests, FIX-40–44 PASS; merged df31eba. [Acceptance](https://github.com/trunhquang/PresentFlow/pull/25#issuecomment-7650227661).
- [x] F002-06 Isolated PPTX parser/security spike: archive bounds, safe XML/relationships, editable extraction, fidelity warnings. (R04/T14)
  Accepted: [parser and sandbox closure](secure-pptx-parser.md#f002-06-closure). PX-01–46 PASS (8 accepted / 38 rejected), independent runtime CLI and actual resource/sandbox checks PASS; PR26 b7be842 / checkout 6c1d5f3, Foundation 48965890250 5/5 + Android 48965890255 6/6 first attempt, 103 PNGs / 20 manifests verified; merged c77d18a. [Acceptance](https://github.com/trunhquang/PresentFlow/pull/26#issuecomment-7650848163).
- [ ] F002-07 Private upload/import review flow Web + Flutter; cleanup and no raw deck exposure. (R04/T14)
  Implementation submitted: [private import contract and gate](private-pptx-import.md). Additive 007; PI-01–13 actual PostgreSQL/API/worker, WI-01–06 actual Chromium/API/worker, NI-01–04 per Phone/Tablet actual Flutter/API/worker with synthetic picker seam. Require all 11 jobs and 117 PNGs/24 manifests. Do not check off until exact-head CI, artifact verification and scoped review.
- [ ] F002-08 Server-side actual AI adapter, structured output, quota/timeout/retry/cancel, provenance and stale draft protection. (R02/R03/R05)
- [ ] F002-09 Topic/audience/count and condense/split/notes suggestion UI; human apply/edit/approve, no auto publication. (R02/R03)
- [ ] F002-10 Imported text rewrite/extend with comparison and explicit acceptance; invalid/provider failure states. (R05)
- [ ] F002-11 Real PostgreSQL/API security + Web/Flutter integration; old pinned live session unchanged after draft/approve, real provider and importer evidence; retain F001 regression. (T01/T14/R25)
- [ ] F002-12 Final scoped acceptance/traceability, Education and Product Workshop, actual screenshots/logs, remaining 003–007 handoff. (R01–R05/R08)

Entry: merge accepted F001-19 and approve design/contract. Exit: R01/R02/R03/R04/R05/R08 traced to verified implementation + test and evidence; T01/T14 scoped PASS, real AI required, no bypass. No full MVP claim.

F002-02 CI mitigation (FIX-28–33): schema AS-01–08 and contract tests passed on 3f94d38, but Android Tablet lost fixture reverse mapping. [RK-06](../../docs/implementation/RK-06-ci-reliability.md) records observed loss, bounded recovery/preflight/fixture retries and new transport evidence. Historical gate: F002-02 was unchecked until exact-head CI and matrix passed; see closure above.

FIX-34–39: d587504 Foundation PASS; both device E2E blocked by HTTP preflight. Layered host/proxy/emulator probes, bounded readiness, raw HTTP framing and evidence validation submitted. See RK-06. Historical gate: resolved by the accepted d696d09 run above.

FIX-40–44 (F002-05, P0): historical PR25 ab3daa6 9/10 jobs; Flutter widget overflow at 200% (210px), Android 6/6. [Native editor fix gate](native-slide-editor.md#fix-4044--200-text-scaling-regression-pr25). Accepted on e027f2f / 847bd7a: baseline reproduced three viewport overflows at the same dropdown Row; all new probes and scale tests passed, 103 PNGs/19 manifests verified. FIX-40 [x], FIX-41 [x], FIX-42 [x], FIX-43 [x], FIX-44 [x]; merged df31eba. [Closure and P2 follow-up](native-slide-editor.md#f002-05-closure).
