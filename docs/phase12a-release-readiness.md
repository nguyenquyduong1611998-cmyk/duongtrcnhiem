# Phase 12A — release readiness baseline (PR113)

Baseline: e71041e759e571c2678d2a848d839d536711f1d5, staging branch feature/staging-demo-quiz-pilot. Run #998 completed successfully (both GitHub jobs); operator reported Cloudflare Success and PC/iPhone 16/16 Dark Mode acceptance. This is an inventory and risk register, not a penetration test, live database audit or release approval. Production: **NO-GO**.

## Inventory and evidence
- Existing Phase 8B runtime inventory pins 205 Git blobs (17 root, 67 functions, 76 src, 23 serverless SQL files, 11 public, 11 scripts). Its CI test verifies tracked file paths and Git blob hashes, plus 28 endpoint classifications. This is source coverage, not manual review of every file.
- Direct inspection of host/binding guards, auth, Owner diagnostic, Phase 9 catalog/admin routes, Phase 10 session and grading, legacy storage/Firestore, Firebase environment selection, PWA service worker, Vite, package manifest, SQL excerpts and workflow.
- No access to Cloudflare/Firebase operator dashboards, live SQL data or credentials in this audit. No real data or secrets collected. Do not infer deployed rules or applied migrations from repository files. No remote traffic or writes performed.

## Feature and data inventory
| Area | Repository evidence | Release status |
|---|---|---|
| Accounts, Google Admin, Observer, Owner | auth.mjs; Phase 8B inventory and diagnostic; API auth routes | Preview tested; legacy fixed UID and partial cutover remain |
| Question bank, import, editing, shared draft | Phase9QuestionBankImportPanel, phase9-question-bank-draft.mjs and SQL | Preview-only; bounded input and revision CAS |
| Exam creation, edit/copy/delete, publish/withdraw | Phase 9 exam drafts/publication handlers and SQL | Preview-only; immutable snapshots, retired IDs and withdrawal |
| Student timed sessions, shuffled questions/options, submit, grades | phase10/session.js, phase10-exam-session.mjs; Phase 10 SQL | Preview-only; server clock, private mapping, revision fence, immutable receipt |
| Admin results, filter, CSV and own history | phase10-admin-results.mjs; Phase 6 results routes | Preview tested; role and data exposure review required |
| Responsive UI, Dark Mode, PWA | Phase 11 components and CSS, Preview SW/manifest | PC/iPhone acceptance reported; production host/scope not authorized |
| Legacy browser, Firestore and practice | defaultData.ts, storage.ts, firebaseSync.ts, firestore.rules and firestore.staging.rules | Not a trusted production exam path; client pause not a security boundary |

## Configuration inventory (names only, no values/secrets)
- Server: STAGING_AUTH_ENABLED, FIREBASE_PROJECT_ID, FIREBASE_SERVICE_ACCOUNT_EMAIL, FIREBASE_PRIVATE_KEY, AUTH_DB_PREVIEW, AUTH_DB, PHASE4_STAGING_HOSTNAME, PHASE4_PREVIEW_HOST_OPT_IN. Exact host guard and no Preview fallback to AUTH_DB; hashed/other branch aliases deny binding. Unknown environments still require route-specific authorization.
- Owner mode: PHASE8B_OWNER_AUTHORITY_MODE, PHASE8B_OWNER_DRAFT_WRITE_ENABLED; Phase 9 Admin routes currently block non-legacy modes/cutover. Do not enable Owner modes merely to remove fixed UID; plan complete cutover.
- Exam server flags: PHASE9_EXAM_PUBLICATION_ENABLED, PHASE9_STUDENT_CATALOG_ENABLED, PHASE9_EXAM_MANAGE_ENABLED, PHASE10_EXAM_SESSION_ENABLED, PHASE10_EXAM_SUBMISSION_ENABLED, PHASE10_ADMIN_RESULTS_ENABLED, PHASE10_EXAM_POLICY_ENABLED; inspect question-bank/draft flags in respective routes. Client VITE_PHASE9_*, VITE_PHASE10_*, VITE_PHASE11_* and VITE_PHASE8B_PAUSE_LEGACY_FIRESTORE are presentation/compatibility controls, not security boundaries. VITE_FIREBASE_ENV also affects Vite base path. PWA registration gated by HTTPS, staging and exact host.
- .env.example is an old AI Studio template, not a complete deployment manifest. wrangler.toml and firebase.json not found at baseline root via connector; actual dashboard and other configuration must be inspected privately. Never copy production secrets to Preview, client bundles, issues, logs or Git.
- Source configuration is not a claim that flags are enabled in any environment. Capture a redacted name/status matrix later; no credential values or personal identifiers.

