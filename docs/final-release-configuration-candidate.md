# Canonical release configuration candidate — NOT APPROVED / DO NOT APPLY

43 proposed Text + Secret names, excluding D1 binding and platform-injected variables. One temporary transfer reservation may bring the proposed list to 44. Actual dashboard count and platform deployment limits must be verified; hard ceiling 60, target <=55. This is a minimum-path proposal, not a proven parity configuration. Leave Preview untouched. Do not copy the entire Preview configuration or DEMO rows. No new services, feature expansion, or paid tier authorized.

Target: exact canonical `duongtrcnhiem-test.pages.dev`, existing separate `AUTH_DB` -> operator-confirmed staging D1 (never `AUTH_DB_PREVIEW`). Current Firebase project is pinned to `duongtrcnhiem-staging`; it is shared with Preview, not a separate production Firebase project. Verify account/claim separation and Firebase credentials/authorized domain before proceeding. The canonical build flag is derived from `PHASE4_RELEASE_HOST_OPT_IN`, not a separate Vite variable. Keep release OFF until actual approval. OFF alone does not make old canonical routes safe: maintain Access restriction and verify deployed route behavior before any exposure.

## Proposed configuration groups

### core (7)

| Name | Candidate value / evidence |
|---|---|
| `STAGING_AUTH_ENABLED` | `true` |
| `FIREBASE_PROJECT_ID` | `duongtrcnhiem-staging` |
| `FIREBASE_SERVICE_ACCOUNT_EMAIL` | `<reviewed signing identity>` |
| `FIREBASE_PRIVATE_KEY` | `<secret>` |
| `PHASE4_STAGING_HOSTNAME` | `duongtrcnhiem-test.pages.dev` |
| `PHASE4_RELEASE_HOST_OPT_IN` | `false (true only after activation approval)` |
| `VITE_FIREBASE_ENV` | `staging` |

### student (3)

| Name | Candidate value / evidence |
|---|---|
| `PHASE12_MANAGED_DEMO_ENABLED` | `true after verification` |
| `PHASE12_MANAGED_DEMO_CONFIG` | `{"mode":"directory"}` |
| `PHASE12_MANAGED_DEMO_API_KEY` | `<secret>` |

### owner (11)

| Name | Candidate value / evidence |
|---|---|
| `PHASE12B_OWNER_RUNTIME_CONFIG` | `see pack below` |
| `PHASE8B_OWNER_AUTHORITY_MODE` | `draft-write-pilot` |
| `PHASE8B_OWNER_CUTOVER_LOCK` | `locked` |
| `PHASE8B_OWNER_CUTOVER_CHECKPOINT` | `<canonical checkpoint>` |
| `PHASE12B_OWNER_CHECKPOINT_FLOOR` | `<independent canonical floor>` |
| `PHASE8B_OWNER_LOOKUP_PROJECT_ID` | `duongtrcnhiem-staging` |
| `PHASE8B_OWNER_LOOKUP_SERVICE_ACCOUNT_EMAIL` | `<separate reviewed reader>` |
| `PHASE8B_OWNER_LOOKUP_PRIVATE_KEY` | `<secret distinct reader key>` |
| `PHASE8B_OWNER_PROOF_KEY` | `<secret distinct canonical key>` |
| `PHASE8B_OWNER_OBSERVER_CONSENT_KEY` | `<secret distinct canonical key>` |
| `PHASE8B_OWNER_TRANSFER_PILOT_ENABLED` | `false` |

### roles (4)

| Name | Candidate value / evidence |
|---|---|
| `PHASE8B_GOOGLE_ADMIN_ROLE_ENABLED` | `true` |
| `PHASE8B_GOOGLE_OBSERVER_MANAGEMENT_ENABLED` | `true` |
| `PHASE8B_GOOGLE_ADMIN_INVITE_ENABLED` | `true` |
| `PHASE8B_OWNER_NOMINATION_ENABLED` | `true` |

### exam (11)

