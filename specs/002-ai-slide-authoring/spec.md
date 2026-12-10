# 002-ai-slide-authoring
Status: draft; P0. Requirements: R01 R02 R03 R04 R05 R08.
## Scope
Editable title/content/quiz templates; paste/topic/PPTX; AI draft and rewrite.
## Acceptance
All linked requirements in docs/PRD.md and corresponding QA scenarios must pass; preserve server-side isolation and UI design rules. Error/reconnect/empty states tested; no production data in evidence.
## Plan and tasks
Define slide schema; parser spike; editor; draft adapter; error and edit/preview tests T01,T14.
## Dependencies
Read constitution, architecture and DESIGN.md. Review data contracts and authorization before implementation. No tests executed yet.
