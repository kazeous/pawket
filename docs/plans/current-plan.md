# Pawket — current plan

Consolidated 2026-10-09. Replaces about 30 specs and implementation plans for increments 1–8 Stage A, all of which
are built and merged (the code, migrations and tracked runbooks are now the record). Status and open gates live in
[../progress/current-status.md](../progress/current-status.md).

## Product boundary (unchanged since August)

Creator-commerce platform for artists: creator pages, tips and commissions in the first release; merchandise is deferred.
Vietnam-first (VND, domestic bank transfer, VietQR). Pawket never holds funds: no wallet, escrow, stored value or automatic
fund movement. The only exception is the small creator-funded receiving-account verification deposit, recorded as a refundable
liability. Payments do not depend on Stripe. Payment confirmation is hybrid: SePay may auto-reconcile when the artist has
connected it; the artist may manually confirm; a buyer's "I transferred" claim is evidence only. Free during the MVP validation
period; monetization (fee percentage, subscriptions, boosts) is designed but inactive. Full detail:
`2026-08-23-pawket-mvp-foundation-design.md` (kept as the umbrella design for I9 and I10).

## Remaining work

### Increment 8 Stage B — trust and safety (approved 2026-10-10; merged as PR #40 on 2026-10-12)

Plan: `2026-10-10-increment-8-stage-b-trust-safety-plan.md` (13 tasks; owner decisions P1–P9 in its §0).

Source: `2026-10-07-increment-8-disputes-refunds-moderation-discovery-design.md` §4, §14–§16, §17 (additions), §20, §22, §23.
As in I7, the Stage B plan is written after Stage A merged, using what Stage A built (it has).

- Reports on public commission packages, commission briefs, thread messages (with 20 messages of context either side)
  and thread/submission files; hide actions; reporter anonymity.
- Penalty ladder for any account (warning, restriction, suspension, removal); restriction checks at command commit;
  `removed` creator capability; account `closed` effects.
- Appeals (once, within 14 days, of restrictions, suspensions, removals and content hides; warnings and rulings are final);
  appeal review by the owner.
- Help-center additions: community rules, enforcement and appeals policy, reports filed, penalties, appeals; signed-link
  access (30-minute session, one case only) for locked accounts; enforcement-notice email.
- Testing: report a message, hide it, appeal reversed; report a package; locked account appealing through the signed link;
  Vietnamese copy audit of every new screen.
- Design constraints inherited from Stage A (see `../decisions/active-decisions.md`): resolutions module, case-scoped staff
  access with access log, owner-only reviewer with per-action permissions, lock order creator-then-user (never the commission
  fence after the user row).

### Increment 8 gates not closed by I8

I9 notifications accepted; policy text published and legally reviewed; I6 artist terms and paid-order retention;
I5 provider evidence and the testing backlog; owner approval to enforce file retention; final production audit; per-switch approval.

### Increment 9 — notifications (spec and Stage A plan approved 2026-10-12; Stage A merged as PR #41 on 2026-10-23; Stage B plan drafted 2026-10-25, B1–B8 confirmed and build approved the same day; Stage B merged as PR #43 and deployed 2026-10-25 with `NOTIFICATIONS_DISCORD_MODE` disabled)

Spec: `2026-10-12-increment-9-notifications-design.md` (decisions N1–N9). Stage A email and in-app gates money; Stage B Discord does not.
Stage B plan: `2026-10-25-increment-9-stage-b-discord-plan.md` (6 tasks). The owner confirmed its B1–B8 on 2026-10-25, including
B1: the web also holds the bot token, because the server join needs it and N9 forbids storing the user's access token (the spec said worker-only).
Email, in-app and opt-in Discord direct messages (foundation design §17). Security-critical account notices stay on verified
email. Discord carries a minimal summary and a link only, never files, private message content or receiving-account details.
Per-channel category preferences; delivery failures never change payment, order, delivery or dispute state. It is a hard gate
before real money because I8 deadline notices are dashboard-only until it ships. Needs its own discovery, spec and plan.

### Increment 10 — hardening and go-live (spec approved 2026-10-30; Stage A plan approved 2026-10-30, in build)

Spec: `2026-10-30-increment-10-hardening-go-live-design.md` (decisions H1–H11, O1–O3 settled). Stage A plan:
`2026-10-30-increment-10-stage-a-plan.md` (14 tasks in five release units A1–A5, owner steps OS-1 to OS-11). Three stages:

