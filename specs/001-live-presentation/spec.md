# 001-live-presentation
Status: draft; P0. Requirements: R09 R10 R14 R15 R25.
## Scope
Multi-room, server release set, live cursor vs local review, private notes/files and mini-stage.
## Acceptance
All linked requirements in docs/PRD.md and corresponding QA scenarios must pass; preserve server-side isolation and UI design rules. Error/reconnect/empty states tested; no production data in evidence.
## Plan and tasks
Build membership and session; transactional commands; scoped assets; follow/review/reconnect; adversarial tests T03,T06,T10,T12.
## Dependencies
Read constitution, architecture and DESIGN.md. Review data contracts and authorization before implementation. No tests executed yet.
