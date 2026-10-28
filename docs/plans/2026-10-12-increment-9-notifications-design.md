# Increment 9 — notifications

Date: 12/10/2026, Asia/Saigon.
Status: OWNER-APPROVED 12/10/2026 ("I approve the spec of i9, process with imple plan"). The direction
(N1–N9) and the five design sections were approved in conversation the same day. This permits writing
the Stage A implementation plan only. It does not permit product code, production changes or
activation.

This is a product and architecture specification, not an implementation plan. Table, route and file
names are logical unless they refer to code that already exists. UI copy shown to users is
Vietnamese; this document is English.

Sources: foundation design 23/08 §17 (notifications), §18, §19, §24; I8 spec 07/10 D15 and §22
defaults; `decisions/active-decisions.md` (outbox rule, worker-only SMTP, at-least-once email).

## 1. Outcome

Before any commission money moves, each party learns about every state change and deadline that
needs their action without having to poll a dashboard. Notices arrive in-app (a bell and an inbox)
and by email; later, optionally, as a Discord direct message. Notices carry no private content.
A failed notice never changes payment, order, delivery or dispute state.

I8 deadlines are dashboard-only until Stage A ships (D15). Stage A is therefore a hard gate before
real money; Stage B (Discord) is not.

## 2. Decisions (owner, 12/10/2026, in conversation)

| # | Decision |
| --- | --- |
| N1 | I9 runs in two stages. Stage A: email and in-app. Stage B: opt-in Discord direct messages. Only Stage A gates real money. |
| N2 | Notices are either **action-required** (a deadline or a money obligation sits with the recipient) or **informational**. Action-required email cannot be turned off. Informational email can be turned off per category. In-app always receives everything. |
| N3 | Thread messages use a delayed digest: one in-app item per order collapses new messages; email only if it is still unread after 15 minutes, then at most one message email per order per hour. |
| N4 | Deadline reminders: a "clock started" notice, one reminder 24 hours before the effective deadline, and a "deadline passed" notice. |
| N5 | In-app surface: a header bell with an unread count refreshed on page load (no live push) and a `/notifications` inbox. Items are kept 90 days. |
| N6 | Stage A ships behind `NOTIFICATIONS_MODE` (`disabled` / `enabled`), shipping `disabled`. Enabling it is a recorded owner approval, before or together with the commission switches. Stage B has its own `NOTIFICATIONS_DISCORD_MODE`, also shipping `disabled`. |
| N7 | Architecture: a new `notifications` module fed by the existing worker outbox validators plus worker scans; email through the existing email handoff with one new purpose `notification`. |
| N8 | The notice catalog in §6, including an owner-queue category. |
| N9 | Discord linking is Pawket-side OAuth (`identify`, `guilds.join`), independent of how the user signs in; no provider token is stored. |

## 3. Scope

**Stage A.** `notifications` module and tables; the notice catalog (§6) for orders, messages,
deliveries, disputes and refunds, moderation, owner queue, tips and account notices; new outbox events
from the commission refund service (§5.4); notification email (§7); message digest (§8); reminders
(§9); bell, inbox and "mark read" (§10); `/settings/notifications` (§11); `NOTIFICATIONS_MODE`;
retention; metrics; tests (§16).

**Stage B.** Discord account link, bot delivery, Discord column in preferences,
`NOTIFICATIONS_DISCORD_MODE` (§15).

**Out of scope.** Guests (no account, no notices). Live push (websockets, server-sent events).
Web push, SMS, Zalo. Marketing or digest-of-the-week mail. Making the existing account emails
optional. Changing account-security or enforcement email. Notices to the owner by any channel
other than in-app and email.

## 4. What exists today (verified 12/10/2026 against `main` 710b973)

