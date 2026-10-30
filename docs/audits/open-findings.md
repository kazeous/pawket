# Pawket — audit status and open findings

Consolidated 2026-10-09 from about 80 audit reports and about 480 verification logs, screenshots and scripts (all
deleted; the pre-cleanup state is in `D:\GitHub\pawket-docs-backup-2026-10-09.zip`, outside the repo). Everything
below is a record of what was last observed, **not a fresh check**. Local and production results are kept apart, as
AGENTS.md requires. All production audits are deferred to the very end of the build (owner decision 2026-10-07).

## Production audit coverage

| Area | Last audited | Result | Revision |
| --- | --- | --- | --- |
| I1 platform foundation | 2026-08-24 | Pass | pre-I2 |
| I2 identity and approval | 2026-08-26 acceptance run; 2026-09-12 partial | Some rows accepted, rest open (testing backlog in `progress/current-status.md`) | `bbbae7b` |
| I3 catalog and public media (disabled) | 2026-09-03 | Pass for disabled mode; alert-loading and object-storage acceptance open | `bbbae7b` |
| I4 tips (disabled) | 2026-09-13 | Recovered and read-only audit passed after the three tip amount settings were saved in Coolify | `a250dba` |
| Owner tip policy | 2026-09-23 | Core read-only checks passed; authenticated owner read separate | `8e4d5c6` |
| I5 SePay | never | Provider closed; no live evidence | n/a |
| I6 commissions (off) | 2026-09-30 | PASS with three process findings (F1–F3 below) | `9daf3b6` |
| authentik cutover | 2026-09-30 | PASS: drain, backup, isolated restore, deploy, owner pin, marker, owner link, back-channel logout, silent renewal | `654687c` |
| Passkey second factor and 60-minute window | 2026-10-04 | Pass (owner-reported sign-ins); no pre-migration-0039 backup by owner waiver | `5eabba2` |
| I7 Stage A and Stage B (off) | never | Not audited. Deploy incident 2026-10-03 (see below) | `7d25b82`, `968cf95` |
| I8 Stage A (off) | never | Not audited; owner reported a successful deploy of `ed8ae14` | `ed8ae14` |

Method for the final audit: read-only; container status and mode flags inside the running containers; `/api/health/ready`
revision match; aggregate row counts inside `BEGIN READ ONLY … ROLLBACK`; signed-out access to every private page and API
must be refused; no account creation on production by an agent. The host-side script from the I6 audit is kept at
`scripts/increment6-production-check.sh` (edit the Coolify application id first). A successful build is not proof of
correctness: verify critical flows independently.

## Open findings

### Increment 9 Stage A CI follow-up — GitHub Actions, 2026-10-23

