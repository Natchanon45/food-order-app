# Android source parity — 2026-12-01

Reference: cosmatch/lukkhaja, feature/react-golang-vite-tailwind-axios,
commit 6d4ac1f0044a5106c2d063a1b69534f3a371683f.

Target: Natchanon45/food-order-app, feature/react-firebase-port.

PG Connect build 13 restores the source Java screen, version footer, LINE
message isolation, recovery timing and parsing. The explicit raw-forwarding
consent from PG Connect 12 is retained (off by default); invalid timestamps
and OTP/outgoing text are still rejected. Existing PENGUIN pairing credentials,
Keystore/queue, package ID and signing identity remain. The PENGUIN-only
HTTPS transport and response acknowledgement rules are retained. No LUKKAJA
credentials or server routing are imported.

PG Notify build 6 retains the source 819-line widget layout and system
notification code, substituting only branding and approved icon asset.
The existing native Firebase project, role-scoped pairing/links, secure storage,
push acknowledgement and tapped-notice retrieval are retained as required
for PENGUIN. No Source Firebase configuration is copied.

Both APKs are Android test builds, not production-signing-certified releases.
Source parity of UI files does not establish live endpoint or notification
delivery parity. Full device QA must cover pairing/revocation, bank
notification foreground/background/grouped LINE, queue retries, push with
app foreground/background/closed, and every staff role. Existing backend
rollout limits and notification event coverage remain unchanged.

Build 14: step 3 retains the single source checkbox. On explicit re-enable without prior raw forwarding consent, a confirmation dialog describes the recipients and data; existing consent and receive settings are preserved on upgrade. No new checkbox or automatic expansion of forwarding.
