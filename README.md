# PresentFlow

AI-assisted interactive presentation platform for individuals, teams and organizations. Education is one use case, alongside meetings, conferences, training, workshops and product demos. **Feature 001 live presentation scope accepted and merged (19/19 tasks); Feature 002 design, schema, owner-only draft API and Web Slide Editor accepted/merged; native Flutter Slide Editor submitted for CI acceptance. Web and native Flutter share a real backend. No production deployment or full MVP acceptance claim.**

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
Use only in a configured trusted development/test environment: apply existing migrations through 006, enable `ENABLE_ROOM_SESSION_API=true` and `ENABLE_AUTHORING_API=true`, with verified OIDC, presenter entitlement and owner-scoped rooms. [API and acceptance contract](specs/002-ai-slide-authoring/draft-api.md). Authoring disabled by default; do not enable public deployment without gateway limits/security review. No real authoring UI, AI or PPTX integration accepted yet.

### Web Slide Editor (F002-04)
For trusted development/test, additionally set `PF_WEB_AUTHORING_ENABLED=true` on the Next.js server (default false) with the existing API flags. In a permitted room, open **Soạn slide**. Manual/paste, preview, versioned autosave, conflict review, clone and approval use real API. [Web editor contract and evidence gate](specs/002-ai-slide-authoring/web-slide-editor.md). No real AI/PPTX or native authoring yet; not public deployment-ready.

### Native Flutter Slide Editor (F002-05)
Trusted dev/test build only: enable upstream room/session and authoring API flags and build Flutter with `--dart-define=PF_NATIVE_AUTHORING_ENABLED=true`, alongside the existing trusted `PF_API_ORIGIN`/`PF_SOCKET_ORIGIN` setup. Flag defaults false, including the standalone APK built without it. From an owned room tap **Soạn slide**. Compact outline/edit/preview tabs, wide two-pane layout, sticky save, manual/paste, versioned saves and review/clone use real API. [Native contract and acceptance](specs/002-ai-slide-authoring/native-slide-editor.md). Pending Android CI and visual review; no AI/PPTX, public deployment or physical/iOS acceptance.
