# F001-05 — Room & Session Management

Status: implemented on review branch; CI pending. Prerequisites PR #4 and PR #5 merged after their locked-install CI runs 48504766903 and 48505182561.

## Enabled surface (explicit opt-in)
Set ENABLE_ROOM_SESSION_API=true only after configuring OIDC/JWKS, join HMAC secret, migrated PostgreSQL and a reviewed dev/deployment environment. Default false. POST /v1/rooms, POST /v1/rooms/:roomId/sessions, POST /v1/join, GET /v1/sessions/:id/snapshot, POST /v1/sessions/:id/end. No deck authoring, arbitrary slide/asset/note retrieval, navigation or quiz API yet.

## Security and transactional rules
- Strict JSON validation rejects extra properties/role/owner spoofing. Teacher identity and entitlement from existing AuthService, owner from server principal.
- Start requires owned room + approved immutable revision. One transaction creates session, host membership, initial release and outbox; first slide by ordinal, sequence 0. Multiple sessions per room allowed. Join code 12 random characters, HMAC stored only, 4h expiry; returned once at start. Creation is not idempotent; clients must avoid automatic ambiguous retry until explicit create-request receipts are designed.
- Join counts every attempt before body validation, including invalid code, using trusted network source. Code and session state/expiry checked under row lock. Membership + scoped 4h opaque token + snapshot are atomic. No caller-supplied role. Global/source rate limits and 24h bucket pruning; tune and configure trusted reverse proxy/edge protection before public deployment.
- Snapshot reuses AuthService and holds session/membership/credential/teacher/room locks in same transaction as data read. Participant receives only current content plus released IDs/ordinals; projector only current content; host current content/released list (private outline/notes in F001-07). No unreleased metadata, raw deck, answer, notes or object keys. Ended snapshot exactly sessionId/state/sequence. Per-slide asset IDs for current slide are metadata only; retrieval remains closed.
- End locks session and scope, compares expectedSequence, writes state/sequence, immutable command receipt and outbox atomically. Exact retry returns prior ended snapshot; different payload or actor is rejected; all new commands after end fail. Join and end serialize on the same row. Actual outbox delivery is F001-08; no room broadcasts yet.
- Response DTOs are explicitly projected, schema serialized and no-store. Errors generic; no request secrets in logs. Tokens are bearer secrets; HTTPS, secure client storage, actual IdP login, edge rate limits and operational secret rotation still deployment gates.

## Evidence
sessions.test.ts uses real PostgreSQL + RSA signed JWT/local JWKS, HTTP injection, two rooms and multiple sessions; checks owner/role restrictions, immutable revision, code hashing, guest issuance, late join (seeded committed release, not navigation implementation), projector current-only, ended DTO and exact command retry, concurrent join/end, limiter and closed resource routes. Retains immutable synthetic fixture revisions only in disposable test DB. CI must pass before acceptance; no real-device or external IdP claims.
