# Increment 9 Stage A — Email and In-App Notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Status: OWNER-APPROVED 12/10/2026 with P1–P9 confirmed and the I8 execution setup ("I confirm"). Codex implements, Claude verifies and commits.

**Goal:** Every party to a commission, dispute, refund, report or penalty gets an in-app notice (header bell plus `/notifications`) and, where the spec says so, an email, for every state change and deadline that needs them, with 24-hour reminders, without private content, behind `NOTIFICATIONS_MODE=disabled`.

**Architecture:** A new workspace package `@pawket/notifications` owns three tables, the notice catalog, the Vietnamese notice copy and three services: a materializer (called by the worker after an outbox event's existing handling, before acknowledgement), a maintenance runner (digest emails, reminders, retention; one worker loop every 60 seconds) and an inbox service (used by web routes). Like `@pawket/trust`, it depends only on `@pawket/database` and `@pawket/security` and reads other modules' committed rows directly (the accepted I3 pattern). Email and effective-deadline functions come in through structural ports that `apps/worker` wires (`queueSecurityEmailHandoff`, `effectiveResolutionDeadline`, `readCommissionCompletionDueAt`, `effectiveEnforcementDeadline`). The only domain change is outbox events from the commission refund service.

**Tech Stack:** TypeScript, Next.js 16 App Router, Drizzle ORM and drizzle-kit, PostgreSQL 18, BullMQ/Valkey worker, Vitest, Playwright, zod, existing SMTP security-email handoff.

**Spec:** `docs/plans/2026-10-12-increment-9-notifications-design.md` (owner-approved 12/10/2026), Stage A: §1–§14, §16 (Stage A rows). Binding decisions: `docs/decisions/active-decisions.md` N1–N9, D9, D15, outbox rule, at-least-once email.

## 0. Decisions for the owner to confirm (P1–P9)

Code reading for this plan found places where the spec's logical names do not fit the code, or where it is silent. Each has a recommended default that the tasks assume.

| # | Question | Recommended default |
| --- | --- | --- |
| P1 | How does the refund service announce changes? | One outbox event type `refund.event_recorded.v1` with payload `{ obligationId, refundEventId, action }`, written by the existing `event()` helpers in `commission-refund-port.ts` and `commission-refund-service.ts` for the actions `created`, `destination_entered`, `sent_recorded`, `receipt_confirmed`, `receipt_denied`, `presumed_received`, `resend_required`, `waived`. This replaces the spec §5.4 per-action names. The spec missed `resend_required` (owner requires a new send after "not received"); it becomes a creator notice, action-required, restarting the refund-send clock. |
| P2 | Where does the "refund overdue" notice come from? | From `trust.case_opened.v1` with case kind `refund_overdue` (the resolution scan already opens that case at the effective deadline): creator action-required, buyer informational. No separate `refund.overdue.v1` event. |
| P3 | Does `resolution.fulfillment_frozen.v1` need its own buyer notice? | No. The freeze closes each affected order (`commission.closed.v1` to both parties) and creates a refund obligation (`refund_account_needed`, action-required, to the buyer). A second notice would repeat them. Task 3 has a test proving each affected buyer still gets both. |
| P4 | What identifies the order or case in a notice? | Only the link. Items store a closed-enum `variant` (for example the close reason, tip state or reminder clock) instead of the spec's `labels`. No display names, order titles or references are stored or emailed. This is stricter than spec §12 and removes the per-recipient name lookups. |
| P5 | Which penalties get the appeal-window reminder? | Content hides and restrictions only. A suspended or removed user cannot use the bell or `/help/cases`; their existing `enforcement_notice` email already states the 14-day window and carries the signed link. |
| P6 | How does opening an order clear its message item? | The client thread component posts `POST /api/v1/notifications/read` with `{ orderId }` once on mount. Not during server render, so link prefetching never marks anything read. |
| P7 | How are notification emails made idempotent? | `identity_email_handoffs.source_outbox_event_id` is unique per event, but one event can notify two people and digests and reminders have no event. Notification handoffs leave it null; the item row stores `email_handoff_id` and moves `email_state` to `queued` in the same transaction as the handoff insert. |
| P8 | Who receives owner-queue items? | Every user with an active `owner` row in `identity_role_grants` at materialization time. |
| P9 | Should the money gate be enforced in configuration? | Yes. `resolveIncrementNineEnv` refuses `COMMISSION_PAYMENTS_MODE` other than `disabled` unless `NOTIFICATIONS_MODE=enabled` (D15, N1). CI jobs and test setups that enable commission payments set `NOTIFICATIONS_MODE: enabled`. |

## Global Constraints

- No git writes by the implementer. Claude reviews, verifies against the real suites, and commits. Branch: `claude/i9-stage-a-notifications` from `main` (`710b973` or later).
- New switch `NOTIFICATIONS_MODE` (`disabled` | `enabled`), default `disabled`, in `packages/config/src/increment-nine.ts`. Web and worker in `compose.prod.yaml` and `.env.example` set `disabled`.
- Disabled means: no notification rows written, maintenance does nothing, bell renders nothing, `/notifications` and `/settings/notifications` return not found, every `/api/v1/notifications/*` route returns 404 `{ code: "not_available" }`. Existing emails (`application_outcome`, `creator_status`, `refund_status`, `tip_status`, `enforcement_notice`, `security_notice`) behave exactly as today in both modes.
- Enabling never replays past events.
- Migrations are expand-only, starting at `0060`. Never edit 0000–0059. Generate with `corepack pnpm --filter @pawket/database db:generate --name <name>`, appending hand-written SQL after `--> statement-breakpoint` as in earlier increments.
- New workspace package `@pawket/notifications` (`packages/notifications`, same `package.json`/`tsconfig.json`/`tsup.config.ts` shape as `packages/trust`). Add `COPY packages/notifications/package.json packages/notifications/package.json` to the `Dockerfile` and the dependency to `apps/web/package.json` and `apps/worker/package.json`.
- Fixed values (`NOTIFICATION_POLICY`): `digestDelayMs: 900_000`, `digestSpacingMs: 3_600_000`, `reminderLeadMs: 86_400_000`, `reminderMinimumNoticeMs: 129_600_000` (36 h), `retentionMs: 7_776_000_000` (90 days, items and ledger), `scanIntervalMs: 60_000`, `scanBatch: 200`, `inboxPageSize: 30`, `unreadCap: 99`, `readBatchMax: 30`.
- Notice content: kind, variant and link path only. Never message text, file names, brief or quote text, amounts, bank data, display names, reporter identity, the reported party, owner reasons, evidence or case notes, in rows, outbox payloads, email `templateData`, logs, metrics or errors.
- `link_path` matches `^/[A-Za-z0-9/_-]{1,200}$` and is one of: `/commissions/{orderId}`, `/creator/commissions/{orderId}`, `/admin/cases/{caseId}`, `/help/cases`, `/creator/tips`, `/creator/apply`, `/creator`.
- Recipients: an account with `identity_users.access_status = 'closed'` gets nothing. Any other status, including `access_suspended`, gets every notice it is party to (spec §12 as amended).
- Party POST/PUT routes keep the existing boundary: same `origin` as `APP_BASE_URL`, not `sec-fetch-site: cross-site`, no query string. Responses use `commissionJson` private headers.
- UI and email copy is Vietnamese; docs, specs and code comments are English.
- New browser specs go in `apps/web/playwright.increment-six.config.ts` `testMatch` and in `testIgnore` of `apps/web/playwright.config.ts`. The new readiness key is added to the expectation in `apps/web/tests/increment-three-acceptance.playwright.ts` (both were CI failures on PR #39).

Test commands used below:

- Unit: `corepack pnpm exec vitest run --config vitest.config.ts <file>`
- Integration: `TEST_DATABASE_URL=postgresql://pawket:pawket_dev_only@127.0.0.1:5432/pawket_test corepack pnpm exec vitest run --config vitest.integration.config.ts <file>`
- Type check: `corepack pnpm -r --if-present typecheck`

## Review Focus

1. **Duplicate delivery:** an outbox job retried after the materializer committed but before acknowledgement, two worker processes taking the same job, and two overlapping maintenance runs must each still give exactly one item per recipient and at most one email. Tested in Task 3 (`replaying a materialized event creates no second item or handoff`) and Task 5 (`two concurrent digest runs queue one email`, two connections, `FOR UPDATE SKIP LOCKED`).
2. **A reminder after the action is done:** a buyer who accepts a quote, or a creator who sends a refund, between candidate discovery and the reminder write must not get "due in 24 hours" or "missed". Tested in Task 6 (`no reminder when the action commits after discovery`, two connections).
3. **Moved deadlines:** a resolution pause, an owner deadline extension or a `resend_required` gives a new effective deadline, so the reminder re-arms once for the new deadline and never fires twice for the old one. Tested in Task 6 (`pause moves the deadline and re-arms one reminder`, `extension re-arms`) and Task 4 (`resend_required restarts the refund-send clock`).
4. **Wrong recipient:** a reporter must never be told about the reported party; a statement by the owner reaches both parties and nobody else; a hide notice reaches only `content_owner_user_id`; a closed account gets nothing even when it is a party. Tested in Task 3 (`recipient matrix`) and Task 2 (leak test).
5. **Switch flip:** with `NOTIFICATIONS_MODE` turned off while digests are pending, nothing is emailed; turning it back on sends no backlog of past events but does pick up open clocks. Tested in Task 5 (`disabled maintenance queues nothing`) and Task 6 (`enabling picks up an open clock once`).

---

## File map

| Area | Create | Modify |
| --- | --- | --- |
| Config | `packages/config/src/increment-nine.ts`, `packages/config/tests/increment-nine.test.ts` | `packages/config/src/index.ts`, `packages/config/package.json` (export), `compose.prod.yaml`, `.env.example`, `.github/workflows/verify.yml`, `Dockerfile` |
| Database | `packages/database/src/schema/notifications.ts`, migration `0060_increment_9_notifications.sql`, `packages/database/tests/notifications-schema.integration.test.ts` | `packages/database/src/schema/index.ts`, `packages/database/src/schema/identity-core.ts` (handoff purpose check) |
| Notifications | `packages/notifications/{package.json,tsconfig.json,tsup.config.ts}`, `packages/notifications/src/{index,policy,catalog,copy,recipients,materializer,maintenance,clocks,inbox-service,ports}.ts` | — |
| Identity | — | `packages/identity/src/security-email.ts` (`notification` purpose) |
| Payments | — | `packages/payments/src/commission-refund-port.ts`, `packages/payments/src/commission-refund-service.ts` |
| Worker | `apps/worker/src/notification-wiring.ts`, `apps/worker/src/refund-events.ts`, `ops/runbooks/notifications.md` | `apps/worker/src/{worker-runtime,worker-health,security-email,index}.ts`, `ops/alerts/<file holding PawketTrustEnforcementScanStale>`, `packages/observability/src/metrics.ts` |
| Web | `apps/web/src/platform/notification-http.ts`, `app/api/v1/notifications/{route.ts,summary/route.ts,read/route.ts,preferences/route.ts}`, `app/notifications/page.tsx`, `app/settings/notifications/page.tsx`, `apps/web/src/ui/notifications/{notification-bell,notification-inbox,notification-preferences,notification-client}.tsx/.ts` | `apps/web/src/platform/runtime.ts`, `apps/web/src/ui/account-session-control.tsx`, `apps/web/src/ui/commissions/commission-thread.tsx`, `apps/web/src/app/settings/security/page.tsx` (link) |
| Tests | `apps/web/tests/notifications.playwright.ts`; unit and integration files named per task | `apps/web/playwright.config.ts`, `apps/web/playwright.increment-six.config.ts`, `apps/web/tests/increment-six-global-setup.ts`, `apps/web/tests/increment-three-acceptance.playwright.ts`, `apps/worker/tests/security-email.test.ts` |

---

### Task 1: Switch, package and schema

**Files:**
- Create: `packages/config/src/increment-nine.ts`, `packages/config/tests/increment-nine.test.ts`, `packages/notifications/{package.json,tsconfig.json,tsup.config.ts,src/index.ts,src/policy.ts}`, `packages/database/src/schema/notifications.ts`, migration `0060_increment_9_notifications.sql`, `packages/database/tests/notifications-schema.integration.test.ts`
- Modify: `packages/config/src/index.ts`, `packages/config/package.json`, `compose.prod.yaml` (web and worker), `.env.example`, `.github/workflows/verify.yml` (every job that sets `COMMISSION_PAYMENTS_MODE` other than `disabled` also sets `NOTIFICATIONS_MODE: enabled`), `apps/web/tests/increment-six-global-setup.ts` (same rule), `Dockerfile`, `apps/web/package.json`, `apps/worker/package.json`, `packages/database/src/schema/{index,identity-core}.ts`, `packages/identity/src/security-email.ts`

**Interfaces:**
- Produces in `increment-nine.ts`: `incrementNineEnvShape = { NOTIFICATIONS_MODE: z.enum(["disabled","enabled"]).default("disabled") }`; `type NotificationsMode`; `class IncrementNineConfigError`; `resolveIncrementNineEnv(parsed: Parsed & { COMMISSION_PAYMENTS_MODE: CommissionPaymentsMode }): { NOTIFICATIONS_MODE }`, failing with field `COMMISSION_PAYMENTS_MODE`, reason `requires NOTIFICATIONS_MODE=enabled` (P9). Merged into `packages/config/src/index.ts` the same way as increment eight.
- Produces in `policy.ts`: `type NotificationsMode = "disabled" | "enabled"` (declared locally so the package depends only on `@pawket/database` and `@pawket/security`); `type NotificationSourceEvent = Readonly<{ outboxEventId: string; eventType: string; eventVersion: number; aggregateType: string; aggregateId: string }>` (structurally compatible with `SystemOutboxJob`); `NOTIFICATION_POLICY` (values in Global Constraints, frozen); `NOTIFICATION_CATEGORIES = ["orders","messages","deliveries","disputes_refunds","moderation","owner_queue","tips","account"] as const`; `OPTIONAL_EMAIL_CATEGORIES = ["orders","messages","deliveries","disputes_refunds","moderation","owner_queue"] as const`; `NOTIFICATION_CHANNELS = ["email"] as const`; `NOTIFICATION_CLOCKS = ["request_response","quote_acceptance","payment","delivery_due","review_window","proposal_response","dispute_response","late_claim_response","refund_send","refund_confirm","appeal_window"] as const`; `class NotificationError extends Error { code: "not_available" | "invalid_request" | "dependency_unavailable" }`.
- Produces: `SecurityEmailPurpose` gains `"notification"`.

**Schema (0060):**
- `notifications`: `id uuid pk`, `recipient_user_id text fk identity_users not null`, `kind text not null` (check against the full `NOTIFICATION_KINDS` list from Task 2's Interfaces, written into 0060 now), `variant text null check ~ '^[a-z_]{1,40}$'`, `category text not null check in NOTIFICATION_CATEGORIES`, `action_required boolean not null`, `subject_type text not null check in ('commission_order','commission_proposal','commission_dispute','commission_late_payment_claim','commission_refund_obligation','trust_case','trust_content_hide','trust_penalty','trust_appeal','trust_report','tip','creator_application','creator_capability','verification_deposit')`, `subject_id text not null`, `link_path text not null` (pattern check), `collapse_key text null check ~ '^messages:[0-9a-f-]{36}$'`, `collapsed_count int not null default 1 check >= 1`, `last_sequence int null` (thread sequence of the newest collapsed message; not null iff `collapse_key` is not null), `source_key text not null`, `email_state text not null check in ('none','pending','queued','suppressed','attention_required')`, `email_due_at timestamptz null`, `email_queued_at timestamptz null`, `email_handoff_id uuid null fk identity_email_handoffs`, `created_at`, `updated_at`, `read_at` (all timestamptz). Checks: `email_due_at is not null` iff `email_state = 'pending'`; `email_handoff_id is not null` iff `email_state in ('queued','attention_required')`; `read_at >= created_at`. Unique (`source_key`, `recipient_user_id`). Partial unique (`recipient_user_id`, `collapse_key`) where `collapse_key is not null and read_at is null`. Indexes: (`recipient_user_id`, `created_at desc`, `id desc`); (`recipient_user_id`) where `read_at is null`; (`email_due_at`) where `email_state = 'pending'`; (`created_at`) for retention.
- `notification_preferences`: `user_id text fk`, `category text check in OPTIONAL_EMAIL_CATEGORIES`, `channel text check in ('email')`, `updated_at`; primary key (`user_id`, `category`, `channel`). A row means "off".
- `notification_reminders`: `id uuid pk`, `subject_type`, `subject_id`, `clock text check in NOTIFICATION_CLOCKS`, `stage text check in ('due_24h','missed')`, `effective_deadline timestamptz not null`, `created_at`. Unique (`subject_type`, `subject_id`, `clock`, `stage`, `effective_deadline`).
- `identity_email_handoffs_purpose_check` is dropped and re-added with `'notification'` added.

- [ ] **Step 1: Write the failing tests**
  - `increment-nine.test.ts`: `NOTIFICATIONS_MODE defaults to disabled`; `rejects values other than disabled and enabled`; `refuses commission payments without notifications` (`COMMISSION_PAYMENTS_MODE: "manual_only"`, `NOTIFICATIONS_MODE: "disabled"` throws `IncrementNineConfigError` naming `COMMISSION_PAYMENTS_MODE`); `allows commission payments with notifications enabled`.
  - `notifications-schema.integration.test.ts`: `pending email requires email_due_at`; `queued email requires a handoff id`; `only one unread collapsed item per recipient and order` (second insert with the same `collapse_key` raises 23505; after `read_at` is set a new one inserts); `source key is unique per recipient`; `link_path rejects //evil.example and absolute URLs`; `handoff purpose accepts notification`.
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL (module and tables missing).
- [ ] **Step 3: Implement config, the package skeleton, schema and migration 0060.**
- [ ] **Step 4: Run the tests, `corepack pnpm compose:validate` and `corepack pnpm docker:context:validate`.** Expected: PASS; compose shows `NOTIFICATIONS_MODE: disabled` in web and worker.
- [ ] **Step 5: Commit** — `feat(notifications): add the notifications switch, package and tables`

---

### Task 2: Notice catalog, copy and the notification email

**Files:**
- Create: `packages/notifications/src/catalog.ts`, `packages/notifications/src/copy.ts`, `packages/notifications/tests/catalog.test.ts`, `packages/notifications/tests/copy-leak.test.ts`
- Modify: `apps/worker/src/security-email.ts` (subject and content for `notification`), `apps/worker/src/worker-runtime.ts` (add `"notification"` to the purpose allowlist of `identity.security_email.requested.v1`), `packages/observability/src/metrics.ts` (purpose label `notification`; new `recordNotificationOperation({ operation, outcome, count? })` with operations `materialize | email | digest | reminder | retention` and bounded outcomes), `apps/worker/tests/security-email.test.ts`

**Interfaces:**
- Produces in `catalog.ts`:
  - `NOTIFICATION_KINDS` (closed list): `order_requested`, `order_quoted`, `order_payment_due`, `order_transfer_claimed`, `order_in_progress`, `order_delivered`, `order_completed`, `order_closed`, `order_messages`, `draft_sent`, `draft_responded`, `proposal_received`, `proposal_ended`, `dispute_opened`, `dispute_statement`, `dispute_closed`, `ruling_recorded`, `ruling_corrected`, `late_claim_filed`, `late_claim_ended`, `refund_account_needed`, `refund_owed`, `refund_send_due`, `refund_sent`, `refund_not_received`, `refund_resend_required`, `refund_settled`, `refund_overdue`, `content_hidden`, `content_restored`, `penalty_applied`, `penalty_ended`, `appeal_received`, `appeal_decided`, `report_received`, `report_closed`, `owner_case_opened`, `tip_status`, `tip_transfer_claimed`, `account_application`, `account_creator_status`, `account_deposit_refund`, `reminder_due`, `deadline_missed`.
  - `type NoticeDraft = Readonly<{ recipientUserId: string; kind: NotificationKind; variant: string | null; category: NotificationCategory; actionRequired: boolean; subjectType: string; subjectId: string; linkPath: string; collapseKey?: string; email: "now" | "digest" | "never" }>`. `email: "never"` is used for kinds whose email already exists (tips, account, suspension/removal penalties).
  - `orderLink(role: "buyer" | "creator", orderId: string): string`, `caseLink(caseId: string): string`, `isNotificationLinkPath(value: string): boolean`.
- Produces in `copy.ts`: `renderNotice(kind: NotificationKind, variant: string | null): { title: string; body: string; actionLabel: string }` (Vietnamese; one line each; `body` explains what happens next and, for action-required kinds, by when in words like "trong 24 giờ" without dates or amounts); `subjectForCategory(category: NotificationCategory): string` with:
  - `orders`: "Cập nhật đơn đặt vẽ trên Pawket"
  - `messages`: "Tin nhắn mới trên Pawket"
  - `deliveries`: "Cập nhật bản nháp trên Pawket"
  - `disputes_refunds`: "Cập nhật khiếu nại hoặc hoàn tiền trên Pawket"
  - `moderation`: "Thông báo kiểm duyệt Pawket"
  - `owner_queue`: "Có việc mới trong hàng chờ Pawket"
  - `tips`: "Cập nhật tip Pawket"
- Worker: `templateData` for purpose `notification` is exactly `{ kind, variant, category, linkPath }` (`variant` is `""` when null). The worker validates each against `NOTIFICATION_KINDS`, the variant pattern, `NOTIFICATION_CATEGORIES` and `isNotificationLinkPath`, and refuses the handoff otherwise. The email has `renderNotice` title and body, one button with `actionLabel` to `safePawketLink(appBaseUrl, linkPath)`, and a footer link "Quản lý thông báo" to `/settings/notifications`.

- [ ] **Step 1: Write the failing tests**
  - `catalog.test.ts`: `every kind renders a title, body and action label`; `link helpers produce the documented paths` (`orderLink("creator", id)` → `/creator/commissions/{id}`); `isNotificationLinkPath refuses //host, https:, backslashes, query strings and paths outside the allowlist`.
  - `copy-leak.test.ts`: for every kind and every variant used in Tasks 3–6, `renderNotice` and the worker email HTML and text contain none of the marker strings `MARKER-MESSAGE-BODY`, `MARKER-FILE.png`, `9704229999999999`, `MARKER-REPORTER`, `MARKER-OWNER-REASON`, `MARKER-DISPLAY-NAME` (the test passes them as unexpected `templateData` keys and checks they are refused or ignored).
  - `security-email.test.ts`: `renders a notification email with the category subject and a same-origin button`; `refuses a notification with an unknown kind or an absolute link`.
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL.
- [ ] **Step 3: Implement the catalog, copy, worker email content and metrics.**
- [ ] **Step 4: Run the tests and `apps/worker/tests`.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(notifications): add the notice catalog, Vietnamese copy and notification email`

---

### Task 3: Materializer for order, resolution, trust, tip and account events

**Files:**
- Create: `packages/notifications/src/recipients.ts`, `packages/notifications/src/materializer.ts`, `packages/notifications/src/ports.ts`, `apps/worker/src/notification-wiring.ts`, `packages/notifications/tests/materializer.integration.test.ts`, `packages/notifications/tests/recipients.integration.test.ts`
- Modify: `apps/worker/src/worker-runtime.ts` (call the materializer after the existing branch and before `acknowledge`), `apps/worker/src/index.ts` (wiring), worker runtime tests

**Interfaces:**
- Produces in `ports.ts`:
  - `NotificationEmailPort = { queue(tx: PawketTransaction, input: { notificationId: string; userId: string; kind: NotificationKind; variant: string | null; category: NotificationCategory; linkPath: string; at: Date }): Promise<{ handoffId: string; outcome: "queued" | "attention_required" }> }`. The worker implementation reads `findOperationalEmailUser`, then calls `queueSecurityEmailHandoff` (purpose `notification`, no `sourceOutboxEventId`, P7) or `recordSecurityEmailAttentionRequired` with `failureCode: "no_verified_destination"`.
  - `NotificationDeadlinePort = { resolution(tx, deadline: Date): Promise<Date | null>; completion(tx, order: { reviewEndsAt: Date; completionFloorAt: Date | null }): Promise<Date | null>; enforcement(tx, deadline: Date): Promise<Date | null> }` (used in Task 6).
- Produces in `materializer.ts`: `NOTIFICATION_SOURCE_EVENTS: ReadonlySet<string>`; `createNotificationMaterializer(input: { db: PawketDatabase; mode: NotificationsMode; email: NotificationEmailPort; now?: () => Date; idFactory?: () => string })` returning `materialize(event: NotificationSourceEvent): Promise<{ created: number; emailed: number }>`. It returns `{0,0}` when disabled or the event type is not in the set.
- Produces in `recipients.ts`: `resolveNotices(tx: PawketTransaction, source: CommittedOutboxRow): Promise<readonly NoticeDraft[]>`, where `CommittedOutboxRow` is the `system_outbox` row read by id.

Behaviour:
- The materializer reads the committed `system_outbox` row by `event.outboxEventId` and refuses a mismatch of type, version, aggregate type or aggregate id (same rule as `resolveTipNotificationContext`). Recipients come from committed rows, never from the job payload.
- In one transaction per event: for each draft, skip a recipient whose account is closed; insert with `source_key = outboxEventId` (`on conflict do nothing`); for an inserted row with `email: "now"`, apply preferences (`action_required` ignores them; an "off" row gives `suppressed`) and call `email.queue` (`queued` or `attention_required` with the handoff id). Rows with `email: "never"` get `none`. `email: "digest"` is Task 5; until then `commission.message_sent.v1` is not in the set.
- Recipient table (spec §6 as amended by P1–P5). Order roles come from `commission_orders.buyer_user_id` and `creator_user_id`; buyer links use `/commissions/{orderId}`, creator links `/creator/commissions/{orderId}`.
  - `commission.requested.v1` → creator `order_requested` A. `commission.quoted.v1` → buyer `order_quoted` A. `commission.awaiting_payment.v1` → buyer `order_payment_due` A. `commission.transfer_claimed.v1` → creator `order_transfer_claimed` A. `commission.in_progress.v1` → both `order_in_progress` I. `commission.delivered.v1` → buyer `order_delivered` A. `commission.completed.v1` → both `order_completed` I. `commission.closed.v1` → both `order_closed` I, variant = the event's `reason` (null if it does not match the variant pattern). `commission.confirmed.v1` → nobody (covered by `in_progress`).
  - `commission.submission_sent.v1` with `kind = "draft"` → buyer `draft_sent` I (`deliveries`). `commission.submission_responded.v1` → creator `draft_responded` I, variant = `response`.
  - `resolution.proposal_made.v1` → the role opposite `proposer_role`, `proposal_received` A. `resolution.proposal_ended.v1` → both, `proposal_ended` I, variant = state.
  - `resolution.dispute_opened.v1` → the role opposite `opener_role`, `dispute_opened` A. `resolution.dispute_statement_added.v1` → if `author_role = 'owner'` both parties, else the other party, `dispute_statement` I. `resolution.dispute_closed.v1` → both, I, variant = state.
  - `resolution.ruling_recorded.v1` → both `ruling_recorded` A. `resolution.ruling_corrected.v1` → both `ruling_corrected` A.
  - `resolution.late_claim_filed.v1` → creator `late_claim_filed` A. `resolution.late_claim_ended.v1` → both I, variant = state.
  - `resolution.fulfillment_frozen.v1` → nobody (P3).
  - `trust.case_opened.v1` → every active owner (P8) `owner_case_opened` I (`owner_queue`), variant = case kind, link `/admin/cases/{caseId}`. Refund-overdue parties are added in Task 4.
  - `trust.report_received.v1` → `trust_reports.reporter_user_id` when not null, `report_received` I. `trust.report_case_closed.v1` → every distinct non-null reporter on that case, `report_closed` I. Link `/help/cases`.
  - `trust.content_hidden.v1` → `trust_content_hides.content_owner_user_id`, `content_hidden` A. `trust.content_restored.v1` → same user, I.
  - `trust.penalty_applied.v1` → subject; `warning` and `restriction` are `penalty_applied` A with email; `suspension` and `removal` are `penalty_applied` with `email: "never"`; variant = penalty kind. `trust.penalty_ended.v1` → subject `penalty_ended` I.
  - `trust.appeal_submitted.v1` → `trust_appeals.appellant_user_id` `appeal_received` I. `trust.appeal_decided.v1` → appellant `appeal_decided` A, variant = decision.
  - `tip.notification_available.v1` → `creatorUserId` from the committed payload, `tip_status`, `email: "never"`, variant = state, link `/creator/tips`. `tip.transfer_claimed.v1` → the tip's creator, `tip_transfer_claimed` A (`tips`).
  - `creator.application_outcome_email.v1` → applicant `account_application` `email: "never"`, link `/creator/apply`. `creator.capability_outcome_email.v1` → user `account_creator_status` `email: "never"`, link `/creator`. The `payments.verification_deposit_refund_*` events and `payments.receiving_account_control_verified.v1` → applicant (via `findRefundEmailContext`) `account_deposit_refund` `email: "never"`, link `/creator/apply`.
- Worker hook: `if (notifications && NOTIFICATION_SOURCE_EVENTS.has(type)) await notifications.materialize(job.data)` runs after the existing branch for that event succeeds. For trust events it runs in the `SAFE_DOMAIN_EVENTS` path. Failure throws `Notification materialization failed` so BullMQ retries; metrics `recordNotificationOperation({ operation: "materialize", outcome })`.

- [ ] **Step 1: Write the failing tests**
  - `recipients.integration.test.ts` (`recipient matrix`): one case per row above, built on `packages/resolutions/tests/integration-fixture.ts`, `packages/trust/tests/report-fixture.ts` and `packages/trust/tests/penalty-test-fixture.ts`, asserting recipient ids, kind, variant, action flag, category and link. Plus: `a reporter never receives a notice about the reported party`; `an owner statement reaches both parties only`; `a freeze gives each affected buyer order_closed and refund_account_needed` (P3, completed in Task 4; mark `todo` until then and turn it on in Task 4).
  - `materializer.integration.test.ts`: `disabled mode writes nothing`; `replaying a materialized event creates no second item or handoff`; `action-required ignores an email opt-out`; `informational respects an email opt-out and records suppressed`; `unverified address gives attention_required and the item still exists`; `closed account gets nothing`; `suspended account still gets order notices`; `a job payload that differs from the committed row is refused`; `a materializer failure leaves the order, dispute and refund rows unchanged` (inject a throwing email port).
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL.
- [ ] **Step 3: Implement recipients, the materializer, the worker email port and the hook.**
- [ ] **Step 4: Run the tests, `apps/worker/tests` and the resolution and trust integration suites.** Expected: PASS, and the existing suites unchanged.
- [ ] **Step 5: Commit** — `feat(notifications): materialize notices for order, dispute, trust, tip and account events`

---

### Task 4: Refund outbox events and refund notices

**Files:**
- Create: `apps/worker/src/refund-events.ts`, `packages/payments/tests/commission-refund-outbox.integration.test.ts`
- Modify: `packages/payments/src/commission-refund-port.ts` and `packages/payments/src/commission-refund-service.ts` (both `event()` helpers), `apps/worker/src/worker-runtime.ts` (validate `refund.event_recorded.v1`), `packages/notifications/src/recipients.ts`, `packages/notifications/src/materializer.ts`, `packages/notifications/tests/recipients.integration.test.ts`

**Interfaces:**
- Produces: `REFUND_OUTBOX_ACTIONS = ["created","destination_entered","sent_recorded","receipt_confirmed","receipt_denied","presumed_received","resend_required","waived"] as const` exported from `@pawket/payments`. Each `event()` helper generates the `commission_refund_events.id` itself and, for these actions, inserts `refund.event_recorded.v1` (`aggregateType: "commission_refund_obligation"`, `aggregateId: obligationId`, payload `{ obligationId, refundEventId, action }`, `occurredAt` = the event's `occurred_at`) in the same transaction (P1).
- Produces in `refund-events.ts`: `validateRefundOutboxEvent(db, event: SystemOutboxJob): Promise<void>`, which checks that the committed refund event row exists with the same obligation, action and `occurred_at`, as `validateCommissionOutboxEvent` does.

Recipients (added to `recipients.ts`):
- `created` → buyer `refund_account_needed` A; creator `refund_owed` I.
- `destination_entered` → creator `refund_send_due` A.
- `sent_recorded` → buyer `refund_sent` A.
- `receipt_denied` → creator `refund_not_received` A.
- `resend_required` → creator `refund_resend_required` A.
- `receipt_confirmed`, `presumed_received`, `waived` → both `refund_settled` I, variant = action.
- `trust.case_opened.v1` with case kind `refund_overdue` → also creator `refund_overdue` A and buyer `refund_overdue` I (P2), resolved through the case's `source_id` obligation.
- All refund links go to the order page for the recipient's role.

- [ ] **Step 1: Write the failing tests**
  - `commission-refund-outbox.integration.test.ts`: `each listed action writes one refund.event_recorded.v1 in the same transaction` (roll back the transaction and see neither the refund event nor the outbox row); `destination_revealed, deadline_extended, amount changes and destination_purged write no outbox event`; `payload carries ids and action only` (no amount, bank, account or holder keys).
  - Recipient matrix rows for every action above and the refund-overdue case; turn on the P3 freeze test from Task 3; `resend_required restarts the refund-send clock` (asserted in Task 6's clock reader once it exists; here assert the notice).
  - Worker: `refund.event_recorded.v1 with a mismatched action is refused`.
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL.
- [ ] **Step 3: Implement the outbox writes, validator and recipients.**
- [ ] **Step 4: Run the tests plus the payments and resolutions integration suites.** Expected: PASS; no Stage A refund test changes behaviour.
- [ ] **Step 5: Commit** — `feat(payments): announce commission refund changes for notifications`

---

### Task 5: Message digest and notification maintenance

**Files:**
- Create: `packages/notifications/src/maintenance.ts`, `packages/notifications/tests/digest.integration.test.ts`, `packages/notifications/tests/retention.integration.test.ts`
- Modify: `packages/notifications/src/materializer.ts` (add `commission.message_sent.v1`), `packages/notifications/src/inbox-service.ts` (create the file with `markNotificationsRead` only; Task 7 adds the service), `apps/worker/src/worker-runtime.ts` (maintenance loop), `apps/worker/src/index.ts`

**Interfaces:**
- Produces: `createNotificationMaintenance(input: { db; mode; email: NotificationEmailPort; deadlines: NotificationDeadlinePort; now?; idFactory?; batch?: number })` returning `runOnce(): Promise<{ digestsQueued: number; digestsDeferred: number; remindersCreated: number; deleted: number }>`. In this task `remindersCreated` is always 0.
- Produces in `inbox-service.ts`: `markNotificationsRead(db: PawketDatabase, input: { userId: string; target: { ids: readonly string[] } | { all: true } | { orderId: string }; at: Date }): Promise<number>`. Marking an item with `email_state = 'pending'` read moves it to `suppressed` and clears `email_due_at`.

Behaviour:
- `commission.message_sent.v1` → the party who is not `commission_messages.author_user_id`. Replay safety uses the payload's thread `sequence` (validated against `commission_thread_entries` by the existing commission validator): if any item for (`recipient`, `messages:{orderId}`), read or unread, has `last_sequence >= sequence`, the event is ignored. Otherwise, if an unread item exists, set `collapsed_count + 1`, `last_sequence = sequence`, `updated_at = at`; else insert a new item (`order_messages` I, `messages`) with `source_key = outboxEventId`, `last_sequence = sequence`, `email_state = 'pending'` and `email_due_at = at + digestDelayMs`, or `suppressed` if the recipient turned `messages` email off. Lock the open item `FOR UPDATE` (or rely on the partial unique index and retry once on 23505) so two concurrent message jobs for one order cannot both insert.
- Digest step: select `email_state = 'pending' and email_due_at <= now and read_at is null` ordered by `email_due_at`, `FOR UPDATE SKIP LOCKED`, limit `batch`. For each: if the same recipient has a `messages` item for the same `collapse_key` with `email_queued_at > now - digestSpacingMs`, set `email_due_at = that email_queued_at + digestSpacingMs` (deferred); else call `email.queue` and set `queued`/`attention_required`, `email_queued_at = now`, `email_handoff_id`.
- Retention step: delete items with `created_at < now - retentionMs` and reminder rows with `effective_deadline < now - retentionMs`, at most `batch` each per run. Email handoffs are untouched.
- Disabled mode: `runOnce` returns all zeros and touches nothing.
- Worker loop: every `scanIntervalMs`, same shape as `scanTrustEnforcementIfDue`; failures are logged with category `notification_maintenance_failed` and never thrown into the outbox loop. Health is Task 6.

- [ ] **Step 1: Write the failing tests**
  - `digest.integration.test.ts`: `three messages make one item with count 3`; `replaying a message event does not increase the count`; `an unread item emails once after 15 minutes`; `reading before 15 minutes suppresses the email`; `a second burst within the hour is deferred to one hour after the first email`; `the author never gets an item`; `messages opt-out records suppressed`; `two concurrent digest runs queue one email` (two connections); `disabled maintenance queues nothing`.
  - `retention.integration.test.ts`: `items older than 90 days are deleted, read or not`; `reminder rows 90 days past their deadline are deleted`; `deletion is batched`.
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL.
- [ ] **Step 3: Implement the digest upsert, maintenance, `markRead` and the worker loop.**
- [ ] **Step 4: Run the tests and `apps/worker/tests`.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(notifications): collapse thread messages into delayed digest emails`

---

### Task 6: Reminders, readiness, alert and runbook

**Files:**
- Create: `packages/notifications/src/clocks.ts`, `packages/notifications/tests/reminders.integration.test.ts`, `packages/notifications/tests/clocks.test.ts`, `ops/runbooks/notifications.md`
- Modify: `packages/notifications/src/maintenance.ts`, `apps/worker/src/notification-wiring.ts` (deadline port: `effectiveResolutionDeadline`, `readCommissionCompletionDueAt`, `effectiveEnforcementDeadline`), `apps/worker/src/worker-health.ts` (`notificationScan: "up" | "down" | "not_configured"`, `not_configured` while disabled, max age 180 s), `apps/worker/src/worker-runtime.ts`, `ops/alerts/<file holding PawketTrustEnforcementScanStale>` (add `PawketNotificationScanStale` with a `runbook` annotation), `apps/web/tests/increment-three-acceptance.playwright.ts` (readiness expectation gains `notificationScan: "not_configured"`), worker health tests

**Interfaces:**
- Produces in `clocks.ts`: `type OpenClock = Readonly<{ clock: NotificationClock; subjectType: string; subjectId: string; recipients: readonly { userId: string; role: "buyer" | "creator" | "subject" }[]; startedAt: Date; effectiveDeadline: Date; missedBy: "scan" | "domain" | "none" }>`; `readOpenClocks(tx, input: { clock: NotificationClock; now: Date; limit: number; deadlines: NotificationDeadlinePort }): Promise<readonly OpenClock[]>`; `reminderStage(input: { now: Date; startedAt: Date; effectiveDeadline: Date; missedBy }): "due_24h" | "missed" | null` (pure).

Clock sources (spec §9; pending condition; start time; deadline):

| Clock | Pending while | Started at | Deadline | `missedBy` |
| --- | --- | --- | --- | --- |
| `request_response` | order `state = 'requested'` | latest `commission_events` row for the current order version | `expires_at` | domain |
| `quote_acceptance` | `state = 'quoted'` | same | `expires_at` | domain |
| `payment` | `state = 'awaiting_payment'` | same | `expires_at` | domain |
| `delivery_due` | `state = 'in_progress'` and `due_at` not null | `confirmed_at` | `due_at` | scan |
| `review_window` | `state = 'delivered'` | `delivered_at` | `deadlines.completion` | domain |
| `proposal_response` | `ended_at is null` | `created_at` | `deadlines.resolution(respond_by)` | domain |
| `dispute_response` | `closed_at is null` and no `response` statement by the respondent role | `opened_at` | `deadlines.resolution(respond_by)` | scan |
| `late_claim_response` | `ended_at is null` and `state <> 'escalated'` | `filed_at` | `deadlines.resolution(creator_respond_by)` | domain |
| `refund_send` | obligation `state = 'awaiting_send'` | latest `destination_entered` or `resend_required` refund event | `deadlines.resolution(due_at)` | domain (P2) |
| `refund_confirm` | `state = 'sent'` | current send `recorded_at` | `deadlines.resolution(confirm_by)` | domain |
| `appeal_window` | hide not released, or restriction active, and no appeal exists (same lookup `appeal-service.ts` uses to refuse a second appeal) | `hidden_at` / penalty `starts_at` | `deadlines.enforcement(start + 14 days)` | none (P5) |

Behaviour:
- `reminderStage`: `due_24h` when `deadline - reminderLeadMs <= now < deadline` and `deadline - startedAt >= reminderMinimumNoticeMs`; `missed` when `now >= deadline` and `missedBy = "scan"`; otherwise null. A null deadline (open pause) gives null.
- Per candidate, one transaction: re-read the subject row `FOR SHARE` and re-check "pending"; recompute the effective deadline; insert the ledger row (`on conflict do nothing`); if inserted, create the notice with `source_key = ledger id`: `reminder_due` or `deadline_missed`, variant = clock, recipient = the acting party (for `missed`, both parties), `action_required` true except `appeal_window`, category from the clock (`orders`, `disputes_refunds` or `moderation`), email now.
- One failing candidate is counted and logged by subject id; the batch continues.
- Health: `notificationScan` is `up` when the last full `runOnce` succeeded within 180 seconds, `down` otherwise, `not_configured` while disabled.
- Runbook: what the switch gates; enabling checklist (SMTP healthy, owner approval recorded, `NOTIFICATIONS_MODE=enabled` in both services); reading metrics and the stale alert; a backlog of `attention_required` handoffs; disabling is safe at any time and loses no domain state.

- [ ] **Step 1: Write the failing tests**
  - `clocks.test.ts`: `due_24h fires inside the last 24 hours`; `skipped when the clock started less than 36 hours before the deadline` (start 2026-11-01T00:00Z, deadline 2026-11-02T10:00Z gives null at 2026-11-01T12:00Z); `missed only for scan clocks`; `null deadline gives null`.
  - `reminders.integration.test.ts`: one test per clock row giving exactly one `reminder_due` to the acting party; `delivery_due and dispute_response produce one deadline_missed to both parties`; `no reminder when the action commits after discovery` (two connections: the buyer accepts the quote while the scan holds the candidate); `pause moves the deadline and re-arms one reminder`; `owner deadline extension re-arms`; `resend_required restarts the refund-send clock`; `running twice creates nothing new`; `enabling picks up an open clock once`; `appeal window reminder is informational and skips suspensions`; `a failing candidate does not stop the batch`.
  - Worker health: `notificationScan is not_configured while disabled and down after 180 seconds without success when enabled`.
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL.
- [ ] **Step 3: Implement clocks, the reminder step, worker wiring, readiness, alert and runbook.**
- [ ] **Step 4: Run the tests, `corepack pnpm alerts:validate`, and the increment-three browser config readiness test.** Expected: PASS; alert count one higher than before.
- [ ] **Step 5: Commit** — `feat(notifications): send 24-hour reminders and missed-deadline notices`

---

### Task 7: Inbox API, header bell, inbox page and order mark-read

**Files:**
- Create: `apps/web/src/platform/notification-http.ts`, `apps/web/src/app/api/v1/notifications/route.ts` (GET list), `.../notifications/summary/route.ts` (GET), `.../notifications/read/route.ts` (POST), `apps/web/src/app/notifications/page.tsx`, `apps/web/src/ui/notifications/{notification-client.ts,notification-bell.tsx,notification-inbox.tsx}`, `apps/web/tests/notification-http.test.ts`, `packages/notifications/tests/inbox-service.integration.test.ts`
- Modify: `packages/notifications/src/inbox-service.ts`, `apps/web/src/platform/runtime.ts`, `apps/web/src/ui/account-session-control.tsx` (render the bell for an authenticated account), `apps/web/src/ui/commissions/commission-thread.tsx` (P6)

**Interfaces:**
- Produces in `inbox-service.ts`: `createNotificationInbox(input: { db; mode; now? })` (the `markRead` method delegates to Task 5's `markNotificationsRead`) returning
  - `list(userId: string, cursor: string | null): Promise<{ items: readonly InboxItem[]; nextCursor: string | null }>` with `InboxItem = { id; kind; variant; title; body; actionLabel; actionRequired; linkPath; count; createdAt: string; read: boolean }` (copy from `renderNotice`), newest first by (`updated_at`, `id`), `inboxPageSize` per page, opaque base64url cursor;
  - `summary(userId): Promise<{ unread: number }>` capped at `unreadCap`;
  - `markRead` (Task 5).
  - Throws `NotificationError("not_available")` when disabled.
- Produces in `notification-http.ts`: `createNotificationHttpHandlers(input: { appBaseUrl; authenticate; inbox })` with `list`, `summary`, `read`. `read` accepts exactly one of `{ ids: uuid[] (1..readBatchMax) }`, `{ all: true }`, `{ orderId: uuid }` and returns 204. Unauthenticated 401 `{ code: "unauthenticated" }`; disabled 404 `{ code: "not_available" }`; bad body 400.
- UI: the bell is a client component that fetches `/api/v1/notifications/summary` once on mount and renders nothing on 404 or error; otherwise a link to `/notifications` with `aria-label` "Thông báo, {n} chưa đọc" and a visible count when `n > 0` ("99+" at the cap). `/notifications` is a server page that redirects anonymous users to `/sign-in?returnTo=/notifications`, calls `notFound()` when disabled, and renders the client inbox with "Đánh dấu tất cả là đã đọc", a "Cần bạn xử lý" marker on action-required items, opening an item marks it read and navigates to its link, plus a link to `/settings/notifications`. The thread component posts `{ orderId }` once on mount and ignores the result.

- [ ] **Step 1: Write the failing tests**
  - `inbox-service.integration.test.ts`: `list is newest first, paged by 30 and only the recipient's items`; `summary counts unread and caps at 99`; `mark all read`; `mark by order clears only that order's message item`; `ids belonging to another user are ignored`; `disabled throws not_available`.
  - `notification-http.test.ts`: `401 without a session`; `404 when disabled`; `read refuses a cross-site origin, a query string and a body with two targets`; `read returns 204`.
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL.
- [ ] **Step 3: Implement the service, handlers, routes, bell, inbox page and thread mark-read.**
- [ ] **Step 4: Run the tests and `corepack pnpm --filter @pawket/web build`.** Expected: PASS and a clean build.
- [ ] **Step 5: Commit** — `feat(web): add the notification bell and inbox`

---

### Task 8: Preferences

**Files:**
- Create: `apps/web/src/app/api/v1/notifications/preferences/route.ts` (GET, PUT), `apps/web/src/app/settings/notifications/page.tsx`, `apps/web/src/ui/notifications/notification-preferences.tsx`, `packages/notifications/tests/preferences.integration.test.ts`
- Modify: `packages/notifications/src/inbox-service.ts`, `apps/web/src/platform/notification-http.ts`, `apps/web/src/app/settings/security/page.tsx` (link "Thông báo")

**Interfaces:**
- Produces on the inbox service: `readPreferences(userId): Promise<{ email: Record<OptionalEmailCategory, boolean>; owner: boolean }>` (`owner_queue` is listed only when the user has an active owner grant); `setPreference(userId, input: { channel: "email"; category: OptionalEmailCategory; enabled: boolean; at: Date }): Promise<void>` (delete or insert the opt-out row; idempotent; refuses `owner_queue` for non-owners with `invalid_request`).
- HTTP: GET returns the read model; PUT body exactly `{ channel, category, enabled }`, 204.
- Page: a grid of categories with an Email switch each. Each category row also lists in muted text that its action-required notices are always emailed. Tips and account rows are shown as "Luôn bật" with no switch. A note says in-app always receives everything.

- [ ] **Step 1: Write the failing tests**
  - `preferences.integration.test.ts`: `defaults are all on`; `turning orders off then on leaves no row`; `owner_queue is refused for a non-owner`; `a change applies to notices created afterwards only`.
  - HTTP: `PUT refuses unknown categories and extra keys`; `404 when disabled`.
- [ ] **Step 2: Run them to verify they fail.** Expected: FAIL.
- [ ] **Step 3: Implement the service methods, handler, route and page.**
- [ ] **Step 4: Run the tests and the web build.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(web): let users choose which notification emails they receive`

---

### Task 9: End-to-end journeys, copy audit and docs

**Files:**
- Create: `apps/web/tests/notifications.playwright.ts`
- Modify: `apps/web/playwright.increment-six.config.ts` (add it to `testMatch`), `apps/web/playwright.config.ts` (`testIgnore` adds `"notifications.playwright.ts"`), `apps/web/tests/increment-six-global-setup.ts` (`NOTIFICATIONS_MODE=enabled` for that project; the test reads emails from the deterministic local sink the existing security-email tests use), UI-regression baselines for the header (bell) and `/settings/security` (link), `ops/runbooks/commission-resolution.md` (cross-link to `notifications.md`)
- Local docs (never committed): `docs/progress/current-status.md`, `docs/audits/open-findings.md` (copy audit), `docs/decisions/active-decisions.md` (P1–P9 as confirmed and any binding execution rulings)

Journeys, each a test:
- `buyer opens a dispute; the creator sees the bell count, the inbox item and the email; 24 hours before the deadline the creator gets a reminder; after the deadline both get the missed notice` (advance time through the test clock the I8 resolution journeys use).
- `refund owed: buyer gets the account request, enters the account; creator gets the send reminder, records the send; buyer gets the confirmation request and confirms; both see refund settled`.
- `three messages give one inbox item; opening the order clears it and no email is sent`.
- `turning off order emails stops the in_progress email but not the payment-due email`.

- [ ] **Step 1: Write the journeys and run them with `NOTIFICATIONS_MODE=disabled` first.** Expected: FAIL (no bell, routes 404).
- [ ] **Step 2: Enable the switch in setup and run `corepack pnpm test:browser:increment-six`** with the CI environment from `.github/workflows/verify.yml`. Expected: all increment-six tests pass, including the 4 new ones.
- [ ] **Step 3: Run `corepack pnpm test:ui-regression`**; refresh only the baselines whose diff was viewed and explained.
- [ ] **Step 4: Copy audit.** Every notice title, body, action label, email subject and settings label is checked for tone, consistency with I7/I8 labels, no blame wording in moderation notices, and no private content. Results and open copy decisions go to `docs/audits/open-findings.md`.
- [ ] **Step 5: Full local verification:** `corepack pnpm lint`, `corepack pnpm -r --if-present typecheck`, `corepack pnpm test`, the integration suite, `corepack pnpm build`, `corepack pnpm alerts:validate`, `corepack pnpm compose:validate`, `corepack pnpm docker:context:validate`, `corepack pnpm exec playwright test --config apps/web/playwright.increment-three.config.ts`. Expected: all green.
- [ ] **Step 6: Commit** — `test(web): cover notification journeys end to end`

---

## Execution notes

- Recommended execution matches I8: subagent-driven, Codex implements each task with no git writes, Claude reviews each task against this plan and the spec, runs the named suites and commits. A whole-branch review follows Task 9, then a PR to `main`. Merging and enabling `NOTIFICATIONS_MODE` each need separate owner approval; enabling also needs SMTP confirmed healthy in production.
- Rulings made during execution go into `docs/decisions/active-decisions.md` (only those that bind later work) and the status file. No separate ledger.
- Release: expand-only migration 0060; worker before web; the switch ships disabled. Rollback is a compatible image; notification rows can stay.
- Stage B (Discord) gets its own plan after Stage A merges.

## Gaps found while planning (not in this plan)

- The spec's §5.4 event names and `labels` are replaced by P1, P2 and P4; the spec text is left as approved and these rows record the change.
- Tip emails (`tip_status`) stay always on. Making them optional is deferred (spec §18).
