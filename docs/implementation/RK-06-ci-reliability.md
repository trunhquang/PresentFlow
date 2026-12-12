# RK-06 — Android CI reliability (OPEN, recurring)

Updated 2026-12-12. Scope: emulator/driver infrastructure; root cause unconfirmed. P1 for CI reliability; P0 blocker whenever required evidence is missing. Owner: CI/Mobile QA.

| Occurrence | Verified outcome | Evidence |
|---|---|---|
| PR18 Tablet VM-service connection refused | Same-SHA rerun passed; original failure preserved | [48764963171](https://github.com/trunhquang/PresentFlow/actions/runs/48764963171) |
| PR19 attempt 1 Phone IME | FlutterView not served; first native IME timeout; E2E blocked | [48926525093 attempt 1](https://github.com/trunhquang/PresentFlow/actions/runs/48926525093/attempts/1) |
| PR19 attempt 2 Tablet teardown | Assertions passed; RequestData error 112, ADB offline, missing native evidence | [Tablet job](https://github.com/trunhquang/PresentFlow/actions/runs/48926525093/job/150484577748) |
| PR19 attempt 3 Tablet | Same head, full driver exit 0 and matrix PASS | [48926525093 attempt 3](https://github.com/trunhquang/PresentFlow/actions/runs/48926525093/attempts/3) |
| Main after PR19, SHA 56119574f15b32aa0398067c6447f0af79c780cd | At 05:02:51 UTC 2026-12-12 native PF_MULTI_NATIVE_PASS and All tests passed; Flutter Driver RequestData ext.flutter.driver (112) Service has disappeared; adb device offline; exit 1; matrix skipped | [48932887469 / Tablet job 150500758866](https://github.com/trunhquang/PresentFlow/actions/runs/48932887469/job/150500758866) |
| PR20 exact head 8c2a6cf / checkout 1b9445c | First attempt 10/10 PASS, matrix verifies 50 PNGs, 5 device manifests; does NOT close RK-06 | [48933286959](https://github.com/trunhquang/PresentFlow/actions/runs/48933286959), [closure comment](https://github.com/trunhquang/PresentFlow/pull/20#issuecomment-7645243077) |

## Actions (not implemented by F002-01)
- On recurrence collect timestamped bounded ADB get-state/devices/forward/reverse, application/emulator PID, sanitized VM-service port availability, window/input-method focus when relevant, host memory/process/OOM and logcat/emulator tail; no credential URLs/tokens in uploaded logs.
- Investigate teardown driver requestData and VM-service transport separately from functional assertions. If reproducible, improve screenshot transport/checkpoint delivery on actual screenshots with SHA+manifest; preserve driver exit 0, complete assertion set and matrix gates. Diagnose whether emulator/adbd resets, host process termination or VM isolate exit; do not infer a root cause from offline alone.
- No continue-on-error for acceptance, no synthetic screenshots, no use of All tests passed as replacement for missing bytes/manifest. Rerun targeted failed job on exact SHA; keep original failed attempt. Propose closure only after a documented cause or mitigated transport plus repeated clean evidence on both profiles; exact recurrence threshold to be agreed with QA.
- F002-01 is design-only and does not fix or rerun the prior main failure. Do not claim CI infrastructure stable or production accepted.
