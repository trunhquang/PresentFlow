# PresentFlow — Focus Presentation
Status: proposed design system, 2026-12-10. Vietnamese-first responsive web and native Flutter mobile.
## Visual language
Minimalism & Swiss Style + functional Flat Design; calm personal workspace, presentation-first. Inspired by the third-party analyses of Gamma, Linear and Notion, not their branding or marketing page layouts. Use light neutral surfaces, one blue action color and a dark presentation stage. Avoid decorative gradients, glass, excessive cards and animation.
## Tokens
| Role | Value |
|---|---|
| Action | #2457D6 |
| Action hover | #1742B2 |
| Stage | #13223B |
| Canvas | #F5F7FA |
| Surface | #FFFFFF |
| Ink | #172033 |
| Muted ink | #536176 |
| Border | #D7DEE8 |
| Success | #16794B |
| Warning | #9A570B |
| Error | #B42318 |
Inter with Noto Sans/system fallback; validate Vietnamese diacritics and zoom. UI body 16px, labels 14px, caption 12px, headings 24/32px; slide typography independent. Spacing 4/8/12/16/24/32; radius 8/12; restrained elevation for overlays. Lucide SVG icons with text labels.
## Layouts
Dashboard: sidebar, deck list, create/import action, active rooms. Authoring: slide outline left, editable 16:9 canvas center, properties/AI drafts right. Presenter: current slide dominant, next preview/notes private, activity and question tabs, previous/next fixed toolbar. Projector: full slide only, optional QR and explicitly published result, no private toolbar. Participant Live: slide + connection/current slide label + hand/question/reaction buttons. Participant Review: personal slide or exercise dominant, live mini-stage with current slide and return action; mobile uses collapsible floating panel that never hides submit or navigation. Quiz: choices, save/submitting/accepted/closed state; no answers before release. Results: private counts/percentages, separate publish confirmation and clear chart labels.
## Interaction and QA
Every actionable control has keyboard focus, accessible name, loading/error/disabled state. Aim WCAG 2.2 AA; measure normal text 4.5:1 and relevant nontext contrast; project target 44px touch controls. Test 375/768/1024/1440px, 200% zoom, long Vietnamese labels, keyboard and screen reader; honor reduced motion. Status uses text and icon, never color alone. Never expose locked slide thumbnail or title if sensitive. Show reconnect status and preserve local draft; don't imply a submission succeeded before server acknowledgment. Confirm quiz close/publish/end session; do not interrupt review on live changes. No fake success for AI.
## Provenance
UI UX Pro Max datasets: https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/tree/main/src/ui-ux-pro-max/data (reasoning rows Educational App, Productivity Tool, Remote Work/Collaboration; styles Minimalism & Swiss, Flat, Accessible; typography Minimal Swiss; UX guidelines). Read via connector, not CLI execution. Third-party references: https://github.com/voltagent/awesome-design-md/tree/main/design-md (gamma, linear.app, notion). Original PresentFlow tokens and layout decisions; no third-party assets/fonts copied. Validate with presenter/participant tests before final adoption.

## Flutter design adaptation
Material 3 native controls, same palette and semantic states; stack presenter panels and participant workspace on phone. Preserve 44+ logical-pixel action targets, SafeArea, text scaling and keyboard/screen-reader support. Drawer is a design review route catalog, not production role authorization. Separate read-only projector preview. See `docs/UI-UX-SCREEN-MAP.md` and `prototype/README.md`.

## Product terminology (2026-12-11)
Focus Presentation retains the approved Focus Classroom palette, typography and layout; no visual redesign or requirement deletion. Production-facing labels: Presenter (Người trình bày), Participant (Người tham gia), Presentation (Bài trình chiếu), Room (Phòng), Session (Phiên trình chiếu). Generic role labels and examples apply equally to conferences, work meetings, workshops and education. Historical education prototype assets remain as the original reviewed example; do not copy their role-specific copy into new production surfaces. See docs/PRODUCT-VISION.md.
