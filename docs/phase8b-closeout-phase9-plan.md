# PR90 — Phase 8B engineering closeout and Phase 9 implementation plan

Date: 2026-12-03. Reviewed immutable staging baseline: 68d65bd0646008d96bde8886ea8c177cce2efcb4 (PR89 merge). GitHub run 47119440084: demo-quiz-ci, firestore-barrier-emulator and Cloudflare Pages all completed successfully; Miniflare job 144299190128: 64 tests, 64 pass, zero fail. Compared all 168 runtime-scope Git blobs with the inventory manifest; exact match; 24 API route files. These are source and isolated-test findings, not live database, IAM or deployment verification. PR89 OFF-mode device/data acceptance remains pending.

## Decision and scope

Proposed engineering closeout of Phase 8B: stop extending isolated transfer rehearsals; keep all live Owner cutover/transfer capabilities OFF; proceed with independent synthetic question-bank work on staging after acceptance and explicit approval. This does not mark Owner transfer, production readiness, or Firestore retirement as complete. No automatic rollback to legacy after a future transfer. Existing OFF-mode operation is an interim compatibility baseline only, not a final security architecture.

| Component | Evidence at baseline | Status |
| --- | --- | --- |
| Existing Google Admin, DEMO student, D1 exam results | Previously operator-tested in Preview; most recent PR88 acceptance reported 4/4 | Existing synthetic pilot, PR89 acceptance pending |
| Authority bootstrap / lookup / proof | PR62–74 and reviewed runtime modules, opt-in modes | Implemented gated diagnostics; no live authority migration verified |
| Owner-fenced drafts/publication and account/results management | PR75–79, actual routes in local tests | Implemented gated synthetic pilot |
| Observer invitations, consent, approval, role discovery, nomination | PR80–84 | Implemented gated flows; nomination does not transfer Owner |
| Atomic transfer receipts | PR85 draft SQL and test-only fixture | Offline only |
| Cutover admission | PR87, functions/_shared/phase8b-owner-cutover-lock.mjs | Opt-in admission; no live activation verified |
| Independent durable journal / recovery | PR88, tests/fixtures/phase8b-owner-checkpoint-recovery.mjs | Separate local SQLite, no remote store |
| Reserved one-time dispatch transfer | PR89, tests/fixtures/phase8b-owner-reserved-transfer.mjs | Integrated offline rehearsal only |
| Firestore legacy barrier | firestore.owner-barrier.draft.rules, separate emulator | Draft rules; no deployed-rule assertion |

## NO-GO gates for real Owner activation

All remain open unless explicitly evidenced in a subsequent reviewed change and operator acceptance:
1. Approved independent strongly consistent checkpoint store with authentication, monotonic revision/CAS, recovery, access/deletion protections and a verified free-tier resource budget. No VPS requirement. A local file is not a hosted store.
2. Real server-side transaction/dispatch integration; prevent replay, old authority after transition, history-only races, cancellation of consumed nominations and unsafe recovery. Quiesce existing in-flight writes before cutover. A stuck dispatched operation must remain locked until safe recovery evidence exists.
3. Prevent old software deployments, stale configurations and separate Firestore authority from restoring privileges. Inspect actual deployed staging Rules, IAM, registry, old hosts and clients; approve a separate staging-only deny-first barrier deployment and client replacement/retirement plan. Never treat the VITE pause flag or emulator PASS as proof of live denial. Direct privileged service accounts are a separate boundary.
4. Approved D1 Preview backup/restore rehearsal, schema and exact binding checks; authority and receipts SQL are drafts, never execute automatically. Verify live quotas before adding tables. Dedicated least-privilege Firebase lookup account and proof/consent secrets need separate approval.
5. Frontend proof refresh, reauthentication, Owner/Observer UX, transfer confirmation, maintenance and recovery UX; actual PC/iPhone and direct API negative tests. Separate approval for any live transfer and any Production action.
6. Approved data classification, retention, access and incident response. Do not upload internal/restricted question content or real identities/results without appropriate authorization.