- **Stage A:** pgBackRest backups and WAL archive to encrypted AWS S3, an automated monthly restore check and one off-VM restore;
  Grafana Cloud metrics, the existing rules plus backup, disk and absent-metrics alerts, an outside readiness check, email and
  Discord notices; wave 1 gates (R11, R15, switch-off rehearsal, policies, owner acceptances, public media storage); read-only
  audit of I1–I4, I8 Stage B, I9 and authentik; wave 1 switch-on (publishing, `manual_only` tips, trust enforcement) and owner smoke.
- **Stage B:** per-object storage backend pointer, AWS backend config, a disabled-by-default migration job, synthetic OCI→AWS
  rehearsal against real buckets. No production files move.
- **Stage C:** wave 2 gates (commission policy, vocabulary decision, S6–S16, I6 independent review, wave 2 rows of the triage),
  read-only audit of I6–I8, commission switch-on and owner smoke with a real refund round trip.

SePay stays closed and retention enforcement stays `report_only` in both waves.

### Increment 11 — artist-platform redesign (spec and R1 plan approved 2026-11-14; build on hold until the owner says to start)

Spec: `2026-11-14-increment-11-artist-platform-redesign-design.md` (owner decisions D1–D8, recorded in
`../decisions/active-decisions.md`). By owner decision D4 it is built **before** the wave 1 switch-on, so wave 1 (I10 Stage A,
A5) waits for it.

- **R1:** re-theme every screen through tokens (dark "Đêm studio" tone, amber accent, Space Grotesk display font), restyled
  shell, visual snapshots regenerated. Layouts unchanged. Deployable alone.
- **R2:** art-first public pages: home, `/artworks` feed, artist directory rows with artwork thumbs, creator page in the
  profile-column layout with tabs, a page per artwork, and the read models behind them. Visible only with publishing enabled.
- **R3:** package card, two-column package page, `/packages` browse and the home commission section. Visible only with
  commission intake enabled.

Behaviour of money, dispute and trust flows does not change; no switch is enabled by this increment.

### Increments 12 and 13 — social features (owner decision D2/D3, 2026-11-14; after go-live; no spec yet)

- **I12:** bookmarks and follow.
- **I13:** reviews and sold counts; must connect to the Increment 8 report, hide and appeal machinery.

### Later, not scheduled

Moderator role and case assignment; tip refunds and late tip payments; detecting outgoing refunds through SePay (needs I5
provider evidence); adult content (stays behind a disabled flag until a dedicated Vietnam legal, compliance, privacy and
moderation review); phone/SMS verification; AWS SES as mail provider; merchandise; international payments; active monetization;
multipart uploads if single-PUT of 250 MiB proves unreliable.

## Process rules that still apply

AGENTS.md governs: no product code before an approved spec and plan; a push may deploy to production; production audits are
read-only and run at the end; local and production findings are recorded separately. Owner's working pattern for builds:
subagent-driven, Codex implements with no git writes, Claude reviews, verifies and commits; every task is verified against
the real suites, not against a handoff's claims.

## Files kept in this folder

- `2026-08-23-pawket-mvp-foundation-design.md`: umbrella design; source for I9 and I10.
- `2026-10-07-increment-8-disputes-refunds-moderation-discovery-design.md`: approved I8 spec (built and merged; kept for the final audit).
- `2026-10-10-increment-8-stage-b-trust-safety-plan.md`: I8 Stage B plan (built and merged as PR #40; kept for the final audit).
- `2026-10-07-increment-8-commission-refund-policy-draft.md`: Vietnamese policy text awaiting owner edits, publication and legal review.
- `2026-10-12-increment-9-notifications-design.md`: approved I9 spec; source for the Stage A and Stage B plans.
- `2026-10-12-increment-9-stage-a-notifications-plan.md`: I9 Stage A plan (9 tasks, P1–P9), owner-approved 2026-10-12.
- `2026-10-25-increment-9-stage-b-discord-plan.md`: I9 Stage B plan (6 tasks, B1–B8 confirmed 2026-10-25), build approved 2026-10-25.
- `2026-10-30-increment-10-hardening-go-live-design.md`: approved I10 spec (H1–H11, O1–O3), owner-approved 2026-10-30.
- `2026-10-30-increment-10-stage-a-plan.md`: I10 Stage A plan (14 tasks), owner-approved 2026-10-30.
- `2026-11-14-increment-11-artist-platform-redesign-design.md`: approved I11 spec (D1–D8), owner-approved 2026-11-14.
- `2026-11-14-increment-11-r1-retheme-plan.md`: I11 R1 plan (5 tasks: tokens, font, legacy rules, QR plate, snapshots and verification), owner-approved 2026-11-14; build not started by owner instruction.
