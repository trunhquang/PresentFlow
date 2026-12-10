# ADR 001 — Feature 001 foundation stack

Date: 2026-12-10. Status: proposed, implementation spike in progress.

## Decision
- Node 22 and TypeScript 5.9.3 (conservative compiler line).
- Fastify 5.12.8 + Socket.IO 4.8.4 attached to the same HTTP server; WebSocket transport initially. The production entrypoint denies all Socket.IO connections until the verified identity adapter is wired. The isolated integration test injects an authenticator solely to establish transport compatibility.
- PostgreSQL 17 via pg 8.23.1. One transactional authority, no Redis yet. Migrations record checksums; a deferred FK requires the current slide to be released and composite FKs prevent cross-revision/session relationships.
- Next.js 16.5.1 + React/React DOM 19.3.1. First shell follows DESIGN.md without preloading any demo deck. Mobile Flutter 3.50.2/Dart 3.14.2, with socket_io_client 3.1.6 as candidate transport dependency. Native client integration is not tested yet.
- OIDC issuer/audience configuration and locally provisioned teacher entitlement; guest tokens scoped to one session. No public room/content routes until authentication and policy are implemented.

## Evidence and trade-offs
Public package pages checked: https://www.npmjs.com/package/fastify ; https://www.npmjs.com/package/socket.io ; https://www.npmjs.com/package/pg ; https://www.npmjs.com/package/next ; https://www.npmjs.com/package/react ; https://pub.dev/packages/socket_io_client . Dart package documents compatibility with Socket.IO 4.7+; actual Flutter-to-API connection still needs F001-13 testing. Next 16 is the supported active LTS line per https://nextjs.org/support-policy . Flutter version 3.50.2 was actually used by successful prototype workflow 48497823683.

Direct dependencies are exact candidates, not a complete reproducible dependency lock. CI generates lock artifacts; capture and commit verified locks before marking F001-01 done. Audit, builds and database migration tests must be reviewed. PostgreSQL image tag is a major-line development image, not a pinned deployment digest. No production claims from a prototype or foundation health endpoint.

## Remaining gates
Check Fastify+Socket.IO integration and DB tests; Web build and mobile analyze/widget test; runtime API auth, actual client protocol, lock files and lint. Provider choice is deployment config. Review version support and security advisories before deployment.

## First foundation CI findings and remediation

Run 48499483992: web build/typecheck/audit passed; API typecheck and all four tests passed (including live PostgreSQL migration/negative constraints and Socket.IO transport); npm audit flagged high-severity transitive `ws` through the Socket.IO client. Pin `ws` 8.23.1 through an npm override (advisory https://github.com/advisories/GHSA-37g9-w4hg-h9qr; patched 8.x from 8.23.0). Re-run audit and socket integration tests; remove override when upstream resolves patched versions. Flutter 3.50.2 deprecates framework Material imports. Migrate to the official standalone `material_ui` 1.13.0 package and keep strict analyzer enabled (https://docs.flutter.dev/release/breaking-changes/material-ui-and-cupertino-ui). Re-run analyzer and widget test. Neither remediation is considered verified until a matching CI run completes.
