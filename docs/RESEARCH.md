# Discovery and technology benchmark
Date: 2026-12-10. Scope: classroom/workshop MVP, Vietnamese-first assumption, not a market-size study. Primary needs derive from user's project brief; no user interviews or competitor hands-on tests yet.
| Need | Alternative / reference | Product decision |
|---|---|---|
| Teacher pacing and independent learners | Nearpod live/student-paced lessons; Pear Deck teacher/student-paced modes | Separate host live cursor from student review cursor, retain mini-live |
| Gather responses and adapt | Mentimeter quiz/polls; Slido moderation/Q&A | Private aggregate, distinct open/close/publish and moderated questions |
| Author and review | Gamma design reference; PowerPoint presenter view | Editable simple templates, private notes/next preview and dedicated projector |
| Protect unreleased answers | Screen share/manual file withholding | Server-owned release set, per-slide resources, no preload of secrets |
| AI-assisted authoring | Brief requires real AI drafts with teacher review | P0 single provider with source-slide provenance |
## Evidence ledger and limits
Official product entry points for further verification: https://nearpod.com/ ; https://www.peardeck.com/ ; https://www.mentimeter.com/ ; https://www.slido.com/ . Benchmark descriptions from earlier discovery, not verified by hands-on tests in this commit; plan/gated capabilities and specific navigation edge cases unresolved. No claim of unique market gap or willingness to pay.
GitHub READMEs retrieved via connector: https://github.com/github/spec-kit (structured idea assessment and SDD); https://github.com/hakimel/reveal.js (HTML deck, notes, API); https://github.com/yjs/yjs (CRDT shared data). Candidate repos https://github.com/socketio/socket.io and https://github.com/mozilla/pdf.js ; verify versions/licenses/adapter behavior in spikes. https://github.com/reveal/multiplex is reference only, not secure release implementation.
UI references: https://github.com/nextlevelbuilder/ui-ux-pro-max-skill and https://github.com/voltagent/awesome-design-md ; see DESIGN.md for decisions. No CLI or production implementation executed.
## Validation
Observe 3–5 instructors preparing and delivering a lesson with two or more devices; test student review, return to live, quiz closure and private question. Interview what they currently do and where they lose time; record actual task completion/errors. Compare manual PowerPoint + QR quiz as baseline. Proceed with MVP if core tasks can be performed and teacher feedback changes an actual teaching decision; commercial demand remains unknown.
