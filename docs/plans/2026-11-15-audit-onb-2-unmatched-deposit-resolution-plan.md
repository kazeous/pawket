# Audit ONB-2 — Unmatched verification-deposit resolution (plan for owner review)

Status: **draft, awaiting owner approval.** No code until the owner approves this plan and the decisions in section 3.
Source: pre-deployment audit finding ONB-2 (`docs/AUDIT_REPORT.md`, local), re-checked independently on 2026-11-15.

## 1. Problem

The creator verification deposit is the one place Pawket receives money (decision "Direct-commerce facilitator only" in
`docs/decisions/active-decisions.md`: refundable liability, returned between business days 5 and 7). A matched deposit gets a
refund obligation with a locked destination, reveal, record-refund, a refund window and alerts. An unmatched deposit gets none
of that:

- `reconcile` (`packages/payments/src/verification-deposit-service.ts`) is the only writer of `payments_unmatched_deposits`.
  Nothing lists, resolves or records a refund for these rows, and the owner UI says no refund obligation was created.
- `scanVerificationDepositRefundWindows` (`packages/payments/src/refund-window-worker.ts`) scans only obligations, so the
  liability gauge and alerts leave these rows out.
- Rows in `unknown`, `pending` or `attention_required` block retention minimisation of the applicant's account forever
  (`packages/database/src/retention-repository.ts`).
- `ops/runbooks/unmatched-deposits.md` expects an evidenced manual resolution with a fresh-TOTP proof, but no code records one.
- After the ONB-3 fix (same branch), re-entering one bank transaction no longer adds rows: identical facts return the existing
  record, and different facts are refused with `BANK_TRANSACTION_CONFLICT`. Two gaps are left on purpose for this plan:
  when a transaction is first recorded as unmatched and later matches correctly, the earlier unmatched row stays open; and an
  unmatched row cannot be corrected (for example, adding the source account the owner left out), so a row recorded without a
  source stays at liability `unknown`.

Reachable in production today: reconcile has no mode switch, and onboarding is live once TRUST-1 is fixed.

## 2. Goals and non-goals

Goals: list open unmatched deposits for the owner; record how each was resolved, with a fresh owner step-up, idempotency, an
audit event and immutable evidence; include open rows in the refund-window scan, gauge and alerts; let resolved rows release
retention.

Non-goals: automatic refunds or any fund movement by Pawket; storing a full source account number (only the masked suffix
and fingerprint exist, and that stays so); applicant-facing UI; changing how matched deposits work.

## 3. Decisions for the owner

| ID | Question | Recommendation |
| --- | --- | --- |
| U1 | Which resolution outcomes exist? | `refund_sent` (owner returned the money from the bank; record amount, masked outbound reference, sent time), `covered_by_match` (the same bank transaction later matched a challenge, so its obligation refunds it; the app links the receipt and checks the fingerprint), `attention_required` (cannot refund yet, with a reason; stays open and alerting). Nothing else; in particular no "retained" outcome. |
| U2 | Refund deadline for unmatched rows? | The same business-day 5 to 7 window as obligations, counted from the deposit's `received_at` on the active calendar version, stored on the row when it is created (existing rows get it from a backfill in the migration). |
| U3 | Amount on `refund_sent`? | Must equal the received amount (`actual_amount_vnd`), as for obligations. A different amount goes to `attention_required` with a reason. |
| U4 | Rows with an unidentified source (`pending_review`, liability `unknown`)? | Same three outcomes. The owner identifies the sender from the bank statement outside Pawket; Pawket records only the masked outbound reference, never the sender's full number. |
| U5 | Step-up and freshness? | New action classes `owner.unmatched_deposit_resolve` and `owner.unmatched_deposit_refund`, fresh TOTP like `owner.verification_deposit_reconciliation`. |
| U6 | Can the owner correct an unmatched row? | Yes, one bounded "amend" command: it may only add a missing source (bank and account, stored as fingerprint and masked suffix) or fix the private note, keeps the original facts in the audit trail, and recomputes the liability (`unknown` to `pending`). Amount, reference and received time stay as recorded; a wrong one is resolved as `attention_required` with a reason. |

## 4. Design

- **Migration** (new file after the latest): add `refund_not_before`, `refund_due`, `calendar_version` to
  `payments_unmatched_deposits` (backfilled), and a `payments_unmatched_deposit_resolutions` table: outcome, linked receipt id
  (only for `covered_by_match`), amount, outbound reference fingerprint and masked value, sent time, attention reason, owner,
  session, step-up proof, request id, created time. CHECK constraints mirror `payments_verification_deposit_refunds`; a partial
  unique index allows one terminal resolution per row and one row per outbound reference fingerprint. Extend
  `payments_unmatched_liability_check` with `not_required` for `covered_by_match`. A trigger keeps resolutions append-only and
  allows only `resolution_state` / `refund_liability_state` moves that a resolution row explains.
- **Service** (`verification-deposit-service.ts`): `listUnmatchedDeposits()` (masked data only), `resolveUnmatchedDeposit()`,
  `recordUnmatchedRefund()` and `amendUnmatchedDeposit()` (U6), following the obligation pattern: lock by id, owner step-up inside the transaction,
  idempotency, compare-and-set on state, audit event, outbox event. `covered_by_match` requires a receipt with the same bank
  transaction fingerprint.
- **Worker**: `scanVerificationDepositRefundWindows` adds open unmatched rows to due-soon / due-today / overdue signals and to
  `outstandingAmountVnd`, once per row and stage.
- **Retention**: resolved rows (`sent`, `not_required`) stop protecting the account; open rows keep protecting it.
- **HTTP and step-up**: `GET /api/v1/admin/unmatched-deposits`, `POST /api/v1/admin/unmatched-deposits/{id}/resolve` and
  `/refund`, registered in `apps/web/src/platform/oidc-command-registry.ts`; exact `Origin`, owner check in the handler.
- **Owner UI**: an "Khoản chưa khớp" section in `apps/web/src/app/admin/creator-applications/owner-workbench.tsx` beside the
  refund obligations, with masked suffix, amount, reason, received date, due date and the actions. Vietnamese copy for owner
  review before build.

## 5. Tasks

1. Migration and drizzle schema, with database tests for the constraints and trigger.
2. Service commands with integration tests (each outcome, wrong amount, double resolution, replay, wrong owner proof,
   `covered_by_match` with a different fingerprint refused, concurrent resolve).
3. Refund-window scan, gauge and retention changes with tests.
4. HTTP handlers, routes and step-up registry entries with unit tests.
5. Owner UI section and copy; a Playwright check in the existing owner flow.
6. Update `ops/runbooks/unmatched-deposits.md`, `docs/decisions/active-decisions.md` (U1 to U6) and
   `docs/progress/current-status.md`.

Verification: typecheck, lint, unit suite, the payments and admin integration suites, and an independent read-only check
that tries to break the resolution path before push.