- Transactional outbox `system_outbox`; the worker consumes it through BullMQ (`apps/worker/src/worker-runtime.ts`).
- Email: `identity_email_handoffs` with purposes `email_verification`, `password_reset`, `email_change`,
  `security_notice`, `enforcement_notice`, `application_outcome`, `creator_status`, `refund_status`,
  `tip_status` (DB check constraint). Worker sends through authenticated SMTP, at-least-once, encrypted
  destination, `attention_required` when the address is unverified, HTML template in
  `apps/worker/src/security-email-html.ts`. Domain emails are materialized in `apps/worker/src/domain-email.ts`.
- Tips write a `tip_status` email plus a `tip.notification_available.v1` outbox event
  (`apps/worker/src/tip-notification.ts`); that event is acknowledged and dropped. No in-app store exists.
- Commission events (`COMMISSION_OUTBOX_EVENTS`, `apps/worker/src/commission-events.ts`) and resolution and
  trust events (`RESOLUTION_OUTBOX_EVENTS`, `apps/worker/src/resolution-events.ts`; trust events in
  `SAFE_DOMAIN_EVENTS`) are validated against committed facts and acknowledged with no side effect.
- The commission refund service (`packages/payments/src/commission-refund-service.ts`) emits **no outbox
  events**. Obligation states: `awaiting_destination`, `awaiting_send`, `sent`, `not_received`, `received`,
  `presumed_received`, `waived`.
- Effective deadlines: `effectiveResolutionDeadline` (`packages/resolutions/src/deadlines.ts`, resolution
  pauses with 48 h grace) and `readCommissionCompletionDueAt` (`packages/orders/src/fulfillment-service.ts`,
  fulfilment pauses). Order expiry (`packages/orders/src/order-maintenance.ts`) closes orders and emits
  `commission.closed.v1`.
- `trust.case_opened.v1` is emitted for every owner case kind: `dispute`, `refund_not_received`,
  `refund_overdue`, `late_payment`, `report`, `appeal`.
- Discord: no Pawket-side link flow or UI since the authentik cutover. `identity_accounts` and
  `identity_external_link_transactions` still allow a `discord` provider in their check constraints.

## 5. Architecture

### 5.1 Module

A new package `packages/notifications` owns the notification tables and the rules in this document.
Domain modules do not import it; it reads other modules' committed facts through their read ports or,
where a port does not exist, by direct reads (the accepted I3 pattern). Domain code does not depend on
Next.js.

### 5.2 Tables (logical)

- `notifications`: one in-app item per recipient.
  `id`, `recipient_user_id`, `kind` (closed enum, §6), `category` (§11), `action_required` (bool),
  `subject_type` + `subject_id` (order, case, obligation, appeal, tip), `link_path` (validated relative
  path), `labels` (jsonb of short strings already visible to the recipient, §12), `collapse_key`
  (message digest only), `collapsed_count`, `created_at`, `updated_at`, `read_at`,
  `email_state` (`none`, `pending`, `queued`, `suppressed`, `attention_required`), `email_due_at`,
  `source_key` (source outbox event id or reminder ledger id). Unique (`source_key`, `recipient_user_id`).
  Partial unique (`collapse_key`) where `read_at is null`.
- `notification_preferences`: (`user_id`, `category`, `channel`) rows that turn a channel **off**.
  No row means on. Channels: `email` (Stage A), `discord` (Stage B).
- `notification_reminders`: ledger. Unique (`subject_type`, `subject_id`, `clock`, `stage`,
  `effective_deadline`). `stage` is `due_24h` or `missed`.
- Stage B adds `notification_discord_links` and `notification_discord_deliveries` (§15).

### 5.3 Flow

