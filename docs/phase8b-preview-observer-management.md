# PR54 — Owner-only Observer management (Preview)

Baseline PR52 and PR53 acceptance: operator reports one active Observer, one approved invitation, 15 app tables, 10 DEMO accounts with credential_version=0, five students and five submissions averaging 6.0. PR54 uses existing role registry; no migration, no new database.

## Contract
POST /api/auth/admin/preview-observers
- Exact HTTPS pilot alias, existing staging auth and Preview D1 binding, PHASE8B_GOOGLE_ADMIN_ROLE_ENABLED=true and independent PHASE8B_GOOGLE_OBSERVER_MANAGEMENT_ENABLED=true. Default off. Owner's signed Google token required for both actions, no fallback to Production.
- list: {action:"list",afterUid:""} (or previous nextAfterUid). Up to 25 rows ordered by UID; returns UID, role, active, original grantedAt. Only bootstrap Owner grants; excludes root and student IDs. No email, invite code, hashes or tokens returned. Operator matches UID with PR52 approved invitation.
- revoke: {action:"revoke",uid,expectedGrantedAt}. Atomic conditional UPDATE active=0 for exact active Observer granted by Owner at that timestamp. 409 for already inactive, stale or absent target. No delete, grant, reactivation or Owner modification. Original grant metadata and invitation retained.
- Existing role discovery reads active=1 on every call, so subsequent checks after committed revocation deny old and new signed tokens (403). Requests admitted before commit are outside this guarantee. Does not revoke Google/Firebase sessions globally or touch Firestore; no expanded privileges.
- Revocation timestamp/actor event history is not added here; full audit is separate 8B.6. Revoked UID cannot be re-invited via PR52; no reactivation path in this PR. No direct SQL workaround.
- Owner panel independent VITE_PHASE8B_GOOGLE_OBSERVER_MANAGEMENT_UI=true build flag and existing exact Preview/Owner gates. Manual read, exact selection, confirmation; clear stale list and require fresh read after ambiguous response. Candidate dialog and ordinary login unchanged.

## Operator acceptance (after green CI and explicit merge)
1. Confirm post-merge CI/Pages. Export and verify backup of existing D1 Preview before live mutation. No migration. Baseline counts and original grant timestamp, active=1, approved invitation. Do not expose UID/email/token/secret in chat.
2. Add only Preview runtime PHASE8B_GOOGLE_OBSERVER_MANAGEMENT_ENABLED=true and build VITE_PHASE8B_GOOGLE_OBSERVER_MANAGEMENT_UI=true. Keep PR51/52 flags, redeploy exact alias. No changes to main or Production.
3. Confirm Owner list shows one active Observer, compare exact UID privately to approved invitation. Confirm candidate still recognized from PC and iPhone before revoke; cancel selection once and confirm unchanged.
4. Explicit operator approval to revoke only the test Observer. Owner selects correct row and confirms once; if network uncertain, read list before retry. Confirm inactive row, unchanged grant timestamp and original approved invitation. Candidate checks role on PC and iPhone return 403; Owner stays owner. New login and ordinary Admin denial verified. Same-token and duplicate revocation checks are signed HTTP/offline tests, not live persistent token interception.
5. Final D1 counts: 15 app tables, 1 invitation approved, 1 role record inactive, 0 active Observer, 10 DEMO accounts all version0, five students/five submissions/6.0, original per-student scores unchanged. B still reads 0/10. No cleanup deletion. Revocation remains permanent within current UI; future re-grant needs separate design.
