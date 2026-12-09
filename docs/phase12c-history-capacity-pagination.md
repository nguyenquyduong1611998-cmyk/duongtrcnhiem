# Phase 12C — capacity constraints and history pagination rehearsal

Baseline: PR140 merge 611454b7ee0dc72f5f5e5165bd171ee7d77d71c7. Actions #1069 and Pages check passed, including the local Phase10 100-student test. CAP-01 remains NOT_CHECKED (live capacity), AUTH-02 BLOCKED, NO_GO. No production, remote configuration, real user traffic, or schema changes.

## Source findings
- Phase9 drafts: 100 simultaneous stored drafts; deleted IDs retired. Publications: 100 lifetime rows, including withdrawn ones (immutable and no-delete triggers). Therefore 100 successful publications can exhaust creation even if none are active.
- Phase10 sessions: 2,000 lifetime records; unique student/publication pair. Session/result deletion and terminal updates prevented by triggers. Student list fails closed at >100 rows, Admin full report fails closed at >2,000. Browser decoders retain matching limits and Admin export/statistics currently operate on complete fetched snapshot. Do not simply raise the creation cap.
- Browser countdown ticks locally; no network request every 250 ms. Save is explicit; network reconnect/retries and auth checks still need live measurement.

## Offline rehearsal and staged implementation
Candidate SQL only in existing release readiness test; real immutable schemas, in-memory SQLite, 101 publications, 21 synthetic students each with 101 sessions, 2,121 immutable expired receipts. Direct fixture insertion deliberately crosses application limits and does not demonstrate current API can accept these numbers. Index candidates: (started_at DESC, session_id ASC) and (student_uid, started_at DESC, session_id ASC). Page size 50 plus one lookahead; cursor from last returned row; stable descending time/ascending ID tie-break. Check exact coverage on stable dataset, owner-scoped student selection, empty list, no duplicate IDs, no deletes, intact foreign keys. No live quota or latency inference.

Next implementation PRs (not enabled here):
1. Review additive indexes and query plans; backup/restore and approve migration separately. Introduce distinct paged read contracts, strict bounded cursor fields with bound SQL parameters; preserve old client contract during rollout. Student scope from verified server identity, credential fence in SQL. Admin page via existing verified Owner proof + SQL fence (each page), host and binding guards. Test stale/revoked proof, cross-account cursor, mixed timestamp ties, empty and malformed pages, role boundaries, no private mapping or answers.
2. Browser paging with identity changes discarding old cursors/results, explicit refresh and bounded memory; global filtered totals and export must not silently represent just the first page. Publication/catalog paging and withdrawn history also required. Live paging is not a transactional snapshot across requests; document refresh semantics and design separate consistent export evidence if needed.
3. Only after paged clients, server routes, backup and capacity tests, choose finite retention/capacity strategy and atomic creation guards. Do not drop no-delete triggers, delete results or raise limits in isolation. Review publication/draft limits together; preserve IDs, receipts and audit chain. No real data removal without explicit approval.

## Read-only operator inventory (Preview only)
Open D1 Metrics, privately note date range, DB size, rows read/written and query latency. If unavailable mark unknown; account-wide Worker and D1 usage must be checked separately. Optional approved SELECT-only D1 console:
```sql
SELECT
 (SELECT COUNT(*) FROM phase9_exam_drafts) AS drafts,
 (SELECT COUNT(*) FROM phase9_exam_publications) AS publications_total,
 (SELECT COUNT(*) FROM phase9_exam_publications WHERE withdrawn_at IS NULL) AS publications_active,
 (SELECT COUNT(*) FROM phase10_exam_sessions) AS sessions_total,
 (SELECT COUNT(*) FROM phase10_exam_results) AS results_total;
```
Do not return IDs, questions, users, keys or backup contents. This is an aggregate inventory, not a measurement of throughput. Capture peak day/traffic pattern and quota headroom before approved bounded remote tests; no automated load against live deployment without a separate plan and authorization. No paid plan or VPS required by this PR.