| Name | Candidate value / evidence |
|---|---|
| `PHASE9_QUESTION_BANK_DRAFT_ENABLED` | `true` |
| `PHASE9_EXAM_DRAFT_ENABLED` | `true` |
| `PHASE9_EXAM_MANAGE_ENABLED` | `true` |
| `PHASE9_EXAM_PUBLICATION_ENABLED` | `true` |
| `PHASE9_STUDENT_CATALOG_ENABLED` | `true` |
| `PHASE10_EXAM_SESSION_ENABLED` | `true` |
| `PHASE10_EXAM_SUBMISSION_ENABLED` | `true` |
| `PHASE10_EXAM_POLICY_ENABLED` | `true` |
| `PHASE10_ADMIN_RESULTS_ENABLED` | `true` |
| `PHASE6_ADMIN_DRAFTS_ENABLED` | `true` |
| `PHASE12C_RUNTIME_CONFIG` | `see pack below` |

### ui (7)

| Name | Candidate value / evidence |
|---|---|
| `VITE_PHASE12B_UI_CONFIG` | `see pack below` |
| `VITE_PHASE12C_UI_CONFIG` | `see pack below` |
| `VITE_PHASE11_SHELL_UI` | `true` |
| `VITE_PHASE11_ADMIN_UI` | `true` |
| `VITE_PHASE11_STUDENT_UI` | `true` |
| `VITE_PHASE11_DARK_MODE_UI` | `true` |
| `VITE_PHASE6F_PWA_PREVIEW_UI` | `true` |

## Existing allowlisted packs

### PHASE12B_OWNER_RUNTIME_CONFIG

```json
[
  "PHASE7_PREVIEW_SCHEMA_PREFLIGHT_ENABLED",
  "PHASE8B_OWNER_DRAFT_WRITE_ENABLED",
  "PHASE8B_OWNER_DIRECTORY_RESULTS_ENABLED",
  "PHASE8B_OWNER_DEMO_MUTATIONS_ENABLED",
  "PHASE8B_OWNER_PUBLISH_ENABLED",
  "PHASE8B_OWNER_OBSERVER_MANAGEMENT_PILOT_ENABLED",
  "PHASE8B_OWNER_INVITE_TENURE_PILOT_ENABLED",
  "PHASE8B_OWNER_ROLE_DISCOVERY_PILOT_ENABLED",
  "PHASE8B_OWNER_OBSERVER_APPROVAL_PILOT_ENABLED",
  "PHASE8B_OWNER_NOMINATION_TENURE_PILOT_ENABLED"
]
```

### VITE_PHASE12B_UI_CONFIG

```json
[
  "VITE_PHASE9_STUDENT_CATALOG_UI",
  "VITE_PHASE9_QUESTION_BANK_IMPORT_UI",
  "VITE_PHASE9_QUESTION_BANK_DRAFT_UI",
  "VITE_PHASE9_EXAM_PREVIEW_UI",
  "VITE_PHASE9_EXAM_DRAFT_UI",
  "VITE_PHASE9_EXAM_MANAGE_UI",
  "VITE_PHASE9_EXAM_PUBLICATION_UI",
  "VITE_PHASE10_EXAM_SESSION_UI",
  "VITE_PHASE10_EXAM_SUBMISSION_UI",
  "VITE_PHASE10_ADMIN_RESULTS_UI",
  "VITE_PHASE10_EXAM_POLICY_UI",
  "VITE_PHASE12B_OWNER_WORKSPACE_UI",
  "VITE_PHASE12B_OWNER_ADMIN_UI",
  "VITE_PHASE12B_OWNER_ACCOUNTS_UI",
  "VITE_PHASE12B_OWNER_ROLES_UI",
  "VITE_PHASE12B_OWNER_TRANSFER_UI"
]
```

### PHASE12C_RUNTIME_CONFIG

```json
[
  "PHASE12C_HISTORY_PAGE_ENABLED",
  "PHASE12C_STUDENT_CATALOG_PAGE_ENABLED",
  "PHASE12C_REPORT_RANGE_ENABLED",
  "PHASE12C_PUBLICATION_PAGE_ENABLED",
  "PHASE12C_PUBLICATION_LOOKUP_ENABLED"
]
```

### VITE_PHASE12C_UI_CONFIG

