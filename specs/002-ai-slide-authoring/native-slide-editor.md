# F002-05 — Native Flutter Slide Editor (R01/R08; partial T01/T14)

Status: implementation submitted, pending exact-head CI and visual review. F002-01 approved native wireflow; F002-04 accepted PR24, merge 774809cb53e88d5900c6baa4d9cb1f3b295b336a. No AI/PPTX calls, fake provider, new dependency, or migration. General-purpose presenter use cases include Product Workshop and TicketBox Education.

## Native architecture and design
- Presenter workspace exposes Soạn slide only with compile-time PF_NATIVE_AUTHORING_ENABLED=true (default false). Existing trusted configured origin/TLS and memory-only Identity; backend ENABLE_AUTHORING_API=true required. Standalone APK without flag remains existing F001 app. No public release.
- Strict private DTOs and the same seven owner-only endpoints as Web. Recheck auth at backend; client teacher-kind restriction is not authority. No guest authoring, raw asset paths, or browser wrapper. API cap 12 MiB PUT, response bounded by existing 8 MiB transport; validate exact DTOs, room, UUID, version, ordering, templates, Unicode and acknowledgement. Existing live DTOs unchanged.
- Compact widths <768 logical px: Outline, Chỉnh sửa, Xem trước separate modes. Tablet >=768 two scrollable panes; hide preview when IME visible without replacing focused field subtree. 16:9 text template preview; sticky status/save footer above resized keyboard; explicit approval separate, no automatic live start. Field labels, focus navigation, native Material controls. Add/reorder/remove; notes private. No rich slide layout or structured quiz.
- 1–60 saved slides, titles <=200 Unicode scalars, body/notes <=8000, paste <=40000, --- delimiter line; never silently truncate. Text-only managed revisions, legacy/asset restrictions unchanged. Catalog paged 50 at a time; existing revision picker refreshed on exit.
- Autosave 900ms valid/dirty in foreground; single save, immutable sent snapshot + client keys, server UUID assignment by exact sent order, edits made in flight retained. Backend CAS authoritative. On failure/conflict pause; explicit GET before manual retry or compare/rebase; approved remote cannot be overwritten. Lost create/clone/delete response requires catalog reload before retry. No local disk persistence; confirm discard on back. On background pause timer, on resume revalidate credential. In-memory dirty text may be lost at process death. Denied/expired hides private editor and clears fields.
- Native IME proof is separate from actual API E2E. Isolated fixture uses production DraftEditor and real Android IME open/close/reopen with adb OS key events, no TestTextInput or controller assignment; not physical keyboard touch, not real backend. Existing two entry IME proofs remain mandatory. Full real-backend E2E uses exclusive deterministic controlled input, not a fake IME claim. Tests include viewport/2x scaling, landscape widget layout and lost-ack reconciliation fixture; real TalkBack/VoiceOver, physical and iOS remain pending.

## Acceptance gates
| ID | Required proof per actual Android emulator profile |
|---|---|
| FE-01 | Real catalog/create empty, approval blocked |
| FE-02 | Manual title/body/private speaker notes + actual saved version |
| FE-03 | Paste, template switch, reorder, retained UUID, 16:9 preview with no notes |
| FE-04 | Competing actual backend request, stale save, compare, explicit local rebase and save |
| FE-05 | Actual native TCP proxy loss; local text retained, host API stays available, version unchanged until reconnect/manual retry |
| FE-06 | Explicit approval, read-only revision, independent clone UUIDs, old live session pinned |
| FE-07 | Versioned deletion + TicketBox education authoring |
| FE-08 | Actual foreign access denied, exit/logout clears UI |
 
Run existing legacy + cross-client cases unchanged first; coordinator keeps same TCP proxy alive for authoring until authoring-finished, separate bounded barriers and offline window; no watchdog proxy re-enable or whole-test retry. Exactly eight FE markers, ten new native PNGs/profile, actual driver exit 0, exact checkout and SHA-256 evidence. Matrix retains 50 old device PNGs and nine manifests, adds 20 authoring PNGs + two manifests (70 PNGs / 11 device manifests), and separately verifies eight isolated IME PNGs + two input manifests (including four new editor IME PNGs), original API and Web acceptance still required (13 Web authoring PNGs + manifest). All artifacts must be real; no mock screenshot substitute. No CI result claimed until new exact-head execution. RK-06 remains mitigated/monitoring, residual transport and VM service risk open. 
