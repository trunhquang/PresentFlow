# F001-18 — Two-room cross-platform concurrent acceptance

Status: implementation submitted, not yet executed/accepted. PR #18 merged ea41972 after 10/10 CI and security acceptance. Requirements US1/US2/US4/US5/US6 and T03/T06/T10-slide/T12 portions. Feature 001 scope only.

## Test topology
Each existing Android Phone and Tablet job starts one real PostgreSQL/Fastify/Socket.IO backend and a production Next.js build + Chromium. Retain all F001-15 checks and screenshots. After the legacy native E2E, a new Workshop session is opened via actual Flutter presenter UI, and a new Education session via actual Web presenter UI. Four isolated Web participant contexts (three initially, one late join) and one native client exercise the shared backend. The native client changes from Workshop presenter to Education participant; Workshop stays live. A CI-only loopback barrier coordinates action order and never substitutes for UI/DB assertions. All synthetic tokens remain in the private fixture handoff. No production implementation changes.

## Acceptance cases
| ID | Scenario |
|---|---|
| MC-01 | Two distinct live room IDs confirmed in PostgreSQL; separate browser contexts join both |
| MC-02 | Native Workshop presenter jumps 1→7; both Workshop browser clients receive actual metadata hints, Education stays at 1 |
| MC-03 | Web Education presenter advances 1→2; Android and browser observe; independent review remains at slide 1 |
| MC-04 | Notes baseline persisted on Android; browser member cannot read it; wrong-session snapshots denied |
| MC-05 | Real Android TCP connections cut via local proxy; Web Workshop reviewer context offline; preserve native offline note draft and stale view |
| MC-06 | While disconnected, Education advances to sequence 4, Workshop to 3; online witnesses get real Socket.IO hints, skipped slide 3 locked |
| MC-07 | Restore both transports; actual Web reconnect and new Android TCP connections, both catch up; Android draft saves exactly version 2; Go Live works |
| MC-08 | Late Web join sees release set 1,2,7; no private notes or unreleased slide bytes |
| MC-09 | End Education through Web UI; native and browser terminal states; Workshop still live and advances; end Workshop; final committed state and sequence verified |

The Android API/socket port is forwarded by ADB to a CI-only TCP proxy, which forwards unmodified bytes to the shared backend. Offline mode destroys established TCP connections and refuses new ones for Android only; Chromium's offline context is separate. This is a bounded real transport fault, not a physical device or Wi-Fi test. No application API or production authorization is modified. The Workshop follow-up moves after its native host switches roles are genuine authorized API commands; they are not claimed as UI gestures.

## Evidence gates
Existing 22 Android acceptance PNGs + 4 resource diagnostics and two acceptance manifests stay mandatory. Each profile adds six actual native screenshots, six actual Chromium screenshots, nine MC groups, actual socket and transport markers, multi-web-result.json and multi-client-acceptance.json with exact checkout SHA, profile, cases and file hashes. Matrix checks both profiles, all 24 new PNGs (including CRC), two new manifests, and original device evidence. Visual review still required; no iOS/physical device, production load, external IdP, full quiz/AI or full MVP claim. If CI fails, keep PR draft. F001-19 final traceability remains separate.
