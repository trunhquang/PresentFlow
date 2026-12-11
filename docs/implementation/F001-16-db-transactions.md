# F001-16 — Real PostgreSQL transaction acceptance

Status: implementation submitted for CI; no F001-16 PASS claim until exact-head results.
Baseline: F001-15 PR #16 merged at 07d5237 with both Foundation and Android CI green.

## Scope and traceability
R09/R10/R14/R25; US1/US2/US5, DB portions of T03/T12. F001-06 already has API behavior, basic concurrent calls and outbox rollback tests. This task independently tests persisted transaction outcomes and real PostgreSQL lock contention. F001-17 resource/security negative matrix, F001-18 multi-client/socket/reconnect/device tests and F001-19 final acceptance remain separate. No new migration, production API, role grant or UI behavior is introduced.

## Cases
| ID | Scenario | Acceptance |
|---|---|---|
| TX-01 | Next 1→2→3, jump 7, backtrack 2, return 7, next 10 | 4–6 locked; timestamps unchanged on revisit; exact ledger and late join; boundaries/stale/foreign target do not mutate |
| TX-02 | Two distinct commands genuinely blocked on same row; separate room proceeds | one 200, one STALE_SEQUENCE; one receipt, release and event; winner replay stable |
| TX-03 | Concurrent identical command | both 200, one persisted mutation; historical replay stable after later move |
| TX-04 | Same ID and different payload under contention | one 200, one COMMAND_CONFLICT; winning receipt immutable |
| TX-05 | End first in observed lock queue, then slide | end commits; slide denied SESSION_ENDED; replay prior receipts and end allowed; metadata-only snapshot |
| TX-06 | Move first in observed queue, then stale end | move commits; stale end rejected; new end at current sequence succeeds |
| TX-07 | Two identical end commands under lock | both 200, one end receipt/event; no fresh mutation |
| TX-08 | Inject unique outbox conflict at final write for move and end | HTTP 503; full ledger unchanged, remove fault, exact retry succeeds |
| TX-09 | Direct disposable DB update points cursor at unreleased slide | deferred FK rejects actual COMMIT with SQLSTATE 23503, entire mutation rolled back |

Each case starts a fresh session on synthetic approved decks in Education and Product Workshop rooms. A single MVCC read compares sessions, releases, receipt command ID/actor/payload hash/sequence/slide, outbox kind/sequence and retained timestamps. Six race cases use a third connection holding the session row, poll PostgreSQL's real lock graph for one then two waiting API transactions, and release the holder in finally. Directed races require the second waiter blocked behind the first. Outbox dispatcher is intentionally off; this is proof of atomic persistence, not delivery. SQL fault injection is limited to disposable CI data and removed before retry.

## Execution and evidence
- Existing PostgreSQL 17 CI service and signed local OIDC fixtures; production Fastify routes and authorization.
- npm test includes test/transaction-acceptance.test.ts. Run targeted locally after build: TEST_DATABASE_URL=<disposable-url> node --test dist/test/transaction-acceptance.test.js.
- CI fails if database URL or acceptance JSON absent. Verify PF_TX_CASE_PASS for TX-01–09, six PF_TX_LOCK_QUEUE markers, PF_TX_ACCEPTANCE_PASS, and PF_TRANSACTION_EVIDENCE_VERIFIED.
- Artifact f001-16-transaction-acceptance contains transaction-acceptance.json, case IDs, observed waiter counts, PostgreSQL version, exact checkout SHA and scope; no tokens or personal data.
- Require green Foundation and Android regression workflows when triggered, exact checkout artifact, and review before marking F001-16 complete. No physical device, real external IdP, production load or full MVP acceptance claim.
