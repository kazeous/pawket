# Pawket project documents

Working documents tracked with `AGENTS.md` in this private repository by owner decision on 2026-10-29.
This supersedes historical instructions in retained plans that these documents must stay local and never be committed.
Generated browser audit screenshots and local agent workspaces remain ignored; never force-add ignored files.
Cleaned up on
2026-10-09: about 830 files (86 MB) were consolidated into one up-to-date file per section. The complete pre-cleanup
state is in `D:\GitHub\pawket-docs-backup-2026-10-09.zip` (outside the repo; delete it once you are sure nothing is missing).

## Start here

| Section | File | What it holds |
| --- | --- | --- |
| Progress | [progress/current-status.md](progress/current-status.md) | Where `main` and production are, increment table, next actions, open owner steps, testing backlog, follow-ups, deferred engineering minors |
| Plans | [plans/current-plan.md](plans/current-plan.md) | Product boundary, remaining work (I8 Stage B, I9, I10, later), process rules |
| Audits | [audits/open-findings.md](audits/open-findings.md) | Production audit coverage, open findings, open copy decisions |
| Decisions | [decisions/active-decisions.md](decisions/active-decisions.md) | Product and architecture decisions still in force |

## Other files kept

- `plans/2026-08-23-pawket-mvp-foundation-design.md`: umbrella design; source for Increments 9 and 10.
- `plans/2026-10-07-increment-8-disputes-refunds-moderation-discovery-design.md`: approved Increment 8 spec (built and merged; kept for the final audit).
- `plans/2026-10-10-increment-8-stage-b-trust-safety-plan.md`: Increment 8 Stage B implementation plan (built and merged as PR #40; kept for the final audit).
- `plans/2026-10-07-increment-8-commission-refund-policy-draft.md`: Vietnamese policy draft awaiting owner edits and publication.
- `plans/2026-10-12-increment-9-notifications-design.md`: approved Increment 9 spec (decisions N1–N9).
- `plans/2026-10-12-increment-9-stage-a-notifications-plan.md`: I9 Stage A implementation plan (9 tasks, decisions P1–P9), owner-approved 2026-10-12.
- `plans/2026-10-25-increment-9-stage-b-discord-plan.md`: I9 Stage B (Discord DMs) implementation plan (6 tasks, decisions B1–B8 confirmed 2026-10-25), build approved 2026-10-25.
- `plans/2026-10-30-increment-10-hardening-go-live-design.md`: approved Increment 10 spec (decisions H1–H11, O1–O3), owner-approved 2026-10-30.
- `plans/2026-10-30-increment-10-stage-a-plan.md`: Increment 10 Stage A plan (14 tasks, release units A1–A5), awaiting owner review.
- `plans/2026-11-14-increment-11-artist-platform-redesign-design.md`: approved Increment 11 spec (decisions D1–D8), owner-approved 2026-11-14.
- `plans/2026-11-14-increment-11-r1-retheme-plan.md`: Increment 11 R1 (re-theme) implementation plan, 5 tasks, owner-approved 2026-11-14; built and merged as PR #59 (`ac0a2b9`) 2026-11-19.
- `plans/2026-11-19-increment-11-r2-public-pages-plan.md`: Increment 11 R2 (art-first public pages) implementation plan, 7 tasks, approved 2026-11-19; merged as PR #60 (`8d0fc02`).
- `plans/2026-11-20-increment-11-r3-packages-plan.md`: Increment 11 R3 (package card, package page, `/packages`, home commission section) implementation plan, 6 tasks, approved 2026-11-20; merged as PR #63 (`e08ae95`). Increment 11 is done (closed 2026-11-25).
- `plans/2026-11-15-audit-onb-2-unmatched-deposit-resolution-plan.md`: audit ONB-2 plan (unmatched deposit resolution, U1–U6), awaiting owner approval.
- [Reiyuu Account cutover runbook](../ops/runbooks/reiyuu-account-cutover.md) links to the historical migrations. Current AstralythID operations are in `D:/docs/runbooks/astralythid-production-cutover.md`.
- [Account-domain cutover plan](plans/2026-11-18-account-domain-cutover-plan.md) covers the move to `account.reiyuu.com`, the PostgreSQL issuer transition and production verification.
- `audits/2026-09-23-increment-5-oauth-plan-contract-gates.md`: referenced from code (`packages/payments/src/sepay-provider.ts`).
- `audits/scripts/increment6-production-check.sh`: read-only production host check for the final audit.
- `audits/reference/napas-vietqr/`: NAPAS VietQR specification and bank list behind the local encoder.
- `test.clip`: owner-supplied Clip Studio Paint sample (CSFCHUNK signature verified).

## Rules

- English for specs, plans, audits and decisions; Vietnamese only for UI/UX copy.
- Keep it small: update the four files above instead of adding per-task notes, logs or handoffs. Delete other finished material, but keep approved specs and implementation plans (owner decision 2026-10-12).
- `audits/` must stay: tracked Playwright tests write screenshots there.
- Do not store credentials, secrets, private payment information or production data here.
