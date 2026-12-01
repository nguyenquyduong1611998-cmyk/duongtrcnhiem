# PR58 — 8B.5b Owner authority foundation (OFFLINE DRAFT, NO-GO for cutover)

Base: b6b446be59c06fa5fe0e9913c826b437302054b1. Operator reported PR56/57 Preview acceptance complete: one cancelled nomination with acceptance history, zero live nominations, one revoked Observer, 10 DEMO accounts and five scores averaging 6/10. This is operator evidence, not a fresh production or Firebase audit.

## Source inventory and blockers

Reviewed code at the pinned base. Existing authorization stays unchanged in this PR.

| Surface | Current gate / required future migration |
| --- | --- |
| functions/_shared/auth.mjs | verifiedGoogleIdentity validates staging Google JWT; verifiedGoogleAdmin compares bootstrap UID. Legacy gate does NOT require verified email unlike nomination. Preserve until coordinated cutover; decide stricter identity policy explicitly. |
| functions/api/auth/admin/demo.js, unit-accounts.js | Bootstrap gate, account provisioning and management; recheck authority at mutation boundary. |
| functions/api/demo-quiz/admin.js, preflight.js | Bootstrap gate, grading/admin reads and preflight. |
| functions/api/phase5/attempts/admin.js | Bootstrap gate, read results. |
| functions/api/phase6/admin/drafts.js, publish.js, functions/api/phase6/results/admin.js | Bootstrap gate, drafts/publication mutations and results. |
| functions/api/phase7/preflight.js | Bootstrap gate, schema inspection. |
| functions/api/auth/admin/preview-role.js + phase8b-google-admin-roles.mjs | Bootstrap Owner; active observer must have bootstrap grantor. Discovery is NOT authorization. |
| preview-invite.js + phase8b-google-admin-invites.mjs | Bootstrap creation/status/approval/cancellation, grantor and candidate checks. Outstanding invites must be invalidated or bound to epoch. |
| preview-observers.js + phase8b-google-observer-management.mjs | Bootstrap grantor-scoped list/revoke. Preserve revoked rows; define active grants across ownership transitions (default deny until explicitly reviewed). |
| preview-owner-nomination.js + phase8b-owner-nominations.mjs | Bootstrap nomination/accept/status/cancel; acceptance is consent only, NOT authority. Must bind any future transfer to current owner, epoch, candidate and fresh valid consent. |
| src/firebase.ts, src/App.tsx, src/utils/phase8aDirectGoogleAdmin.ts, phase8aPreviewSession.ts | Fixed bootstrap UID, verified session cache, admin tab gating and auth callbacks. UI must use verified server authority and discard stale responses. |
| src/utils/firebaseSync.ts | Bootstrap short-circuit in checkIsCloudAdmin plus admins registry read, fixed bootstrap staging probes. Direct Firestore calls are independent of D1. |
| src/utils/stagingD1Preflight.ts, syntheticGradedQuiz.ts, phase5AdminResults.ts, phase6AdminDrafts.ts, phase6Results.ts, phase7PreviewPreflight.ts | Client-side bootstrap UID gates before server requests. |
| src/components/Phase8bGoogleInvitePanel.tsx, Phase8bObserverManagementPanel.tsx, Phase8bOwnerNominationPanel.tsx | Bootstrap-only panel requests, candidate guards and UI state. |
| src/components/AdminPanel.tsx, CloudStorageModal.tsx, LoginScreen.tsx | Local shell and cloud admin controls; local account role must never establish server authority. |
| firestore.staging.rules | isBootstrappedAdmin hardcoded; isAdmin additionally accepts admins/{uid} existence; list and registry writes often bootstrap only. Cannot read D1. Staging deployment and existing registry contents NOT independently verified. |
| firestore.rules | Production rules also separate bootstrap and registry checks. Out of scope, unchanged. |

