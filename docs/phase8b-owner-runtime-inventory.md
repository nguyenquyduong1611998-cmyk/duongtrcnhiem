# PR70 — Runtime access inventory and Owner integration gate

Baseline PR69 merge 61683e2deb08852b1a164e21dbc4ddb1dfa0420d. GitHub post-merge CI passed and Cloudflare operator-confirmed; PR69 read-only acceptance pending.

## Current source inventory
See tests/fixtures/phase8b-owner-runtime-inventory.json for all 24 actual Pages API files, their method, current principal, read/write effect, actions and planned gate. 13 are Owner-related: nine routes call verifiedGoogleAdmin directly, four use fixed UID through invite, role, observer and nomination helpers. This is a source inventory, not a claim that each route has undergone end-to-end security review.

| Group | Integration requirement |
| --- | --- |
| demo and unit accounts | replace fixed Admin; fence each account, credential and login-attempt mutation in its transaction; preserve credential version and counter consistency |
| demo quiz, Phase 5 attempts, Phase 6 results, two schema preflights | replace read gate; explicitly decide allowed Observer reads, never silently extend privilege |
| Phase 6 drafts and publication | fence CRUD and trigger audit, entire publication batch and optimistic versions |
| invite and Observer management | current Owner/tenure-bound consent, approve and revoke; retain or revoke prior Observer grants only under an explicit reviewed policy |
| role discovery | use authoritative D1 Owner, Observer scope separate; never fall back to fixed UID after cutover |
| Owner nomination | tenure-bound create/accept/cancel/consume; two-party confirmation without exchanging bearer tokens; receipt and transfer atomic |
| student auth and exam | preserve existing verified active student, credential version, grading, own history and login counters; no Owner requirement for legitimate student writes |
| public/diagnostic read | preserve visibility restrictions, review unauthenticated schema status disclosure |

## Non-D1 paths and blockers
- auth.mjs still verifies a fixed bootstrap UID; invite, nomination, observer and role helpers still depend on it. Nine direct gates are not the entire authority surface.
- src/App.tsx, src/firebase.ts, direct Google Admin helper and firebaseSync.ts still depend on the bootstrap identity. UI state/local role is not server authorization. Replace fixed UID decisions and keep role discovery distinct from write permission.
- firestore.rules and firestore.staging.rules still contain positive legacy admin permissions; browser Preview pause is not a server deny. Existing owner-barrier draft and emulator are not evidence of deployed rules. Separate explicit approval, backup and verified deployment required before cutover.
- Other write paths include student credential/login counters, student quiz submissions, draft triggers, publication batch, invite approval batch and browser Firestore sync/probes. Preserve them according to principal and environment, not a blanket Owner requirement.
- Review scripts, D1 SQL, Firebase/Pages settings and privileged service credentials. Remote IAM, deployed rules and DB state cannot be determined from this inventory.
- PR69's synthetic receipt is not a runtime migration. Need independent rollback evidence, recovery and uncertain commit reconciliation. Resolve existing Observer policy, consumed consent UI and old outstanding nominations before transfer.

## Change gate
Pin exact Git blob content of 158 tracked files across functions/, src/, serverless/, public/, scripts/ and repository root. CI rejects a new, removed or modified in-scope file until inventory is reviewed and updated. Includes binary assets and lockfile intentionally for a conservative temporary cutover baseline; future UI/build changes require explicit rebaseline. Tests and docs and .github workflow files are excluded; reviewers must inspect workflow changes separately. Git SHA-1 here is a source change detector, not a security signature. Does not prove semantics, detect out-of-repo changes, or prevent a contributor from modifying both baseline and code. Endpoint classifications are reviewed at source level; remaining code and delegated writes need detailed review before activation. No runtime permissions or flags are changed.

## Next integration tranche
1. Build a default-off, exact-Preview server authority mode with fail-closed behavior; explicit legacy mode only before cutover. Real read-only Firebase account lookup requires separately approved IAM/credentials and verification; no automatic authority grants.
2. Replace all 13 Owner-related paths and UI discovery, with epoch fences at the actual write boundary, explicit Observer scope, and two-party transfer confirmation. Test actual endpoints against local D1 including old/new Owner, stale sessions, students and flag OFF.
3. Separately approve and verify backup/recovery, migration, server-side Firestore barrier and Preview activation. No live Owner transfer before all gates. Do not use legacy fallback as recovery after activation.

Before merge: PR69 acceptance, exact-head CI 3/3, explicit approval. After merge verify Preview. No migration.
