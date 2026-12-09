# Phase 12B/12C — local Reader acceptance and independent capacity rehearsal

## Operator evidence checkpoint — 2026-12-09

Base staging commit 9fde0ad4ad3411c525501d469a8ab8033d87b50b (PR139). Operator screenshots and confirmations, not direct dashboard access by CI:
- Dedicated Firebase staging Reader, Firebase Authentication Viewer, distinct JSON credential; three server-side lookup settings saved to Preview, private key stored as Secret (operator confirmation 784B).
- 785A/B: Preview redeployment and existing functionality 5/5 reported.
- 787A/B: diagnostic-lookup deployment and configuration 4/4 reported; interactive Owner authentication was not completed.
- 790B: local Reader test 9/9; private-key signing, Google OAuth, email and exact UID lookup (two HTTP 200 responses), account enabled, verified email, validSince present and positive integer format. No UID, email, token, key, key ID or raw user record retained here.
- 791: mode off restored, Preview deployment Success, normal site operation and unchanged Reader settings/Production, 4/4 reported.

Do not equate this with verification of the deployed Cloudflare Secret, signed fresh Owner session, D1 Owner match or runtime role matrix. AUTH-02 remains BLOCKED; NO_GO. No authority transition or reservation. Do not change independent journal head/sequence, epoch, checkpoint or anchor for this evidence-only record. Retain those privately; never publish them in this public repository. No remote data mutation or activation in this PR.

## Independent Phase 12C capacity rehearsal

Extend the existing Miniflare exam integration suite to use current Phase9 publication and Phase10 start/submit/read handlers with 100 unique synthetic identities, cumulative checkpoints 10/20/30/60/100, at most 20 concurrent local tasks in a batch, shuffled question/option scoring, immutable receipt recovery and same-body replay on one student per batch. Verify distinct sessions, exact session/result counts and foreign keys. All keys and identities are synthetic, remote Google JWK calls mocked, only local emulator I/O. Run via existing isolated CI; no dependency/workflow/runtime changes. Pending exact-head CI; no PASS claim until results.

This is functional regression evidence, not Internet concurrency, throughput, latency, D1/Workers quota, or cost measurement. CAP-01 remains NOT_CHECKED for live capacity. Existing 2,000 session cap remains; do not raise or delete history. Before a separate authorized remote test, review current usage and quota headroom and backup/restore, use bounded synthetic-only staging traffic with explicit stop thresholds, no real users. No VPS or paid services authorized. Continue capacity, backup, PWA and data-separation checks while interactive Owner verification is unavailable. Production remains NO_GO.
