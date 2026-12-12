# Shared contracts (F001-02 draft)

The role-specific definitions in `session.schema.json` are a versioned JSON Schema baseline. They are not exposed endpoints yet. Use `participantSnapshot`, `projectorSnapshot`, `endedSnapshot` separately after authorization; never accept a role from the client. Host-only DTO, authorization-dependent runtime validation, OpenAPI operation definitions and generated Web/Flutter clients remain upcoming. JSON Schema cannot enforce cross-field invariants (released/current membership or actor permission); server and DB must enforce these. Socket event only carries session ID, sequence and kind. No slide data or secret in a broadcast.

F002-02: [authoring.schema.json](authoring.schema.json) describes private, owner-only versioned draft DTOs and requests. F002-02 schema-only baseline had no routes; F002-03 implements an opt-in private HTTP surface. [Schema contract](../specs/002-ai-slide-authoring/schema-contract.md) specifies CAS, validation, legacy compatibility, approval and clone rules. Live session contracts unchanged; template/notes/draft metadata not added to participant payloads.

F002-03 adds bounded `draftPage` / `draftSummary` and a versioned delete operation. See [HTTP contract](../specs/002-ai-slide-authoring/draft-api.md). Runtime authorization and validation remain authoritative; clients do not infer ownership from DTOs.
