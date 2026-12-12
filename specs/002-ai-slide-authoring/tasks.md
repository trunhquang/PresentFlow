# Feature 002 proposed task checklist

F002-01 through F002-04 accepted and merged. F002-05 native Flutter manual/paste authoring implemented and submitted for exact-head CI; opt-in. AI and PPTX remain unimplemented.

- [x] F002-01 Clarify R01–R05/R08, provider/model/privacy/budget, importer limits and review UI wireflows S04/S05 on Web + Flutter. (T01/T14)
  Review artifacts: [clarification](clarification.md), [Flutter wireflow](flutter-wireflow.md), [interactive browser mock](../../prototype/web/authoring/index.html). User approved 6/6; exact head 3f17c91, checkout acc3c79, Prototype 48935781656 (2/2), Foundation 48935781659 (4/4), artifact 16600041012; [approval](https://github.com/trunhquang/PresentFlow/pull/21#issuecomment-7645339982), merged bc918c5. OpenAI provider/limits approved; exact model selection after evaluation, no provider request yet.
- [x] F002-02 Authoring schema, draft version contract, templates and migrations; prove approved revision/session immutability. (R01/R08)
  Accepted: [schema contract and acceptance](schema-contract.md); migration 006, four pure contract tests, AS-01–08 and three lock proofs. PR22 d696d09 / checkout 154c29a, Foundation 48944881562 + Android 48944881398 PASS 10/10; merged 0d39d3b. [Closure](https://github.com/trunhquang/PresentFlow/pull/22#issuecomment-7647705184). RK-06 mitigated/monitoring, residual open.
- [x] F002-03 Owner/entitlement-scoped draft CRUD, ordered slides, clone, approve; DB races and negative cross-room/draft ID tests. (R01/R08)
  Accepted: [API contract and acceptance](draft-api.md). AC-01–12, four observed PostgreSQL lock queues, 50 allowed/81 expected denied responses; PR23 adbf1fa / checkout 23e2f6a, Foundation + Android 10/10 PASS, merged 37d1b9f. [Acceptance comment](https://github.com/trunhquang/PresentFlow/pull/23#issuecomment-7648540784).
- [x] F002-04 Web authoring manual/paste/template/preview/version conflict and retry. (R01/R08)
  Accepted: [Web editor contract and acceptance](web-slide-editor.md). WE-01–10, 13 visually reviewed Web PNGs, 5 widths, two contexts; PR24 head 3d51d1a / checkout 9b41c1e, 10/10 CI; merged 774809c. [Acceptance](https://github.com/trunhquang/PresentFlow/pull/24#issuecomment-7649091346).
- [ ] F002-05 Native Flutter equivalent authoring and adaptive keyboard-safe editor. (R01/R08)
  [Native editor implementation and gate](native-slide-editor.md): 8 E2E groups per Android profile, 20 new authoring PNGs, actual editor IME open/reopen gate and unit/widget tests. Pending exact-head CI, visual review and merge; keep full Web/API and F001 matrix.
- [ ] F002-06 Isolated PPTX parser/security spike: archive bounds, safe XML/relationships, editable extraction, fidelity warnings. (R04/T14)
- [ ] F002-07 Private upload/import review flow Web + Flutter; cleanup and no raw deck exposure. (R04/T14)
- [ ] F002-08 Server-side actual AI adapter, structured output, quota/timeout/retry/cancel, provenance and stale draft protection. (R02/R03/R05)
- [ ] F002-09 Topic/audience/count and condense/split/notes suggestion UI; human apply/edit/approve, no auto publication. (R02/R03)
- [ ] F002-10 Imported text rewrite/extend with comparison and explicit acceptance; invalid/provider failure states. (R05)
- [ ] F002-11 Real PostgreSQL/API security + Web/Flutter integration; old pinned live session unchanged after draft/approve, real provider and importer evidence; retain F001 regression. (T01/T14/R25)
- [ ] F002-12 Final scoped acceptance/traceability, Education and Product Workshop, actual screenshots/logs, remaining 003–007 handoff. (R01–R05/R08)

Entry: merge accepted F001-19 and approve design/contract. Exit: R01/R02/R03/R04/R05/R08 traced to verified implementation + test and evidence; T01/T14 scoped PASS, real AI required, no bypass. No full MVP claim.

F002-02 CI mitigation (FIX-28–33): schema AS-01–08 and contract tests passed on 3f94d38, but Android Tablet lost fixture reverse mapping. [RK-06](../../docs/implementation/RK-06-ci-reliability.md) records observed loss, bounded recovery/preflight/fixture retries and new transport evidence. Historical gate: F002-02 was unchecked until exact-head CI and matrix passed; see closure above.

FIX-34–39: d587504 Foundation PASS; both device E2E blocked by HTTP preflight. Layered host/proxy/emulator probes, bounded readiness, raw HTTP framing and evidence validation submitted. See RK-06. Historical gate: resolved by the accepted d696d09 run above.

FIX-40–44 (F002-05, P0): historical PR25 ab3daa6 9/10 jobs; Flutter widget overflow at 200% (210px), Android 6/6. [Native editor fix gate](native-slide-editor.md#fix-4044--200-text-scaling-regression-pr25). Implementation submitted; require independent baseline diagnostics, six 2x viewport cases plus original three probes, 103 required PNGs/19 acceptance manifests across Foundation/Android, retain all previous gates. F002-05 remains unchecked until new exact-head CI, evidence/visual review and merge.
