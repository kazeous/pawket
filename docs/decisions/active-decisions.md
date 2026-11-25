# Pawket — decisions still in force

Consolidated 2026-10-09 from 47 decision records. Superseded, completed or purely historical decisions were dropped
(auth-library spike, Task 9 blocker options, per-task Increment 4 coordination notes, Stage B plan approvals, release
dependency patches, the authentik cutover sequence). The original files are in `D:\GitHub\pawket-docs-backup-2026-10-09.zip`.
Code, migrations and `ops/runbooks/` carry the implementation detail. A decision changes only by a new owner decision.

## Repository documentation

- Owner decision (2026-10-29): track `docs/` and the root `AGENTS.md` in Git now that the GitHub repository is private.
  This supersedes the earlier local-only documentation rule, including historical references in retained specs and plans.
  Secrets, personal payment data, production exports, generated browser audit screenshots and local agent workspaces stay
  out of commits. Approved specs and plans remain preserved for the final audit.

## Platform and architecture

- **Pawket as merchant** (owner, 2026-11-21; replaces "direct-commerce facilitator only", see "Pawket as merchant and
  creator identity" below). Once Increment 15 is switched on, Pawket is the seller of commissions, and buyers pay
  commissions and tips into Pawket's dedicated company account. Creators accrue an earnings balance that is money Pawket
  owes them, never a wallet. Until then the **direct model** stays in force as the interim and for every order or tip
  locked as `direct`: no custody, buyer funds go straight to the artist. The creator-funded receiving-account proof deposit
  (small exact VND amount, unique reference, refundable liability, returned to the same account between business days 5
  and 7) is unchanged.
- TypeScript modular monolith: Next.js App Router (SSR, UI, HTTP), PostgreSQL via Drizzle (source of truth), BullMQ over Valkey,
  separate Node worker from the same codebase, ARM64 containers on the owner's Oracle Ampere VM, managed by Coolify. No Kubernetes
  or microservices. Modules own their tables; cross-module effects use explicit ports/commands in one transaction; async side
  effects use a transactional outbox. Domain code does not depend on Next.js.
- Object storage behind a provider-neutral port, OCI first (S3-compatible API), AWS later by gradual per-asset migration.
  Buckets stay private; downloads use short-lived authorized grants.
- Production deploys: web starts only after a healthy worker (`service_healthy`). Coolify removes old containers before starting new ones
  and cannot mount repo files into containers, so config files must be baked into images.
- Forward-compatible expand/contract migrations; rollback means a compatible image, never a down-migration. Corrections are
  append-only compensating events.
- UI: shadcn adopted incrementally (official registry, Base UI, Nova, Tailwind v4, `@/*` alias). The earlier rule "without
  redesigning the existing visual identity" was replaced by the owner on 2026-11-14: the identity is redesigned in Increment 11
  (see "Artist-platform redesign" below). UI copy is Vietnamese; project docs are English.
- Security email goes through the worker via authenticated SMTP (`starttls` or `tls`), credentials worker-only. Delivery is
  at-least-once, so every email must be safe to receive twice. SES is a future direction only.

## Accounts and authentication

- Astralyth Account (owner, 2026-11-20). The shared account hostname is `account.astralyth.org` and the
  account wording becomes **Astralyth Account**. The owner chose the Astralyth Studios Cloudflare account for the
  Turnstile widget. [Cutover design and checklist](../plans/current-plan.md#astralyth-account-cutover)

- Passkey-only test account (owner, 2026-11-19). The sole account with only a passkey for the old hostname is a
  disposable vFurst test identity. The owner accepts it may lose access after the scheduled hostname retirement.

- Pawket uses the studio's shared Authentik SSO (OIDC). Public account screens use the studio's account name.
  Pawket keeps roles and capabilities in its own database; the IdP user type grants none.
- Account domain cutover (owner, 2026-11-18). Stop serving authentik at `account.reyuugames.com` in the same cutover
  that moves public sign-in to `account.reiyuu.com`, so the new hostname is the sole public account domain at reopening.
  [Domain cutover design and outcome](../plans/current-plan.md#reiyuu-account-domain-migration)
- Shared account-domain dependencies (owner, 2026-11-18). Include the vFurst issuer configuration and sign-in check in
  the same cutover. The owner also approved the Next.js `16.4.1` to `16.4.5` patch for Pawket release verification.
- Pawket users are authentik **Internal** users with no admin rights (D5). The IdP is not reconfigured to External.
- Self-service sign-up and password reset exist before cutover: Cloudflare Turnstile, minimum 12 characters with zxcvbn ≥ 3 and no
  HIBP check, generic rejection of duplicate emails, hidden username derived from email (D6).
- The IdP signing key is RSA-2048 (RSA-4096 was too slow on the ARM host). Step-up uses `prompt=login` plus `max_age`; Pawket rejects
  stale proof (D7).
- Owner login without TOTP evidence (portal passkey session) shows an interactive retry that starts `prompt=login`; one click, never an
  automatic redirect.
- Sensitive actions (owner tip policy, owner reviews, payment confirmation, SePay connection, commission settlement, refund-account
  reveal) require a primary and a second-factor proof no older than **60 minutes**. Owner sessions: 30-minute idle, 12-hour absolute.
  The IdP lease check stays at 5 minutes.
- TOTP and passkeys are accepted second factors; owners must have one. No phone or SMS verification (deferred until a real provider and
  operator exist). Account linking is explicit; accounts are not merged because two providers share an email.
- Creator onboarding: separate application plus owner approval; applicant gives a private date of birth (18 or older at submission),
  accepts a versioned truthfulness acknowledgement, and proves control of the receiving account by deposit. "No government ID
  in the MVP" is replaced by Increment 14 (owner, 2026-11-21): electronic identity verification before approval and before
  listing, as the E-commerce Law requires.
  A rejected application can be replaced after a 14-day cooldown; the owner can reopen a wrongful rejection by compensating decision.
  Only the owner reviews applications. The public artist name is separate from legal and bank identity.

## Creator pages and discovery (Increment 3)

- Catalog entries are portfolio showcases, never products or payment entry points. General-audience content only; adult content cannot be
  uploaded or stored until a separate Vietnam legal, compliance, privacy and moderation review passes.
- Private working draft, explicit publish and unpublish; approval never auto-publishes; approval seeds only display name and short intro.
  Suspension removes the page and showcases immediately with a neutral not-found; reinstatement restores management only and the creator
  must re-publish.
- Handles are globally unique, case-insensitive, renamable only after recent auth with a 30-day cooldown; former handles are permanent
  redirecting aliases and never reassigned.
- Discovery: canonical handle, a cursor-paginated directory of active creators with published pages, normalized handle-prefix lookup,
  closed discipline filter, ordering by handle. No ranking and no full-text search. The earlier "no feeds, follows, likes" was
  partly replaced by the owner on 2026-11-14: Increment 11 adds a newest-first artwork feed and a commission package browse,
  and follows and bookmarks are planned for Increment 12 (see "Artist-platform redesign" below).
- Public images: JPEG, PNG and WebP only; validated, re-encoded without metadata, bounded derivatives; nothing public until processing
  succeeds and a published revision references it.
- Reports bind to the exact published revision, use a closed reason list, never auto-hide, and are triaged by the owner; reporter identity
  is not shown to the creator.

Audit CAT-1 fix, approved by the owner on 2026-11-24 ("Approve as written"). Plan:
`docs/plans/2026-11-24-cat-1-showcase-hold-fix-plan.md`.

- C1 A showcase hide also covers every image that showcase had in the reported revision, wherever the creator puts that
  image later, until the owner restores the hold. Text is not carried over: a new showcase with copied text and a new
  image is new content and needs a new report.
- C2 A showcase that contains a held image stays public without that image (text-only if it was the only one); the
  showcase itself is not hidden.
- C3 Re-uploading the same picture as a new file is not blocked by this fix; the owner answers it with a new report and
  the penalty ladder. An exact-hash check stays a follow-up.
- C4 No UI or copy change: a publish refused for a held image shows the existing generic policy message.

## Payments and tips (Increments 4–5)

- Dynamic VietQR built locally (NAPAS 247 profile); no QR image service sees account data. Exact text fallback always shown.
- Tips: integer VND 10,000–5,000,000, presets 20,000/50,000/100,000, `disabled|manual_only` modes, guests allowed. Unpaid guest name and
  message stay hidden from the creator until exact payment is confirmed. A buyer's "transferred" claim is evidence only.
- Manual confirmation: targeted creator only (no owner bypass), recent auth, exact amount, reference and bank transaction id, explicit
  attestation, idempotency key. Applies to `direct` payments only; merchant payments fall back to owner confirmation
  (Increment 15).
- Owner tip policy exists as an owner-controlled setting with step-up and audit.
- SePay (optional): read-only scopes `bank-account:read` and `transaction:read`; provider events verified, persisted raw, idempotent;
  unmatched events go to a review queue. Stays closed until the provider contract is proven. Increment 15 replaces the
  per-creator OAuth connections with one platform connection on Pawket's company account; the event guarantees carry over.
- Review window for commissions: 7 days by default, 3–14 configurable, disclosed before payment and locked into the order snapshot.

## Commissions and files (Increments 6–7)

- Fixed-price (immediate or artist-approval) and custom-quote routes converge on a locked terms snapshot; fulfilment starts only after
  confirmed payment; commission requests require a buyer account; one dedicated thread per order; no general direct messaging.
- Files: reference uploads JPEG/PNG/WebP/GIF/PDF, 25 MB, 10 per request; drafts and finals add PSD/CLIP/ZIP, 250 MB each, 1 GiB per order;
  signature validation (PSD/CLIP exempt from the ZIP-tail check); everything quarantined until ClamAV (official digest-pinned
  `clamav/clamav:1.5.4-debian`, ARM64-capable) passes; scanner failure keeps files quarantined.
- Threads: messages and notes may contain `<` and `>`; 60 messages per actor per order per rate window; fulfilment commands except
  "send message" carry `expectedVersion`; creator list groups are Cần xử lý, Chờ người đặt, Quá hạn, Hoàn tất.

## Disputes, refunds and trust (Increment 8)

Owner choices D1–D17 (2026-10-07), confirmed with the spec's §22 defaults. Since 2026-11-21 the creator-paid parts (D3
reveal to the creator, D4 intake pause, D10 creator confirmation) apply to `direct` orders only; merchant orders follow
the Increment 15 design (Pawket pays refunds, owner reveals the destination, a missed Pawket deadline never pauses intake).

- D1 One spec, two stages: A order exits, B trust and safety. D16 New `resolutions` module; refunds live in `payments`; staff side in `trust`.
- D2 Agree first (cancellation proposals with a refund amount), then escalate to a dispute; direct disputes in clear cases.
- D3 Buyer enters a refund account; encrypted, shown only to the order's creator as a VietQR, purged after use.
- D4 A missed refund deadline pauses that creator's new commission intake automatically; the pause lifts automatically.
- D5 Disputes open only on defined triggers; completion stays final. D6 Money outcomes only; opener may withdraw before a ruling.
- D7 After a refund the buyer keeps creator files only if the order ends `completed`.
- D8 Staff see private content only inside an open case, read-only, logged; no break-glass access.
- D9 A suspended creator may finish paid orders; the buyer may cancel with a full refund; the owner may freeze fulfilment (irreversible for closed orders).
- D10 Payment after an order closed: buyer claim, creator confirms, full refund owed, order never revived.
- D11 Owner is the only reviewer, permissions modelled per action for a later moderator. Appeals are re-reviewed by the same person, stated in policy.
- D12 Enforcement ladder: warning, restriction, suspension, removal, for creators and buyers.
- D13 Appeal once within 14 days; restrictions, suspensions, removals and content hides only. Warnings and rulings are final; ruling errors get recorded corrections.
- D14 New report targets: public commission packages, briefs, thread messages and files. D15 Deadline notices are dashboards and order pages in I8; I9 is a hard gate before money.
- D17 Help center is `/help` with published policies and "my cases"; no contact form or FAQ; locked accounts reach their case by a signed email link (30-minute session, one case).
- Defaults (§22): proposals 72 h and 3 per party; dispute response 5 days; refund send deadline 5 business days, buyer confirmation 7 days, account purge 30 days after terminal; correction window 30 days; late-payment claim window 30 days after close with 5 days to respond; evidence files up to 3 per record (JPEG/PNG/WebP/PDF, 25 MB); file retention 180 days after close and at least 30 days after the last hold.

Execution rulings from Stage A that bind later work (the code already encodes them):

- Owner commands replay idempotently before consuming step-up; every owner command writes an admin audit row; the owner's freeze reason lives in the audit row and is never shown to parties.
- A refund obligation with any recorded send counts as money sent for corrections even if later waived (owner-confirmed R15).
- Resolution deadlines follow the effective-deadline function that honours pauses and the 48 h grace; destination purge is a privacy retention action and is not pause-extended.
- Evidence retention: unpaid-close brief references keep 30 days; resolution evidence is due 180 days after terminal close; unpaid-close creators lose brief files only, paid-close buyers lose creator thread and submission files only.
- Refund bank selector starts empty (mis-entry risk on an account Pawket cannot verify). VietQR refund banks keep MB 970422, Nam A 970428 and BVBank 970454.
- Fulfilment and resolution switch together (R31). Intake pause covers new orders, request acceptance, quotes and quote acceptance; issued intents are unaffected.

Stage B plan approval (owner, 2026-10-10: "approved, confirm P1–P9, subagent-driven, dispatch codex to do the code"). Plan:
`docs/plans/2026-10-10-increment-8-stage-b-trust-safety-plan.md`. Confirmed defaults:

- P1 Legacy creator suspend/reinstate unchanged while `TRUST_ENFORCEMENT_MODE=disabled`; when enabled new suspensions go through penalties and the legacy action only reinstates penalty-less suspensions.
- P2 Penalties only from a case (any kind, open or resolved) or an I3 page/showcase report; the subject must be a party to that source; owner accounts cannot be penalized.
- P3 One open report case per reported item; closed as `dismissed` or `actioned`.
- P4 Creator removal and closing a creator's account set the capability `removed` and freeze fulfilment in the same transaction; refused with live paid orders while resolution is disabled.
- P5 Help link token in the URL fragment, exchanged for a 30-minute `pawket_help` cookie on `Path=/help/locked`; resend limited to 3 per address per day and 10 per network per hour, constant response.
- P6 Appeal deadlines honour enforcement-switch pauses (+48 h); penalty end dates and the 90-day read window do not.
- P7 Owner publishes community rules and the enforcement and appeals policy on `/admin/policies`; Claude drafts the Vietnamese text. Commission policy publishing stays out of scope.
- P8 Warning banner until acknowledged.
- P9 Penalty reasons: spam_or_scam, harassment_or_hate, prohibited_or_age_restricted_content, intellectual_property, privacy, impersonation, refund_non_compliance, dispute_or_report_abuse, other.

Stage B execution rulings that bind later work (2026-10-10 to 2026-10-12; the code encodes them):

- Hiding a message hides only its text; attached files stay until reported and hidden on their own (R6). A hide is restored by the owner only while its report case is open; afterwards only an appeal reversal releases it (R7).
- Capability standing after a penalty change is the stronger of what active penalties require and the legacy baseline (latest owner suspend/reinstate without a penalty); worker or system recomputes only relax standing, never tighten (R9, R21). Legacy reinstate is refused while a capability-affecting penalty is active, in both switch modes.
- Appeal reductions must be strictly milder and never widen scope (creator capability ⊂ account) (R12); replacement penalties from appeal decisions cannot be appealed, and appeals need the action still in force (R13). Appeal evidence never includes refund bank details (R14) or reporter identity (R16).
- Evidence is scoped at the service: order-wide sections only for dispute, refund and late-payment cases; report cases see the reported item and its context; appeal cases see the source case's scoped evidence (R22).
- Every new outbox event type is registered with the worker in the task that introduces it (R5). Removal freezes do not emit the Stage A owner-freeze event (R10).

## Notifications (Increment 9)

Owner decisions, 2026-10-12, in conversation; spec `plans/2026-10-12-increment-9-notifications-design.md` (owner-approved 2026-10-12).

- N1 Two stages: Stage A email and in-app (gates real money); Stage B opt-in Discord DMs (does not gate money).
- N2 Action-required notices (deadline or money obligation on the recipient) always email; informational email is opt-out per
  category; in-app always gets everything.
- N3 Thread messages: one collapsed in-app item per order; email only if unread after 15 minutes, then at most one per order per hour.
- N4 Deadlines: "clock started" notice, one reminder 24 h before the effective deadline, and a "deadline passed" notice.
- N5 Header bell (count refreshed on page load, no live push) and `/notifications` inbox; items kept 90 days.
- N6 `NOTIFICATIONS_MODE` ships `disabled`, enabled only by recorded owner approval before or with the commission switches;
  `NOTIFICATIONS_DISCORD_MODE` likewise for Stage B.
- N7 New `notifications` module fed by the worker's outbox validators and scans; email through the existing handoff with one new
  purpose `notification`. The commission refund service gains outbox events.
- N8 Notice catalog per spec §6, including an owner-queue category fed by `trust.case_opened.v1`.
- N9 Discord linking is Pawket-side OAuth (`identify`, `guilds.join`); no provider token stored.

Stage A plan decisions (owner-confirmed 2026-10-12, `plans/2026-10-12-increment-9-stage-a-notifications-plan.md` §0):

- P1 Refund service emits one `refund.event_recorded.v1` (ids and action only) for created, destination_entered, sent_recorded,
  receipt_confirmed, receipt_denied, presumed_received, resend_required, waived; `resend_required` is a creator action-required notice.
- P2 Refund-overdue notice comes from `trust.case_opened.v1` (kind `refund_overdue`). P3 No separate fulfilment-freeze notice.
- P4 Notices store a closed-enum `variant`, never names or references; the link identifies the subject.
- P5 Appeal-window reminders for content hides and restrictions only. P6 Opening an order marks its message item read via a client POST.
- P7 Notification handoffs carry no `source_outbox_event_id`; the item row holds `email_handoff_id`. P8 Owner queue goes to every active owner grant.
- P9 Configuration refuses `COMMISSION_PAYMENTS_MODE` other than `disabled` unless `NOTIFICATIONS_MODE=enabled`.

Binding implementation rulings retained for later work (controllers, 2026-10-20–23; source: the Increment 9 execution ledger):

- R7: payment confirmation announces `order_in_progress` to both parties from `commission.confirmed.v1`; the separate
  `commission.in_progress.v1` reopens work after a change request and does not add a duplicate notice.
- R8/R9: suspension/removal penalty items are in-app only, covered by the existing enforcement email; a final-delivery response
  keeps `draft_responded` as its kind and uses the committed submission kind as its variant.
- R11: a digest more than one hour past due is suppressed on recovery/re-enable; closed accounts and current message-email opt-outs
  are also suppressed at send time. The in-app item stays, and each digest/reminder failure is isolated from the rest of the batch.
- R12/R13: the fixed 24-hour payment window gets no 24-hour reminder because it fails the 36-hour minimum-notice rule;
  notification scan health is reported without making overall worker readiness depend on it.
- R14: reminder pending state must be read again in a fresh statement after the subject lock is acquired, including child-row actions.
- Controller, 2026-10-23 (final copy fix wave): destination entry has no invented deadline; receipt-confirmed, presumed-received
  and waived refund outcomes must describe their actual procedural state without implying verified bank receipt.

Owner decision, 2026-10-23: send the active restriction appeal-window reminder even when the account is also
suspended. Retain the current kind-based P5 eligibility; suspension alone does not suppress that reminder.

Stage B (Discord) plan decisions, owner-confirmed 2026-10-25 ("I approve your recommendation for decisions"),
`plans/2026-10-25-increment-9-stage-b-discord-plan.md` §0. B1 and B2 replace the spec's §15 "bot token worker-only" and §5.2
`discord` preference rows:

- B1 Web and worker both hold the bot token; the web uses it only for the server join at link time and the test message. The
  client secret stays web-only. The user's access token is revoked right after the join and never stored (N9 unchanged).
- B2 Discord category choices are opt-in, stored on the link row (`categories text[]`); unlinking deletes them; a new link starts all off.
- B3 Discord categories: `orders`, `messages`, `deliveries`, `disputes_refunds`. Never `moderation` (enforcement), `owner_queue`
  (owner notices stay in-app and email), `account` (security) or `tips` (guest tip creation would let anyone trigger DMs).
- B4 Every DM links to `/notifications` (the test message to `/settings/notifications`); no order or case ids reach Discord.
- B5 Link attempts live in `notification_discord_link_attempts` (hashed state and browser binding, encrypted PKCE verifier,
  10-minute expiry, claimed before contacting Discord). PKCE S256 is always sent; the owner rehearsal confirms Discord accepts it.
- B6 One Discord account links to at most one Pawket account; a second attempt gets `in_use` with nothing stored and no server join.
- B7 Deliveries are written with the notice for an active link with that category on; one worker loop sends at most 10 per 5 s;
  429 waits `retry_after` and pauses; 50007 marks the link unreachable and skips its pending deliveries; 5 attempts with backoff
  60 s doubling to 1 h; deliveries over 24 h late (message DMs over 1 h past due) are dropped; message DMs follow §8 timing. The
  link caches the DM channel id so each DM channel is opened once.
- B8 `NOTIFICATIONS_DISCORD_MODE=enabled` requires `NOTIFICATIONS_MODE=enabled`; web needs all four Discord settings, the worker only
  the bot token; the API origin override is refused in staging and production.

Owner decisions, 2026-10-25 (in session, after Stage B shipped as PR #43): the Discord test run happens in **production**, not on a
local stack, knowing it needs `NOTIFICATIONS_MODE` and `NOTIFICATIONS_DISCORD_MODE` enabled in web and worker; Pawket users are added
to a **new dedicated Pawket Discord server** (spec §17 open item), not the reyuuGAMES server. The switch-on change itself is pushed only
after the owner finishes the Discord and Coolify setup and gives a final go; commission switches stay off, so the test run covers linking,
the test message, the 50007 fix and unlink, but no real notice DM.

## Hardening and go-live (Increment 10)

Owner decisions, 2026-10-30, in conversation during Increment 10 discovery; spec
`plans/2026-10-30-increment-10-hardening-go-live-design.md`, approved by the owner the same day ("approved spec, open items:
o1: us-east-1, o2 and o3 is fine").

- H1 (replaced 2026-11-21 by the full switch-on below) Staged go-live. Wave 1: `CREATOR_PUBLISHING_MODE=general_audience`, `TIP_PAYMENTS_MODE=manual_only`, `TRUST_ENFORCEMENT_MODE=enabled`.
  Wave 2: every commission switch. `SEPAY_INGRESS_MODE` stays disabled in both waves until I5 provider evidence exists.
- H2 One spec, three stages ordered by the waves, a plan per stage: A (backups, alerts, wave 1 gates and switch-on), B (storage
  portability), C (wave 2 gates and switch-on).
- H3 The provider migration rehearsal covers object storage only; the VM stays on Oracle; no production files move in I10 and the
  migration job ships disabled.
- H4 PostgreSQL: daily base backup plus continuous WAL archive, encrypted, to a dedicated AWS S3 bucket (different provider from the VM).
- H5 Restore drill: automated monthly restore check with a metric and alert, plus one manual restore off the Oracle VM before wave 1.
- H6 Alerts on Grafana Cloud free tier: agent on the VM, repository rules in the hosted ruler, an outside readiness check, email and
  Discord notices.
- H7 I6-F1 accepted as risk: Coolify keeps deploying on push without waiting for `main` CI; PR checks before merge stay the control.
- H8 Hardening scope is the wave gates only; every deferred item is sorted into wave 1 gate, wave 2 gate or after launch (spec §9).
- H9 Live proof per wave: the owner runs a scripted smoke with their own accounts (real minimum tip in wave 1, real refund round trip
  in wave 2) while agents run read-only checks; real creators only after the smoke passes, and only creators the owner approved.
- H10 Trust enforcement turns on with wave 1, so community rules, the enforcement and appeals policy, I8B copy, R11 and R15 are wave 1 gates.
- H11 authentik's own backup is outside this repository and increment; it is an owner step in the off-VM rehearsal.
- O1 Backup bucket region `us-east-1`; the cross-border transfer of backed-up personal data is named in the I2 Gate 4 privacy acceptance.
- O2 Platform terms and privacy notice are published in-app as `privacy` and `creator_terms` policy versions on `/admin/policies`,
  shown under `/help/policies`; the owner writes the Vietnamese text and decides on legal review.
- O3 Base backups at 02:00 and the monthly restore check at 04:00 Vietnam time.
- O2a Creator approval binds to published policies (owner ratified 2026-11-01, "Ratify both", after the Task 11 review):
  (1) an application whose privacy or creator-terms acceptance is a legacy fixed version (`privacy-v1`, `creator-terms-v1`) is
  not approved; the owner requests changes and the applicant resubmits against the published revisions (a new deposit proof may
  be needed for the new application revision); (2) an acceptance of a published revision that has since been superseded still
  approves, because it was the published text when the applicant accepted it. Implemented in PR #51.
- Audit fixes (owner approved 2026-11-15, "Yes, TRUST-1 first"): policies publish while `TRUST_ENFORCEMENT_MODE` is disabled,
  every other trust step-up command stays suppressed (TRUST-1); a verified receiving account stays verified while a later
  revision proves it again, and approval still needs a verified challenge for the current revision (ONB-1); one bank
  transaction is one verification-deposit liability, identified case- and space-insensitively, and a re-entry with different
  facts is refused rather than merged (ONB-3).
- **Full switch-on before the rest of Increment 10** (owner decision 2026-11-21, in chat: "we will start switching on all
  functions before starting i10", then the owner's answers to Claude's scope questions the same day). Replaces the two waves in
  H1, the stage ordering in H2 for switch-on, and H1's "SePay stays disabled". This is the scope decision, not the per-switch
  approval: those entries are still written in the `ops/runbooks/go-live.md` format (owner's own words naming each switch,
  candidate revision) once the switch PR's candidate revision exists.
  - One switch deploy, web and worker alike: `CREATOR_PUBLISHING_MODE=general_audience`, `TIP_PAYMENTS_MODE=sepay_optional`,
    `COMMISSION_INTAKE_MODE=enabled`, `COMMISSION_PAYMENTS_MODE=sepay_optional`, `COMMISSION_FILES_MODE=enabled`,
    `COMMISSION_FULFILLMENT_MODE=enabled`, `COMMISSION_RESOLUTION_MODE=enabled`, `TRUST_ENFORCEMENT_MODE=enabled`,
    `SEPAY_INGRESS_MODE=enabled` (needs `SEPAY_ENVIRONMENT=live` in Coolify). Both notification switches stay `enabled`.
    Owner answers: scope "Literally everything"; SePay "Yes, sepay_optional + ingress". SePay is inert until a SePay-approved
    OAuth app exists (the adapter still returns `contract_unverified`, so no creator can connect); audit findings PAY-1 and
    PAY-2 become reachable once a connection exists.
  - Retention stays `report_only` (`RETENTION_MODE`, `PUBLIC_MEDIA_RETENTION_MODE`, `COMMISSION_FILE_RETENTION_MODE`) until
    database backups are on and NOTIF-7 is fixed; enforcement is a separate approval. Owner answer: "Keep report_only for now".
  - Kept as gates before the switch deploy (owner's picks): fix audit finding CAT-1 (hidden showcase republished by delete and
    re-create); build Increment 11 R3 (D4 stands). Added 2026-11-21 with the approved merchant-model design: Increment 14
    (creator identity verification), because the E-commerce Law already requires it under the direct model. The switch-on
    runs on the direct model as the interim until Increment 15.
  - Dropped as gates before the switch deploy (owner left them unticked, accepted as exceptions): database backups on
    (`PAWKET_BACKUP_MODE` stays off; the 2026-11-01 Coolify volume backup is the only copy); the read-only production audit
    OS-10 (stays deferred to the end, as decided 2026-10-07). Policies are published after the switch-on (owner answer "Switch
    on, publish after"): until the privacy notice and creator terms are published, creator applications get 409
    `policies_unpublished`, so no creator can be approved and no page, tip or commission can happen; the commission and refund
    policy is still a draft without legal review.
  - Unchanged and still required: the presence check of every Coolify setting the new modes need and the `config-check` dry run
    in the running web and worker containers with all new values injected, both printing `ok` before the switch PR merges
    (a refusal at start is an outage); R31 (fulfilment and resolution together, also enforced by the config); never
    `gh pr merge --auto`.
  - Not covered: `PAWKET_BACKUP_MODE` and `OIDC_OWNER_RECOVERY_MODE` (operations settings, not product functions). The other
    open findings in the local pre-deployment audit are not gates under this decision and stay open.
  - The rest of Increment 10 (Stage A backups, alerts and owner steps; Stage B storage rehearsal; Stage C audit) follows the
    switch-on.

## Artist-platform redesign (Increment 11)

Owner decisions, 2026-11-14, in conversation; spec `plans/2026-11-14-increment-11-artist-platform-redesign-design.md`
(owner-approved the same day, "Duyệt spec"). Reason given by the owner: the interface "has nothing that says artist platform"
next to VGen, Pipipen and Draw Market, the three reference sites the owner named.

- D1 Redesign the UI/UX; replaces "without redesigning the existing visual identity".
- D2 The effort includes the social features the references have (reviews, follow, bookmarks), not only look and layout.
- D3 Split into increments in this order: I11 new look, art-first public pages and browse; I12 bookmarks and follow; I13 reviews
  and sold counts. General chat stays out unless "no general direct messaging" is reversed by a new owner decision.
- D4 I11 is built before the wave 1 switch-on; I12 and I13 after go-live. Wave 1 moves back by the time I11 takes. Since
  2026-11-21 this applies to the single full switch-on (see "Full switch-on before the rest of Increment 10"). Met: I11 was
  closed on 2026-11-25 with R1, R2 and R3 live.
- D5 Tone A, "Đêm studio": dark surfaces, amber accent, on every screen. The site does not follow the OS colour scheme.
- D6 Creator page uses the profile-column layout (profile, tip action and commission list pinned beside the artwork).
- D7 Home is artworks and artists at wave 1 and gains a commission grid when commission intake is enabled; the package page is
  two columns with a pinned price panel.
- D8 Build approach: re-theme the whole site through tokens first, then rebuild the public pages; commission browse sits behind
  `COMMISSION_INTAKE_MODE`.
- Still in force: showcases are never products or payment entry points (an artwork tile carries no price or order action); no
  ranking (ordering is by first publication or by handle); no full-text search; no fake social proof or disabled placeholders
  for features that do not exist; payment instructions, QR payload and published bank fields are unchanged by the redesign.
- Agent calls accepted with the spec approval (the owner may still change them): Space Grotesk as display font; routes
  `/artworks`, `/packages` and `/creators/[handle]/works/[showcaseId]`; creator-page tabs as `?tab=`; the header lookup is the
  existing handle-prefix lookup; home shows the four most recently first-published artists and at most two artworks per artist;
  a package with no linked showcase shows the artist's avatar; no new image derivative in I11.
- R2 plan `plans/2026-11-19-increment-11-r2-public-pages-plan.md`: approved by the owner as written on 2026-11-19
  ("Duyệt plan R2"). The approval covers the plan's copy table (home headline "Tìm nghệ sĩ cho ý tưởng của bạn.", lede,
  navigation and Vietnamese discipline labels) and its seven agent calls: the browse header (nav, handle lookup,
  "Tôi là nghệ sĩ") only on public pages; the header's page label as a breadcrumb after the wordmark; artwork pages stay
  out of the sitemap; Vietnamese discipline labels on public pages only; preview tiles are not links; home with
  publishing off keeps today's headline and lede. R2 is merged (PR #60).
- R3 plan `plans/2026-11-20-increment-11-r3-packages-plan.md`: approved by the owner as written on 2026-11-20
  ("Duyệt plan R3"), including its copy table, its owner visual-pass list and its nine agent calls: the per-package report
  button moves from the creator page to the package page; the request form stays below the terms and "Gửi yêu cầu" links
  to it; the fourth price-panel tile is "Quyền sử dụng" linking to the full section; the cross-creator package listing
  reuses the per-creator evaluation (batches of 24, at most 48 candidates per request); home shows accepting packages only
  (up to 8, at most 2 per artist) while `/packages` also lists paused ones with their badge; "Commission" sits between
  "Tác phẩm" and "Nghệ sĩ" via a `browseCommissions` prop; cards on the artist's own page omit the artist line; the
  package gallery is server-rendered with an avatar fallback; `/packages` stays out of the sitemap.
  In the R3 visual pass (2026-11-21) the owner decided that a package that is not accepting shows its status badge
  ("Tạm ngưng nhận đơn") in the price panel instead of the "Gửi yêu cầu" link.

## Content policy direction

General-audience and age-restricted adult content are both in the long-term product, but adult content requires labels, age gate, obscured
previews, safe-by-default discovery and a dedicated legal/compliance review first. Illegal, exploitative, non-consensual or minor-related
sexual content is prohibited without exception. A published prohibited-content policy and a documented moderation and appeals process are
required before launch. Pawket never represents a mediated outcome as a guaranteed recovery of funds.

## Pawket as merchant and creator identity (Increments 14–15)

Owner decisions, 2026-11-21, in conversation; spec `plans/2026-11-21-pawket-merchant-model-design.md`, approved by the owner
the same day ("Duyệt"). Reason given by the owner: Pawket must earn a platform fee, and many artists will not create a SePay
account of their own.

- M1 Change the platform model so Pawket collects payments and pays creators out, to charge a fee and to remove per-artist
  payment setup.
- M2 SePay is the collection integration; money lands in Pawket's company account. SePay only reads that account, so in law
  Pawket receives the money.
- M3 Creator information collection follows the law: electronic identity verification under E-commerce Law 122/2025/QH15 and
  Decree 248/2026/NĐ-CP (Increment 14, built before the full switch-on). Switching it on is deferred by the owner's
  2026-11-24 decision "Go live without creator identity verification" below.
- M4 Pawket is the seller of record for commissions; creators are Pawket's service providers under a versioned creator
  service contract.
- M5 Tips also go to Pawket's account; creators request withdrawals when they need them (replaces the owner's earlier pick of
  tips paid directly to the artist).
- M6 Build approach A: change payments, orders and resolutions in place; lock `payment_model` (`direct` or `merchant`), the
  fee rate and the tax rules per order and per tip.
- M7 Creators may be Vietnamese individuals, household businesses and foreign artists.
- M8 The creator's price is what the buyer pays, VAT included; wherever a creator sets a price, and on each order and tip,
  their dashboard shows price, VAT portion, Pawket fee, estimated tax withheld and estimated amount received.
- M9 Suspension, removal and closure do not freeze a balance; the owner may hold it only during an open dispute, trust case or
  fraud check, with a recorded reason; the withdrawal minimum is waived at closure.
- Balance rules (anti-goal A1, so the balance is never an e-wallet): no top-ups, no user-to-user transfers, no spending on
  Pawket, withdrawals only to the creator's own proven Vietnamese account that passed the name check.
- Gates before any merchant switch: lawyer sign-off on the seller structure, contract, buyer terms, tip framing and balance
  rules; accountant sign-off on VAT, invoicing, PIT withholding, retention and exports; identity-data processing documented;
  a dedicated company account linked to Pawket's SePay with incoming and outgoing events verified; database backups running
  with one restore verified; per-switch owner approvals in the `go-live.md` format.
- Agent calls accepted with the spec approval (spec §11): Increment 14 gates the full switch-on, which runs on the direct model
  as the interim; commission credit at the order's terminal outcome, tip credit at confirmation; percentage fee deducted from
  creator earnings; owner sends payouts and refunds manually and SePay outgoing events reconcile them; foreign artists need a
  Vietnamese bank account in their own name until cross-border payouts are designed; on-time is judged by the bank's
  transaction time, and late, wrong-amount or unreferenced transfers become Pawket transfer refunds (no revival); dedicated
  company account; the owner reads the sender name from the bank statement for the name check; second factor mandatory for
  withdrawals; buyer confirm-or-deny and refund deadlines stay for Pawket-paid refunds; one creator account per verified
  identity; owner-initiated final payout at closure; a negative balance at closure is written off.
- Open before the merchant switch-on (not before planning): initial fee rates and whether launch is fee-free (Q-O2).
- Increment 14 plan `plans/2026-11-21-increment-14-creator-identity-plan.md` approved by the owner as written on 2026-11-21
  ("Duyệt plan"), with plan calls P1–P9: `CREATOR_IDENTITY_MODE=disabled` keeps today's behaviour and config refuses
  publishing, tips or intake in staging and production unless identity is enabled (P1); fake provider only, refused when
  deployed, real adapter after OS-ID-1 (P2); owner sees the identity in the step-up application detail (P3); 3 sessions per
  user per 24 hours, 30-minute sessions (P4); sender-name mismatch becomes an unmatched deposit owed back (P5); duplicate
  identities listed for the owner (P6); failed, expired and superseded attempts minimized after 30 days under
  `RETENTION_MODE` (P7); one encrypted identity envelope per verification (P8); creators approved earlier get a banner and
  stay gated until they pass (P9).
- **Go live without creator identity verification** (owner decision 2026-11-24, in chat: "hiện tại production sẽ go live mà
  không xác minh danh tính, cũng như không thu thập thông tin cá nhân cho đến khi tui go legal và ký hợp đồng sau").
  - The full switch-on keeps `CREATOR_IDENTITY_MODE=disabled`. Production shows no verification step and collects and
    stores no creator identity data. The sender name is not checked or kept at deposit reconciliation.
  - This lifts plan call P1, the config refusal of publishing, tips or intake in staging and production while identity is
    disabled. It also lifts the "Increment 14 gates the full switch-on" call of spec §11. The fake provider stays refused
    when deployed.
  - OS-ID-1, the real provider adapter, the retention choice and switching identity on are tracked as Jira PAW-150
    ("Later — not scheduled").
  - The identity-processing text drafted for the privacy notice and creator terms waits until then.
  - Increment 15's merchant switches still wait for identity, because withdrawals go only to a verified account.
  - The creator application keeps its earlier date-of-birth field for the age check while identity is disabled.

## Monetization

Superseded on 2026-11-21 by "Pawket as merchant" above: the fee is a percentage deducted from creator earnings when Pawket
collects the payment, not an accrued balance billed to artists. Free (rate 0) until the owner sets rates (Q-O2). Creator
subscriptions and paid promotion stay future ideas, each snapshotted into existing orders; history is never rewritten.