## D1 migration inventory
23 SQL files are inventoried, including drafts and seed scripts, not 23 applied migrations or databases. Core tables demo_students, login_attempts, unit_accounts; Phase 5/6 content, attempts, timed exams; Phase 8B roles/authority/transfer; Phase 9 phase9_question_bank_draft, phase9_exam_drafts, phase9_exam_retired_ids, phase9_exam_publications; Phase 10 phase10_exam_sessions, phase10_exam_results and publication session_policy_json. SQL guards immutable publication and result records; never replay all SQL files blindly. Confirm live schema and applied migration history privately, foreign keys, data provenance, backup/restore; do not equate table count with database quota. Session cap of 2000 in source requires capacity/retention review, not automatic removal.

## Release blockers and evidence required
The machine-readable companion is tests/fixtures/phase12a-release-readiness.json. All gates remain BLOCKED or NOT_CHECKED; each requires separate evidence and explicit release approval.
- **AUTH-01 (12B, BLOCKED)** — Synthetic chained password KDF explicitly not approved for real users; require reviewed standard/managed auth and safe credential migration/reset. Exit: verify auth and abuse controls on isolated fixtures; no real credential export Evidence: functions/_shared/auth.mjs.
- **AUTH-02 (12B, BLOCKED)** — Fixed Google Admin UID remains in Phase 9/10 Admin routes and UI; owner epoch pilot is not a complete cutover. Exit: role matrix, owner transfer/revocation and stale token denial across every route Evidence: functions/api/phase9/admin/exam-drafts.js.
- **AUTH-03 (12B, BLOCKED)** — Legacy default accounts, localStorage and Firestore rule schemas coexist; pause is client-only, not a security boundary. Exit: prove no real account/answer exposure or local privileged fallback, review deployed rules and retire legacy paths safely Evidence: src/utils/storage.ts.
- **DEPLOY-01 (12H, BLOCKED)** — Modern exam APIs and PWA are pinned to exact opted-in Preview host; no authorized production design yet. Exit: separate production project/host/flags and credentials, negative cross-environment tests, explicit release approval Evidence: functions/api/phase10/session.js.
- **CAP-01 (12C, NOT_CHECKED)** — Local synthetic rehearsals are not live throughput or quota measurements; Phase 10 session limit is 2000. Exit: measure intended 10–20 concurrency; 30/60/100 offline first, authorized bounded remote test only, review quotas and retention Evidence: functions/_shared/phase10-exam-session.mjs.
- **DATA-01 (12D, NOT_CHECKED)** — SQL migrations and immutable result triggers exist; live schema, current backup and restore evidence are unverified. Exit: privately verify binding, schema, counts, foreign keys, backup and isolated restore; no remote writes Evidence: serverless/d1-phase10b-exam-results.sql.
- **PWA-01 (12E, NOT_CHECKED)** — Preview static cache only; real installed-device auth, update, offline recovery and production scope need release evidence. Exit: PC and iPhone installed PWA; login/logout, offline reconnect, account switch and cache isolation Evidence: public/phase6f-preview-sw.js.
- **DATA-02 (12F, NOT_CHECKED)** — Demo identities, default content and legacy stores must not be promoted or removed by assumption. Exit: private provenance inventory, approved data separation and retention, no deletion without approval Evidence: src/data/defaultData.ts.
- **E2E-01 (12G, NOT_CHECKED)** — Phase 11 acceptance and offline CI do not establish full production end-to-end acceptance. Exit: two roles/two devices; import, draft, publish, start, save, submit, score, history, withdrawal; negative role checks Evidence: src/App.tsx.
- **OPS-01 (12H, NOT_CHECKED)** — Operator evidence ledger deliberately does not authorize deployment; dashboard secrets/bindings/Access/backup/quota remain unverified. Exit: fresh exact-SHA evidence, private configuration verification, rollback and explicit release signoff Evidence: scripts/phase7c-operator-evidence-gate.mjs.

## Sequence
12B security and credential/authority review, 12C capacity and cost, 12D backup/restore, 12E PWA, 12F data separation, 12G end-to-end, 12H deployment design and explicit approval. If hard blockers cannot be resolved within free tier, stop and discuss alternatives; do not bypass. No VPS, no paid service without approval. No changes to live flags, D1, Firebase, Owner, source runtime or Production in this PR. Existing CI plus audit consistency tests only; green CI confirms baseline integrity, never authorizes release. Future phases may update the register with new evidence rather than clearing statuses by assumption.
