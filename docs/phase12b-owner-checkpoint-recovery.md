# PR131 — independent transfer reservation and checkpoint recovery

OFFLINE ONLY. PR130 accepted. No migration, new route, remote writes or config activation. Keep transfer pilot OFF. AUTH-02 BLOCKED; NO_GO.

Before any future approved maintenance window, independently retain the current checkpoint from trusted configuration, confirmed nomination/candidate/acceptance timestamp and a fresh unique operation ID. Do not derive the prior checkpoint from the D1 export. Back up Preview, validate binding, retain reservation outside D1/code rollback scope; only one operator and one reservation at a time. Use an isolated checkout and private files. The tool does not authenticate the export, implement a durable remote journal, reserve across multiple files/operators or change Cloudflare configuration.

Export a consistent JSON array (not a Wrangler response envelope), using the fixed read-only query on the exact Preview DB:
```sql
SELECT a.singleton_id,a.owner_uid,a.authority_epoch,a.changed_at,
 r.operation_id,r.nomination_id,r.old_uid,r.new_uid,r.old_epoch,r.new_epoch,r.old_changed_at,r.transferred_at,r.allowed,
 n.nominated_by,n.candidate_uid,n.created_at,n.accepted_at,n.expires_at,n.state,n.code_hash,n.email_hash
 FROM preview_owner_authority a LEFT JOIN preview_owner_transfer_receipts r ON 1=1
 LEFT JOIN preview_owner_nominations n ON n.nomination_id=r.nomination_id
 ORDER BY r.new_epoch LIMIT 101;
```
Private intent JSON exact keys: checkpoint, operationId, nominationId, candidateUid, acceptedAt. Verify consent independently; reserve validates predecessor history, not consent itself. Node 22+:
```
node scripts/phase12b-owner-checkpoint-recovery.mjs reserve intent.json before-history.json reservation.json
node scripts/phase12b-owner-checkpoint-recovery.mjs recover reservation.json after-history.json proposed-checkpoint.json
```
Both commands require new output paths; no overwrite, no network. For a separately authorized future rollout only, the exact compact JSON array in reservation.json (trim trailing newline) must match PHASE8B_OWNER_TRANSFER_RESERVATION in addition to the existing locked checkpoint and transfer flag. Operator must first independently review and retain the reservation and confirm deployment. Client input cannot authorize reservation.

After a transfer attempt, disable transfer flag and retain the locked old checkpoint. Never blindly redispatch on an ambiguous result. Reconcile only exact one-epoch successor, matching predecessor digest, operation ID, nomination ID, candidate and consent timestamp. No matching successor means halt, even if old data remains; no auto-unlock or restore to legacy OFF. Successful offline output is proposed evidence only; recheck fresh target history, independent retention and exact Preview deployment before separately approved config change, require fresh Owner authentication after changedAt. No auto updates. No operation in this PR changes an actual Owner. Existing epoch 100/no-return-original policy unchanged pending review. Multi-operator durable dispatch, remote control plane, rollback protection outside D1, complete UI/role tests and production release remain blocked.

Run from the complete reviewed checkout, including tests/fixtures. The operator history adapter reuses the existing PR86 validator without changing isolated Miniflare fixture imports. No CI test is removed or weakened.
