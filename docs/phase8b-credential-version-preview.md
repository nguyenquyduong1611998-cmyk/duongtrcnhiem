# Phase 8B.3 — credential version prerequisite (Preview only)
  
Do not merge or deploy this PR until the existing Preview D1 has the new column. Never run this migration on canonical or Production D1. It is additive, non-idempotent and must be applied once after explicit operator approval. No password reset or live version increment is enabled in this PR.

1. Confirm exact Preview binding AUTH_DB_PREVIEW and database name/ID in dashboard. Export a fresh backup locally; verify backup integrity and do not upload it to GitHub.
2. Read only: `PRAGMA table_info('demo_students');` and `SELECT COUNT(*) AS n FROM demo_students;`. If credential_version exists, stop and inspect; do not repeat ALTER.
3. Only after approval, execute serverless/d1-phase8b-preview-credential-version.sql against that database.
4. Read only: check column definition and `SELECT credential_version, COUNT(*) AS n FROM demo_students GROUP BY credential_version;`. All existing rows should be version 0. Check original score summary via Admin.
5. Only then merge after CI and Pages PASS; recheck PC/iPhone login, legacy cached session and token refresh. No credentials, tokens, private row exports or UIDs in screenshots.
  
The common Preview D1 verifier checks the signed Firebase ID-token version against the active account row; legacy missing claim is accepted only at stored version zero. Login signs the version from the same credential snapshot. Missing column fails closed, so migration is a hard premerge requirement. Canonical host remains unchanged. Future reset must atomically update password hash/salt and increment version, preserve UID/history, and guard concurrent resets. Direct Firestore probe access and Firebase refresh-token revocation are NOT covered by this D1 check. Do not claim immediate revocation of all access or retroactive cancellation of in-flight requests. Validate Firebase claim persistence on live refresh before enabling reset.
