# 005-quiz-lifecycle
Status: draft; P0. Requirements: R16 R17 R18 R19 R20.
## Scope
Moderated Q&A, reactions, hand, independent quiz open/close/publish, private aggregate.
## Acceptance
All linked requirements in docs/PRD.md and corresponding QA scenarios must pass; preserve server-side isolation and UI design rules. Error/reconnect/empty states tested; no production data in evidence.
## Plan and tasks
Transactional quiz run and submission; feedback events; chart release; moderation; T07,T08.
## Dependencies
Read constitution, architecture and DESIGN.md. Review data contracts and authorization before implementation. No tests executed yet.
