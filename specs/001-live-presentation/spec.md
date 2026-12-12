# Feature 001 — Secure multi-room live presentation

Status: implemented and CI-accepted for Feature 001 scoped live presentation baseline (2026-12-12); F001-19 final traceability PR #20 merged fb784d1; all 19 tasks closed in CI scope. Scope R09, R10, R14, R15, R25 (slide/asset part); quiz-answer gating is separately implemented in 005. Dependency: prototype quality gate PR #2 passed and merged (run 48497823683). Source: PRD, architecture, Focus Presentation design (formerly Focus Classroom), S03/S07–S13/S18, T03/T06/T10/T12. This is a manually authored Spec Kit-style artifact, not a claim that Spec Kit CLI was executed.

## User stories and acceptance

### US1 — Host creates an isolated room and starts a session (P0)
Given an authenticated authorized presenter with an approved deck revision, when they create a room/start session, the server pins that revision; initial slide is explicitly released and the session is assigned an unguessable ID and bounded join code. Multiple rooms are isolated. A participant using another room's session/asset identifiers receives no content. Join code confers participant access only, never host/projector controls.

### US2 — Host controls progressive release (P0)
Given the current slide is 3, a host jump to 7 commits both current=7 and release of 7; 4–6 remain unreleased. Moving back to 2 does not retract previous releases. Next/previous follow deck order. Duplicate command ID with the same payload returns the previous result without increasing sequence; same ID with changed payload is rejected. Concurrent commands with stale expected sequence cannot overwrite each other.

### US3 — Participant follows, reviews and returns to live (P0)
A late joiner sees authorized current slide and released list. Follow mode applies live updates; review mode maintains a local slide cursor while the pinned mini-stage updates. A user can move only among released slide IDs in deck order; locked entries contain no content or thumbnail. Returning to live restores current slide. Participant review does not emit a host command. Web/Flutter use identical rules, distinct local UI state.

### US4 — Participant uses notes and released materials (P0)
A participant can write private notes linked to a released slide and access only released material assets. Notes are scoped to membership and session; another participant cannot fetch them. Save and retry show acknowledged versus unsaved state; loss of connection does not discard draft. A pinned/collapsible live preview remains accessible without covering primary controls, including mobile keyboard use.

### US5 — Reconnect without stale state (P0)
On reconnect obtain current authorized snapshot, ignore duplicate/older events, fetch snapshot on sequence gap. Keep valid local review cursor and unsaved notes; never infer release from arrival order. Ended sessions reject mutation and clearly display ended state; after ending, existing scoped credentials may fetch an ended metadata-only snapshot but no new slide/asset content, join, notes or commands. Previously received content cannot be revoked; after-session access is deferred.

### US6 — Server protects unpublished content (P0)
All API/asset/socket paths check identity, membership, session, role and release policy. A participant cannot retrieve unreleased slides/thumbnails, private speaker notes, another participant's notes, full deck, other-room content or host control. UI hiding is not a security boundary. Host-only preview stays on host DTO and channel. Projector base role is session-scoped read-only; dedicated projector pairing/UI delivered in feature 004.

## Invariants
- Session references an immutable deck revision; release is a set of slide IDs, not a max index.
- Current slide belongs to the revision and is released; only explicit presentation releases a slide.
- All successful live transitions increment one session sequence and persist release plus current atomically.
- No participant/projector DTO embeds unreleased slide metadata, private speaker notes or answer keys.
- Room membership does not authorize access to another session/room.
- Offline clients cannot mutate live state; already received slide content cannot be retroactively erased.

## Non-goals
Actual AI/PPTX ingestion, quiz lifecycle, public results, general Q&A, casting, full PDF delivery, collaboration CRDT, production billing. For feature 001 integration tests use a synthetic seeded approved deck; never expose it by a participant full-deck route. Feature 004 completes independent projector, QR and presenter-specific layout; feature 005 completes quiz answers. No claim of full R25 or R24 pass until those features are integrated.

## Acceptance evidence
T03, T06, T10 and T12: DB-backed API authorization/concurrency tests; socket auth and reconnect tests; web+Flutter client review tests; end-to-end two rooms and multiple devices. No production feature complete based on prototype localStorage or in-memory Flutter.

## Clarified defaults
- A host is a provisioned presenter identity (legacy teacherEntitled wire/storage field) verified by an OIDC issuer and an explicit server-side entitlement; never inferred from a self-asserted role. The issuer/provider is deployment configuration, not hardwired to a vendor.
- Guest access uses high-entropy opaque credentials stored as hashes, bound to a membership and one session, with bounded lifetime and revocation. Join codes are random, time-bounded, rate-limited and confer participant access only.
- Projector is read-only and current-slide-only; prior released slides are a participant capability, not a projector capability. Projector pairing comes in 004.
- An exact retry of a previously accepted command may return its immutable receipt after end; it never mutates state. All new mutations after end are rejected.
- Lock placeholders, if displayed, contain ordinal only (no unreleased IDs, names, thumbnails or answer data).

## General-purpose scope amendment (2026-12-11)
US1–US6 and all existing security invariants apply to arbitrary presentation contexts. A presenter is an entitled authenticated user, not necessarily a professional teacher. Education remains required in T03/T06/T10/T12 and final-project acceptance. Add non-education integration coverage (e.g. product workshop) without changing authorization or weakening isolation. Organization-level tenancy is future work; a room is not an organization tenant. See docs/PRODUCT-VISION.md.

## Final scoped acceptance record
PR #19 merged 56119574f15b32aa0398067c6447f0af79c780cd. See [F001-19 final acceptance](../../docs/implementation/F001-19-final-acceptance.md) and [PRD traceability](../../docs/implementation/traceability.md). US1–US6 verified for stated Feature 001 scope in CI. Full T06/T10 and R15/R25 remain partial due to exercise/quiz-answer obligations. No full three-screen, AI, iOS, physical device, production or MVP claim.
