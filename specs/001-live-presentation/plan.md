# Implementation plan — feature 001

## Technical decision
Proposed TypeScript/Fastify API modular monolith with PostgreSQL and Socket.IO, Next.js web and Flutter mobile clients. Fastify is a provisional recommendation (small, explicit route/schema integration); confirm dependency versions and Socket.IO server integration with a small spike before pinning. Keep one DB authoritative; Redis adapter only when multi-instance scaling is required. Use a private object-storage adapter for slide resources. No production credentials in git. Auth integration: standards-based OIDC/JWT verifier with configured issuer, audience and allowed algorithms; explicit local teacher entitlement; use random opaque session-scoped participant credentials (hash at rest), with expiry/revocation. Issuer deployment selection remains a configuration decision. No public endpoint to grant teacher role. Do not implement insecure demo tokens in production.

## Proposed repository layout
apps/api: auth, rooms, sessions, decks-read, release-policy, notes, realtime, migrations, tests.
apps/web: Next.js client with role-specific routes and responsive Focus Classroom components.
apps/mobile: Flutter app, typed API client, session/review repositories, native widgets.
contracts: OpenAPI schema and realtime JSON schemas with fixtures.
prototype: immutable review reference; no shared prototype data or localStorage authority in production.

## Persistence model
users(id); rooms(id,owner_user_id); memberships(id,room_id,session_id,role,principal_id); guest_credentials(id,membership_id,token_hash,expires_at,revoked_at); decks; deck_revisions(id,deck_id,approved_at); slides(id,revision_id,ordinal,title,body,speaker_notes); assets(id,slide_id,object_key,kind); sessions(id,room_id,deck_revision_id,current_slide_id,sequence,state); releases(session_id,slide_id) unique; command_receipts(session_id,command_id,actor_id,payload_hash,response_seq) unique; notes(session_id,membership_id,slide_id,body,version) unique; outbox(session_id,sequence,event_type) unique. Foreign keys enforce pinned revision consistency (composite revision/slide FKs or explicit validated transaction). Scope note reads/writes by session and membership, not arbitrary user-supplied owner ID.

## Command transaction
1. Validate principal/session/host role and command schema.
2. Lock session row. Check persisted receipt first (same actor/payload returns receipt, mismatch conflict), then reject new commands if ended.
3. Compare expectedSequence; reject stale. Resolve next/previous/jump against pinned deck; validate target.
4. Insert release ON CONFLICT DO NOTHING; update current and increment sequence for accepted transition; persist receipt and outbox in same transaction.
5. Commit before broadcast. Publish minimal role-scoped invalidation event; consumers fetch authorized snapshot/content. Ensure missed broadcasts recover via snapshot on reconnect; do not rely on Redis or socket delivery guarantees.

## Security
HTTP and socket use same authorization service. Derive principal server-side; do not trust body role/room. Reject unauthorized IDs without leaking content. Short-lived private asset URL only after release and membership validation; do not include object keys in participant DTO. Prefer authenticated streaming for sensitive materials; signed URLs have limited TTL and cannot revoke downloaded content. Rate-limit join and invalid requests; use strict body schemas, sanitized structured content, secure token storage, CORS allowlist and transport TLS in deployed environment. Validate socket join and periodic authorization/reconnect; do not publish host previews to general room channel.

## Delivery sequence
A. Foundation & dependency spike, migration and seeded approved deck.
B. Room/session/membership and policy APIs with adversarial tests.
C. Atomic release commands, receipts, outbox and scoped events.
D. Web host/follow/review/mini-live/notes, authorized assets.
E. Flutter follow/review/mini-live/notes and typed API integration; teacher mobile navigation per design.
F. Multi-client reconnect/isolation/permission tests and evidence. Run local DB/CI; record actual pass/fail. Feature 004/005 remain follow-on.

## Clarifications for first implementation
PostgreSQL is the concurrency authority; use scoped composite FKs for session/revision/slide and membership/session. Join code stored as keyed digest or hash with server secret, expiry and attempt rate limit; never log credentials. Ended snapshots are metadata only. Provider configuration, asset streaming integration and real device validation remain explicit implementation gates; no demo authentication in deployed API.
