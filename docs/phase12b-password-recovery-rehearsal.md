# Phase 12B.3 — offline transactional password migration recovery (PR116)

Baseline 04c17c22bbe9ce46ea5ca04948426fa02a9017e1. Run #1007 successful, seven PR115 tests passed without skips, operator confirmed matching Cloudflare Preview. This is a test-only rehearsal with two independent local SQLite databases and synthetic IDs, not Firebase integration or a D1 migration.

## Protocol
1. Freeze account and record a unique operation intent in one SQLite transaction. Preserve UID and previous exam scores. Revision/epoch and state must match.
2. Simulate an independent provider reset/revocation receipt. The fixture provider commits separately and records a unique synthetic effect; it is not an actual password operation. In real Firebase a reset can have an ambiguous outcome and the mock receipt contract cannot be assumed.
3. Reconcile an already committed receipt, requiring the original operation and matching UID/project, active frozen account and epoch/revision, valid timing, reset and revocation evidence. No automatic provider retry after an ambiguous outcome. Activate and mark ledger in a single local transaction.
4. Missing/incomplete/mismatched receipt keeps the account frozen; explicit quarantine denies both old and new access. Stale local revision keeps it frozen and requires authorized incident reconciliation. Do not reopen the old password path.
5. A fixture score write checks the PR115 proof policy and fences the current account revision/epoch in SQL; historical results remain unchanged. This is not a production authorization check.

## Evidence and limits
Eight offline tests cover rollback between account freeze and intent, duplicate and conflicting operations, durable interruption across actual SQLite close/reopen, atomic activation and ledger, absent or incomplete evidence, mismatched UID, stale revision, and fenced score writes with data preservation and FK checks. SQLite transactions here model a possible local state machine; real Cloudflare D1 requires separate batch/conditional-write implementation and tests. Provider receipts, trusted-adapter flags, proofs and timestamps are fabricated; no signed Firebase JWT, provider emulator, real reset, remote transaction, concurrency load test, or actual session revocation has been verified. The simulated unique receipt is not a Firebase idempotency guarantee. No passwords or hashes are exported.

All new code stays under tests/ and docs/ with one CI step. No runtime, dependency, schema, feature flag, billing, or data changes. AUTH-01, AUTH-02, AUTH-03 and DEPLOY-01 remain blocked. Subsequent work: design independently verified provider adapter and signed token/revocation checks, then real D1 batch fences and controlled recovery including username/email requirements before any approved remote account provisioning.
