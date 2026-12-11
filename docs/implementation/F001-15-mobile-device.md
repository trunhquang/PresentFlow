# F001-15 — Mobile platform and Android device acceptance

PR #15 merged 9c864d9; PR CI 48690347304 passed (17 Flutter including real VM, 80 API, 7 web state and all three browser flows). This PR remains draft until exact CI evidence is verified.

## Platform wrappers
Android and iOS source generated with Flutter 3.50.2 using --platforms=android,ios --org vn.presentflow --project-name presentflow_mobile --no-pub; bootstrap CI 48699605914 generated and locked integration_test. Commit native files and stock Flutter placeholder icons. App label PresentFlow. Provisional package vn.presentflow.presentflow_mobile / iOS bundle from generated template; confirm final distribution namespace and branding later. Android INTERNET permission, release cleartext false, debug-only cleartext overlay and application origin guard (release ignores PF_ALLOW_DEV_HTTP). Release signing not configured; do not distribute debug keys as production release signing. iOS ATS defaults unchanged; no arbitrary network exception, no physical iOS build or testing claim.

## Android evidence
Separate phone (1080x2400/440dpi) and tablet (1600x2560/320dpi) emulator jobs use Android API 35 x86_64, KVM, locked Flutter SDK. Device test via official integration_test and flutter drive with real APK and real backend. Disposable CI server provides signed fixture only over loopback and adb reverse; no credential in standalone APK or test build defines. Real app entry and UI actions cover education and product workshop, entitlement denial, invalid/valid join, next/jump and released set, late join, review with Mini Live from real Socket.IO, private autosave, materials text/image, independent membership and locked slide, ended cleanup. Host API companion client triggers external live updates. Screenshots are device-rendered integration frames; standalone APK smoke launch uses adb screencap. Device metadata and filtered logcat captured. No assertion of physical keyboard or physical-device testing. Existing Widget/VM/Web/API CI retained. Explicitly distinguish partial screenshots on failure from accepted evidence.

## Build/run
Debug artifact configured for emulator/adb reverse localhost:3101, not a public backend or app-store release. Install with adb install -r; use adb reverse tcp:3101 tcp:3101 and an actual local configured backend; no default credentials or sample session. For deployment, configure trusted HTTPS PF_API_ORIGIN and PF_SOCKET_ORIGIN, official OIDC and production signing. iOS source wrapper present; macOS/Xcode build/sign/device QA remain open. Native export/share remains follow-up; image/plain-text preview existing. F001-18 cross-platform, network and physical two-device acceptance remain required.

## Product scope
Product Vision v3 and generalized UI copy applied in this branch. Keep original TicketBox education case and add product workshop on same app/backend. No new organizational tenant model or SSO claim; maintain legacy teacher entitlement names/wire compatibility.