Keep current Preview settings unchanged; in particular no new authority mode, CUTOVER lock/checkpoint, lookup or proof/consent secret. Existing OFF-mode is not protection for a completed Owner transfer. Do not provision or deploy anything from this document.

## Phase 9: deployable synthetic question bank (proposed next implementation)

Source findings: functions/_shared/phase6-synthetic-admin-drafts.mjs has four static arithmetic templates, cap 100 drafts and 12 questions; phase6-synthetic-publication.mjs publishes immutable snapshots using those templates. phase5 additive schema already separates public question rows from server-only answer keys and locks published revisions; check its constraints and trigger behavior before reusing it. phase6-student-timed-exam.mjs currently reads ORDER BY order_index LIMIT 13, cap 12. phase6_exam_sessions is immutable and currently does not store a shuffled per-attempt mapping. src/components/QuizFlow.tsx calculates correctness in the client using correctIndex, with Math.random used for attempt ID. Legacy frontend/localStorage/Firestore public content is not a secure source for protected exams. Do not reuse it for the new graded flow.

Proposed milestones (not committed runtime features):
- 9A: inspect actual schema and define bounded question-bank/import contract; build validated synthetic CSV/JSON import preview with row-indexed errors, no partial writes, four distinct options and exactly one valid correct index, Unicode Vietnamese content and explicit limits. No arbitrary file execution. First PR should deliver usable validation, not another purely hypothetical subsystem. Keep answer data out of student projections.
- 9B: authenticated staging-only draft CRUD/import through existing server-side guards, separate answer projection, version conflicts and atomic saves, explicit gates default OFF. Prefer reusing appropriate existing D1 tables/columns when safe; no destructive alterations, no new live tables without explicit approval. Never import from legacy browser cache automatically.
- 9C: explicit publish of validated immutable version with complete private keys; student API returns only question ID/text/options and approved metadata, never correct index, explanation or key. Owner-only import/write; Observer read-only within intended scope; learner and anonymous denial. Offline synthetic tests and controlled Preview with backup, exact CI and separate approval.
- 10A: server-generated per-session random subset without replacement, independent question and option shuffle switches, persisted mapping bound to UID/session/revision, canonical answer mapping for server grading. Reopen/reload/other device gets same assignment and deadline; never reshuffle on refresh. Old sessions/results must remain readable and immutable. Handle concurrent start/submit, time expiry, replay and invalid choices. Existing fixed-order exams remain compatible. Review existing cap and schema before any migration.
- 11: improve PC/mobile UI only after functional acceptance. 12: security, backup restore, quota/load (10–20 concurrent), accessibility/PWA and approved launch.

Do not infer that every existing account, admin API, or exam data set is ready for real use. Phase 9 and 10 development may proceed on synthetic data while Owner cutover remains an explicit NO-GO. Protected live launch remains gated on all relevant identity, authorization, data and operational requirements, even if Owner transfer itself is deferred.

## Review and acceptance

Docs-only change; 168 runtime files unchanged, no schema, rules, code, CI policy, config or data changes. Before merge: exact-head three CI results, PR89 read-only OFF-mode acceptance and explicit merge approval. After merge: verify same staging baseline and three CI results. For this closeout use previously agreed 14-indicator D1 SELECT (16 app tables; authority table absent; nominations 1/cancelled 1/accepted history 1/live 0; invitations 1; admin roles 1/active observers 0/revoked 1; accounts 10/credential version zero 10; submissions 5/average 6), PC Google Admin and iPhone student B read-only checks, pause flag true and Owner mode OFF or absent with both CUTOVER variables absent. If baseline differs, investigate; never automatically repair data. No live migration, real transfer, Firestore rule deployment, production update or paid resource is authorized by PR90.
