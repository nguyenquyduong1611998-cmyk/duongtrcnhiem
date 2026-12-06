# Phase 8B.4a — Preview Google Admin role foundation

## Scope and release gates
PR50 live acceptance (including refreshed version-1 claim and cleanup) must finish before merging. This PR is only role discovery, not multi-Admin operational access or ownership transfer. No changes to main, Production, Cloudflare Access, Firebase rules, existing admin shell or existing endpoint privileges. No new D1 database. Proposed additive table migration is NOT executed by deployment. Default OFF: do not set PHASE8B_GOOGLE_ADMIN_ROLE_ENABLED yet. No accounts are granted by this PR.

## Authorization inventory
- functions/_shared/auth.mjs: signed Firebase staging Google identity vs exact bootstrap UID authorization. Existing verifiedGoogleAdmin wrapper still checks exact bootstrap UID.
- Bootstrap-only D1 routes: auth/admin/demo, auth/admin/unit-accounts, demo-quiz/admin and preflight, phase5/attempts/admin, phase6/admin/drafts and publish, phase6/results/admin, phase7/preflight.
- src/utils/phase8aDirectGoogleAdmin.ts, phase8aPreviewSession.ts, src/App.tsx: exact UID, Google provider, server summary check and local Admin shell. Keep these unchanged; role discovery does not authorize the shell.
- src/firebase.ts and src/utils/firebaseSync.ts: additional bootstrap-only probes and checkIsCloudAdmin. Existing Firestore admins registry is a separate authority and must not be treated as equivalent to D1 membership.
- firestore.staging.rules and firestore.rules: bootstrap-only list/probe/registry writes and mixed bootstrap/registry single-document operations. No rules deployment or changes here. Future work must validate each get/list/create/update/delete permission, rather than widening all bootstrap checks. Review local/admin sync and legacy authorization separately.

## New contract
POST /api/auth/admin/preview-role with JSON {} and signed Firebase staging Google ID token. Exact pilot alias, existing staging opt-in, explicit new default-off gate and AUTH_DB_PREVIEW only; no canonical binding fallback. Bootstrap owner is implicit (no registry row needed). Other identities must have verified email, non-student UID, and an active observer row granted by bootstrap UID. Returns only mode and own role, no email, UID or roster. Unknown, inactive, wrong provider, wrong project, forged tokens denied. Missing registry fails closed for delegates. No write endpoint or UI; observer cannot use existing Admin routes.

Proposed migration: serverless/d1-phase8b-preview-google-admin-roles.sql. Execute only after a separate explicit approval, verified Preview backup and exact database identity. No seed or grants; no migration required for existing functionality. Until the flag is enabled the endpoint is unavailable.

## Follow-on work
1. Owner-controlled invite/accept flow using signed candidate Google identity; avoid trusting email or UID typed by a client as proof of candidate identity. Explicit grants, revoke and audit; test unlisted/inactive/delegate self-escalation. Never remove implicit bootstrap owner at this stage.
2. Introduce narrow delegated capabilities (read-only first), server checks on each request and separate UI; no broader Firestore or D1 privileges until tests and user approval.
3. Design owner transfer and recovery, no last-owner removal, test concurrent changes and stale sessions. Application roles are distinct from GitHub, Firebase, Cloudflare infrastructure ownership.
4. Independent live synthetic account tests, no real data. Keep existing 10 DEMO accounts and Phase6 results unchanged.
