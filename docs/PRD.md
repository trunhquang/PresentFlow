# Product requirements — baseline v2
Source: user's original multi-room proposal + 3-page final-project brief, summarized without uploading the original attachment. This baseline supersedes earlier draft which deferred AI.
## Purpose
Help instructors prepare, teach and adapt to class feedback. Students follow live, revisit released content or work independently without disrupting others. Web and Flutter mobile are first-class product surfaces (user scope update 2026-12-10). Teacher desktop web and projector web are the primary large-screen interfaces; mobile supports student and teacher workflows. Both UI prototypes must be reviewed before feature implementation. Commercial SaaS billing is later.
## Requirements traceability
| ID | Requirement | Priority | Spec |
|---|---|---|---|
| R01 | Paste/type content into editable slides | P0 | 002 |
| R02 | AI condense/split and suggest notes | P0 | 002 |
| R03 | AI draft from topic, audience, slide count | P0 | 002 |
| R04 | PPTX import editable titles/text; warn unsupported layouts | P0 | 002 |
| R05 | AI rewrite/extend imported text | P0 | 002 |
| R06 | AI quiz from selected slides with options, correct answer, explanation, source slide/version | P0 | 003 |
| R07 | Instructor edits/approves AI drafts; no auto publication | P0 | 003 |
| R08 | Title/content/quiz templates | P0 | 002 |
| R09 | Multiple rooms, isolation and role authorization | P0 | 001 |
| R10 | Presenter next/previous/jump | P0 | 001 |
| R11 | Private notes/next slide/outline | P0 | 004 |
| R12 | Independent read-only projector | P0 | 004 |
| R13 | Session QR/link, late join snapshot | P0 | 004 |
| R14 | Student follow/review/return to live; locked future | P0 | 001 |
| R15 | Private workspace with live mini-stage, released files/notes/exercise | P0 | 001 |
| R16 | Quiz, questions, hand raise, reactions/ping | P0 | 005 |
| R17 | Questions private to host until moderation | P0 | 005 |
| R18 | Open/close/publish quiz separate | P0 | 005 |
| R19 | Private aggregate and host-selected public chart | P0 | 005 |
| R20 | Deduplicate submissions; reject after close | P0 | 005 |
| R21 | Instructor adapts lesson, discussion and retest | P0 | 006 |
| R22 | Role-specific payloads and controls | P0 | 004 |
| R23 | Real in-app AI, one provider, human review | P0 | 003 |
| R24 | Laptop + projector + two phones end-to-end demonstration | P0 | 007 |
| R25 | Server-enforced released-slide/asset/answer authorization | P0 | 001 |
## Product boundaries
No video conference, full PowerPoint fidelity, collaborative slide authoring, AI auto-publishing, billing in MVP. Mobile Flutter implementation follows the approved prototype and feature specs; projector production is a dedicated web surface. PDF viewing is supplemental; original PPTX stays private. Presenter may jump; release only displayed slide, retain previously released slides when moving back. Quiz results stay private until explicit publication. Default one attempt per participant per quiz run; new run for retest. Discussion may be moderated questions rather than a public chat in MVP; public discussion and collaborative whiteboard P1.
## Success criteria (proposed, not measured)
All R01–R25 accepted, 0 unauthorized asset disclosures, no cross-room events, no double-counted or late submissions, real AI response verified, demo reproducible. Test 100 viewers/room as stretch; target p95 live update under 1s on test network, document conditions. Validate with 3–5 instructors and 8–12 learners; observe lesson creation, independent review, quiz and recovery.