This is a targeted source review, not a claim of complete authorization/security audit. A CI source test scans all functions and src JS/TS files for accidental use of the new draft; before activation perform a full callsite and route audit including legacy clients, public/service-worker assets, rules tests, every direct Firestore read/write and installed/deployed versions. Check old Pages deployments, canonical staging hostname, other previews and binding isolation; Firebase project authorization is not scoped to a Pages hostname.

## Offline deliverables

- serverless/d1-phase8b-preview-owner-authority-draft.sql: singleton primary key=1, validated non-student UID, positive safe integer authority epoch and change timestamp. Initializes existing bootstrap only when empty, never overwrites existing row. **Draft only: rerunning after deletion would seed bootstrap again; do not use this as live recovery or an automatic startup migration.** Later one-time provisioning needs a fail-closed recovery ledger and explicit approval. Constraints are not a security boundary against database operators.
- functions/_shared/phase8b-owner-authority-draft.mjs: read-only consistency reader returns bootstrapConsistent/epoch only for baseline; null for missing/malformed/changed/unavailable. Not authentication, not authorization, no HTTP endpoint, no runtime imports.
- Offline SQLite and source checks: singleton constraints, initial owner consistency, rerun does not reset existing row, changed/missing row never returns baseline, preservation of observer and nomination tables, existing nine gates and no runtime use of draft.
- No new environment variables, live migrations, role changes, UI changes, or additional databases. No manual SQL execution required for PR58.

## Proposed staged cutover (NOT implemented or approved here)

1. Choose D1 singleton as application authority for Preview APIs only; before permitting any transfer eliminate or explicitly freeze all parallel privileged Firestore routes. Do not treat Firestore custom claims or an asynchronously copied owner document as an atomic D1 mirror. Prefer server mediation for privileged Preview operations; design data access and service-account least privilege, remove legacy direct admin writes/registry escalation in staging rules and verify with emulator plus live staging tests. Never change production rules. If direct Firestore admin functionality is retained, design a separately verified deny-first barrier and reconcile both stores; no simultaneous old/new owner privilege. Existing registry and staging canonical host consumers may be affected; cutover is NO-GO until inventory complete and approved.
2. Migrate every API authorization check and UI session to the same server-side authority epoch. Use exact Preview host, staging project and AUTH_DB_PREVIEW; no fallback to hardcoded UID if state missing/malformed. Enforce verified Google identity and fresh reauthentication for transfer; verify auth_time and revocation strategy separately. Do not trust browser local state. Existing Admin endpoints currently also exist outside exact Preview; explicitly isolate or disable old paths for same resources before cutover.
3. Use conditional atomic D1 transaction/compare-and-swap on current UID + epoch and exact nonexpired accepted nomination, candidate distinct and verified, state and consent fresh. Consume nomination, invalidate old-epoch outstanding invitations, preserve audit and revoked rows, increment epoch. Mutation authorization must be fenced at the write transaction, not merely checked earlier in handler. Define in-flight reads/writes and maintenance/drain rules; prevent stale authorization after commit. No new owner access before all barriers verified.
4. Recovery: independent operator-owned backup/restore rehearsal, explicit break-glass identity and procedure with audit, fail closed on partial cutover, no automatic bootstrap resurrection or stale snapshot restore that reactivates revoked credentials. Verify old/new owner from independent devices, old tokens, stale UIs, replay, simultaneous attempts, expiry, cancellation, fault injection, rollback, direct Firestore API and previous deployment paths. Keep Cloudflare Access enabled; infrastructure ownership is separate.
5. Only after separate review and explicit operator consent to the exact candidate and environment, exercise a reversible DEMO transfer with evidence and rollback plan. No real-data migration or Production release in 8B.5b draft.

## Acceptance
CI must pass on exact PR head; explicit approval before merge. No deployment configuration or database changes for this PR. After merge run ordinary Admin/learner regressions; existing D1 remains 16 tables. No VPS, new DB or paid tier required by this draft.
