# Shared HTTP and realtime contract draft (feature 001)

Version: v0 proposal, not yet executable schema. All identifiers opaque UUIDs unless join code. HTTPS bearer/session credential from validated auth; never include privileged credential in join QR. JSON response schemas explicit allowlists; error body { code, message } with no secret or unrelated metadata. Validate all route parameters and bodies. 401 unauthenticated, 403 insufficient role, 404 unknown/out-of-scope resource (avoid existence leaks), 409 stale sequence/idempotency conflict/ended, 422 invalid payload, 429 rate limit.

| Method and path | Role | Request / response |
|---|---|---|
| POST /v1/rooms | teacher | {name} -> {roomId,name} |
| POST /v1/rooms/{roomId}/sessions | room host | {deckRevisionId} -> host session snapshot and participant join code |
| POST /v1/join | guest/authenticated | {code,displayName} -> session-scoped participant credential, sessionId, authorized snapshot |
| GET /v1/sessions/{id}/snapshot | scoped member/projector | role-filtered snapshot |
| POST /v1/sessions/{id}/commands | host | {commandId,expectedSequence,action:next/previous/jump,slideId?} -> {commandId,sequence,currentSlideId} |
| POST /v1/sessions/{id}/end | host | {commandId,expectedSequence} -> ended snapshot |
| GET /v1/sessions/{id}/slides/{slideId} | host or authorized release | structured slide DTO; host-only notes separately |
| GET /v1/sessions/{id}/assets/{assetId} | authorized slide access | streamed resource or short-lived scoped URL |
| GET /v1/sessions/{id}/slides/{slideId}/note | participant | own note only; {body,version} |
| PUT /v1/sessions/{id}/slides/{slideId}/note | participant | {body,expectedVersion} -> {body,version} or conflict |

Snapshot common fields: sessionId, state, sequence, currentSlideId, releasedSlides[{slideId,ordinal}], currentSlide{slideId,title,body,authorizedAssetIds}. Student list may include number-only locked placeholders if UX approved, never future title/thumbnail/answer. No raw deck files or speaker notes in participant/projector snapshot. Host adds private outline/next slide/notes using dedicated allowlisted DTO. Projector receives current slide and public state only; pairing workflow in 004. Each role has separate contract fixture and tests.

Socket handshake: validated credential, scoped session subscription (server derives access; never accepts claimed role). Event session.changed {sessionId,sequence,kind} has no unreleased content; clients refetch authorized snapshot and apply only newer sequence. Duplicate/old ignored; gap or reconnect forces snapshot. Ended event disables commands. Host command remains HTTP authoritative; viewer review/navigation is client-local. Outbox records session sequence after transaction; re-emission safe.

Client state: FollowLive or Review(slideId); pinned mini-stage always uses current snapshot. Local note draft separate from acknowledged version. No optimistic host release; update from committed response/snapshot. UI must handle loading, empty, reconnect, locked and denied states. Flutter and Web use same test fixtures and route semantics.

Open issues: finalize auth provider and token lifecycle, API version/schema generator, asset TTL and offline retention, session-end access policy, dependency spike. Resolve during clarify/plan; do not implement guessed security defaults silently.
