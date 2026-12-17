# Security Specification — Shahriyar Storage (شەهریار ستۆریج)

## 1. Data Invariants
1. **Admin Authority**: Only the verified bootstrapped admin email (`garmianyagrin@gmail.com` with `email_verified == true`) or UIDs explicitly registered in `/admins/{uid}` can manage `/brands`, `/products`, `/representatives`, `/settings/global`, `/daily_periods`, or read/approve across all `/submissions`.
2. **Representative Isolation & Account State**: Representatives can ONLY be provisioned by an Admin into `/representatives/{repId}`. Only representatives with `status == 'active'` may read active catalog documents (`brands`, `products`), `settings/global`, `daily_periods/{date}`, or create/update their own submissions. Suspended/inactive representatives are immediately blocked at the database layer.
3. **PII Isolation**: Representatives can ONLY `get` their own `/representatives/{repId}` document (`request.auth.uid == repId`). Representatives are strictly forbidden from listing `/representatives` or reading any other representative's profile or submissions.
4. **Submission Uniqueness & Ownership**: Every `/submissions/{submissionId}` document MUST use the deterministic ID `${repId}_${workingDate}` and bind `repId == request.auth.uid` for representative writes. Duplicate submissions for the same representative and working date are structurally impossible.
5. **Working Period Lock Enforcement**: Representatives cannot create or modify a submission for a `workingDate` if `/daily_periods/{workingDate}` exists with `isClosed == true`, or if the submission's `status` is `'approved'` or `'locked'`.
6. **Temporal Integrity & Audit Trail**: All `createdAt`, `updatedAt`, and audit `timestamp` fields MUST equal `request.time`. `createdAt` and `repId` and `workingDate` are immutable after creation. Audit logs under `/submissions/{submissionId}/audit_logs/{logId}` are strictly append-only (`update, delete: if false`) and require `existsAfter` on the parent submission.

## 2. The "Dirty Dozen" Payloads (Adversarial Test Vectors)
1. **Unverified Admin Email Spoof**: User with `email: "garmianyagrin@gmail.com"` and `email_verified: false` attempts to create a brand in `/brands/b1`. Expected: `PERMISSION_DENIED`.
2. **Self-Role Escalation**: Authenticated user attempts to write `/admins/{uid}` or `/representatives/{uid}` to grant themselves admin or active rep privileges. Expected: `PERMISSION_DENIED`.
3. **Rep Catalog Tampering**: Active representative attempts to create/update `/products/p1` or `/brands/b1` or `/settings/global`. Expected: `PERMISSION_DENIED`.
4. **Rep PII Scraping (`list`)**: Active representative runs `list` on `/representatives` to harvest colleague phone numbers and usernames. Expected: `PERMISSION_DENIED`.
5. **Cross-Rep Submission Read/Write**: Representative A attempts to read or overwrite Representative B's submission `/submissions/{repB}_{date}`. Expected: `PERMISSION_DENIED`.
6. **Unscoped Submissions `list`**: Active representative runs `list` on `/submissions` without `where('repId', '==', uid)`. Expected: `PERMISSION_DENIED`.
7. **Duplicate / Poisoned Submission ID**: Active representative attempts to create `/submissions/random_id_123` instead of `${uid}_${workingDate}` to submit twice for the same working date. Expected: `PERMISSION_DENIED`.
8. **Closed Period Write**: Active representative attempts to create or update `/submissions/{uid}_2026-12-08` when `/daily_periods/2026-12-08` has `isClosed: true`. Expected: `PERMISSION_DENIED`.
9. **Terminal Status Bypass**: Active representative attempts to update a submission whose existing `status` is `'approved'` or `'locked'`, or tries to set `status: 'approved'` themselves. Expected: `PERMISSION_DENIED`.
10. **Shadow / Ghost Field Injection**: Active representative sends a valid submission payload with an extra field `{ isApprovedOverride: true }`. Expected: `PERMISSION_DENIED`.
11. **Negative / Zero / Non-Numeric Quantity**: Active representative sends `totalQuantity: -5` or `items: [{ ..., quantity: 0 }]` or `items: []`. Expected: `PERMISSION_DENIED`.
12. **Client-Forged Timestamp / Audit Tampering**: Representative sends `createdAt: Timestamp(2020-01-01)` or attempts to `update` or `delete` an entry in `/submissions/{id}/audit_logs/{logId}`. Expected: `PERMISSION_DENIED`.
