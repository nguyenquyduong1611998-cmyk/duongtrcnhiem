# PR59 — Firestore deny-first client authority barrier (DRAFT ONLY)

Base: 6fd0f7d1745092cc3c71a186293f45ef5b209714 (PR58 merge). Do not publish the candidate rules to staging or production. No live database or rules changes; no real transfer. Operator reported PR58 acceptance complete. No assumption about current deployed rules, registry membership or IAM state.

## Findings from source review

| Firestore collection | Existing staging privilege/read/write | Direct browser callsites reviewed | Draft behavior |
| --- | --- | --- | --- |
| admins | bootstrap get/create/update/delete, Google user reads own registry; existence grants isAdmin for many single-doc operations | firebaseSync.checkIsCloudAdmin, App auth and cloud callbacks | all client access denied, no registry grant |
| managed_accounts | isAdmin single-doc CRUD, bootstrap list | subscribeToCloudData, syncAccountsToFirestore, mergeAndSyncOnConnect | all denied |
| account_directory | isAdmin get/CRUD, bootstrap list | syncAccountsToFirestore, mergeAndSyncOnConnect, saveSingleAttemptToFirestore | all denied |
| topics and questions | public reads; isAdmin create/update/delete | subscribeTopicsTree, syncSingleTopicToFirestore, syncTopicsToFirestore, mergeAndSyncOnConnect, staging topic probes | public reads remain, all writes denied |
| attempts | Google own reads/create; isAdmin read/update/delete; bootstrap list | subscribeToCloudData, saveSingleAttemptToFirestore, syncAttemptsDiffToFirestore, mergeAndSyncOnConnect | Google own reads only; no legacy writes or cross-user reads |
| honor_entries | Google own read/create; isAdmin get/delete, bootstrap list | subscribeToCloudData, subscribeToPublicUnitData, saveSingleAttemptToFirestore, syncAttemptsDiffToFirestore | Google own reads only; no legacy writes or cross-user reads |
| sync_probes | bootstrap get/create/delete | testStagingAdminWrite | all denied |
| account_sync_probes | fixed synthetic get; bootstrap create/delete | create/read/deleteStagingAccountProbe | only exact non-sensitive fixed-shape synthetic get |
| demo_result_probes | own custom DEMO UID get/create/delete with fixed score; no list/update | stagingResultProbe.ts | same own synthetic probe operations |
| other paths | default deny | unknown / future clients | default deny; no authority mirror grants |

Callsites live primarily in src/utils/firebaseSync.ts and src/App.tsx. App also calls pushAllLocalDataToFirestore and staging probe handlers. A legacy local admin flag or a Firebase token cannot itself override Security Rules. The old rules use isBootstrappedAdmin and isAdmin (admins document existence); a D1 revocation does not remove this separate access. The draft does not read D1, mirror D1 or assign a new Firestore administrator. It uses a positive allowlist of non-privileged operations and denies all other client operations, including direct registry access for the registry member. This is deliberately a **project-wide freeze of direct privileged and legacy grade writes**, not a feature-complete replacement for existing Firestore sync.

## Behavior tests

The separate CI job installs pinned direct test dependency versions (transitive dependencies not lockfile-pinned in this isolated harness) into a temporary folder, copies only the two rules files, local emulator config and test file, and runs the Firebase CLI against a demo-only project on 127.0.0.1:8080. It does not use application config, deployment commands, Firebase credentials, secrets or real user records. See Firebase documentation: https://firebase.google.com/docs/rules/unit-tests and https://firebase.google.com/docs/emulator-suite/connect_firestore.

The emulator tests compare the existing staging Rules with the draft using synthetic fixtures: positive controls show old bootstrap/registry access, then verify old Owner, registry member, candidate, claimed old/new epoch, custom UID and unauthenticated actors cannot perform privileged get/list/create/update/delete, including batch and filtered old-browser queries. Public legacy reads, own Google history read, fixed synthetic account probe and own custom student result probe are tested with negative cross-account and malformed payload cases. This is Rules behavior testing, not a live auth or D1/Firestore transaction test.

## Explicit limitations and activation blockers

- This file is separate from both firestore.staging.rules and firestore.rules. No default Firebase configuration points to it; the test-only config is copied into an isolated temporary folder. No CI deployment step. No application or D1 changes.
- Firestore Security Rules govern client SDK/REST calls, not privileged service-account/Admin SDK/IAM access. Audit IAM, service accounts, data exports and other named databases separately. The staging Firebase project is shared across approved and old clients; Rules cannot be scoped by Pages hostname. No claim that all actual access has been inventoried.
- Public legacy questions already include correctIndex/explanation; preserving existing public reads is not answer secrecy. Never use those records for a protected exam. D1 server-owned DEMO grading is independent. Legacy self-created attempt/honor records are not trusted D1 scores.
- Applying this draft would deny legacy cloud Admin sync, account/topic mutations, admin aggregate Firestore results, direct registry checks and old permission probes, and legacy personal result creation. Existing App checkIsCloudAdmin and subscription/sync logic may show errors or stale cached data; PR59 has not modified UI or cleared caches. Before any live freeze, decide which legacy features to retire/migrate, verify data backups, adapt clients, ensure own learner data continuity and test old cached clients/offline queued writes, both staging hosts and old deployments. Cannot retroactively revoke data already downloaded.
- Proposed sequence: finish inventory of actual deployed staging Rules, registry, Firestore datasets/IAM and old hosts; implement D1-authorized API/client replacements or explicit maintenance freeze, verify independently; approve exact staging-only Rules and a reversible recovery plan separately; deploy deny-first Rules and verify with direct client tests before allowing any D1 Owner change. Never roll back to rules restoring old Owner after transfer without a separately approved safe authority recovery. No simultaneous new/old privileged access. D1 epoch fencing, fresh dual consent, transaction and recovery still required.
- No migration, no new D1 tables/database, no new live Firebase project, no paid upgrade or VPS. CI emulator is temporary local infrastructure, not a provisioned database. No new env vars. PR59 CI success does not authorize publishing the draft.

## Acceptance
Require demo-quiz-ci, firestore-barrier-emulator and Cloudflare Pages on exact PR head before operator-approved merge, then on merge commit verify existing protected Preview unchanged. Operator reads D1 aggregate baseline (16 tables, authority_table absent, one cancelled nomination, one revoked observer, ten DEMO students, five submissions avg 6), verifies old Owner read-only and B on PWA. Actual Firestore rules remain unchanged.
