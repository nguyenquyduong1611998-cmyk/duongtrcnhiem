# Phase 8B.3 — DEMO password reset (Preview only)

**Do not merge until PR49 live acceptance, including verified Firebase token refresh, is complete.** No schema changes or extra databases. No real students or Production. Existing protected alias and Google Admin checks apply.

Reset is only for exact synthetic test_hv_ accounts that are active and have a confirmed credential version below the maximum. A single conditional UPDATE changes salt, hash, KDF iterations and increments credential_version. The same expected version cannot succeed twice, even if the previous response was lost. An unsubmitted Phase6 timed session at or before its deadline blocks reset. Existing UID, status, creation date, exam rows and login failure counters remain unchanged. A locked account must be separately unlocked; a temporary rate-limit remains in effect. A request already admitted before reset may still finish. Direct Firestore probes are outside this D1 gate. No global Firebase refresh token revocation is performed. Do not claim production readiness.

Only the successful response contains the generated password (no-store); directory contains version and metadata, never password/hash/UID. UI keeps the receipt in memory; dismiss or close to hide it. Never capture password in screenshots or logs. If response is lost, do not retry automatically: reload directory, check version, and explicitly authorize a new reset if required.

## Live acceptance after separate merge approval
- Confirm existing 10 accounts, nine with exam data, five Phase6 submissions and mean 6.0.
- Create fresh disposable J, retain old password privately, verify login on PC/iPhone and version 0. No submissions initially.
- Use a separate Google Admin browser to reset J. Save new password privately. Verify version 1 and unchanged account count and UID via safe checks; old sessions cannot use D1 APIs on revalidation, old password fails once, new password succeeds.
- Verify claim version 1 on newly signed-in client and after actual Firebase token refresh (issued_at increases, same auth_time; do not expose token). Test refresh of old session independently where practical; do not claim Firebase-wide revocation.
- Verify stale-version rejection in CI and never reset real or historical scored accounts in live pilot without separate operator approval. Historical score preservation covered by isolated SQLite test.
- Sign out J, delete exact unused J, verify 10 accounts and unchanged original scores. No real data.
