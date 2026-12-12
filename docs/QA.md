# Acceptance matrix and demo (full MVP acceptance not yet executed)
| Test | Requirements | Expected |
|---|---|---|
| T01 | R01-R05,R08 | Paste, generate six slides from topic/audience/count, import PPTX text, edit and rewrite; preview title/content/quiz |
| T02 | R06,R07,R23 | Real provider returns selected-slide quiz with answer/explanation/source; edit and approve; unapproved draft cannot go live |
| T03 | R09,R10,R14 | Two rooms; presenter next/previous/jump; followers update without reload; skipped slide not released |
| T04 | R11,R12,R22 | Projector and participant payload/DOM/network lack private notes/next preview; direct host commands rejected |
| T05 | R13 | Scan QR on two phones; late join sees current slide |
| T06 | R15 | One phone reviewing/working; presenter advances and other phone follows; mini-live advances, local draft remains, return live works |
| T07 | R16,R17 | Both phones submit question, reaction, hand raise; questions private until moderated; no cross-room leakage |
| T08 | R18-R20 | Open quiz, receive two distinct answers, duplicate retry stable, close rejects late new submission, results hidden until publish |
| T09 | R21 | Presenter reviews aggregate, explains, opens similar retest as new run |
| T10 | R25 | Direct asset URL, guessed IDs, WebSocket join/command, thumbnails, answer DTO, full deck download: denied; published content only |
| T11 | R24 | Laptop/projector/two real phones, real AI; record screenshots/video + request assertions |
| T12 | R14,R15 | Disconnect/reconnect, stale/out-of-order events, restore authorized snapshot and unsent local draft |
| T13 | all | 375/768/1024/1440px, 200% zoom, keyboard/screen reader, Vietnamese text, reduced motion |
| T14 | R04,R23,R25 | Malformed/oversized upload, unsafe HTML/AI content, provider outage; clear error, no unsafe publish |
Demo scenario: TicketBox seat contention lesson, six draft slides, correct explanation of reservation confirmation, slide 4 live/slide 2 review/slide 5 locked, approved quiz, close then publish, discuss and retest. Synthetic answers labeled demo data; no fabricated pass status.

Scope amendment: preserve TicketBox education demonstration as original mandatory case. In addition, exercise a non-education workshop/meeting presentation with the same role capabilities, slide release, review, private notes, and isolation. F001-15 verifies native Android emulator and APK; F001-18 must still prove cross-platform multi-client behavior, and T11 still requires two physical phones, projector and real AI. Do not equate emulator or widget tests with physical-device or full MVP acceptance.

## Feature 001 actual acceptance record (2026-12-12)
Baseline PR #19: Foundation [48926525084](https://github.com/trunhquang/PresentFlow/actions/runs/48926525084) 4/4 and Android [48926525093 attempt 3](https://github.com/trunhquang/PresentFlow/actions/runs/48926525093/attempts/3) 6/6, tested checkout 5b08bdb33f92cc9de7a09131b60703b45739dc7b, merged 56119574f15b32aa0398067c6447f0af79c780cd. See [final acceptance](implementation/F001-19-final-acceptance.md) and [all QA rows with evidence](implementation/traceability.md#qa-traceability-full-qa-ids-not-just-feature-001-subsets).

- T03 and T12: PASS_CI in bounded real PostgreSQL/Fastify/Socket.IO, Chromium and Android emulator environment.
- T06-notes/materials and T10-slide: scoped PASS_CI, full T06/T10 PARTIAL (exercise/two physical phones and answer/quiz phase respectively).
- T04/T05/T13/T14: PARTIAL, explicitly missing projector/QR/full accessibility/import/AI gates.
- T01/T02/T07/T08/T09/T11: NOT_RUN for full scenarios. Retain original TicketBox and non-education full demonstration obligation.

103 API tests, 9 transaction groups, 12 security groups, 9 multi-client groups per device profile. Evidence: 50 required PNGs, 5 device manifests; no full MVP claim. First Phone IME and later Tablet Driver/ADB failures preserved in acceptance report; same-checkout reruns succeeded. Never substitute logs for missing device evidence.
