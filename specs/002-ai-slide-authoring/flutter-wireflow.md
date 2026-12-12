# Flutter native authoring wireflow (design target, not Flutter code)

S04/S05. Phone 360–430 logical pixels; tablet adaptive split. Use Material 3, Focus Presentation palette, Vietnamese-first neutral Presenter copy. Header/label 14+, body 16, touch targets >=44 logical px; SafeArea, no fixed form clipping on keyboard; screen-reader labels, logical traversal, text scale 2x; real TalkBack/VoiceOver and device tests later.

## Phone route map

| Route | Header | Main content | Bottom action / navigation |
|---|---|---|---|
| A01 Source | Back / Tạo bài trình chiếu | Room summary + three source cards | Continue |
| A02 Manual/Paste | Back / Nội dung | multiline input; split preview, editable draft title | Tạo bản nháp |
| A03 Topic | Back / Tạo bằng AI | topic, audience, stepper 1–20; disclosure and estimated cost | Tạo đề xuất; cancel during progress |
| A04 PPTX | Back / Nhập PPTX | file picker, type/size policy, progress / error; extraction/warning summary | Hủy / Review |
| A05 Editor outline | draft title, version, Saved/Unsaved | accessible vertical slide list with ordinal/template; reorder arrows, add/remove | Edit selected / Preview |
| A06 Edit slide | Back / Slide n | title, body, template, private speaker notes; scroll with IME | Save; no auto-publish |
| A07 Preview | Back / Xem trước | 16:9 stage, previous/next, private notes separately | Sửa / AI assist |
| A08 AI compare | Back / Gợi ý AI | source version, current text and proposed text stacked; stale/error state | Bỏ qua / Áp dụng |
| A09 Import review | Back / Kiểm tra bản nhập | slide count, per-slide warnings and extracted text | Hủy / Xác nhận nhập |
| A10 Conflict | Back / Xung đột | local and server versions, no auto overwrite | Keep draft / Review server / Retry |
| A11 Approval | Back / Duyệt revision | slide count, warning acknowledgement, confirmation immutable and not yet live | Hủy / Duyệt bản đã lưu |
| A12 Approved | Revision badge | read-only outline and preview, original revision unchanged | Tạo bản nháp mới / separate start flow |

On phone, use route transitions instead of three simultaneous panels. At >= 768 logical px, outline + editor two-pane, preview/AI comparison as sheet or full screen. On wide tablet preview can be adjacent if constraints permit, never obscure primary action. Keyboard: scroll focused field into view, hide preview if needed, explicit save button accessible above keyboard; never auto apply when focus changes. Draft dirty/AI job cancellation has confirm on back; note data never shared with projector/participant. The mobile layout in responsive browser prototype illustrates this design, not a native device test.

## Validation required after implementation
Use native widget tests and Android phone/tablet emulator, then iOS/physical gates. Verify focus, IME opening/reopening, long Vietnamese text, text scaling 2x, landscape, navigation/back, error/loading/offline/version conflicts, cancellation, approval and immutable clone. Do not substitute screenshot of responsive Web for Flutter. Capture actual native screenshots with checkout manifest.
