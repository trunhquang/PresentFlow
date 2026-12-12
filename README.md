# PresentFlow

AI-assisted interactive presentation platform for individuals, teams and organizations. Education is one use case, alongside meetings, conferences, training, workshops and product demos. **Feature 001 live presentation scope accepted and merged (19/19 tasks); Feature 002 design, schema, owner-only draft API and Web/Flutter manual Slide Editors accepted/merged; secure PPTX parser accepted/merged; private PPTX upload/review submitted for CI acceptance. Web and native Flutter share a real backend. No production deployment or full MVP acceptance claim.**

## Start here
- [Product Vision and Role Vocabulary](docs/PRODUCT-VISION.md)
- [PRD / R01–R25](docs/PRD.md)
- [Research & benchmark](docs/RESEARCH.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Focus Presentation design system](DESIGN.md)
- [Spec Kit workflow](docs/SPEC-KIT-WORKFLOW.md)
- [QA and demo](docs/QA.md)
- [Feature 001 final acceptance](docs/implementation/F001-19-final-acceptance.md) · [PRD/QA traceability](docs/implementation/traceability.md)
- [Feature 002 AI slide authoring — proposed scope](specs/002-ai-slide-authoring/spec.md)
- [Constitution](.specify/memory/constitution.md)
- [Agent instructions](AGENTS.md)
- [Feature specs](specs/)
- [Interactive web and Flutter prototypes](prototype/README.md)
- [18-screen inventory and UX acceptance](docs/UI-UX-SCREEN-MAP.md)
- [Web mockups (SVG)](prototype/mockups/web-atlas.svg) · [Flutter mockups (SVG)](prototype/mockups/flutter-atlas.svg)

MVP covers AI drafting and approval, three screens, server-gated slides, independent review workspace, quiz and feedback. Public repository: never commit secrets or private participant information.

### Authoring API (F002-03)
Use only in a configured trusted development/test environment: apply existing migrations through 007, enable `ENABLE_ROOM_SESSION_API=true` and `ENABLE_AUTHORING_API=true`, with verified OIDC, presenter entitlement and owner-scoped rooms. [API and acceptance contract](specs/002-ai-slide-authoring/draft-api.md). Authoring disabled by default; do not enable public deployment without gateway limits/security review. Web and native manual authoring accepted in CI scope; AI and PPTX upload/review not yet accepted.

### Web Slide Editor (F002-04)
For trusted development/test, additionally set `PF_WEB_AUTHORING_ENABLED=true` on the Next.js server (default false) with the existing API flags. In a permitted room, open **Soạn slide**. Manual/paste, preview, versioned autosave, conflict review, clone and approval use real API. [Web editor contract and evidence gate](specs/002-ai-slide-authoring/web-slide-editor.md). No real AI/PPTX upload yet; not public deployment-ready.

### Native Flutter Slide Editor (F002-05)
Trusted dev/test build only: enable upstream room/session and authoring API flags and build Flutter with `--dart-define=PF_NATIVE_AUTHORING_ENABLED=true`, alongside the existing trusted `PF_API_ORIGIN`/`PF_SOCKET_ORIGIN` setup. Flag defaults false, including the standalone APK built without it. From an owned room tap **Soạn slide**. Compact outline/edit/preview tabs, wide two-pane layout, sticky save, manual/paste, versioned saves and review/clone use real API. [Native contract and acceptance](specs/002-ai-slide-authoring/native-slide-editor.md). Accepted on Android emulator CI via PR25; no AI/PPTX upload, public deployment or physical/iOS acceptance.

### Secure PPTX parser (F002-06)
Isolated text-only worker, no upload endpoint. Build/run using `docker build --target runtime -t presentflow-pptx:dev services/pptx-worker` and `bash services/pptx-worker/run-isolated.sh worker presentflow-pptx:dev < synthetic.pptx`. Only use synthetic files in this spike; output is a private review candidate, never published. [Parser security contract and limits](specs/002-ai-slide-authoring/secure-pptx-parser.md). CI tests actual isolated worker, not a mocked converter. F002-07 owns upload authorization, private temporary storage, cleanup, review and explicit versioned apply. Accepted in isolated parser scope via PR26 (46/46, 11/11).

### Private PPTX upload and review (F002-07, pending CI)

Trusted development/test only. Apply migrations through 007; enable the room/session and authoring API flags plus `ENABLE_PPTX_IMPORT_API=true`. Build the existing isolated runtime with `docker build --target runtime -t presentflow-pptx:dev services/pptx-worker`. Set the broker's `PF_PPTX_RUNTIME_IMAGE` to the immutable local image ID from `docker image inspect --format '{{.Id}}' presentflow-pptx:dev`. Generate a random 32-byte hex `PF_PPTX_BROKER_SECRET` in a trusted secret store, share only with the local broker/API, set `PF_PPTX_BROKER_ORIGIN=http://127.0.0.1:3110`, and start `python3 -B services/pptx-worker/broker.py` as a dedicated trusted host service. Do not mount a Docker socket into the API or expose the broker publicly. Web requires `PF_WEB_IMPORT_ENABLED=true` and build-time `NEXT_PUBLIC_PF_PPTX_IMPORT_ENABLED=true`, alongside authoring flag. Native requires `--dart-define=PF_NATIVE_PPTX_IMPORT_ENABLED=true` alongside authoring flag. All import flags default off.

Open an owned draft, choose **Nhập PPTX**, select a .pptx <=20 MiB, review text/notes/warnings, explicitly append or replace. Raw source is not persisted; private review expires at 24h. Apply checks source/current version atomically and never approves or starts a session. Schedule independent `npm run cleanup:imports` (apps/api, after build; DATABASE_URL required) every minute even if import API is disabled; in-process cleanup runs while import is enabled. Read [retention, security boundaries and test gate](specs/002-ai-slide-authoring/private-pptx-import.md). Do not enable production before deployment hardening and acceptance.
