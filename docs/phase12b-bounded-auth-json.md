# Phase 12B.1 — bounded authentication JSON (PR114)

Baseline df2b7f03f5661b38e42d0394a6ddde4310573fbe, PR113 accepted (Run #1001 both GitHub jobs successful; operator confirmed matching Cloudflare Preview). Scope: defensive hardening of the existing shared smallJson helper, not a new auth scheme or release approval.

## Findings and change
Before: request.text() read the full stream before checking 4096 JS code units, so absent or understated Content-Length and multibyte input could exceed the intended byte limit. The header preflight remains as before (413 for announced oversized payload). The new reader counts actual bytes into a fixed 4096-byte buffer, cancels without draining on overflow/read failure and releases the lock. Fatal UTF-8 decoding rejects invalid byte sequences; valid JSON object shape and route-level errors remain unchanged. Unknown-length overflow continues to return the existing INVALID_REQUEST 400 on the credential routes; no response contract changes. This bounds the application's accumulation, not transport/runtime buffering, request duration or aggregate CPU. No new rate-limit claim.

## Security scope
- Affected helper is shared by other small-body API routes; full existing CI is mandatory, including login, token, D1 and exam regressions. Phase 9 large-body parser is not changed.
- No change to passwords, KDF, salts, tokens, credential versions, account locks, SQL, roles, secrets, host policy or feature flags.
- AUTH-01, AUTH-02, AUTH-03 and DEPLOY-01 remain BLOCKED. Custom synthetic KDF must not be promoted to real users. A subsequent reviewed authentication design and reset/migration rehearsal, then role matrix and legacy isolation, are required. No real credentials or live data are accessed.
- Existing release register retains original baseline and all gate statuses; current reviewed inventory hash is refreshed for the one runtime file. No Production or migration authorization.

## Tests
Seven offline Node tests cover valid Vietnamese/split UTF-8/exact 4096 bytes, multibyte and ASCII overflow, understated or absent length, cancellation without draining, malformed/failed bodies, preflight compatibility and three real credential route handlers with a D1 sentinel. All inputs synthetic, no remote calls. Existing CI must pass before merge. After merge, use existing Preview DEMO account only: normal student login, Google Admin login, open assigned exam and read existing score; no reset or deletion required.
