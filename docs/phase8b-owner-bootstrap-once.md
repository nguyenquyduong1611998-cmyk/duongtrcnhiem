# PR63 — Owner bootstrap once (offline SQLite rehearsal only)

Base: PR62 merge d6f4ee000a59182dcf53e3a6909a1d18fd7db4d5. Operator reported 3/3 CI (Cloudflare operator-confirmed), 6/6 PC, 8/8 iPhone, 14/14 D1 aggregates. No live Owner table exists according to the operator's read-only check.

## Scope
PR58's offline draft uses CREATE TABLE IF NOT EXISTS and can reseed a deleted row. Keep that historical test fixture unchanged. The new candidate exists only under tests/fixtures, uses strict CREATE TABLE and INSERT, and is exercised inside a local SQLite transaction. It initializes the original bootstrap UID at epoch 1 only on a fresh schema. An existing table (including an empty or malformed table) is an error; no repair, fallback, reset or regrant. A failed seed rolls back schema creation. Existing Observer, invitation and nomination records are preserved. The existing diagnostic rejects an empty authority table. No application source, API, flag, D1 binding, Firebase Rules, or live migration changes.

## Limits and NO-GO
This is not a ready-to-run Cloudflare D1 migration. The SQLite BEGIN IMMEDIATE wrapper is a test harness, not a D1 transaction API. A completely dropped table or restored old snapshot cannot be distinguished from a never-created table by strict CREATE alone; a separately approved durable migration ledger, protected backups, restore checks and independently reviewed recovery procedure remain required. Do not rerun either fixture on live databases. Do not grant Owner authority, alter Firebase permissions, or add any Cloudflare variables.

Before any live bootstrap: verify exact Preview database and backup, prove D1 atomic execution and migration-ledger behavior on disposable local/emulated data, review live Firestore server-side denial and old clients, obtain separate operator approval. Before any actual transfer: fresh authentication/revocation, epoch-bound session and atomic mutation fences, nomination consumption, audit and recovery remain outstanding.

## Acceptance
Six new offline tests and all existing checks must pass on exact PR head. Merge requires explicit approval. After merge verify Preview deployment and unchanged 14 aggregate indicators, Google Admin/student read-only paths and PR60 pause flag. Expected authority_table=0; no migration to perform.
