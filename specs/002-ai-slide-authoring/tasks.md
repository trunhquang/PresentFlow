# Feature 002 proposed task checklist

F002-01 and F002-02 accepted and merged. F002-03 owner-only text authoring HTTP implementation submitted; opt-in, pending CI. No AI call, PPTX parser or native/Web authoring UI yet.

- [x] F002-01 Clarify R01–R05/R08, provider/model/privacy/budget, importer limits and review UI wireflows S04/S05 on Web + Flutter. (T01/T14)
  Review artifacts: [clarification](clarification.md), [Flutter wireflow](flutter-wireflow.md), [interactive browser mock](../../prototype/web/authoring/index.html). User approved 6/6; exact head 3f17c91, checkout acc3c79, Prototype 48935781656 (2/2), Foundation 48935781659 (4/4), artifact 16600041012; [approval](https://github.com/trunhquang/PresentFlow/pull/21#issuecomment-7645339982), merged bc918c5. OpenAI provider/limits approved; exact model selection after evaluation, no provider request yet.
- [x] F002-02 Authoring schema, draft version contract, templates and migrations; prove approved revision/session immutability. (R01/R08)
  Accepted: [schema contract and acceptance](schema-contract.md); migration 006, four pure contract tests, AS-01–08 and three lock proofs. PR22 d696d09 / checkout 154c29a, Foundation 48944881562 + Android 48944881398 PASS 10/10; merged 0d39d3b. [Closure](https://github.com/trunhquang/PresentFlow/pull/22#issuecomment-7647705184). RK-06 mitigated/monitoring, residual open.
- [ ] F002-03 Owner/entitlement-scoped draft CRUD, ordered slides, clone, approve; DB races and negative cross-room/draft ID tests. (R01/R08)
  Implementation and AC-01–12 HTTP acceptance groups submitted: [API contract and acceptance](draft-api.md). Four actual lock queues required; pending exact-head CI + full F001 regression and review.
- [ ] F002-04 Web authoring manual/paste/template/preview/version conflict and retry. (R01/R08)
- [ ] F002-05 Native Flutter equivalent authoring and adaptive keyboard-safe editor. (R01/R08)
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
