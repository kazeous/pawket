# Pawket — current status and open work

Consolidated 2026-10-09 from about 140 progress notes, handoffs, ledgers and logs, and checked against
`git log`, `compose.prod.yaml` and open PRs (none open). It replaces all earlier progress files.
Per-task Codex reports, CI logs, PR bodies and execution ledgers were deleted as finished. The pre-cleanup
state is in `D:\GitHub\pawket-docs-backup-2026-10-09.zip` (outside the repo). Claims about production
come from owner reports and old audits, not from a fresh check: **verify live before relying on them**.

## Where things are

| | State |
| --- | --- |
| `main` / `origin/main` | `c02886b` (PR #67, Increment 11 closeout docs, and PR #66, CAT-1 docs, both docs only), on top of `1889d8a` (PR #65, audit CAT-1 fix, merged 2026-11-25 08:17 UTC), on top of `39bc165` (PR #64, Increment 14 creator identity with the identity switch off, merged 2026-11-24 17:27 UTC), on top of `e08ae95` (PR #63, Increment 11 R3 package browse), on top of `b93cfd5` (PR #62, Astralyth Account closeout docs), on top of `5b1780a` (PR #61, Astralyth Account cutover), `8d0fc02` (PR #60, Increment 11 R2 art-first public pages, merged 2026-11-19 16:22 UTC) and `ac0a2b9` (PR #59, Increment 11 R1 dark re-theme, merged 2026-11-19 09:39 UTC), on top of `d4a0802` (PR #58, account-domain closeout docs) and `fb94991` (PR #57, additive account-domain release, merged 2026-11-19 ICT). Earlier baseline `40ad089` (PR #49: Increment 10 A2, `pawket-postgres` image with pgBackRest and the backup service, backups off), merged by the owner 2026-10-31 20:44 UTC, on top of `6fbdd00` (PR #51: A4, wave 1 gates and in-app policies), `53d4d8a` (PR #48: A1, backup records, metrics and alerts) and `76f5751` (PR #47: unreachable Discord link shown as an alert in its card), merged by the owner 2026-10-26 16:24 UTC, on top of `dbab171` (PR #46: readiness answers 503 with `discordConfiguration: "incomplete"` when a web Discord setting is missing), `22fa83a` (PR #45: Discord 50278 treated as DMs blocked), `4f1fcaa` (PR #44: notification switches on) and `20f4421` (PR #43: Increment 9 Stage B) |
| Production | `c02886b` verified 2026-11-25 by Claude, read-only: `/api/health/ready` `ready`, `revisionMatch: true`, `publicMediaStorage: not_configured` (the six `PUBLIC_MEDIA_*` settings are not in Coolify yet). Before that `1889d8a` (PR #65, CAT-1 fix) verified 2026-11-25 08:24 UTC by Claude, read-only: `/api/health/ready` `ready`, `revision` = `buildRevision` = `1889d8a`, `revisionMatch: true`; every commerce switch still off. Before that `5b1780a` verified `ready` with `revisionMatch: true` on 2026-11-20 ICT. Public sign-in and registration returned 200 after the cutover. Earlier `8d0fc02` (Increment 11 R2) verified 2026-11-20 by Claude, read-only: `/api/health/ready` `ready`, `revision` = `buildRevision` = `8d0fc02`, `revisionMatch: true`; home keeps the publishing-off headline without the availability strip or browse header; `/artworks`, `/creators` and an artwork URL 404 (publishing off); `/sign-in` shows the `Pawket. / Tài khoản` breadcrumb. Before that `ac0a2b9` (Increment 11 R1) verified 2026-11-19 by Claude, read-only: `/api/health/ready` `ready`, `revision` = `buildRevision` = `ac0a2b9`, `revisionMatch: true`, `live` 200; home dark with Space Grotesk; `/creators` 404 (publishing off) and dark. Before that `fb94991` with Next.js 16.4.5 was verified `ready` and `revisionMatch: true` on 2026-11-19 ICT. At the earlier `40ad089` baseline Pawket had `NOTIFICATIONS_MODE` and `NOTIFICATIONS_DISCORD_MODE` enabled, `PAWKET_BACKUP_MODE` unset (backups off); every commerce switch off. Checked 2026-11-01 after the PR #49 deploy: health `ready`, `revisionMatch: true`; the database archive settings check (runbook `ops/runbooks/database-backup-restore.md`) is the owner's to run. Checked 2026-10-26 after the PR #47 deploy: health `ready`, `revisionMatch: true`, no `discordConfiguration` field (the PR #46 check reports all four Discord settings present); `/` and `/sign-in` 200; `/settings/notifications` redirects signed-out visitors to sign-in; `/api/v1/notifications/summary` 401; the Discord callback 303s to `?discord=expired` without a session. **Resolved incident (2026-10-25 ~16:44 UTC until the owner's redeploy):** `NOTIFICATIONS_DISCORD_GUILD_ID` was missing in Coolify, so every page that builds the web runtime answered 500/503 while health stayed `ready`; PR #46 now makes readiness fail in that case. Next.js 16.4.1 was live at that baseline (critical advisories GHSA-2464-fhr4-w9xw and GHSA-673q-mjm6-r5xr patched). Host: Oracle ARM64 VM under Coolify. App `https://pawket.kazeous.com` |
| Account system | Astralyth Account cutover finalized on 2026-11-20 at 06:01 ICT. Pawket and vFurst staff use `account.astralyth.org` on Authentik 2026.8.5. Route and DNS retirement checks passed for `account.reiyuu.com`. Turnstile uses the managed Astralyth Studios widget. |
| Open PRs | #68 (full switch-on, draft, branch `claude/full-switch-on`, opened 2026-11-25; merging deploys production). #52 (Increment 10 A5 wave 1 switches) was closed on 2026-11-25 as superseded by #68; its branch is kept. PR #50 (A3) merged 2026-11-01 |
| Production switches (`compose.prod.yaml`, verified 2026-10-24) | `CREATOR_PUBLISHING_MODE`, `TIP_PAYMENTS_MODE`, `COMMISSION_INTAKE_MODE`, `COMMISSION_PAYMENTS_MODE`, `COMMISSION_FILES_MODE`, `COMMISSION_FULFILLMENT_MODE`, `COMMISSION_RESOLUTION_MODE`, `TRUST_ENFORCEMENT_MODE`, `NOTIFICATIONS_MODE`, `SEPAY_INGRESS_MODE` are all `disabled`; `PUBLIC_MEDIA_RETENTION_MODE`, `COMMISSION_FILE_RETENTION_MODE`, `RETENTION_MODE` are `report_only`. No real money can move; no creator page can publish. Turning a switch on needs a code change plus a recorded owner approval. **Owner decision 2026-11-21: every product switch goes on in one deploy (retention stays `report_only`) after CAT-1 is fixed and I11 R3 is built**; see "Next actions" and `decisions/active-decisions.md` |
| Pushes | A push to `main` auto-deploys through Coolify (go-live). Follow the AGENTS.md push rules |

## Increments

| # | Scope | State |
| --- | --- | --- |
| 1 | Platform foundation | Done, deployed, audited |
| 2 | Identity, creator application, admin approval | Merged and deployed. Sign-in is authentik SSO (cutover 2026-09-30). Some acceptance rows still open (testing backlog below) |
| 3 | Creator page, catalog, discovery, public media | Merged, deployed, production-audited; publishing off |
| 4 | Payment intents, VietQR, manual confirmation, guest tips | Merged (PR #16), disabled-state audited; tips off |
| – | Owner tip policy | Merged (PR #17), production-audited |
| 5 | SePay connection and reconciliation | Merged (PR #18). Provider adapter returns `contract_unverified`: no SePay-approved OAuth app or protocol evidence. No production audit |
| 6 | Commission packages, quotes, terms, payment to `in_progress` | Merged (PR #19), production audit PASS 2026-09-30 while off |
| – | authentik SSO migration, branding, passkey second factor, 60-minute re-auth window, faster CI, HTML email template | Merged (PRs #20–#36). Passkey production audit 2026-10-04 passed; legacy `totp_*` claims removed (PR #32) and the blueprint re-applied |
| 7 | Threads, quarantined private files, revisions, delivery | Stage A (PR #27) and Stage B (PR #37) merged and deployed with every switch off. No production audit |
| 8 | Disputes, refunds, moderation, appeals | Stage A (PR #39) and Stage B (PR #40, `TRUST_ENFORCEMENT_MODE` disabled) merged and deployed. No production audit |
| 9 | Email, in-app and Discord notifications | Stage A (PR #41, `NOTIFICATIONS_MODE` disabled) merged and deployed 2026-10-23. Stage B (Discord, `NOTIFICATIONS_DISCORD_MODE` disabled) merged as PR #43 (`20f4421`) 2026-10-25; deployed 2026-10-25 after one redeploy (Docker Hub 502 on the first), switch off. No production audit |
| 10 | Hardening, restore drill, provider migration rehearsal, go-live audit | Spec `plans/2026-10-30-increment-10-hardening-go-live-design.md` approved 2026-10-30 (H1–H11; O1 `us-east-1`, O2 in-app policy versions, O3 default times). Stage A plan `plans/2026-10-30-increment-10-stage-a-plan.md` approved 2026-10-30. Spikes done. Merged and live: A1 (Tasks 2–6, PR #48, `53d4d8a`), A4 (Tasks 11–13, PR #51, `6fbdd00`), A2 (Tasks 7–8, PR #49, `40ad089`, backups off). A3 (Tasks 9–10: Alloy agent, rule sync) merged as PR #50 on 2026-11-01. Left: A5 (Task 14, wave 1 switches, draft PR #52) and the final whole-branch review. Owner decision 2026-11-21: the full switch-on comes first and the rest of I10 follows it |
| 11 | Artist-platform redesign: dark tone, art-first public pages, browse | **Done, closed 2026-11-25**: R1 (PR #59), R2 (PR #60) and R3 (PR #63) are merged and live; production at `1889d8a` (verified `ready` with revision match 2026-11-25) includes R3. The R2 and R3 public surfaces stay hidden until publishing and commission intake are switched on. Left as built after the R3 visual pass (the owner can ask for a change later): signed-in buyers see the brief instructions as a paragraph and again in the request form's help; a package with no linked artwork whose artist has no avatar shows a large empty block on desktop; home shows at most 2 packages per artist; the browse header takes three rows on phones (allowed by spec 6.2). Spec `plans/2026-11-14-increment-11-artist-platform-redesign-design.md` approved by the owner 2026-11-14 (D1–D8). R1 plan `plans/2026-11-14-increment-11-r1-retheme-plan.md` approved by the owner 2026-11-14. **R1 (re-theme) merged as PR #59 (`ac0a2b9`) and deployed 2026-11-19**: Tasks 1–4 by Codex, reviewed, verified and committed by Claude; Task 5 (snapshots, browser suites, a fix for Next's built-in 404 staying white) by Claude. **R2 plan** `plans/2026-11-19-increment-11-r2-public-pages-plan.md` approved by the owner as written 2026-11-19 (agent calls and copy table included). **R2 (art-first public pages) merged as PR #60 (`8d0fc02`) after the owner's visual pass ("Trông ổn", 2026-11-19) and verified in production 2026-11-20**: Tasks 1–6 by Codex, reviewed, verified and committed by Claude (five plan gaps surfaced during the build, four from Codex's preflights; each was fixed in the plan); Task 7 by Claude, with review fixes for a banner that overflowed at 375 px, artwork-page image sizing, tile captions and the publishing-off home hero. Verified locally: unit 2,199; catalog and database integration 37 files / 484 tests; browser suites base 19, disabled 3, enabled 23, four 25, SSO 7, five 6, six 45; UI regression 22 (17 snapshots regenerated). Adds migration 0065 (one index). All public R2 surfaces stay hidden while `CREATOR_PUBLISHING_MODE` is `disabled`, so production shows only the header breadcrumb and the shorter home page. R3 plan `plans/2026-11-20-increment-11-r3-packages-plan.md` approved by the owner as written 2026-11-20; **R3 (package card, package page, `/packages`, home commission section) built on `claude/i11-r3-packages` and merged as PR #63 (`e08ae95`)**: Tasks 1–5 by Codex, reviewed, verified and committed by Claude (two plan gaps from Codex's preflights, the trust-page-session report tests and the usage-tile anchor, each fixed in the plan; in review the base browser config now ignores the new increment-six spec); Task 6 by Claude, with `main` (Astralyth Account cutover) merged in. Owner visual pass 2026-11-21: a package that is not accepting shows its status badge in the price panel instead of "Gửi yêu cầu". Verified locally: unit 2,214; catalog, database and identity integration 51 files / 602 tests; browser suites base 19, disabled 3, enabled 23, four 25, SSO 7, five 6, six 55 (10 new `commission-browse` tests); UI regression 22 (11 snapshots refreshed for PR #61's Astralyth Account wording); 19 views at 320, 375 and 1440 px with no overflow, clipping, broken images or serious axe violations. No migration. Every R3 surface needs publishing and commission intake on, so production does not change. By owner decision D4 it was built before the switch-on |
| 14 | Creator identity verification (E-commerce Law 122/2025, Decree 248/2026) | Spec `plans/2026-11-21-pawket-merchant-model-design.md` §6 and the plan with P1–P9 approved by the owner 2026-11-21. Built and verified locally on `claude/i14-creator-identity` at `83cff5c` on 2026-11-24. `pnpm verify` passed (2,299 unit and 1,998 integration tests, typecheck, lint and build). Browser passes in CI order: 19 + 3 + 23 base, 25 Increment 4, 7 auth SSO, 6 Increment 5, 55 Increment 6, 4 Increment 14 and 22 UI regression. No snapshots regenerated. Gitleaks found zero leaks across 431 commits. Claude re-ran all of it independently with the same counts (432 commits). Merged as PR #64 (`39bc165`) on 2026-11-24. **Owner decision 2026-11-24: go live with `CREATOR_IDENTITY_MODE=disabled` and no identity data collected; the P1 config gate is lifted.** OS-ID-1, the real adapter and switching identity on are Jira PAW-150 (later) |
| 15 | Pawket as merchant: payments into Pawket's company account, creator earnings and withdrawals, fee, tax withholding, Pawket-paid refunds | Spec `plans/2026-11-21-pawket-merchant-model-design.md` §7 approved by the owner 2026-11-21. Planned after Increment 14; built after the full switch-on; lawyer, accountant, backup and bank-account gates before any switch |

## Next actions (in order)

- **Full switch-on, then the rest of I10 (owner decision 2026-11-21, recorded in `decisions/active-decisions.md`).** Every
  product switch goes on in one deploy: publishing `general_audience`, tips and commission payments `sepay_optional`,
  commission intake, files, fulfilment and resolution, trust enforcement, SePay ingress. Retention stays `report_only`. Order:
  1. I11 R3 (package card, package page, `/packages`, home commission section). **Done: merged as PR #63 (`e08ae95`) and
     live; Increment 11 closed 2026-11-25.**
  2. CAT-1 fix (the only High in the local audit: a hidden showcase comes back by delete and re-create or by reusing its
     image): plan `plans/2026-11-24-cat-1-showcase-hold-fix-plan.md`, approved 2026-11-24. **Done: merged as PR #65
     (`1889d8a`) on 2026-11-25 and live in production** (`d4fc55d` trust, `6ce78f1` catalog; Codex built, Claude
     reviewed). Verified locally 2026-11-25 on `6ce78f1`: lint 0 errors, typecheck, unit 2,299/2,299, integration
     2,018/2,018, build, `test:browser` 45/45 (19 + 3 + 23), Increment 4 browser 25/25, Increment 6 browser 55/55. In CI
     the five verification jobs passed; the Release gate job did not start (Actions minutes used up) and the owner merged.
     Follow-ups: (a) C3: re-uploading the same picture as a new file is not blocked; an exact content-hash check stays a
     follow-up (Jira PAW-151; PAW-68 closed). (b) C1 residual: copied showcase text with a new image is new content and
     needs a new report.
  3. Switch PR: **draft PR #68** (`claude/full-switch-on`, 2026-11-25, by Claude) sets all nine values in web and worker,
     updates the pinned tests and the Increment 3 release gate, and rewrites `ops/runbooks/go-live.md` for the nine-switch
     deploy, with one gate checklist of the wave 1 and wave 2 triage rows, a commission smoke and the commission rollback order.
     Compose now passes `COMMISSION_RECENT_AUTH_SECONDS` and `COMMISSION_TOTP_AUTH_SECONDS` (default 3600) so a dry-run
     refusal can be fixed in Coolify. Verified locally: lint, typecheck, unit 2,305, the four validators, gitleaks. Integration and
     browser suites run on the final candidate before merge. It supersedes draft PR #52.
  4. Owner, in Coolify: presence of every setting the modes need: the six `PUBLIC_MEDIA_*`; `COMMISSION_FILES_S3_ENDPOINT`
     (https), `_REGION`, both buckets (distinct), web and worker access key pairs (`COMMISSION_FILES_WEB_*`,
     `COMMISSION_FILES_WORKER_*`); `SEPAY_ENVIRONMENT=live`; then the `config-check` dry run in the running web and worker
     containers with all nine values injected, both printing `ok`. A refusal at start is an outage.
  5. Owner records one approval per switch in the `go-live.md` format, naming the candidate revision; then merge (never
     `--auto`), the post-deploy health and revision check.
  6. Owner publishes the policies on `/admin/policies` (privacy notice and creator terms unblock creator applications;
     community rules, enforcement and appeals; commission and refund policy). Accepted exceptions: no database backups and no
     read-only production audit before the switch deploy.

  **Changed by the approved merchant-model design (2026-11-21, `plans/2026-11-21-pawket-merchant-model-design.md`):**
  Increment 14 (creator identity verification) is merged as PR #64. By owner decision 2026-11-24 it no longer gates step 3. The
  switch-on keeps `CREATOR_IDENTITY_MODE=disabled` and collects no identity data. OS-ID-1 (lawyer, provider contract), the
  real adapter and switching identity on are Jira PAW-150, for later. The identity-processing text for the privacy notice and
  creator terms waits until then. The switch-on runs on the direct model as the interim. Then Increment 15 (Pawket as merchant) is planned and built after the switch-on; none of its switches
  turn on before gates G-L1 to G-L4 (lawyer, accountant, privacy), G-O1 (dedicated company account linked to Pawket's SePay,
  events verified), G-O2 (database backups on with a verified restore) and G-O3 (per-switch approvals). Owner decision
  still open before the merchant switch-on: initial fee rates (Q-O2).

0. **Increment 10 Stage A: in build** (plan `plans/2026-10-30-increment-10-stage-a-plan.md`, approved 2026-10-30).
   Codex hit its usage limit (until 2026-11-04), so Claude subagents implement under the same rules (no git writes; Claude
   reviews, runs the suites and commits). Spikes S-A1 to S-A4 recorded in the plan. A1 (PR #48), A4 (PR #51) and A2 (PR #49)
   are merged by the owner and live; each deploy checked `ready` with revision match. Owner step OS-1 done 2026-11-01:
   pre-check showed PostgreSQL 18.6, `wal_level` `replica` and no `archive_*` file settings; Coolify volume backup of
   `postgres-data` succeeded 2026-11-01 03:02:17 +07 (14.91 MB, local and S3). Next: the owner runs the post-deploy archive
   settings check for A2 (`on`, `5min`, `/usr/local/bin/pawket-archive-push`), then OS-2/OS-3 enable backups
   (`ops/runbooks/database-backup-restore.md`). A3 (Tasks 9–10) is PR #50; owner step OS-4 (Grafana Cloud, runtime-only
   settings, `ops/runbooks/alerting.md`) follows its deploy. Then A5 (Task 14, wave 1 switches, draft PR) and the final
   review. OS-6: creator applications are refused until the privacy and creator terms policies are published at
   `/admin/policies` (owner decision O2a, 2026-11-01).
1. **Increment 9 Stage B (Discord): live in production with both notification switches on (PR #44, `4f1fcaa`, merged 2026-10-25), every commerce switch off. Owner setup 2026-10-25: Discord app and bot, new Pawket server, redirect URI, four build-time Coolify settings, SMTP confirmed good by the owner. Production test run 2026-10-25/26 with the owner's account: link (Discord accepted PKCE; server join; token revoke confirmed by web metrics showing no `revoke_failed`), categories start off and save, test DM delivered without any Gateway connection, recovery after re-enabling DMs, unlink: all passed. Found: with DMs off Discord answers 50278, not 50007, so settings showed no fix; fixed in PR #45 (`a39fae7`, merged and deployed as `22fa83a`; the owner's retest showed the fix line). Owner feedback: the fix line blended into the card text; commit `cf56ca5` on `claude/discord-unreachable-alert` shows it as an alert in the card and drops the duplicate banner (screenshots reviewed; merged as PR #47, `76f5751`). PR #46 (readiness catches a missing web Discord setting, from a linked session) is merged as `dbab171`. Both are live in production since 2026-10-26. Discord keeps Pawket in Authorized Apps after a successful revoke (runbook corrected). Not testable until commissions are on: a real notice DM** (plan `plans/2026-10-25-increment-9-stage-b-discord-plan.md`; B1–B8
   owner-confirmed and build approved 2026-10-25, recorded in `decisions/active-decisions.md`). Branch `claude/i9-stage-b-discord`
   (from `793b591`, pushed 2026-10-25), 8 commits: Tasks 1–6 (`bfea7f1`, `c4b4621`, `988e32f`, `fcf5e52`, `2d22c9f`, `540e92c`), each
   implemented by Codex and reviewed, verified and committed by Claude; `021c679` fixes the migrator suites' journal count that
   Task 1 broke; `8399955` closes the whole-branch review follow-ups (at most five live link attempts per user; DM queuing
   failures counted as `discord/enqueue_failed`). Whole-branch review 2026-10-25: full unit, integration and every browser suite
   green locally (CI-like containers; clamd tests ran with the owner's local `clamd.conf`). Next: CI on PR #43 (first run failed on two gitleaks false positives, allowlisted in `3f06599`; the second on the release-gate contract test that pins `.gitleaksignore`, updated in `6eb672a`), then owner
   review; merging and enabling `NOTIFICATIONS_DISCORD_MODE` are separate owner approvals. Before enabling: runbook owner
   setup and rehearsal (`ops/runbooks/notifications.md`), I9B-copy choices in `audits/open-findings.md`, and `NOTIFICATIONS_MODE`
   already enabled. A `next build` rewrote the tracked `apps/web/AGENTS.md` heading (tooling); left uncommitted for the owner. Stage A (PR #41) merged 2026-10-23 with `NOTIFICATIONS_MODE` disabled. Before
   enabling it: SMTP confirmed healthy in production and owner approval. Stage A review dispositions and follow-ups are
   below; execution rulings R1–R19 are in `.superpowers/sdd/2026-10-12-increment-9-stage-a-notifications-plan/progress.md`
   (binding ones are in `decisions/active-decisions.md`). Copy audit: `audits/open-findings.md`.
2. **Increment 8 Stage B merged** (PR #40, 2026-10-12). `TRUST_ENFORCEMENT_MODE` ships `disabled`. Rulings R1–R23 and deferred items are in the progress ledger
   `.superpowers/sdd/2026-10-10-increment-8-stage-b-trust-safety-plan/progress.md`; binding ones are in `decisions/active-decisions.md`.
   Before enabling the switch: publish the community rules and enforcement policy (draft
   `plans/2026-10-10-increment-8-community-rules-draft.md`), settle the Stage B copy decisions (`audits/open-findings.md` I8B-copy),
   and resolve R15 (worker readiness if one penalty keeps failing to expire).
3. **Owner: publish the commission and refund policy.** Draft is `plans/2026-10-07-increment-8-commission-refund-policy-draft.md`
   (Vietnamese). Needs edits, publication as an `owner_reviewed` policy version, and a separate legal review.
4. **Owner: Vietnamese copy decisions** from the I8 Stage A copy audit (see open list below) and the two I7
   Stage B copy notes.
5. Final production audit and switch-by-switch activation, once every increment is built (see
   `audits/open-findings.md`). The owner has deferred all production audits to the very end.

## Open owner steps before any commerce switch can turn on

### Increment 9 Stage A review dispositions (2026-10-23; merged as PR #41)

| Earlier review item | Disposition and reason |
| --- | --- |
| Inbox index uses creation time; inbox orders by update time | Keep the existing index and the approved `updated_at desc, id desc` query. No evidence currently justifies a new migration/index; per-recipient paging remains bounded to 30 returned rows |
| Kind/category pairing is not validated at email send time | Follow-up: a shared pairing validator must support reminders whose category comes from the clock. Current closed lists and trusted materializer mapping remain in force |
| Three missing `order_closed` variants; passive moderation tone | Owner copy choices in `audits/open-findings.md`; generic close copy still points to the correct order |
| Generic `refund_settled` copy and invented destination-entry deadline | Fixed: separate receipt, presumed receipt and waiver; removed the nonexistent entry deadline |
| Matrix does not assert subject type/id | Added explicit committed order, dispute, refund, owner-case and tip identity assertions alongside the existing matrix |
| `startWorker` disabled materializer gate not directly asserted | Existing startup test now asserts the materializer factory is never called when disabled and called once when enabled |
| Malformed refund-overdue graph also prevents owner item | Keep fail-closed event handling; a broken committed graph retries rather than publishing a partial interpretation |
| Refund validator reuses commission metric labels | Follow-up observability refinement; no effect on validation, acknowledgement or refund state |
| Refund mismatch test lacks exact error; service helper lacks direct rollback test | Fixed error coverage at the direct validator and sanitized processor boundary. Direct service-helper rollback proof remains test hardening; both helpers await outbox insertion in their existing domain transaction and port rollback is already tested |
| Racing out-of-order messages can undercount a collapsed item | Follow-up: exact counting needs durable per-message deduplication or a committed-thread count. One unread item/email and sequence replay safety remain protected; the visible message count can be approximate under this race |
| `email_queued_at` also set for attention-required digests; read-by-order clears only messages | Retain: attention-required prevents immediate repeat handoffs; P6 explicitly limits order-open clearing to that order's message item |
| Stale overdue clocks revisited; loose 100,000 result bound | Follow-up performance/validation hardening. Discovery is capped at 200 per clock, newest deadline first; ledger checks prevent repeated notices |
| Maintenance email metrics can count a rolled-back handoff; reminder metrics lack clock/stage labels | Follow-up telemetry precision. Durable handoff and reminder rows remain the delivery/clock evidence; aggregate counters do not change state |
| Lock-wait helper matches unrelated queries; scan promise not drained on helper failure | Fixed: match the action backend with `pg_blocking_pids`; drain both action and scan promises on every exit |
| Restricted user also suspended | Owner decided yes on 2026-10-23: send the appeal-window reminder; retain current P5 kind-based eligibility |

Earlier deferred digest issues (batch isolation, stale recovery emails and invisible suppressions) were fixed under R11 in Task 6.
These are local review dispositions; production audits and activation approvals remain deferred/separate.

#### Increment 9 Stage A execution rulings

R1–R19 with reasons and costs are in `.superpowers/sdd/2026-10-12-increment-9-stage-a-notifications-plan/progress.md`
(full copy also in `D:\GitHub\pawket-docs-backup-2026-10-24.zip`). Binding ones are in `decisions/active-decisions.md`.

Increment 7 files and fulfilment (recorded 2026-10-04, still open):

- S6: confirm worker, web and `clamd` healthy in Coolify and `/api/health/ready` shows the current revision.
- S7: private, versioned OCI buckets (quarantine and clean); CORS on quarantine `PUT` for the exact app origin only.
- S8: separate web and worker credentials with positive and negative permission proofs (web signs quarantine
  `PUT` and clean `GET` only; worker reads, lists and deletes quarantine, and copies, writes, reads, lists and
  deletes clean). Record outcomes only, never keys or signed URLs.
- S9: quarantine lifecycle accepted (current versions expire after 2 days, noncurrent after 1 day; no clean-bucket rule).
- S10: OCI compatibility proof (exact `Content-Length` PUT, GET overrides, pinned-version copy, delete of every version).
- S11: a single-PUT upload of a 250 MiB object to quarantine works from a normal connection; if not, multipart
  needs its own plan.
- S12: `clamd` healthy with signatures under 24 h. Optional: remove the leftover empty directory
  `/data/coolify/applications/u1uutbkhr7anco5v9mzmroh5/ops/clamav/clamd.conf/` (harmless; from the 2026-10-03 deploy incident).
- S13: separate approval for synthetic production testing (what may be created, and when).
- S14/S15/S16: separate recorded approvals for `COMMISSION_FILES_MODE=enabled`, `COMMISSION_FULFILLMENT_MODE=enabled`,
  and (optional) `COMMISSION_FILE_RETENTION_MODE=enforce` with `COMMISSION_FILE_RETENTION_ACCEPTANCE_REFERENCE`.
- Runbooks for all of this are tracked in `ops/runbooks/` (`commission-files.md`, `commission-operations.md`,
  `commission-resolution.md`, `overdue-refunds.md`).

Before real commission money (spec gate): I8 accepted (Stage B still to build); I6 open items decided (minimum
commission policy text, artist terms, paid-order retention, support/dispute owner = the owner); I9 notifications
accepted; approval for `COMMISSION_INTAKE_MODE` and `COMMISSION_PAYMENTS_MODE`. R31 rule: never run
`COMMISSION_FULFILLMENT_MODE=enabled` with `COMMISSION_RESOLUTION_MODE=disabled` once paid orders exist; switch them together.

## Testing backlog (deferred, nothing in it is accepted)

Resume only as an explicitly named complete testing phase with a fixed candidate revision, dedicated synthetic
identities, explicit authority per production mutation, accountable owners for external evidence, and separate
local and production audit records.

- Browser tests outside the Increment 6 suite still read response bodies the page already consumed (the cause of the
  I6 flake fixed in PR #42): `creator-page-management.playwright.ts` ~19 and ~49 (only in assertion messages),
  `tip-journey.playwright.ts` ~199 (navigation HTML, lower risk). Fix the same way if they ever flake.

- **I2 Gate 1:** rejection cooldown and compensating reopen (needs a dedicated synthetic production record).
- **I2 Gate 2:** distinct Discord new-account journey and remaining provider-link cases (largely superseded by
  authentik; re-scope), second-identity horizontal authorization matrix.
- **I2 Gate 3:** remaining no-real-funds creator/payment evidence (audit, outbox, telemetry, idempotency,
  locked-destination, unmatched-deposit, refund-boundary rows). The synthetic 10,000 VND refund obligation must
  never be marked sent.
- **I2 Gate 4:** dated owner acceptances: SMTP/provider, bot and password-abuse controls, operating-bank
  ownership and access, deposit/refund/reconciliation/liability/accounting/legal handling, privacy and retention
  (including holds), production business-calendar snapshot and owner, owner bootstrap and MFA-recovery rehearsal.
- **I2 Gate 5:** final acceptance-matrix alignment; creator onboarding and retention enforcement need separate decisions.
- **I3:** private OCI storage and IAM evidence, backup/derivative restore, trusted-ingress isolation, external
  alert loading, report-queue ownership and rehearsal, synthetic no-money production lifecycle; publishing
  activation and retention enforcement are separate decisions.
- **I4:** banking-app scan evidence of the VietQR for the approved destinations (exact VND, reference, CRC; no
  money sent), manual-confirmation operator rehearsal, privacy/retention/refund disclosure acceptance, abuse
  and support owner, monitoring/backup/restore owners, `manual_only` activation decision.
- **I5:** a SePay-approved OAuth app and protocol evidence. Questions to put to SePay: PKCE S256 enforced
  (positive and negative); stable tenant/account identity across reconnect; webhook `id` versus OAuth transaction
  identity and replay/reimport stability; refresh-token rotation, concurrency and reuse; per-creator revocation
  and its effect on tokens; bank BIN/virtual-account mapping, VND, timestamps and sanitized samples for the
  `PW` + 20 hex transfer reference; webhook HMAC over raw bytes, retry, filtering, rate limits and pagination.
  Scopes to request: `bank-account:read` and `transaction:read` only. Details of what the adapter needs:
  `audits/2026-09-23-increment-5-oauth-plan-contract-gates.md`.
- **Independent review:** none exists for I6 (self-review only); the I5 independent review was never finished.

## authentik and account follow-ups

- Astralyth Account (2026-11-20 ICT). Fresh Pawket and Authentik backups restored in network-isolated containers.
  Pawket `5b1780a` moved two mappings and revoked two sessions at the issuer switch. The owner signed in to
  Pawket security, and PostgreSQL confirmed a new session with the owner role on the Astralyth issuer.
  The owner also reached vFurst's platform console in an incognito window. vFurst verified healthy at `5e18380`.
  The shared Authentik branding bundle rendered eight synthetic mail variants in both runtimes. The portal uses the
  temporary text wordmark. Anonymous Pawket registration and recovery returned the new Astralyth Studios Turnstile site key.
  After Coolify removed the old route, the old HTML and both old discoveries returned 503 with DNS still in place.
  Both new discoveries returned 200 with the exact issuers. Pawket finalized receipt `astralyth-20261120-final-1`
  at 06:01 ICT. Cloudflare removed the old A record and Turnstile hostname. Both authoritative DNS servers returned
  NXDOMAIN, and two public resolvers returned no A or AAAA records. Pawket public access and webhook deploys were
  restored. Web and worker were healthy with zero environment references to the old hostname.
  [Pawket release](https://github.com/kazeous/pawket/pull/61) · [Shared branding](https://github.com/kazeous/vFurst/pull/59)
- Live email delivery, a user-completed Turnstile challenge, new passkey enrollment and logout delivery were outside
  the observed Astralyth production smoke. The release gate covered synthetic SSO and PostgreSQL integration.

### Reiyuu cutover history (2026-11-19 ICT)

- The account-domain preflight added DNS, Turnstile and an HTTPS route for `account.reiyuu.com`. After the owner
  restarted Authentik, both Pawket discovery URLs published the expected issuer and the same signing key. The default
  brand already points to the migrated logo and favicon. Both email templates require an updated stable logo URL
  because the former public `/media` path returns 404. The existing Authentik static branding mount serves the PNG at the new hostname.
- vFurst production revision `3fdacd7` keys staff accounts by the unchanged provider and subject. The owner added
  its issuer configuration and sign-in check to this window. Pawket production was ready at `7b2fe52`. Authentik has
  a fresh local PostgreSQL backup. It and the local copy of the recent Pawket Coolify PostgreSQL volume backup
  restored successfully in isolated containers.
  The embedded outpost and three persisted email templates now use the new domain. Eight synthetic mail renders
  passed in both Authentik containers. The owner accepted that the sole old-domain-only passkey account is a
  disposable vFurst test identity. The first window was reversed before route retirement while staff MFA was pending.
  On the retry the owner completed vFurst TOTP and opened the platform console. Pawket moved two mappings and
  issued a new owner session that opened security settings. Authentik returned 503 on the old HTML and both old
  discovery routes while DNS still resolved. Both new discovery documents returned 200 with exact issuers.
  Pawket finalized the change at 02:05 ICT. Public sign-in pages returned 200, the temporary rules were switched off,
  and webhook deploys were restored. Pawket is at `fb94991` and vFurst at `3fdacd7`.
  The shared branding source is retained in [vFurst PR #57](https://github.com/kazeous/vFurst/pull/57).
  The old hostname returned NXDOMAIN. A follow-up worker recreation cleared a stale portal URL from the old container,
  and the worker remained healthy on the same revision.
  [Account-domain implementation and verification](../plans/2026-11-18-account-domain-cutover-plan.md)
- The owner approved Next.js `16.4.5`. The Pawket build, seven synthetic SSO browser cases and 45 targeted PostgreSQL
  cases passed locally on the candidate. GitHub release verification is tracked in [PR #57](https://github.com/kazeous/pawket/pull/57).
  [Next.js 16.4.5 release](https://github.com/vercel/next.js/releases/tag/v16.4.5)
### Open account follow-ups

- Real email through nodemailer 10 has not been observed since cutover; the next creator-decision or
  creator-status mail will prove it.
- Not exercised yet: admin-assisted account recovery; first brand-new buyer sign-up through the Pawket flow.
- Owner host cleanup (status unknown): `docker rm -f pawket-restore-check && docker volume rm pawket-restore-check`.
- Cutover backup archive is kept until 2026-10-31T12:06Z, then it can go. The rollback window ended 2026-10-07; roll forward only.
- Four pre-cutover non-owner test accounts cannot sign in (owner: test accounts).
- Local `pawket-r4` compose stack holds an old peer secret (already rotated); tear it down next time Docker Desktop runs.
- Operational facts: users must be authentik **Internal** with no admin rights (decision D5); passkey-created portal sessions fail
  an owner login until an interactive retry with `prompt=login` (owner-login retry button, PR #29); the sensitive-action window is 60 minutes.

## Increment 8 Stage A: deferred engineering minors

Found in review and consciously deferred. Fix in a later hardening pass unless noted. Source of truth after this
cleanup is the code; these are things reviewers noticed that the code does not say.

- **Before live SePay wiring (I5 provider evidence):** a provider late-payment event after a creator-confirmed manual
  claim creates a second obligation (and the reverse order); a provider event earlier than the claim `filedAt` throws
  and drops the payment; disabled mode returns `not_applicable` silently where a retryable result is needed; a replayed
  provider event with a different amount is not cross-checked.
- **Before the Stage B account-suspension writer:** the standing port locks the user row for share without `skipLocked`;
  the writer must never take the commission fence after the user row (lock-order hazard).
- Worker: one failing row aborts the whole resolution scan across categories (same as `completeDue`); overdue count has an
  N+1 pauses query; refund-port `after` cursor validation untested.
- Case/owner API: `getCase` returns free-text event reasons (keep owner reasons free of private party content);
  `lockCase` surfaces a raw 23514 for an `at` earlier than the last event; refund-case actions use a per-action idempotency
  scope; detail GET takes two creator locks and exposes owner session ids; `preview_not_allowed` maps to 503.
- UI: version-conflict explanation lost on remount of the refund panel; duplicate not-accepting alert; late-claim button
  ignores the 30-day window; raw ISO timestamps on owner screens; paused correction window shown as expired; review panel
  keys file handling on title copy; `disputeTriggerEndsAt` is exclusive for final delivery and inclusive for a declined
  proposal (normalize); evidence upload gated on fulfilment mode only.
- Schema/tests: several refusal tests lack message assertions; no index for refund `purgeDestinations` and aging scans.
- Local environment: the increment-three acceptance suite crashed the worker at start on the local stack (postgres.js
  `socket.write` on null) on 2026-10-08; CI passed. Watch for it.
- Flaky browser test (1 in 5 runs, cause unknown): `commission-reference-files.playwright.ts` "removing a scanning file stops polling".

## Increment 8 Stage B: deferred items

Found in per-task and final reviews and consciously deferred (full list with costs in the progress ledger until the PR merges).

- **Before enabling `TRUST_ENFORCEMENT_MODE`:** R11 link-request timing; R15 worker readiness if a penalty keeps failing to
  expire; copy decisions I8B-copy; publish community rules and enforcement policy; with the switch disabled a creator under an
  active capability penalty cannot be reinstated or lifted until expiry (R21 consequence).
- **Spec deviations to accept or fix:** penalty expiry writes no admin audit row (§15, actorless); a suspended buyer's pending
  proposals are not lapsed (§12); `lift` can undo a removal outside the appeal path (owner decision); reversing an already
  expired penalty keeps state `expired`.
- **Engineering:** hidden files still expose sha256/size/type to parties; message hides do not cascade to attachments (R6);
  creator fence key string copied in three places; trust reads other domains' tables directly (accepted, I3 pattern);
  N+1 reads on party warnings and public package own-package checks; restored hides count as an action; penalty events not
  version-bound by trigger; owner policy errors reuse case copy; disabled outline buttons fail contrast while loading (a11y).

## Pre-deployment audit fixes (2026-11-15)

A local read-only audit (75 findings; report kept local, not committed) was re-checked independently. The owner chose "TRUST-1
first" on 2026-11-15. Branch `claude/audit-fixes-trust-onboarding` (from `3b49ab7`; fixes `2df6332`, `6ce01ad`), merged as
PR #56 on 2026-11-15:

- TRUST-1: policy publishing is exempt from the disabled-enforcement step-up filter (`apps/web/src/platform/trust-command-gate.ts`),
  so the owner can publish policies while `TRUST_ENFORCEMENT_MODE` is off. Unblocks OS-6 and every creator application.
- ONB-1: issuing or reporting a challenge no longer moves a verified receiving account off `verified` (it violated the proof
  CHECK on every request-changes cycle); the next match refreshes `proof_verified_at`.
- ONB-3: one bank transaction is one liability. Its fingerprint ignores case and spaces; a re-entry with identical facts returns
  the existing record (`existing: true`, audited `already_reconciled`); different facts get 409 `BANK_TRANSACTION_CONFLICT`.
- Verified locally: typecheck, `eslint .`, unit suite (2140), payments, admin and creator-application integration suites (157)
  on a throwaway Postgres 18, and two rounds of an independent read-only checker.
- Next: ONB-2 plan `plans/2026-11-15-audit-onb-2-unmatched-deposit-resolution-plan.md` awaits owner approval (U1–U6).
- Follow-ups: the owner workbench "Xác minh" value (queue and detail) shows the account's proof state, not the current revision's
  challenge, so it reads "verified" during a re-proof (approval is still refused correctly); optional partial unique index on
  unresolved unmatched fingerprints (the per-fingerprint advisory lock already serialises reconcile).

## Repository and tooling notes

- GitHub Actions: on 2026-11-25 the private repository's free minutes ran out. Jobs may not start (a failed check with no
  steps and a billing annotation), so run the full local verification before merging until minutes reset or billing is
  added.
- `ops/clamav/clamd.conf` must have LF endings on Windows (`sed -i 's/\r$//' ops/clamav/clamd.conf`) or clamd crash-loops; a
  `.gitattributes` fix was suggested and not done. Never commit that line-ending change.
- Accepted advisory exception: braces GHSA-vfj7-8cjw-p6xm (high), no patched release as of 2026-10-06; reached only through
  eslint-config-next and the shadcn CLI. Re-check with `pnpm audit`.
- Lint passes with 4 pre-existing warnings (10 before R2 replaced the old creator page markup). `corepack pnpm -r --if-present typecheck` works where bare `pnpm` is not on PATH.
- Browser suites stall inside Codex's sandbox; run them outside it (see `.github/workflows/verify.yml` for the environment).
- `.superpowers/sdd/` (about 13 MB of subagent working files) is local and outside `docs/`; delete when no longer needed.
- Some tracked tests write screenshots to `docs/audits/`; keep that directory.
- Browser suites locally (as CI does, 2026-11-19): disposable PostgreSQL on 127.0.0.1:15437 (role `pawket`, password
  `pawket_task17_only`, database `pawket_task17`), Valkey on 6379, S3Mock on 9090 with the two media and two commission buckets,
  ClamAV on 3310 from an LF copy of `clamd.conf`; `TEST_VALKEY_URL=redis://127.0.0.1:6379`; for Increment 4, SSO and 5
  `PAWKET_BROWSER_DATABASE_URL=…/pawket_increment4_tips_browser`, for Increment 6 `…/pawket_increment6_commissions_browser` plus
  `TRUST_ENFORCEMENT_MODE=enabled NOTIFICATIONS_MODE=enabled`. Stopping a runner script leaves Playwright's servers running;
  free their ports before a rerun. Run the base `playwright.config.ts` suite first (its global setup creates
  `pawket_task17_browser`, which the enabled suite's web server needs before it starts) and build the worker too
  (`corepack pnpm --filter @pawket/worker build`; the enabled suite starts it as a second server).
- Integration tests locally: run `corepack pnpm --filter @pawket/database db:migrate` against the database first (CI does;
  some migrations grant on the `drizzle` schema it creates), and give the database a name containing `test` or `ci`, or the
  commission, notification and trust schema suites refuse to run.
- The page uses `overflow-x: clip`, so a `scrollWidth` check misses content cut off at the right edge. Browser layout checks
  should also compare element edges with the viewport (the R2 `public-art-pages` tests do).
- pnpm 11 `add --save-exact` still writes a caret range: pin by hand and check with `pnpm install --frozen-lockfile`. `pnpm add`
  also adds unrelated `deprecated:` notes to the lockfile; keep them out of focused commits. One of them says `@smithy/core@3.33.3`
  (AWS SDK) has a custom-logger redaction bug; no Pawket S3 client passes a custom logger, but upgrade the AWS SDK separately.
