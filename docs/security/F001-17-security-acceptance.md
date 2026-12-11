# F001-17 — Cross-surface security acceptance

Status: implementation submitted; pending matching CI and evidence. Baseline PR #17 merged ad2da73. Requirements R09, R10, R14, R15, R22, R25; US1/US2/US4/US5/US6; API portions of T03/T04/T10/T12. This is an authorized synthetic test of our application only, not an external penetration test.

## Test matrix

| ID | Security scenario | Expected outcome |
|---|---|---|
| SEC-01 | Missing/malformed/unknown credential, wrong JWT audience/type, unentitled signed identity | Generic 401/403/404; no data or state changes |
| SEC-02 | Cross-room and same-room different session, guessed and actual foreign/pinned revision IDs | Generic 404; unchanged DB ledgers |
| SEC-03 | Host/participant/projector role boundaries | Exact DTOs, guest control denied, host preview does not release |
| SEC-04 | Jump from 1 to 7, skipped slide 3, late join and backtracking in Education and Workshop | Only explicitly released data; locked IDs, thumbnails, notes denied; projector current only |
| SEC-05 | Actual private file bytes, range and HEAD, guessed/raw storage keys, unsupported whole-file MIME | Hardened headers; no unauthorized storage read; unsupported content denied |
| SEC-06 | Same display name but different membership; forged note owner | Isolated notes; no private body in other DTOs or shared events |
| SEC-07 | Real WebSocket handshake, spoofed role/room, unknown identity and cross-scope | Generic UNAUTHORIZED or correct server-derived role and single session room |
| SEC-08 | Multiple real subscribers, note save and independent room/session event barriers | Exact metadata-only frames, no cross-session/room or note broadcast |
| SEC-09 | Client emits unauthorized application events | Disconnect, no mutation or cross-room event |
| SEC-10 | Credential/membership revocation, expiry, loss of entitlement after commit before dispatch | Denied HTTP and reconnect; removed sockets receive no new hints |
| SEC-11 | End, then new resource/write/join/reconnect | Metadata-only snapshot; exact host receipt replay allowed; independent room remains live |
| SEC-12 | Default-off resource/notes routes and guessed raw deck endpoints | 404; no private bytes |

## Method and evidence

Real Fastify listens on localhost with real PostgreSQL 17; a new random schema isolates data. The real FileAssetStore reads temporary owner-only files; instrumentation counts reads and asserts each scoped negative request leaves the counter unchanged. Synthetic signed local OIDC JWTs and scoped guest credentials only; projector issuance is a trusted fixture (Feature 004 pairing not implemented). The real dispatcher drains on demand, and actual Socket.IO WebSocket clients receive exact allowlisted frames. Ordered legitimate events in other rooms act as barriers; no fake event delivery. The disposable schema and files are removed at teardown. Production auth and migrations are unchanged.

Run npm test (existing tests first, security-acceptance.js second) or npm run test:security with TEST_DATABASE_URL set to a disposable PostgreSQL instance. Sequential execution prevents conflict with the DB-wide dispatcher advisory lock held by F001-08 tests. CI requires 12 named case PASS results, nonzero exercised denial counts, zero unauthorized storage reads and matching checkout SHA. Artifact f001-17-security-acceptance contains security-acceptance.json with per-case counters, scope, PostgreSQL version and checkout, no fixture tokens or private content.

Require exact-head Foundation and Android regression CI, security manifest and review before checking task complete. These tests are bounded regression coverage: do not infer comprehensive vulnerability absence, external identity provider/TLS/reverse proxy/cloud storage security, production load or multi-instance security. Full T03/T06/T10/T12 and cross-platform multi-client proof remain F001-18/19. Original quiz/AI/projector acceptance stays in later features.
