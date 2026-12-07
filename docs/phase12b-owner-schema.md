# Phase 12B / PR124 — Owner schema candidate
Synthetic Preview only. Operator table inventory: nominations, invites, roles present; authority and receipts absent. No production authorization.

New migration serverless/d1-phase12b-preview-owner-authority.sql derives from PR58 and PR85 drafts (unchanged). Two tables, ten triggers, one bootstrap row, zero receipts. Existing nomination/observer/invite, exam and student rows are preserved. Receipt INSERT and authority CAS are one SQL statement; future API must not issue a separate authority UPDATE. Consumed nomination and receipt history immutable through ordinary DML, including REPLACE. Schema administrators/restore can bypass SQL guards. Existing cutover verifier caps epoch at 100 and prohibits returning to original bootstrap UID; these limitations require policy review before release.

## Operator gate — not authorized yet
Verify exact Preview binding/database ID, original Google Admin UID, absence of both tables/all new trigger names, nomination schema and foreign keys. Fresh private export and isolated restore. Independently retain one-time reservation outside target DB (database ID, exact migration digest, original Owner, timestamp, state reserved/complete). Never rerun after an ambiguous failure or database restore; inspect target and reservation. Separate explicit approval before running. Verify one original Owner epoch 1, zero receipts, ten triggers, no FK violations, unchanged existing row counts. Retain independent checkpoint before later cutover. Local SQLite tests do not establish live D1 behavior. No runtime changes, no flag changes or transfer endpoint. Do not execute old draft migrations.

## Next gates
Integrate administrative routes including Phase9/10 and UI, fresh signed identities, revocation lookup, SQL epoch fences, candidate confirmation and independent checkpoint/recovery. AUTH-02 remains BLOCKED; NO_GO remains.
