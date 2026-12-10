# ADR 002 — Identity and session authorization
Date: 2026-12-10. Status: implementation under CI review.

Decision: use jose 6.3.1 (pinned direct dependency) for signed JWT access-token verification; no homegrown JWT cryptography. Configure issuer, API audience, JWKS, accepted RS256 algorithm and token profile; never use token role claims. API-backed provisioned users and DB session memberships are authoritative. Use random opaque guest credentials, hashed at rest, with one session/role and bounded expiry. Shared policy for HTTP and Socket.IO; deny by default before resource routes are built.

References: https://www.npmjs.com/package/jose ; https://github.com/panva/jose/blob/main/docs/jwt/verify/interfaces/JWTVerifyOptions.md ; https://github.com/panva/jose/blob/main/docs/jwks/remote/functions/createRemoteJWKSet.md ; https://www.rfc-editor.org/rfc/rfc9068 .

Alternatives rejected: accepting ID tokens for the API; trusting role from client/JWT custom claims; issuing long-lived stateless guest JWTs without server revocation; separate role logic per client. Trade-offs: strict issuer/token profile may constrain IdP choice, DB lookup per request and periodic socket revalidation add load, a global join limit may be abused to deny joins. Re-evaluate on measured load, without reducing room isolation. See docs/security/F001-04-authentication.md for scope and operational gates.
