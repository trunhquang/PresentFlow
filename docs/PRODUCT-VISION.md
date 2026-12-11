# PresentFlow — General-purpose interactive presentation
Decision recorded 2026-12-11, from the user's explicit scope correction. This document and PRD v3 supersede earlier classroom-only positioning; preserve all original final-project requirements and IDs.

## Vision
Make any live presentation a two-way experience, without sacrificing presenter control, participant independence, privacy, or room/session isolation. Use AI for drafting and activities, with human approval. Deliver web and native Flutter; projector is separate read-only view.

| Context | Presenter | Participant | Example |
|---|---|---|---|
| Education | Teacher | Student | TicketBox lesson and quiz (mandatory original acceptance) |
| Business | Team lead | Colleague | Strategy meeting, slide release, private notes |
| Conference | Speaker | Attendee | Session, questions, live poll |
| Training | Trainer | Learner | Knowledge check and retest |
| Product demo | Product owner / sales | Customer / partner | Demo, feedback and released materials |
| Workshop | Facilitator | Member | Personal review and group discussion |

## Vocabulary and compatibility
Presentation = deck/bài trình chiếu; Room = reusable isolated container/phòng; Session = live run/phiên trình chiếu; Presenter = người trình bày; Participant = người tham gia; Projector = read-only display. Presenter is a capability conferred by provisioning, not an occupation. Participant membership is session-scoped, not an academic status. Keep stable database/API fields (teacher_entitled, teacherEntitled, /v1/teacher/workspace, host, participant, projector) and client method names until a separate backwards-compatible migration. UI names do not grant permissions. No new anonymous host creation.

## Boundaries
Multiple rooms and users are implemented; enterprise organization tenancy, team administration, SSO integration, event registration, billing, event schedules, analytics dashboards and collaborative editing are NOT implied by broader vision and require separate product discovery/roadmap. Do not add them to Feature 001 without explicit prioritization. Keep projector/AI/quiz scope and original R01–R25 unchanged. No fake capability.

## Acceptance
Every new screen and feature must work without school-only assumptions. Run both education and non-education synthetic scenarios using the same API, permission model and application build. Original educational demo and its acceptance gates remain mandatory. Platform/device and full Feature 001 acceptance statuses must follow actual test evidence. Historical mockups/CI records may retain educational terminology to preserve provenance.
