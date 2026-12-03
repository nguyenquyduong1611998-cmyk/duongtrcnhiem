# PR74 — First restricted runtime D1 write fence

Base PR73 merge d30014934a6c492d35121af52e41d55d91d24b6f: all three exact-commit CI checks passed. PR73 OFF-mode acceptance pending.

## Scope
Only existing Phase 6 synthetic arithmetic draft save (UPDATE) is eligible. Requires exact server mode draft-write-pilot, independent PHASE8B_OWNER_DRAFT_WRITE_ENABLED=true, existing draft and preflight flags, exact opted-in Preview host, separate account reader and proof secret. No client/UI changes. All other legacy Owner-related routes remain blocked in non-off modes. Preflight can issue/verify a distinct draft-write-purpose proof; a diagnostic-only proof cannot be reused. OFF behavior unchanged. Do not configure or activate these flags now.

Request to existing POST /api/phase6/admin/drafts: exact save action, draftId, version, titleCode, minutes, templates, proof. Server verifies signed Google identity, recent auth, Firebase account status and D1 Owner tuple again; proof must match token, mode, epoch and tenure. Only server-derived UID/epoch/changed_at and bounded deadline enter SQL. No caller-supplied authority fields.

Single conditional UPDATE includes existing ID/version and synthetic marker, exact singleton tuple/cardinality and SQLite unixepoch() within server verification window. Zero affected rows returns generic 409. Audit trigger runs in the same atomic statement; trigger failure rolls back. Response gives only committed version, not a follow-up read. Same version replay denied; this is not general idempotency and proof can be reused for a later valid version. Ambiguous 503 is not proof of rollback; reconcile before retry. No migration or table additions. Assumes existing audit schema verified, no claim of live integrity. Do not enable unless all prerequisite schema, backup, IAM, Firestore barrier, durable cutover and maintenance checks approved.

## Tests
Actual endpoint + runtime modules, SQLite local adapter using existing draft schema and offline authority fixture; mocked Google OAuth/account responses. Covers successful save and version replay, epoch change after validation, denied actions/proof/flags/invalid input, audit rollback, SQL clock deadline. Existing CI includes Miniflare synthetic batch rehearsal but the new actual-draft tests use SQLite, not remote D1. Rebaseline exactly five reviewed runtime files (161 total). No changes to student results/accounts, create/delete/publish flows, IAM, environment, schema, Production or live data.

Remaining: test actual draft handler against Miniflare and approved Preview before activation; expand fences to other writers, durable mode/rollback protection, account and publication mutations, reads, Observer policy, two-party transfer, UI. A separate approved maintenance window is required. Before merge: PR73 OFF-mode acceptance, exact head CI 3/3 and explicit approval.