Environment: GitHub Actions Ubuntu, PR #41, candidate `44d70b6`; evidence:
[Verify run 39912965940](https://github.com/kazeous/pawket/actions/runs/39912965940).
Integration and ARM64 image jobs passed; static checks and the commission browser suite failed, causing the release gate to fail.

- Security audit blocker: Next.js 16.3.8 has two critical and one high advisory, all patched in 16.4.1
  ([image optimization](https://github.com/advisories/GHSA-2464-fhr4-w9xw),
  [cache functions](https://github.com/advisories/GHSA-673q-mjm6-r5xr),
  [Server Actions](https://github.com/advisories/GHSA-p3m5-59mp-jv5r)). Upgraded Next.js and matching ESLint configuration
  to 16.4.1 locally; production audit now reports no known vulnerabilities and license validation passes.
- P3 browser-test race: the guest report journey read Chromium response JSON after click auto-waiting; the document had
  discarded the response body. Capture and validate it when the response arrives, retaining status, schema, visible confirmation
  and database assertions. The initial CI run passed 41/42 commission browser tests.
- Local follow-up at `3a14987` (`0f964b0` dependency repair, `3a14987` report-test repair): all 2,000 unit tests, workspace
  typecheck, full workspace/ops build and lint (0 errors, 10 baseline warnings) passed. Commission browser 42/42 and
  UI regression 22/22 passed with no baseline changes; release defaults and Docker context also passed.
  [Exact-head remote rerun 39926359751](https://github.com/kazeous/pawket/actions/runs/39926359751) passed all five checks
  at `3a14987f96aa006562b0fe3d9cbc9e309863f7ce` on 2026-10-23 15:54:50 +07, including the full browser job and release gate.
  Both CI findings are resolved on this candidate; PR #41 remains OPEN/CLEAN and unmerged.

This records CI/local evidence only. It does not assess production exploitability or enable a production switch.

### Increment 9 Stage A copy audit — local only, reviewed 2026-10-23 08:56 +07; final verification 10:24 +07

Environment: local Windows checkout, branch `claude/i9-stage-a-notifications`, final revision `44d70b6`.
The full gates verified the final fix wave at `8177eaf`; the only later change removes a trailing blank line in a test.
Evidence: source review of every catalog kind and variant in `packages/notifications/src/copy.ts`, all category email subjects and
notification email framing in `apps/worker/src/security-email.ts`, and the bell, inbox, preferences and settings labels. Compared with
the I7/I8 order, resolution and refund UI labels. This is a local copy review, not a production audit or owner copy sign-off.

- Privacy: notice fields and email framing contain only fixed copy and the allowed subject link; no message text, filenames,
  brief/quote content, amounts, banking data, party names, reporter identity, owner reasons or evidence. Reporter notices disclose only
  receipt/handling. Moderation copy describes the action without publishing an accusation or private reason.
- P2 correctness findings, fixed in the final fix wave: `refund_account_needed` no longer invents a destination-entry deadline.
  `refund_settled` now distinguishes buyer-confirmed receipt, presumed receipt after the response window, and waiver of the
  obligation; its generic fallback describes a processing outcome rather than completed payment. Two new copy regressions failed
  before the fix, then the focused copy/rendered-email/startup checks passed 32/32. Full post-fix verification passed:
  2,000 unit tests, 1,834 integration tests, and 77 browser tests (42 Increment 6, 22 UI regression, 13 Increment 3).
  Workspace typecheck/build, alert rules and fixtures, Compose and Docker context passed; lint has the 10-warning baseline.
  No UI baselines changed. Whole-branch review and these findings were reviewed by Codex as controller/implementer;
  this is self-review, not an independent review.
- Owner copy choice (P3): `order_closed` variants `security_invalidated`, `eligibility_invalidated`, and
  `buyer_cancelled_after_suspension` currently use the generic close text. The link explains the actual reason; decide whether each
  needs its own notice wording.
- Owner copy choice (P3): review the new `refund_settled` wording alongside the I8 refund vocabulary. It now uses
  `Hết hạn xác nhận hoàn tiền` and an explicit waiver of the obligation; neither presumed receipt nor waiver claims verified bank receipt.
- Owner copy choice (P3): retain pending sign-off the passive `đã bị tạm khóa / đã bị đóng` tone (also present in the existing
  enforcement email). Align `creator / nghệ sĩ`, `người mua / người đặt`, `đề xuất / đề nghị`, and `quyết định / kết luận` with
  the existing I7/I8 vocabulary decision; avoid an isolated terminology rewrite in this increment.
- Settings and inbox: Vietnamese labels distinguish action-required notices, informational email opt-outs, always-on tips/account
  email, and always-on in-app delivery. The bell label includes the unread count; the cap is displayed as `99+`.

Production evidence remains deferred to the final audit. No production notification switch was enabled or tested here.

| ID | Severity | Finding | Next step |
| --- | --- | --- | --- |
| I6-F1 | P2, accepted | Coolify deploys on push without waiting for `main` CI. Nothing untested has shipped (both merges matched tested PR heads), but nothing prevents it | Accepted as risk by the owner on 2026-10-30 (I10 decision H7); PR checks before merge stay the control |
| I10-D1 | P3 | Local source review at `c85fdb3`, 2026-10-30: creator onboarding has no mode switch. The receiving-account proof deposit starts only when the owner issues the challenge from the admin route (step-up), so it is owner-gated, not switch-gated. Not checked in production | Wave 1 audit confirms whether any challenge exists; deposit and refund acceptances stay wave 1 gates (I10 spec §6.3) |
| I10-D2 | P2 | Local source review at `c85fdb3`, 2026-10-30: the creator application asks applicants to accept "Chính sách quyền riêng tư v1" and the creator terms, but no page publishes either text | Wave 1 gate; publication mechanism is I10 spec open item O2 |
| I6-F2 | P2 | New web could start before the new worker was ready | Fixed in PR #26 (web `depends_on` worker `service_healthy`) and merged; confirm on the next deploy with the post-deploy container check |
| I6-F3 | P3 | Commission sign-in redirects drop `returnTo` | Not confirmed fixed; check in the final audit |
| I3-alerts | open | The production Compose has no Prometheus/Alertmanager, so loaded alert rules cannot be proven (CI validates 38 rules and fixtures) | Part of I10 hardening: decide where alerts load and evidence it |
| I2-recovery | open | No pre-migration backup before migration 0039 (owner waiver) | Info only; take a verified backup before the next risky migration |
| I7-prereq | open | Production prerequisites for private files not evidenced (OCI buckets, credential split, lifecycle, compatibility, scanner, synthetic flow) | Owner steps S6–S16 in `progress/current-status.md`; runbook `ops/runbooks/commission-files.md`; record results here with revision, time and severity |
| I5-contract | open | SePay OAuth/webhook contract unproven. The adapter stays `contract_unverified`; `packages/payments/src/sepay-provider.ts` points at `2026-09-23-increment-5-oauth-plan-contract-gates.md` | See the SePay question list in `progress/current-status.md` |
| I4-scan | open | No banking-app scan evidence for the local VietQR encoder (reviewed against the NAPAS public spec v1.0 2021-09; not certified) | Scan with real banking apps for the approved banks; reference material kept in `reference/napas-vietqr/` |
| I8-copy | open, owner | Vietnamese copy decisions on I8 Stage A (579 new or changed strings, 27 files, local source review only, no owner sign-off): (1) presumed-receipt wording: party screens say "Hết hạn xác nhận hoàn tiền", owner screens say "Được xem là đã nhận" — decide whether both explain presumed receipt without implying bank verification; (2) owner screens keep "owner", "nghĩa vụ", "tuổi vụ việc", "đóng băng" — choose "chủ dự án", "khoản cần hoàn", "số ngày chờ"?; (3) inherited vocabulary "giao bài", "Bản giao cuối", "duyệt bài", "chỉ còn để xem", "Người mua" vs "Người đặt"; (4) "Khoản hoàn tiền đã được miễn" can read as the buyer forgiving it — consider "Pawket đã miễn nghĩa vụ hoàn tiền"; (5) evidence inputs say "Ảnh biên lai" but accept PDF, and "25 MB" is really 25 MiB | Owner chooses; broad terminology changes also need controller review of UI baselines. The closed-order alert wording was already fixed (R32) |
| I7-copy | open, owner | Provisional copy approval ("for now") for Stage B screens; recheck on real screens before `COMMISSION_FULFILLMENT_MODE` is enabled. Two notes: the approved-draft outcome label "Duyệt và tiếp tục" reads oddly as a past state; buyer change-request events show the generic "Điều kiện đơn thay đổi" because `draft_changes_requested` and `final_changes_requested` have no label | Owner judges on screenshots; wording changes go back to the owner first |
| I7-vocab | open, owner | A Stage B copy audit proposed natural creative-industry wording: "bàn giao sản phẩm" for "giao bài", "Bản hoàn thiện" for "Bản giao cuối", "chỉ xem lại" for "chỉ còn để xem", "lần sửa" for "lượt chỉnh sửa", "Duyệt/Nghiệm thu" for a bare "Chấp nhận", "Giao trễ" or "Quá hạn" for "Giao trễ hạn", "Tạm giữ" avoided for holds | Folds into the same owner vocabulary decision as I8-copy (3) |
| I8B-copy | open, owner | I8 Stage B copy audit (about 230 strings, local source review): blocking and recommended items applied; owner choices left: (O1) hidden-content notice states "vi phạm" as fact — softer "Pawket đã ẩn … theo quy định cộng đồng"?; (O2) removal naming "Gỡ bỏ" vs target-specific "Đóng tài khoản"/"Gỡ quyền nghệ sĩ"; (O3) "Quyền nghệ sĩ" (Stage B) vs "Quyền creator" (Stage A), and "tạm khóa" vs "tạm ngưng"; (O4) "Xuất bản" vs "công bố"; (O5) "Brief" vs "Yêu cầu sáng tác"; (O6) guest check copy reuses "bằng chứng"; (O7) appeal note/email could say "kể từ khi biện pháp bắt đầu". Also R18: the report confirmation now says Pawket does not share the reporter's information (instead of "người bị báo cáo không biết bạn là ai") | Owner chooses before `TRUST_ENFORCEMENT_MODE` is enabled |
| I9B-copy | open, owner | I9 Stage B (Discord) copy audit, local source review 2026-10-25 on `claude/i9-stage-b-discord` (DM copy in `packages/notifications/src/discord/copy.ts`, settings panel and statuses in `apps/web/src/ui/notifications/`). Privacy: DMs carry only the category label, one fixed line and the inbox link; no ids, names, mentions or provider errors appear in DMs or settings. Applied in review: the switch label "Discord về …" reads as "Discord about …" and was changed to "Tin nhắn Discord về …". PR #45 (after the production test run) rewrote the DMs-blocked fix line to also cover a user who left the server: "Bot Pawket chưa nhắn được cho bạn. Hãy cho phép tin nhắn trực tiếp từ thành viên máy chủ Pawket rồi bấm “Gửi tin thử”; nếu bạn đã rời máy chủ, hãy bấm “Liên kết Discord” để tham gia lại." Owner choices left: (D1) DM category label "Đơn đặt vẽ" vs the settings card "Đơn commission" (the same split already exists between Stage A emails and settings); (D2) DM label "Bản nháp" vs settings "Bản nháp và phản hồi"; (D3) the `in_use` status tells the user the Discord account is linked to another Pawket account (accepted by B6) | Owner chooses before `NOTIFICATIONS_DISCORD_MODE` is enabled |
| I8B-risk | open, before enabling | R11: the "send a new link" form answers identically but its latency may reveal that an address belongs to a locked account. R15: one penalty that keeps failing to expire makes worker readiness go `not_ready` after 180 s (web start depends on it); R21 removed the known trigger | Accept or mitigate before enabling the switch |

## Closed since the last notes (for the record)

- Passkey F1 (session-expired message during step-up) was the intended 30-minute owner idle timeout, not a defect.
- Owner login failing after a passkey sign-in on the authentik portal: fixed by the interactive retry (PR #29).
- I7 Stage A deploy incident (2026-10-03): a bind-mounted `clamd.conf` created a directory on the host and clamd crashed;
  hotfix PR #28 baked the config into the image. Lesson saved in memory ("Coolify: no repo bind mounts").
- Six stale UI-regression baselines from the reyuuGAMES copy change were refreshed in the I8 Stage A work (22 of 22 pass).
- Dev-dependency advisories: 13 of 14 cleared (PR #38); the braces exception remains (see `progress/current-status.md`).
- I8 Stage A final review: the four Important findings and both must-fix minors were fixed before merge.

## Files kept in this folder

- `open-findings.md`: this file.
- `2026-09-23-increment-5-oauth-plan-contract-gates.md`: referenced by a code comment in `packages/payments/src/sepay-provider.ts`.
- `scripts/increment6-production-check.sh`: read-only host check, reusable for the final audit.
- `reference/napas-vietqr/`: NAPAS public VietQR specification, extracts and the CASSO bank list used by the local encoder.
- Tracked Playwright tests write screenshots here (`increment5-creator-*.png`, `increment6-*.png`), so the folder must stay.
