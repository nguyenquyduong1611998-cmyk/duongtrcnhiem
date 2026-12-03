# PR65 — Local D1 batch atomicity rehearsal (Miniflare only)

Base: PR64 merge 6e6cc40fe23b5f398ee93245f135c266414f5deb. Post-merge GitHub Actions passed and operator confirmed Cloudflare Success. PR64 read-only acceptance remains pending and is required before merging this PR.

## Scope
Use Miniflare's real local D1 binding API, rather than the node:sqlite transaction wrapper, to exercise the strict PR63 fixture. The test runner uses synthetic database IDs, memory-only state, loopback host, no account credentials, no deployment command and no application imports. The fixture's two statements are loaded and verified before execution. A synthetic receipt table models an atomic same-database migration record (not Wrangler's actual migration ledger). D1 batch contains CREATE, INSERT and receipt INSERT; no manual transaction control statements.

Six tests verify success and untouched separate binding, failed seed rollback, late error rollback including unrelated data and receipt, replay denial after changed Owner or deleted row, receipt collision after table deletion, and denial on malformed pre-existing table. Miniflare is installed at a pinned top-level version in an isolated CI temporary directory; transitive dependencies are not lockfile-pinned. No change to website package.json or bun.lock.

Sources: https://developers.cloudflare.com/d1/worker-api/d1-database/#batch and https://developers.cloudflare.com/workers/testing/miniflare/storage/d1/

## Limits / NO-GO
Local D1 results are evidence only for the tested emulator version, not proof of remote D1 execution or Wrangler migration ledger behavior. The receipt lives in the same target database and is not the independent ledger of PR64. Restore or deletion of both receipt and authority table may bypass it; the independently protected reservation/evidence, real target identity, backups, reconciliation and reviewed live procedure remain necessary. Ambiguous outcomes must not be retried automatically. No real D1 migration, extra live table, new flag, Owner grant, endpoint, Firestore deployment or Production change is authorized.

Before merge: PR64 operator read-only acceptance, all three exact-head CI checks, explicit approval. After merge confirm deployment and unchanged aggregate/read-only paths. Before live bootstrap review actual D1 migration mechanism and migration history, independently protected evidence, backup/restore and server-side Firestore denial; separately approve execution. Before transfer complete fresh authentication/revocation, epoch-bound proof, transactional mutation fences, nomination consumption, audit and recovery.