1. A domain command commits its state change and its outbox event (unchanged).
2. The worker's existing validator for that event runs (unchanged). If `NOTIFICATIONS_MODE=enabled`
   and the event is in the catalog, it then calls `materializeNotifications(event)` in one transaction:
   resolve recipients from committed facts, insert in-app items (idempotent on `source_key`), and for
   each item that should email now, create an email handoff with purpose `notification`
   (idempotent on the handoff's source event plus recipient).
3. A **digest scan** (§8) and a **reminder scan** (§9) run in the worker every 60 seconds, following
   the pattern of the existing resolution maintenance scan.
4. A **retention scan** deletes items 90 days after creation.

Notification work always runs after the domain commit. Its failure retries through the existing
outbox backoff and never touches domain state.

### 5.4 Domain changes (the only ones)

- **Commission refund service** emits outbox events in the same transaction as the state change:
  `refund.obligation_created.v1`, `refund.destination_entered.v1`, `refund.send_recorded.v1`,
  `refund.receipt_confirmed.v1` (with `received` true/false), `refund.presumed_received.v1`,
  `refund.overdue.v1` (emitted by the resolution scan when it opens the overdue case),
  `refund.waived.v1`. Payloads carry ids, state and `correlationId` only: never amount, bank, account
  number or holder. A worker validator checks each against the committed obligation, as the existing
  validators do.
- `tip.notification_available.v1` becomes the source of a real in-app item.
- The `identity_email_handoffs` purpose check gains `notification`.

## 6. Notice catalog

A = action-required (email always). I = informational (email per preference). Every row also creates
an in-app item. ⏰ = the clock gets the 24 h reminder and a "deadline passed" notice (§9).

| Source event | Recipient | Kind | Class | Category |
| --- | --- | --- | --- | --- |
| `commission.requested.v1` | creator | new request | A ⏰ | orders |
| `commission.quoted.v1` | buyer | quote sent | A ⏰ | orders |
| `commission.awaiting_payment.v1` | buyer | payment due | A ⏰ | orders |
| `commission.transfer_claimed.v1` | creator | buyer says transferred | A | orders |
| `commission.in_progress.v1` | both | payment confirmed, work started; starts the creator's delivery-due clock (⏰, reminder and missed only) | I | orders |
| `commission.delivered.v1` (final) | buyer | final delivered, review open | A ⏰ | orders |
| `commission.completed.v1` | both | completed | I | orders |
| `commission.closed.v1` | both | closed, with reason label | I | orders |
| `commission.message_sent.v1` | other party | new messages (digest, §8) | I | messages |
| `commission.submission_sent.v1` (draft) | buyer | draft sent | I | deliveries |
| `commission.submission_responded.v1` | creator | draft response | I | deliveries |
| `resolution.proposal_made.v1` | other party | proposal to answer | A ⏰ | disputes_refunds |
| `resolution.proposal_ended.v1` | both | proposal ended | I | disputes_refunds |
| `resolution.dispute_opened.v1` | respondent | dispute to answer | A ⏰ | disputes_refunds |
| `resolution.dispute_statement_added.v1` | other party | new statement | I | disputes_refunds |
| `resolution.dispute_closed.v1` | both | dispute closed | I | disputes_refunds |
| `resolution.ruling_recorded.v1` / `ruling_corrected.v1` | both | ruling | A | disputes_refunds |
| `resolution.late_claim_filed.v1` | creator | late-payment claim to answer | A ⏰ | disputes_refunds |
| `resolution.late_claim_ended.v1` | both | claim ended | I | disputes_refunds |
| `resolution.fulfillment_frozen.v1` | buyers of affected orders | fulfilment frozen | A | disputes_refunds |
| `refund.obligation_created.v1` | buyer | enter refund account | A | disputes_refunds |
| `refund.obligation_created.v1` | creator | refund owed | I | disputes_refunds |
| `refund.destination_entered.v1` | creator | send the refund | A ⏰ | disputes_refunds |
| `refund.send_recorded.v1` | buyer | confirm receipt | A ⏰ | disputes_refunds |
| `refund.receipt_confirmed.v1` (`received=false`) | creator | buyer reports not received | A | disputes_refunds |
| `refund.receipt_confirmed.v1` (`received=true`), `refund.presumed_received.v1`, `refund.waived.v1` | both | refund settled | I | disputes_refunds |
| `refund.overdue.v1` | creator; buyer | refund overdue | A; I | disputes_refunds |
| `trust.content_hidden.v1` | author | content hidden, appeal possible | A ⏰ (24 h only) | moderation |
| `trust.content_restored.v1` | author | content restored | I | moderation |
| `trust.penalty_applied.v1` (warning, restriction) | subject | penalty | A | moderation |
| `trust.penalty_applied.v1` (suspension, removal) | subject | in-app only; existing `enforcement_notice` email covers it | — | moderation |
| `trust.penalty_ended.v1` | subject | penalty ended | I | moderation |
| `trust.appeal_submitted.v1` | appellant | appeal received | I | moderation |
| `trust.appeal_decided.v1` | appellant | appeal decided | A | moderation |
| `trust.report_received.v1` | reporter | report received | I | moderation |
| `trust.report_case_closed.v1` | reporter | report handled | I | moderation |
| `trust.case_opened.v1` (any kind) | owner | new case in queue | I | owner_queue |
| `tip.notification_available.v1` | creator | tip created / confirmed / expired | in-app only; existing `tip_status` email unchanged | tips |
| `tip.transfer_claimed.v1` | creator | tipper says transferred | A | tips |
| `creator.application_outcome_email.v1`, `creator.capability_outcome_email.v1`, deposit refund events | applicant / creator | in-app only; existing emails unchanged | — | account |

Notes:

- A reporter is told only that their report was received and later handled, never who was reported,
  what action was taken, or any penalty.
- Owner-queue items carry only the case kind and a link to `/admin`. Reasons, evidence and party
  content are never in the item.
- Where the I8 response clock already ends in a domain event (`proposal_ended` expired,
  `late_claim_ended` escalated, `commission.closed` expired, `commission.completed` after review,
  `refund.presumed_received`, `refund.overdue`), that event's notice is the "deadline passed" notice
  for the parties and the reminder scan does not add another (§9).

## 7. Email

- Purpose `notification`; `templateData` holds `kind`, `linkPath` and the §12 labels only.
- One email per notice, except messages (§8). Subject is generic per category (Vietnamese copy fixed
  in the build's copy audit). Body: the notice line, one button to `linkPath` on the app origin, and a
  footer link "Quản lý thông báo" to `/settings/notifications`.
- Action-required: always queued. Informational: queued unless the recipient turned email off for
  that category.
- Unverified address: the existing `attention_required` path; the in-app item still exists.
- At-least-once: every email must be safe to receive twice (existing rule).
- Existing purposes (`application_outcome`, `creator_status`, `refund_status`, `tip_status`,
  `enforcement_notice`, security purposes) are unchanged and remain always on.

## 8. Message digest

- `commission.message_sent.v1` updates the recipient's open item with collapse key
  `messages:<orderId>` (increments `collapsed_count`, bumps `updated_at`) or creates one.
- A new item gets `email_state = pending` and `email_due_at = created_at + 15 min`, unless the
  recipient turned off email for `messages` (`suppressed`).
- The digest scan queues the email when `email_due_at` has passed, the item is still unread, and no
  message email for that order and recipient was queued in the last 60 minutes; otherwise it moves
  `email_due_at` to the end of that hour.
- Opening the order page marks that order's open message item read for the viewer. A read item stops
  its pending email (`suppressed`). The next message creates a new item.

## 9. Reminders

The reminder scan reads each open clock through its owning module, computes the **effective**
deadline with that module's function, and writes a ledger row before creating the notice.

| Clock | Deadline source | Party | Start notice | Deadline passed |
| --- | --- | --- | --- | --- |
| Request response | `commission_orders.expires_at` in `requested` | creator | `commission.requested` | `commission.closed` (expired) |
| Quote acceptance | quote / order expiry in `quoted` | buyer | `commission.quoted` | `commission.closed` (expired) |
| Payment | order expiry in `awaiting_payment` | buyer | `commission.awaiting_payment` | `commission.closed` (expired) |
| Delivery due | `commission_orders.due_at` | creator | none | reminder scan (`missed`) |
| Review window | `readCommissionCompletionDueAt` | buyer | `commission.delivered` (final) | `commission.completed` |
| Proposal | `commission_proposals.respond_by` (effective) | other party | `proposal_made` | `proposal_ended` (expired) |
| Dispute response | `commission_disputes.respond_by` (effective) | respondent | `dispute_opened` | reminder scan (`missed`) |
| Late claim | `creator_respond_by` (effective) | creator | `late_claim_filed` | `late_claim_ended` (escalated) |
| Refund send | `commission_refund_obligations.due_at` (effective) | creator | `refund.destination_entered` | `refund.overdue` |
| Refund confirm | `confirm_by` (effective) | buyer | `refund.send_recorded` | `refund.presumed_received` |
| Appeal window | notice `appeal_until` | subject | `content_hidden` / `penalty_applied` | none |

Rules:

- `due_24h` fires once when `now >= effective_deadline - 24 h` and the action is still pending. It is
  skipped when the clock started less than 36 hours before the deadline.
- `missed` is created by the scan only for clocks whose row says "reminder scan"; it goes to both
  parties and says what happens next.
- A pause that moves the deadline produces a new ledger key, so reminders re-arm for the new deadline.
- Reminder notices are action-required (always emailed) except for the appeal window, which is
  informational.

## 10. In-app UI

- Header bell for signed-in users with the unread count, rendered on each page load (no polling, no
  push). Hidden when `NOTIFICATIONS_MODE=disabled`.
- `/notifications`: newest first, paged, each item a link to `link_path`; action-required items
  marked; "mark read" on open; "mark all read". Reading never changes domain state.
- The owner sees owner-queue items in the same inbox.

## 11. Preferences

- `/settings/notifications`: a grid of categories × channels (`Email` in Stage A; `Discord` added in
  Stage B). Categories: `orders`, `messages`, `deliveries`, `disputes_refunds`, `moderation`,
  `owner_queue` (owner only). Action-required notices in each category are listed as always on.
  Tips and account notices are shown as always on (their existing emails are unchanged, §7). In-app has
  no switch.
- Changes are idempotent writes of opt-out rows; they apply to notices created afterwards.

## 12. Recipients and privacy

- Recipients are resolved at materialization time from committed facts, never from the event payload
  alone.
- A closed account receives nothing. Penalties never suppress notices: a restricted, suspended or
  removed user still receives every §6 notice for orders, disputes and refunds they remain party to,
  because I8 obligations continue (D9: a suspended creator may finish paid orders; refunds stay owed).
  The penalty itself is announced by the existing `enforcement_notice` email (suspension, removal) or
  the §6 moderation notice (warning, restriction).
- Labels allowed in items, email and Discord: notice kind, order reference, the other party's public
  display name, the creator's public page name. Discord is stricter (§15).
- Never included: message text, file names or contents, brief or quote text, amounts, bank details,
  reporter identity, the reported party (to a reporter), owner reasons, evidence, case notes.
- `link_path` must be a relative app path matching the existing return-path pattern.

## 13. Switches, rollout and retention

- `NOTIFICATIONS_MODE=disabled` (shipped): events are acknowledged as today, scans idle, bell and
  settings hidden, inbox route returns not found. Existing emails unaffected.
- Enabling does not replay past events. The reminder scan picks up clocks already open; the ledger
  prevents duplicates.
- Retention: items deleted 90 days after `created_at`, read or not; ledger rows deleted 90 days after
  their effective deadline. Email handoffs follow their existing retention.

## 14. Failure handling and observability

- Materialization errors retry through the outbox backoff; a permanently invalid event is recorded
  as today and does not block the queue.
- Email failures use the existing handoff retry and `attention_required`.
- Metrics: notices materialized (by kind), emails queued (by class), digests sent and suppressed,
  reminders emitted (by clock and stage), failures. Notification backlog does not affect worker
  readiness.

## 15. Stage B — Discord

- **Link.** From `/settings/notifications`, Pawket-side Discord OAuth (authorization code, `state`
  bound to the session, PKCE where Discord supports it) with scopes `identify` and `guilds.join`.
  Pawket stores the Discord user id and display name only. The access token is used once, at link
  time, to add the user to the Pawket Discord server, then discarded; no provider token is stored.
  Unlink deletes the link and stops DMs. Link and unlink are normal signed-in actions (no step-up):
  they move no money and Discord content is minimal.
- **Server.** The bot is a member of one owner-chosen Discord server with only the permission needed
  to add members. A DM failure with Discord error 50007 marks the link `unreachable`, stops sending and
  shows the fix in settings; "send a test message" re-checks.
- **Content.** Category label, one generic line, and a Pawket link. No display names, order references,
  amounts, message text, files or bank details. Security and enforcement notices never go to Discord.
- **What is sent.** Only categories the user enabled for Discord (Discord defaults to off for every
  category). Discord is never the only channel for an action-required notice. Digests follow §8 timing.
- **Delivery.** `notification_discord_deliveries` with at-least-once sending, backoff, Discord
  `retry_after` handling and a global rate cap. Bot token worker-only; OAuth client secret web-only.
- **Switch.** `NOTIFICATIONS_DISCORD_MODE`, shipping `disabled`.
- **Owner steps before enabling:** create the Discord application and bot, choose the server (an
  existing reyuuGAMES server or a new Pawket one), register the redirect URI, add secrets in Coolify.
- Discord's documentation says DMs "should generally be initiated by a user action" and warns that
  opening many DMs quickly can be rate-limited or blocked; the shared-server requirement (error 50007)
  is observed behaviour. The Stage B plan re-verifies both against current Discord documentation.

## 16. Testing and acceptance

**Unit.** Catalog mapping (event → recipients, kind, class, category); reminder timing (24 h, the
36 h skip, moved deadline, business-day refund deadline); digest timing; a leak test that renders every
kind's in-app text, email and (Stage B) Discord text from fixtures seeded with marker strings (message
body, file name, bank number, reporter identity, owner reason) and asserts none appear.

**Integration (PostgreSQL + Valkey).** Replay creates nothing new; `disabled` writes nothing;
preferences honoured for informational and ignored for action-required; new refund events commit and
roll back with their state change; unverified address → `attention_required` with the in-app item
present; closed accounts skipped; owner gets owner-queue items only; digest send, suppress-on-read and
hourly cap; pause re-arms reminders; 90-day purge; a notification failure leaves domain state intact.

**Browser (Playwright).** Bell count; inbox, mark read and mark all read; opening an order clears its
message item; settings grid with always-on rows. Journeys: dispute opened → other party sees the item
and the email → 24 h reminder → deadline passed; refund owed → buyer enters account → creator reminder
→ send → buyer confirms. Vietnamese copy audit of every new screen and email.

**Stage B.** A fake Discord HTTP server for the OAuth link (asserting no token persisted) and for DMs,
including 50007 → `unreachable` and 429 → backoff; the leak test on Discord text.

**Money-gate acceptance.** Stage A merged with the above green, plus a recorded owner approval to
enable `NOTIFICATIONS_MODE`. Production proof of real email delivery is part of the final I10 audit
(production audits deferred by owner decision 07/10/2026).

## 17. Open items for the owner

- Copy: Vietnamese subjects and notice lines for every kind (settled in the build's copy audit).
- Stage B: Discord server choice and the owner steps in §15.

## 18. Deferred

Live push; web push; making `tip_status` and other existing account emails optional; weekly digests;
quiet hours; notification sounds; SMS or Zalo; notices to guests.
