# F002-05 — Native Flutter Slide Editor (R01/R08; partial T01/T14)

Status: accepted and merged in native Android emulator/manual authoring scope via PR25. F002-01 approved native wireflow; F002-04 accepted PR24, merge 774809cb53e88d5900c6baa4d9cb1f3b295b336a. No AI/PPTX calls, fake provider, new dependency, or migration. General-purpose presenter use cases include Product Workshop and TicketBox Education.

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

## FIX-40–44 — 200% text scaling regression (PR25)

Historical head ab3daa62cbdb9edf4e1fcdec4098ff506c94588e, checkout 93236273d622fcb30e4f711f75a823a9655baa46. [Foundation 48958055876](https://github.com/trunhquang/PresentFlow/actions/runs/48958055876) 3/4 PASS; [mobile job 150580583751](https://github.com/trunhquang/PresentFlow/actions/runs/48958055876/job/150580583751) analyze clean, 21/22 tests passed, one failed at authoring_test.dart:53: A RenderFlex overflowed by 210 pixels on the right. Original log does not identify the widget/viewport. [Android 48958055883](https://github.com/trunhquang/PresentFlow/actions/runs/48958055883) 6/6 PASS; FE-01–08 both profiles, actual editor IME, 91 PNGs and 18 acceptance manifests verified on that checkout. Native functionality at default scale does not waive the accessibility blocker. Do not merge until new exact-head full gates pass.

| Fix | Implementation / proof required |
|---|---|
| FIX-40 | CI reproduces old test on an immutable archived pre-fix source tree (no production source substitution on current checkout). Three named viewport probes, full FlutterErrorDetails forwarded to test binding. Baseline log and JSON record actual widget, constraints, viewport and phase; expected historical failure is separate from current acceptance. Source review suspects the non-expanded dropdown internal Row, not yet empirically confirmed until diagnostic logs. |
| FIX-41 | Constrain DropdownButtonFormField selected label with isExpanded=true, variable item height, wrap labels. Bounded keyboard footer with flexible status and save, vertically scrollable at very short heights; scrollable confirmation dialogs. Keep 768px split, no text scale clamp, no fixed clipping, no altered CAS/auth/approval gates. |
| FIX-42 | Split original test into 390x844, 800x960, 844x390 probes with original autosave assertions; add six separately named 2x cases (375x812, 390x844, 800x960, 960x800, 844x390, 1024x768). Select quiz, manual save, keyboard inset simulation, focus, save hit test/geometry, saved content and reopen. Explicitly verify textScaler.scale(16)==32. |
| FIX-43 | Capture actual Flutter widget-rendered PNGs with CI font for all six profiles, closed and simulated IME. Full error details and diagnostic PNG on failure; never swallow exception or manufacture screenshot. Require actual 6 case markers, original 3 probe markers, 12 PNGs, dimensions, CRC, SHA-256 and exact checkout in authoring-scale-acceptance.json. Separate baseline diagnostic log/manifest. |
| FIX-44 | New Foundation + Android runs on fixed head; require all existing 91 PNGs/18 manifests plus 12 scale PNGs/one acceptance manifest (103/19), baseline reproduction as separate diagnostic. Verify artifact bytes and review actual new screenshots before accepting. |

The new large-text widget screenshots model keyboard insets and use fixture transport; they are not actual OS keyboard screenshots or real backend acceptance. The unchanged real Android IME gate continues to prove OS keyboard input and reopen at default scale, and FE cases use actual Fastify/PostgreSQL. Physical devices, actual OS 200% IME and screen-reader validation remain unverified. All fixes P0, pending exact-head CI and visual review; historical failure preserved. RK-06 unaffected by this layout defect.

## F002-05 closure
F002-05 accepted and merged via PR25 df31eba2010ea368905ac7ebd2a94a2c87a2dc18. [Acceptance comment](https://github.com/trunhquang/PresentFlow/pull/25#issuecomment-7650227661), exact head e027f2fe9d6d7bca62435cb06fb983b4b8e7d241 / checkout 847bd7a49b55a26bc93a077cea01cf3dd9dc7624; merged tree identical to tested tree 9a43a663f90f5670bc0328ae8a69f8b8025131fc. [Foundation 48963236530](https://github.com/trunhquang/PresentFlow/actions/runs/48963236530) 4/4, [Android 48963236398](https://github.com/trunhquang/PresentFlow/actions/runs/48963236398) 6/6. FIX-40 actual old source reproduction: material_ui 1.13.0 dropdown.dart:1725:18 Row, 390x844 overflow 210px, 800x960 120px, 844x390 94px. FIX-41–43 fixed constraints, 3/3 original probes, 6/6 2x viewport tests, 30/30 Flutter suite, clean analyze, 12 new widget renders. FIX-44 FE16, MC18, real default-scale OS IME, WE10, 116+13 API, AS8 AC12 TX9 SEC12, 103 required PNGs/19 acceptance manifests + separate baseline diagnostic checked from 11 ZIPs in review. Artifact IDs: scale 16611064764, phone 16612089882, tablet 16613100949, input phone 16611989331, input tablet 16612380865, matrix 16612896216, web 16612535100, draft 16611814112, schema 16612038388, TX 16611699676, SEC 16612048449. RK-06 20 HTTP probes, controlled mapping recovery both, polls153/147, zero spontaneous incidents/retries. Native text-only opt-in; no physical/iOS, actual 2x OS IME, screen reader or public deployment acceptance.

### FIX-40–44 and open UX P2
- [x] FIX-40 baseline reproduced and exact dropdown Row identified.
- [x] FIX-41 bounded dropdown, footer and dialog fix verified.
- [x] FIX-42 all three original probes and six 2x cases pass.
- [x] FIX-43 twelve real widget renders and baseline diagnostic verified.
- [x] FIX-44 full exact-head CI and evidence matrix pass.
- NATIVE-UX-01 (P2): at 375px/2x, Quiz placeholder and private notes labels partly clipped; improve wrapping/readability without reducing scale.
- NATIVE-UX-02 (P2): conflict compare requires long scrolling; evaluate navigation for larger decks.
- NATIVE-UX-03: actual 2x OS IME, TalkBack/VoiceOver, physical devices and iOS remain unverified. Widget insets are simulation, not OS accessibility certification.
