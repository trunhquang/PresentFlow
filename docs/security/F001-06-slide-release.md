# F001-06 — Atomic slide release transaction

Status: implementation on review branch, CI evidence required. Prerequisite: PR #6 merged a73dd07 with CI 48506204321.

## Command API
POST /v1/sessions/:id/commands, authenticated host only, enabled by existing ENABLE_ROOM_SESSION_API. Body is discriminated by action. Next/previous: commandId, expectedSequence, action. Jump: additionally slideId. Strict body rejects extras. Receipt: commandId, sequence, currentSlideId. No content in receipt. UUID inputs canonicalized to lowercase; normalized payload hash includes action, expectedSequence and jump target. IDs scoped by session, actor and operation. Do not reuse commandId for new intent. Older historical receipt is not current state; clients must use sequence ordering and refetch snapshot.

## Transaction and invariants
Reuse AuthService.requireSession(receipt, db, write) to check membership, owner and teacher entitlement while locking session. Look up receipt before sequence/state validation. Only exact same actor/action/payload returns receipt; changed payload/operation is 409. New transitions require live state and matching sequence. Resolve adjacent slide by immutable ordinal order, not numeric +/-1; jump target must be in pinned revision. Insert exactly selected release, update cursor and sequence, insert receipt and outbox in one transaction. No range release, no deletion when backtracking. A failure of any step rolls back all writes. End and join use same session row lock. Snapshot reads authorized committed state.

At first/last boundary or jump to current: reject 409 with SLIDE_BOUNDARY or SLIDE_ALREADY_CURRENT, no sequence increment and no receipt. Unknown/out-of-revision target: generic 404. Reject stale sequence and new commands after end. Exact retry after end is metadata-only immutable receipt and never causes a write. No broadcast directly; F001-08 delivers outbox after commit.

## Tests
Use real PostgreSQL, real signed JWT/local JWKS, Fastify HTTP injection. Two rooms plus another session of same room and deck. Test unauthorized users, other room and other revision target, strict payload, revoked teacher, jump 3→7 with skipped 4–6 locked, backtrack retaining releases, previous/next and ordinal gap, projector and late join snapshots, old receipt replay, duplicate and differing concurrent commands, boundary/no-op, atomic rollback on injected outbox collision and retry, end vs move and cross-operation receipt conflict. Existing F001-04/05 tests run as regression. No claims of deployed OIDC/device tests or true realtime delivery. Full F001-16/17/18 acceptance stays open; F001-07 implements per-resource access, F001-08 delivery, client follow/review later.
