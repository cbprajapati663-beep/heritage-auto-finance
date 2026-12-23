# Heritage Auto Finance — Firestore Security Specification

## 1. Data Invariants
- All collections default to **deny all** via `match /{document=**} { allow read, write: if false; }`.
- Admin privileges require **either** `request.auth.token.email == 'cbprajapati663@gmail.com' && request.auth.token.email_verified == true` **or** an existing doc in `/admins/$(request.auth.uid)` (with `email_verified == true`). Client writes to `/admins/{adminId}` are strictly blocked.
- Customer PII (`name`, `phone`, `customerName`, `customerPhone`, `dealerPhone`) in `leads`, `renewals`, and `dealerReferrals` can **never** be read, listed, updated, or deleted by non-admin users.
- Public submissions to `leads` and `dealerReferrals` are strictly `create`-only, must enforce exact `hasAll` / `hasOnly` keys, bounded string sizes, phone pattern, allowed enums, `status == 'New'`, `adminNotes` omitted or empty string, and server timestamps (`createdAt == request.time`, `updatedAt == request.time`).
- `renewals` is strictly admin-only for all operations (`get`, `list`, `create`, `update`, `delete`).
- Immutable fields: `createdAt` (all collections) and `createdBy` (`renewals`) cannot change on update.

## 2. The "Dirty Dozen" Attack Payloads (All MUST return PERMISSION_DENIED)
1. **Unauthenticated Lead Scrape**: `LIST /leads` with no auth.
2. **Non-Admin Lead Read**: `GET /leads/lead_01` signed in as `other@example.com` (verified).
3. **Unverified Admin Email Spoof**: `LIST /leads` with `email: "cbprajapati663@gmail.com"`, `email_verified: false`.
4. **Shadow Field Injection on Lead Create**: `CREATE /leads/lead_02` with extra field `isApproved: true`.
5. **Status Skipping on Public Lead Create**: `CREATE /leads/lead_03` with `status: "Sanctioned"`.
6. **Fake Client Timestamp on Lead Create**: `CREATE /leads/lead_04` with `createdAt: "2020-01-01T00:00:00Z"`.
7. **Oversized String DoS on Lead Create**: `CREATE /leads/lead_05` with `message` of length 2000 (> 600).
8. **ID Poisoning**: `CREATE /leads/bad$id!!` with invalid document ID chars.
9. **Public Create on Renewals**: `CREATE /renewals/ren_01` unauthenticated or non-admin.
10. **Self-Admin Escalation**: `CREATE /admins/<uid>` signed in as non-admin.
11. **Admin CreatedAt Mutation**: `UPDATE /leads/lead_01` changing `createdAt`.
12. **Dealer Referral Status Tampering**: `CREATE /dealerReferrals/ref_01` with `status: "Closed"` from public form.