```json
[
  "VITE_PHASE12C_STUDENT_HISTORY_UI",
  "VITE_PHASE12C_STUDENT_CATALOG_UI",
  "VITE_PHASE12C_ADMIN_HISTORY_UI",
  "VITE_PHASE12C_ADMIN_RANGE_UI",
  "VITE_PHASE12C_PUBLICATION_HISTORY_UI",
  "VITE_PHASE12C_PUBLICATION_LOOKUP_UI"
]
```

Do not mix contradictory individual values with packed values. Omit old Preview opt-in, old legacy UI flags, synthetic unit-account flag, same-origin Google PWA flag and transfer reservation at baseline. The transfer flag remains false until independently authorized, exact reservation and recovery evidence. No keys, tokens or checkpoint values in Git or chat.

## Remaining blockers and approval gates

- CI #1163 failed two stale source assertions in nomination UI after intentional exact-host release changes. Fix assertions to verify release explicitly disables legacy nomination entry and Safari copies only the fixed allowlisted URL; retain existing no-token isolation assertions. Re-run exact-head full CI.
- Phase12C parity candidate now wires existing report/history/lookup actions and panels into canonical locked Owner scope, using existing flags and SQL fences; Preview remains unchanged. Exact-head CI and real acceptance pending. Existing Owner modal is not the same as the legacy Phase11 admin shell. Managed account creation/password reset remain private operator Firebase/D1 steps, not in-app. Capacity and list limits unchanged.
- Verify D1 target schema against locally replayed 25-table candidate, fresh backups and restore/count evidence. Separate explicit approval for remote schema, bootstrap and managed account provisioning. No copying Preview history/credentials. Derive independent canonical checkpoint/journal and retain anchor separately. Verify exact Owner identity and provider permissions without exporting secrets.
- Confirm release host OAuth authorized domain, actual Access restriction, correct build/root base, exact target bindings, no conflict in packs, actual variable count <=60. Fresh candidate deployment behind Access only after approval; no automatic Production branch switch.
- Minimal actual acceptance: Owner Google desktop/Safari, student account login/PWA, question import, save/publish, start/save/submit/score/history, account lock/unlock and two-account separation, Owner transfer rehearsal/receipt if needed, offline reconnect and logout. Direct Admin PWA deferred. Confirm rollback to known protected build without resetting authority or losing data.

NO_GO until exact CI, actual environment evidence, and explicit operator decision on parity/acceptance. This document contains no secrets and no remote operations.

## Final acceptance entrance (operator approval required)

CI #1165 failed only at the publication UI source assertion (step 77); both existing publication and report source assertions now require the exact conditional gate for canonical Owner context, while Preview remains unchanged. Additional transport tests verify all four existing reads fail before dispatch by default and require fresh Owner role/proof and final epoch check. Do not mark PASS until exact-head CI confirms all checks. Before any Production changes: confirm complete scope (including operator-managed account creation/password reset), review actual target D1 and latest local backup, exact Firebase signing/reader isolation and authorized domain, independent canonical checkpoint, protected deploy/rollback plan, and actual <=60 variable count. No production deployment or remote mutation in this increment. Live acceptance must use separately provisioned accounts and remain behind Access until explicit release approval.

CI #1166 passed the previously failing publication, report and Phase11 shell tests and reached the Owner diagnostic suite (step 97). This suite reported 58/59 PASS; the single failure expected the old Vite define object without the explicitly derived canonical release boolean. The updated assertion requires preservation of packed UI defines and exactly the derived public boolean; no runtime code changed. Full exact-head CI remains mandatory before moving to live configuration verification. No Production operations performed.

CI #1167 reached step 112/113 after all earlier steps passed, including the 59-case Owner diagnostic suite and local Owner CRUD/transfer suite (64/64). The isolated Miniflare question-bank harness failed during module loading, not a database assertion: its explicit copy list omitted releaseUiHost.mjs, now imported by the shared question-bank validator. Add only that dependency to the same isolated directory used by both final Phase9 Miniflare steps; retain env -i, synthetic fixtures and all tests. No runtime code or remote configuration changed. Exact-head CI pending.
