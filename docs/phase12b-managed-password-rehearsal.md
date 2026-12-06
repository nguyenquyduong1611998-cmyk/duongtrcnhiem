# Phase 12B.2 — managed password migration rehearsal (PR115)

Accepted baseline 1b7bbf396b02265872274c2dc6eb8efe436047c9: PR114 post-merge Run #1004 successful, operator confirmed matching Cloudflare Preview and 8/8 device acceptance. This PR is offline only. No authentication method enabled, no live password change, no new D1 table, no paid plan or external requests.

## Decision and constraints
Prefer Firebase Authentication managed Email/Password as a candidate over inventing a KDF on Workers. OWASP recommends Argon2id (or scrypt), and PBKDF2-HMAC-SHA256 600,000+ when FIPS is required. Existing custom chained DEMO KDF is not standard PBKDF2 and not approved for real users. Workers limits and existing source's per-invocation constraint make a home-grown workaround inappropriate. Firebase has no-cost auth options, but actual project tier, provider, quota and password policy must be verified separately; do not enable billing. Managed email/password requires an approved recoverable identity/email scheme; username-only UI mapping, account recovery, email availability and administrator onboarding are unresolved. Never invent deliverable email addresses or assume existing users have emails.

## Current contract and migration design
- Existing demo_students.firebase_uid is unique; exam data references UID. Keep it stable; do not delete/recreate users. Existing custom provider tokens carry demo_credential_version and are accepted only by current DEMO policy. Password-provider tokens are not yet accepted.
- Proposed per-account state (not an applied schema): legacy -> frozen -> managed, or frozen/managed -> quarantined. Before provider work freeze both old and new access; atomically bump epoch and revision, fence in-flight writes and reject old custom tokens on every route and Firestore rule. Do not copy or export the legacy hashes; use a controlled password reset/enrollment, not password conversion.
- Use trusted server-side Firebase Admin operation for same UID, verify project, provider, account status, reset and refresh-token revocation. External operations are not atomic with D1: record intent, retry idempotently, reconcile remote state, and quarantine uncertainty. A new successful authentication must be after activation cutoff (integer-second conservatism; same-second deny). Never reopen legacy credentials after reset. Recovery requires separate authorized procedure, not a generic rollback.
- Each real authorization requires independent JWT signature/issuer/audience/time/provider and revocation checks, current D1 role/active/epoch and write fence; no browser-asserted identity. The test model assumes this verified evidence rather than implementing it. Epoch proof issuance and revocation freshness need a reviewed design; mock flags are not evidence. No localStorage privilege or unverified token parsing.
- Must separately plan managed password policy, reset abuse prevention, enumeration protection, sign-up restrictions, account recovery and free-tier load. Direct provider login can bypass D1 login rate limits, so assess provider-level controls and server policy before approval. Review legacy Firestore and all routes before allowing any managed token.

## Evidence
Seven offline tests exercise policy transitions, same-UID binding, freeze, reset and revocation evidence, stale revisions and session time/epoch, role isolation, quarantine, and preservation of NO_GO. Pure fixture model in tests/support is not a deployable verifier, provider client, SQL transaction or migration. No network or real accounts. Production gate AUTH-01 remains BLOCKED; AUTH-02, AUTH-03 and DEPLOY-01 also remain blocked. Next increment: separately approved synthetic provider emulator/adapter and real transactional migration rehearsal with crash recovery and signed-token tests before any remote provisioning.

## References
- https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
- https://developers.cloudflare.com/workers/platform/limits/
- https://firebase.google.com/docs/projects/billing/firebase-pricing-plans
- https://firebase.google.com/docs/auth/admin/manage-users
- https://firebase.google.com/docs/auth/admin/verify-id-tokens
- https://firebase.google.com/docs/auth/admin/manage-sessions
