# Product requirements — baseline v3 (universal presentation scope, 2026-12-11)
Source: user's original multi-room proposal + 3-page final-project brief, summarized without uploading the original attachment. This baseline supersedes earlier draft which deferred AI.
## Purpose
PresentFlow is an AI-assisted interactive presentation platform for individuals, groups and organizations: meetings, conferences, training, product demonstrations, workshops and education. Presenters prepare, present and adapt to participant feedback. Participants follow live, revisit authorized content or work privately without disrupting the shared session. Education (teacher/student and the original final-project TicketBox lesson) is one mandatory acceptance scenario, not the product boundary. Web and native Flutter are first-class clients; presenter desktop web and read-only projector web are large-screen surfaces, mobile supports presenter and participant workflows. Commercial billing remains later.
See [Product Vision and Role Vocabulary](PRODUCT-VISION.md). Requirement IDs and original final-project acceptance obligations remain unchanged.
## Requirements traceability
| ID | Requirement | Priority | Spec |
|---|---|---|---|
| R01 | Paste/type content into editable slides | P0 | 002 |
| R02 | AI condense/split and suggest notes | P0 | 002 |
| R03 | AI draft from topic, audience, slide count | P0 | 002 |
| R04 | PPTX import editable titles/text; warn unsupported layouts | P0 | 002 |
| R05 | AI rewrite/extend imported text | P0 | 002 |
| R06 | AI quiz from selected slides with options, correct answer, explanation, source slide/version | P0 | 003 |
| R07 | Presenter edits/approves AI drafts; no auto publication | P0 | 003 |
| R08 | Title/content/quiz templates | P0 | 002 |
| R09 | Multiple rooms, isolation and role authorization | P0 | 001 |
| R10 | Presenter next/previous/jump | P0 | 001 |
| R11 | Private notes/next slide/outline | P0 | 004 |
| R12 | Independent read-only projector | P0 | 004 |
| R13 | Session QR/link, late join snapshot | P0 | 004 |
| R14 | Participant follow/review/return to live; locked future | P0 | 001 |
| R15 | Private workspace with live mini-stage, released files/notes/exercise | P0 | 001 |
| R16 | Quiz, questions, hand raise, reactions/ping | P0 | 005 |
| R17 | Questions private to host until moderation | P0 | 005 |
| R18 | Open/close/publish quiz separate | P0 | 005 |
| R19 | Private aggregate and host-selected public chart | P0 | 005 |
| R20 | Deduplicate submissions; reject after close | P0 | 005 |
| R21 | Presenter adapts presentation, discussion and retest | P0 | 006 |
| R22 | Role-specific payloads and controls | P0 | 004 |
| R23 | Real in-app AI, one provider, human review | P0 | 003 |
| R24 | Laptop + projector + two phones end-to-end demonstration | P0 | 007 |
| R25 | Server-enforced released-slide/asset/answer authorization | P0 | 001 |
## Product boundaries
No video conference, full PowerPoint fidelity, collaborative slide authoring, AI auto-publishing, billing in MVP. Mobile Flutter implementation follows the approved prototype and feature specs; projector production is a dedicated web surface. PDF viewing is supplemental; original PPTX stays private. Presenter may jump; release only displayed slide, retain previously released slides when moving back. Quiz results stay private until explicit publication. Default one attempt per participant per quiz run; new run for retest. Discussion may be moderated questions rather than a public chat in MVP; public discussion and collaborative whiteboard P1.
## Success criteria (proposed, not measured)
All R01–R25 accepted, 0 unauthorized asset disclosures, no cross-room events, no double-counted or late submissions, real AI response verified, demo reproducible. Test 100 viewers/room as stretch; target p95 live update under 1s on test network, document conditions. Validate with presenters and participants in education and at least one non-education scenario; observe presentation creation, independent review, quiz and recovery. Education validation targets remain 3–5 instructors and 8–12 learners; additional business/event validation is proposed, not measured.

## Verified implementation status (2026-12-12)
See [Feature 001 final acceptance](implementation/F001-19-final-acceptance.md) and [complete R01–R25 traceability](implementation/traceability.md). Exact PR #19 CI baseline: 3 PASS_CI (R09,R10,R14), 6 PARTIAL (R11,R12,R13,R15,R22,R25), 16 NOT_IMPLEMENTED. All 25 remain P0; this is not weighted MVP completion. R15 notes/materials and R25 slide/asset/socket slices accepted in CI, exercises/quiz answers remain. Feature 002 R01–R05,R08 is next proposed scope. Production, physical-device, iOS and full demo are unaccepted.
