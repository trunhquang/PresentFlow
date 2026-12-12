# UI/UX screen inventory and traceability
Status: design review. All 18 routes are represented by SVG wireframes, web HTML and Flutter widget source. Presence of a route is not a production implementation or QC pass. Source: PRD R01–R25 + original independent workspace and Flutter request.

| ID | Route | Web / Flutter | Requirements | Essential behavior and states |
|---|---|---|---|---|
| S01 | login | Presenter / Participant entry | R09,R22 | Demo login; join without privileged controls |
| S02 | dashboard | Workspace home | R09 | Deck list, active rooms, create and resume |
| S03 | rooms | Multi-room | R09 | Create/select, empty name, isolated room state |
| S04 | create | Source selection | R01–R05,R08 | Paste, topic/audience/count, PPTX; import warning; AI draft sample |
| S05 | editor | Slide authoring | R01–R05,R08 | Outline, templates, edit title/body/notes, rewrite/notes suggestions, unsaved state |
| S06 | aiquiz | Draft review | R06,R07,R23 | Selected slide, question/options/correct/explanation, approve, provider-failure state |
| S07 | lobby | Join/share | R12,R13 | Session code/link, projector launch/preview, join late |
| S08 | presenter | Presenter console | R10,R11,R18,R19 | Prev/next/jump, next slide and notes private, quiz controls, feedback |
| S09 | projector | Web read-only stage / mobile preview | R12,R22 | Current slide + session code; published results only |
| S10 | join | Participant entry | R13 | Invalid/valid room code, participant identity, current slide on join |
| S11 | live | Follow mode | R14,R16,R25 | Follow current slide, released list, reactions, hand, review entry |
| S12 | review | Personal workspace | R14,R15,R25 | Independent cursor, live mini-stage, Go Live, locked slides, draft note |
| S13 | materials | Released resources | R15,R25 | Released list, private note; future assets not shown |
| S14 | quiz | Participant activity | R06,R16,R18–R20,R25 | Ready/open/submitted/closed/published; choice; no duplicate; live mini |
| S15 | questions | Interaction | R16,R17 | Private question, hand toggle, ping, reactions, published question list |
| S16 | feedback | Presenter feedback | R17–R21 | Private counts, moderation, open/close/publish, retest |
| S17 | reports | Session summary | R19,R21 | Aggregate current run only in prototype; history in production |
| S18 | settings | Connection/identity demo | R09,R22,R24 | Offline/reconnect demo, actor selection, reset confirmation |

R24 is the combined demo flow across S04–S16 and not a single route; real laptop/projector/two phones required at implementation acceptance. R25 is a backend authorization invariant; wireframes and client-only release logic are not evidence of enforcement. Full-file secrecy cannot be tested with synthetic deck embedded in prototypes. R23 requires actual provider during product implementation; no provider keys in prototype.

## Responsive patterns
- Web >= 1150: sidebar, main stage and right inspector; smaller desktop collapses inspector below; <800: one-column stack and screen selector.
- Flutter: Material 3 scaffold, scrollable native cards, drawers for review catalog, bottom navigation for quick participant actions. Stage 16:9, constrained width on tablet. Presenter controls appear as stacked sections on phone. Actual UX validation required for long translations and text scaling.
- Live mini-stage must remain visible or easy to return to without hiding primary task controls; web keeps a collapsible sticky panel on desktop and narrow widths; Flutter pins a collapsible preview above the scrolling content and hides its thumbnail when the keyboard opens. Verify on real small devices; floating PiP remains a design follow-up.
- Real role-based menus in production; prototype route catalog intentionally exposes all roles for review.

## State matrix
| Flow | Required states | Current mock |
|---|---|---|
| Session | scheduled/lobby/live/ended, reconnect/error | lobby/live, offline simulation; session end persistence pending |
| Release | unreleased/released/current/review | UI state; real security pending |
| AI | idle/loading/draft/edited/approved/failure | sample draft/edit/approve/failure; loading/cancel real provider pending |
| Import | choose/upload/parse/warn/error | chooser (web), sample import (both); actual parser pending |
| Quiz | ready/open/submitted/closed/published/retest | local demo |
| Question | draft/private/published/hidden | local demo |
| Notes | unsaved/saved/recovered | tab/in-memory only |
| Join | invalid/valid/late join | demo code; QR/deeplink production pending |
| Report | empty/active/complete | synthetic current-run aggregate only |

## Review checklist (not yet signed off)
- [ ] Presenter and participant walkthrough on web and Flutter
- [ ] 18 routes screenshots and overflow review, 375/390/768/1024/1440
- [ ] Keyboard/screen reader and text scaling; contrast and touch size
- [ ] Mini-stage, skip/revisit and return to live on real devices
- [ ] Quiz closure, moderation and error states
- [ ] Design review approves scope and changes DESIGN.md where needed
- [ ] Spec Kit clarify → plan → tasks → implement for each feature after design approval

No claim of production readiness. Actual mobile package/APK/IPA and real multi-device demonstration are downstream.

Product scope update 2026-12-11: the historical 18-screen education prototype is a retained acceptance case. Production navigation, role labels and copy follow the general-purpose vocabulary in docs/PRODUCT-VISION.md; no screen ID or R-ID changes. Validate an education case and a non-education presentation case.

## S04/S05 Feature 002 detailed design (pending review)
See [F002-01 clarification and acceptance states](../specs/002-ai-slide-authoring/clarification.md), [Flutter native wireflow](../specs/002-ai-slide-authoring/flutter-wireflow.md) and [responsive browser authoring prototype](../prototype/web/authoring/index.html). This prototype is explicitly mock-only; native authoring implementation and screenshot acceptance remain F002-05/09/11.

F002-01 design approved in PR21. S04/S05 Web manual/paste and editor implemented in F002-04 (pending CI); [Web authoring contract](../specs/002-ai-slide-authoring/web-slide-editor.md). AI/PPTX are clearly unavailable in this increment; native authoring remains F002-05. Keep original design references and full P0 gates.

S04/S05 Web accepted PR24. Native S04/S05 manual/paste implemented per approved Flutter wireflow, pending F002-05 CI: compact outline/edit/preview, wide two-pane, keyboard-safe sticky save, conflict compare and explicit approve/clone. [Native acceptance](../specs/002-ai-slide-authoring/native-slide-editor.md). AI/PPTX unavailable in this increment; no full feature acceptance.

Native S04/S05 accepted PR25, FIX-40–44 2x widget evidence. F002-06 has no UI changes; secure parser produces review candidates only. Actual picker/upload/review/errors and fidelity warning UI remain F002-07. [Parser contract](../specs/002-ai-slide-authoring/secure-pptx-parser.md).

F002-06 accepted PR26. F002-07 adds S04/S05 private PPTX import route: select <=20 MiB .pptx, upload/parse, review slide order/text/private notes/fidelity warnings, explicit append/replace confirmation, cancel/expired/stale/error states and return to editor. Web responsive 375/1440 and native Phone/Tablet evidence required. Native CI selects synthetic bytes via picker channel seam, not OS file-picker interaction. No auto-approval/live or raw deck exposure. [Contract](../specs/002-ai-slide-authoring/private-pptx-import.md). Pending exact-head CI.
