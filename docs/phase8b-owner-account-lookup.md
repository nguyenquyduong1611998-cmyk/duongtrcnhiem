# PR67 — Firebase project account lookup protocol draft (offline only)

Base PR66 merge 88f93cee277bff550c5da33ffc15808bbef986b5. Post-merge CI 3/3 (Cloudflare operator-confirmed); PR66 read-only acceptance pending.

## Contract
Use Google service-account RSA JWT assertion, audience https://oauth2.googleapis.com/token, identitytoolkit scope, five-minute assertion, no delegated subject. Exchange for OAuth access token and POST only localId:[verified UID] to the fixed staging project accounts:lookup endpoint. The fixture requires explicitly injected transport, clock, staging project and service-account credentials; no actual secrets or default transport. Tests use generated RSA keys and synthetic responses. Reject redirects, non-200, invalid token, malformed JSON, wrong UID, tenant, duplicate/missing records, invalid cutoff, expired access token, clock regressions and timeout (three seconds across exchange/lookup, 64 KiB response cap). Return only normalized projectId, uid, disabled, validSince and conservative lookup-start checkedAt; no token, email, password hash or logging. Omitted disabled is normalized false following Firebase Admin SDK; malformed explicit disabled denies. Missing or nonpositive validSince denies pending live contract review. A disabled record remains disabled in normalized output; the PR66 diagnostic denies it. Tenant-scoped signed identity also denies in PR66 rehearsal.

## Sources
- https://docs.cloud.google.com/identity-platform/docs/reference/rest/v1/projects.accounts/lookup
- https://developers.google.com/identity/protocols/oauth2/service-account
- https://firebase.google.com/docs/auth/admin/manage-sessions
- https://github.com/firebase/firebase-admin-node/blob/main/src/auth/user-record.ts

## NO-GO and next steps
No runtime imports, real network requests, Firebase IAM/secret changes, new live flags, D1 schema changes, grants or Production changes. IAM firebaseauth.users.get is required by the API; verify a separately approved least-privilege service identity and actual API behavior on synthetic staging accounts before activation. OAuth scope is not an IAM restriction. The fixture is not a live verified adapter and PR66 result still says mock-verified. The 3s timeout is a proposed policy; no retries or caches. Revocation can race after lookup, and the same UID may regain authority: epoch-bound proof, mutation fencing, post-transfer auth, atomic nomination consumption and independent recovery still required. Never enable a real transfer solely from offline CI.

Before merge: PR66 operator read-only acceptance, exact-head CI 3/3, explicit approval. After merge verify Preview and read-only paths. No migration.
