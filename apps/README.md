# Production implementation — foundation (not a complete product)

`apps/api`, `apps/web`, `apps/mobile` are separate new clients/server. `prototype/` remains the approved UI reference and is not used as an authority.

## Local development
Requirements: Node 22, Docker Compose, Flutter 3.50.2. Copy .env.example to .env and fill a local password; export DATABASE_URL into your shell (the application does not automatically load .env). Never use production credentials in tests.

```sh
docker compose up -d --wait postgres
cd apps/api
npm ci
npm run build
npm run migrate
npm start
```
The API defaults to 127.0.0.1:3001. GET /healthz, GET /readyz. Configure OIDC_ISSUER, OIDC_AUDIENCE, OIDC_JWKS_URL and JOIN_CODE_HMAC_SECRET as in .env.example before startup. Socket connections require verified identity and membership. GET /v1/auth/me is always protected. Set ENABLE_ROOM_SESSION_API=true to enable the F001-05 room/session routes and F001-06 slide commands in a configured trusted environment; see docs/security/F001-05-room-session.md. For F001-07 also set ENABLE_SLIDE_ASSET_API=true and PRIVATE_ASSET_ROOT to a dedicated absolute owner-only directory (chmod 700), outside web roots. The local adapter expects SHA-256 digest filenames and metadata object_key sha256:<digest>. No upload or public object URL; approved assets must be provisioned by trusted ingestion. See docs/security/F001-07-slide-assets.md. Slide commands are available only when the route flag is enabled. Real IdP and approved deck authoring are prerequisites for interactive production use. No public slide API yet. For a separate disposable test database export TEST_DATABASE_URL then npm test. Without TEST_DATABASE_URL the DB integration test is skipped.

In a separate terminal:
```sh
cd apps/web
npm ci
npm run dev
```
Next.js Web Presenter at http://localhost:3000. Set PF_API_ORIGIN=http://127.0.0.1:3001 in the web process; enable room/session and slide/asset flags on the API. Use a real configured, provisioned teacher access token; approved deck content must be seeded by trusted ingestion, no demo auth or embedded deck. See docs/implementation/F001-10-web-presenter.md. Browser smoke uses the production build against disposable PostgreSQL and signed test JWTs.

```sh
cd apps/mobile
flutter create --platforms=android,ios,web --project-name presentflow_mobile .
flutter pub get --enforce-lockfile
flutter run
flutter test
```
Flutter platform wrappers are not committed yet. The native shell is not the 18-screen production app. Future tasks implement them incrementally following prototype/ and DESIGN.md. iOS build requires macOS/Xcode.

CI workflow runs API with real PostgreSQL, Node socket compatibility, web build and mobile widget checks. Dependency locks are committed; CI enforces locked installs, ESLint, typecheck and tests. Flutter wrappers are intentionally generated from the pinned SDK during F001-15 device build work; this foundation scope is the native Dart project and widget tests. Approved database revisions/slide/asset metadata are immutable; local content-addressed reads verify immutable approved object keys and bytes. S3/versioned storage deployment remains a follow-up.

## Realtime (F001-08)
Enable ENABLE_REALTIME_API=true only alongside ENABLE_ROOM_SESSION_API=true. A dedicated database connection holds a single-instance advisory lock; use exactly one API replica, not transaction-pooling middleware for that connection. Socket.IO auth {token,sessionId}; subscribe to session.ready and change/end hints before connecting, fetch authorized HTTP snapshot on every connect/reconnect/gap/disconnect and periodically while visible. No payload contains slide or private content. Outbox is durable; published_at means enqueue attempted, not delivery acknowledgement. Redis/multi-instance coordination, load testing and browser/Flutter integrations remain future work.

## Private Notes (F001-09)
Set ENABLE_PRIVATE_NOTES_API=true alongside ENABLE_ROOM_SESSION_API=true. GET/PUT /v1/sessions/:id/slides/:slideId/note only for the active participant's own released slide. Use body/version, expectedVersion for compare-and-set. No note events or host access. On lost response retry same body/base version; on 409 keep draft and fetch own current note for explicit conflict handling. See docs/security/F001-09-private-notes.md; actual Web/Flutter draft persistence is not implemented yet.

## Web Participant (F001-11)
Open /join and use a real session join code. Enable room/session, slide/asset and realtime API flags. Set PF_API_ORIGIN to backend HTTP(S), PF_SOCKET_ORIGIN to browser-reachable HTTPS origin (loopback HTTP in local dev) or route same-origin /socket.io/ upgrades at reverse proxy. Tokens in memory only; no role switching or offline prefetch. Current HTTP bridge shares backend source join quota; deployment edge rate limits and burst sizing must be verified. Browser E2E uses real Socket.IO and PostgreSQL synthetic test identities. See docs/implementation/F001-11-web-participant.md.

## Web Notes & Materials (F001-12)
Enable ENABLE_PRIVATE_NOTES_API=true alongside existing participant API flags. Open /join, select Ghi chú or Tài liệu. Note drafts in memory survive slide switching and temporary network loss only; no cross-reload persistence. Explicit conflict choices; selected released materials only. See docs/implementation/F001-12-web-notes-materials.md.

## Flutter native client layer (F001-13)
Use PresentFlowApi with a trusted HTTPS backend origin, nativeSocketFactory and ParticipantController. Dev-only loopback/10.0.2.2 HTTP needs explicit allowDevelopmentHttp. Current shell remains until F001-14; no WebView. Run flutter pub get --enforce-lockfile, flutter analyze, flutter test --exclude-tags native-live. CI runs tagged native VM integration separately against disposable real backend. See docs/implementation/F001-13-flutter-api-realtime.md.

## Native UI (F001-14)
After generating platform wrappers (F001-15), run with --dart-define=PF_API_ORIGIN=https://your-configured-api --dart-define=PF_SOCKET_ORIGIN=https://your-configured-api. Local Android emulator uses http://10.0.2.2:3001 and explicit --dart-define=PF_ALLOW_DEV_HTTP=true, requires development cleartext configuration. No default live endpoint. Guest/teacher tokens in memory. See docs/implementation/F001-14-flutter-native-ui.md. Widget fixture is test-only; real backend VM test remains separate.

## Mobile platforms (F001-15)
Android/iOS wrappers now committed from Flutter 3.50.2. Android debug build: `flutter pub get --enforce-lockfile` and `flutter build apk --debug --dart-define=PF_API_ORIGIN=http://127.0.0.1:3101 --dart-define=PF_ALLOW_DEV_HTTP=true` (adb reverse to local backend; no embedded credentials). Production requires HTTPS and signing. CI device matrix runs real Flutter integration_test on Android emulator. iOS needs macOS/Xcode verification; see docs/implementation/F001-15-mobile-device.md.

### Android CI artifacts
Independent android-apk job publishes the standalone debug APK before both device jobs. Verify SHA256SUMS and checkout-sha.txt. Separate android-boot-{profile}-diagnostics and android-device-{profile}-evidence artifacts distinguish boot evidence from device integration. A device archive without acceptance.json is diagnostic only. The APK requires a configured local backend via adb reverse; it is not a production distribution build.
