# Go-live: the full switch-on

This runbook covers the single deploy that turns on every product switch, web and worker alike (owner decision 2026-11-21, `docs/decisions/active-decisions.md`, "Full switch-on before the rest of Increment 10"). It replaces the two waves of the Increment 10 spec (H1).

| Switch | Value at go-live |
| --- | --- |
| `CREATOR_PUBLISHING_MODE` | `general_audience` |
| `TIP_PAYMENTS_MODE` | `sepay_optional` |
| `COMMISSION_INTAKE_MODE` | `enabled` |
| `COMMISSION_PAYMENTS_MODE` | `sepay_optional` |
| `COMMISSION_FILES_MODE` | `enabled` |
| `COMMISSION_FULFILLMENT_MODE` | `enabled` |
| `COMMISSION_RESOLUTION_MODE` | `enabled` |
| `TRUST_ENFORCEMENT_MODE` | `enabled` |
| `SEPAY_INGRESS_MODE` | `enabled` (with `SEPAY_ENVIRONMENT=live`) |

Unchanged: `CREATOR_IDENTITY_MODE` stays `disabled` (see below); `NOTIFICATIONS_MODE` and `NOTIFICATIONS_DISCORD_MODE` stay `enabled`; `RETENTION_MODE`, `PUBLIC_MEDIA_RETENTION_MODE` and `COMMISSION_FILE_RETENTION_MODE` stay `report_only` until database backups are on and audit finding NOTIF-7 is fixed. `PAWKET_BACKUP_MODE` and `OIDC_OWNER_RECOVERY_MODE` are operations settings, not part of this switch-on.

The pins are `packages/config/tests/increment-ten-full-switch-on.test.ts` (all nine values in both services), the per-increment compose tests named under Rollback, and `packages/config/tests/config-check.test.ts` (the services accept the combined values).

Payments stay on the interim direct model: buyers pay the creator's own account and the creator confirms. `sepay_optional` changes nothing while the SePay adapter reports `contract_pending`: no creator can connect, so payments are confirmed manually. Increment 15 (Pawket as merchant) has its own gates and switches.

All first checks are read-only. Never put secrets, setting values, account ids, bank details or personal data into this file, a PR, an audit record or an incident. Use placeholders such as `<revision>` and `<time>`.

## Creator identity

By owner decision 2026-11-24 the full switch-on keeps `CREATOR_IDENTITY_MODE=disabled`. Production shows no verification
step and collects no creator identity data until the owner has done the legal review and signed the provider contract
(Jira PAW-150). The configuration no longer requires identity for publishing, tips or commission intake. It still refuses
the fake provider in staging and production. Leave `CREATOR_IDENTITY_PROVIDER` and `CREATOR_IDENTITY_WEBHOOK_SECRET` empty.

### Later: switching identity on

Switching identity on needs three things:
- owner step OS-ID-1;
- the real provider adapter;
- its own recorded approval.

Before the switch, check that the deployed web and worker have:
- the real `CREATOR_IDENTITY_PROVIDER`;
- `CREATOR_IDENTITY_WEBHOOK_SECRET`;
- the validated PII keyring and lookup HMAC key.

When identity mode is enabled, creators approved before Increment 14 who have no passed verification lose public
visibility for their page, artworks, packages and tip offering. They cannot receive new commission orders until they pass.
With migration 0066 applied, run this aggregate check in a read-only transaction before switching on.

```sql
BEGIN READ ONLY;
SELECT count(*) AS active_creators_without_identity_pass
FROM identity_creator_capabilities AS c
WHERE c.state = 'active'
  AND NOT EXISTS (
    SELECT 1
    FROM creator_identity_verifications AS v
    WHERE v.user_id = c.user_id AND v.state = 'passed'
  );
ROLLBACK;
```

Record only the count in the release evidence. Tell affected creators before switching on what will be hidden and when
they can verify through `/creator/apply`.

## Order of work

1. The gates the owner kept are done: Increment 11 R3 (PR #63) and the audit CAT-1 fix (PR #65). Increment 14 no longer gates the switch-on (owner decision 2026-11-24).
2. The switch PR is built and verified locally: lint, typecheck, unit, integration, build, the browser suites and gitleaks. GitHub Actions may not start while the account's minutes are used up, so the local counts go in the PR. It stays a draft until steps 3 and 4 are done.
3. Owner, in Coolify: every setting the modes need is present ("Required Coolify settings per mode"), then the settings dry run prints `ok` in the running web and worker containers with all nine values injected, and `/api/health/ready` reports `publicMediaStorage` and `publicMediaWorkerScan` `up`.
4. Owner: one approval per switch in the format below, naming the switch PR's candidate revision. Each line of the gate checklist is ticked with its evidence or listed in those entries as an exception the owner accepts.
5. Merge the switch PR by hand, then run the post-deploy checks.
6. Owner publishes the policies on `/admin/policies`: the privacy notice and the creator terms, the community rules, the enforcement and appeals policy, and the commission and refund policy. Until the privacy notice and the creator terms are published, creator applications get 409 `policies_unpublished`, so no creator can be approved and no page, tip or commission can happen.
7. The smoke script (part 1, then part 2). Then the controller reruns the read-only post-deploy checks and records them.

Accepted exceptions (owner decision 2026-11-21): database backups stay off (`PAWKET_BACKUP_MODE` unset; the Coolify volume backup of 2026-11-01 is the only copy), and the read-only production audit (OS-10) runs at the very end with the other production audits instead of before the switch. Policies are published after the switch deploy. The rest of Increment 10 (backups, alerts and owner steps, the storage rehearsal, the audit) follows the switch-on. Recommended, not a gate: take a fresh Coolify volume backup of `postgres-data` right before the merge.

Never merge the switch PR with `gh pr merge --auto` (main is unprotected and it merges before CI). Run gitleaks before any push.

## Approval record format

AGENTS.md: a commerce switch is never enabled without the owner's recorded approval. Record one entry per switch in `docs/decisions/active-decisions.md`, before the switch PR merges:

```text
Switch: <one of the nine switches in the table above | CREATOR_IDENTITY_MODE later>
Value approved: <general_audience | sepay_optional | enabled>
Date: <YYYY-MM-DD>
Candidate revision: <40-character commit>
Owner's words: "<the owner's own sentence, copied from the chat, not paraphrased>"
Gate checklist: all lines below ticked, or each exception listed with the owner's acceptance
```

Rules:

- The words must be the owner's, in the chat, naming the switch. An agent never writes approval on the owner's behalf and never infers it from a general "go ahead". The 2026-11-21 decision is the scope decision, not these approvals.
- Record a separate approval for each switch, including creator identity later.
- The R21 decision (OS-7) and the Stage B deviation decisions are separate entries with their own date and words.
- The approval covers the candidate revision recorded. A new revision with product changes needs its entry refreshed.

## Gate checklist

One line per wave 1 and wave 2 row of the spec triage table (`docs/plans/2026-10-30-increment-10-hardening-go-live-design.md` section 9), in table order, plus the lines the full switch-on adds. Tick a line only when the evidence exists where the line says, or list it as an exception in the approval entries with the owner's acceptance. "Local" evidence and "production" evidence are recorded separately and never mixed (`docs/audits/open-findings.md`).

Preconditions:

- [ ] Switch values are unchanged until the switch PR merges: on `main`, `compose.prod.yaml` reads `disabled` for all nine switches in both services.
- [ ] Policies: published after the switch deploy (order of work, step 6). Check (read-only, any agent): `/admin/policies` lists a published revision of the privacy notice, the creator terms, the community rules, the enforcement and appeals policy, and the commission and refund policy. Submitting a test application is an owner action, never part of the controller's checks, because it creates production data.

Wave 1 lines:

- [ ] **W1-01 I3-alerts**: the repository rules imported into Grafana-managed alerting (folder `pawket`) by the rule sync, the 24-hour quiet period passed with no rule firing on the healthy system, and the delivery test (`corepack pnpm alerts:sync --delivery-test=on`, then `--delivery-test=off`) received by email and Discord with resolved notices (OS-4); evidence: `ops/runbooks/alerting.md` evidence record.
- [ ] **W1-02 I2-recovery**: a verified backup exists before the switch deploy (backup stanza healthy, last full succeeded, one restore check succeeded in production); evidence: `ops/runbooks/database-backup-restore.md` evidence record and the `ops_backup_runs` row summary (no contents). Accepted as an exception by the owner decision of 2026-11-21.
- [ ] **W1-03 I6-F2 web before worker**: container start order confirmed (worker ready before web starts); evidence: post-deploy check 1, recorded in `docs/audits/open-findings.md`.
- [ ] **W1-04 I4-scan**: the VietQR scans correctly with at least three banking apps; evidence: smoke part 1 step 5, recorded as app names and pass/fail only.
- [ ] **W1-05 I4 manual-confirmation rehearsal, disclosures, abuse, support and monitoring owners**: owner acceptances recorded and the manual confirmation rehearsed; evidence: OS-7 entry in `docs/decisions/active-decisions.md` and smoke part 1 step 6.
- [ ] **W1-06 I3 storage, IAM, derivative restore, ingress isolation, report-queue rehearsal**: private versioned buckets, least-privilege credentials, exact-origin CORS and the derivative restore rehearsal (OS-8); evidence: `ops/runbooks/public-media-backup-restore.md` evidence record; the report queue is exercised in smoke part 1 step 8.
- [ ] **W1-07 I2 Gate 1 rejection cooldown and reopen**: local suite evidence; no production record is created; evidence: the passing identity integration suites named in the switch PR.
- [ ] **W1-08 I2 Gate 2 provider-link journeys and second-identity authorization matrix**: re-scoped to authentik; matrix from the integration suites, spot-checked in the smoke; evidence: switch PR plus smoke part 1 steps 1 to 3.
- [ ] **W1-09 I2 Gate 3 no-real-funds creator and payment evidence**: local evidence plus the read-only checks; the synthetic 10,000 VND obligation is never marked sent; evidence: aggregate counts inside `BEGIN READ ONLY; ... ROLLBACK;`.
- [ ] **W1-10 I2 Gate 4 owner acceptances**: SMTP, bot and password-abuse controls, operating bank ownership and access, deposit, refund, reconciliation, liability, accounting and legal handling, privacy and retention including the `us-east-1` cross-border note, production business-calendar snapshot, owner bootstrap and MFA-recovery rehearsal; evidence: OS-7 entries in `docs/decisions/active-decisions.md`, and the deposit, reconciliation and refund acceptances exercised on production data in smoke part 1 step 2.
- [ ] **W1-11 I2 Gate 5 acceptance-matrix alignment**: matrix aligned with the accepted rows; retention enforcement stays a separate decision and stays `report_only`; evidence: `docs/progress/current-status.md` testing backlog updated.
- [ ] **W1-12 I8B-copy O1-O7**: the owner chose the copy options; evidence: OS-7 entry in `docs/decisions/active-decisions.md`; any new Vietnamese strings reviewed by the owner.
- [ ] **W1-13 I8B-risk R11**: the locked-account "send a new link" response takes the same time whether or not the address matches; evidence: `apps/web/tests/help-link-http.test.ts` ("linkRequest answers 204 before the address lookup runs"), shipped in PR #48.
- [ ] **W1-14 I8B-risk R15**: a penalty that keeps failing to expire is reported through scan health instead of taking worker readiness down; evidence: `apps/worker/tests/trust-enforcement-worker.test.ts` ("a penalty that keeps failing to expire leaves the worker ready while the trust scan reports down") and `apps/worker/tests/worker-health.test.ts`, shipped in PR #48.
- [ ] **W1-15 R21 consequence**: with enforcement off an active capability penalty cannot be lifted until expiry; fixed or accepted by the owner before switch-on; evidence: the OS-7 decision entry, and the existing pin `packages/trust/tests/enforcement-maintenance.integration.test.ts:147`.
- [ ] **W1-16 Stage B spec deviations**: penalty expiry writes no admin audit row; `lift` can undo a removal outside the appeal path; reversing an expired penalty keeps `expired`; each fixed or accepted by the owner; evidence: OS-7 decision entry.
- [ ] **W1-17 Stage A lock order**: never the commission fence after the user row; evidence: `packages/trust/tests/switch-off-rehearsal.integration.test.ts:27` (penalty apply, appeal submit, appeal decide and lift take the fence first).
- [ ] **W1-18 Braces advisory exception**: `corepack pnpm audit --prod` shows no unaccepted high or critical advisory, with the braces exception re-checked; evidence: the switch PR (this row is also W2-15).
- [ ] **W1-19 Real email via nodemailer 10, first brand-new sign-up, admin-assisted recovery**: evidence: smoke part 1 steps 1 and 7, and the MFA-recovery rehearsal (`ops/runbooks/owner-mfa-break-glass.md`, `ops/runbooks/account-recovery.md`).

Wave 2 lines (commissions; the Stage C plan was never written, so they are listed here):

- [ ] **W2-01 I6-F3**: commission sign-in redirects keep `returnTo`; evidence: a fix commit or the owner's acceptance.
- [ ] **W2-02 I6 independent review**: none exists (self-review only); evidence: the review record or the owner's acceptance.
- [ ] **W2-03 I7-prereq S6-S16**: worker, web and clamd healthy with signatures under 24 hours; private versioned quarantine and clean buckets with exact-origin CORS on quarantine `PUT`; separate web and worker credentials with positive and negative permission proofs; the quarantine lifecycle; the OCI compatibility proof; a 250 MiB single-`PUT` upload from an ordinary connection; the owner's approval of what the commission smoke may create (S13). S14 and S15 are the files and fulfilment approvals in the entries above; S16 (file retention `enforce`) is not part of this switch-on. Evidence: `ops/runbooks/commission-files.md` evidence record (outcomes only, never keys or signed URLs).
- [ ] **W2-04 Vocabulary decision (I7-copy, I7-vocab, I8-copy)**: the owner chose or deferred each item in `docs/audits/open-findings.md`; evidence: decision entry.
- [ ] **W2-05 I9 Stage A copy choices** (`order_closed` variants, `refund_settled`, tone): part of the vocabulary decision; evidence: decision entry.
- [ ] **W2-06 I9B-copy D1-D3**: part of the vocabulary decision; evidence: decision entry.
- [ ] **W2-07 Stage B deviation: a suspended buyer's pending proposals are not lapsed**: fixed or accepted; evidence: fix commit or decision entry.
- [ ] **W2-08 One failing row aborts the whole resolution scan**: fixed or accepted; evidence: fix commit or decision entry.
- [ ] **W2-09 Late-claim button ignores the 30-day window**: fixed or accepted; evidence: fix commit or decision entry.
- [ ] **W2-10 Paused correction window shown as expired**: fixed or accepted; evidence: fix commit or decision entry.
- [ ] **W2-11 `disputeTriggerEndsAt` exclusive versus inclusive**: fixed or accepted; evidence: fix commit or decision entry.
- [ ] **W2-12 Evidence upload gated on fulfilment mode only**: fixed or accepted; evidence: fix commit or decision entry.
- [ ] **W2-13 Review panel keys file handling on title copy**: fixed or accepted before any copy change from W2-04; evidence: fix commit or decision entry.
- [ ] **W2-14 Hidden files still expose sha256, size and type to parties**: fixed or accepted; evidence: fix commit or decision entry.
- [ ] **W2-15 Braces advisory exception**: as W1-18.

Lines the full switch-on adds:

- [ ] **S-01 I6 open items**: minimum commission policy text, artist terms, paid-order retention, support and dispute owner (the owner); evidence: decision entry.
- [ ] **S-02 Commission and refund policy**: the draft `docs/plans/2026-10-07-increment-8-commission-refund-policy-draft.md` edited, published on `/admin/policies` (order of work, step 6) and legally reviewed; evidence: `/admin/policies` and the decision entry. The owner decision of 2026-11-21 notes it is still a draft without legal review.
- [ ] **S-03 R31**: fulfilment and resolution switch on and off together. Configuration refuses resolution without fulfilment, fulfilment without files, and commission payments without fulfilment and resolution (`packages/config/src/increment-seven.ts`, `increment-eight.ts`); compose pins it in `packages/config/tests/increment-eight-compose.test.ts`.
- [ ] **S-04 SePay stays inert**: the provider adapter reports `contract_pending` (I5-contract, `packages/payments/src/sepay-provider.ts`), so no creator can connect. Audit findings PAY-1 and PAY-2 become reachable once a connection exists. Evidence: post-deploy check 3.
- [ ] **S-05 Local pre-deployment audit findings**: not gates under the 2026-11-21 decision; they stay open in the local audit report and are listed in the approval entries as accepted.

## Required Coolify settings per mode

Two parts: a presence check of the names below, then the dry run in "Settings dry run". Read names in Coolify, never copy or paste values into any record. A service refuses to start if a required setting is missing or refused, and web waits for a healthy worker, so a refusal at start is an outage. Both parts must pass before the switch PR deploys. Settings that `compose.prod.yaml` already requires with `:?` are listed as well because the modes depend on them.

Every commerce mode below (publishing aside) needs the validated encryption keyring: `PII_ACTIVE_KEY_ID`, a keyring in `PII_KEYRING_JSON` that contains that key id, and `PII_LOOKUP_HMAC_KEY`.

`CREATOR_PUBLISHING_MODE=general_audience` (`packages/config/src/increment-three.ts`; in a deployed environment all six must be set):

- `PUBLIC_MEDIA_S3_ENDPOINT` (must be an `https` URL)
- `PUBLIC_MEDIA_S3_REGION`
- `PUBLIC_MEDIA_S3_ACCESS_KEY_ID`
- `PUBLIC_MEDIA_S3_SECRET_ACCESS_KEY`
- `PUBLIC_MEDIA_QUARANTINE_BUCKET` (DNS-safe name)
- `PUBLIC_MEDIA_DERIVATIVE_BUCKET` (DNS-safe name, different from the quarantine bucket)

Optional and defaulted: `PUBLIC_MEDIA_S3_FORCE_PATH_STYLE`, `PUBLIC_MEDIA_PROCESSING_CONCURRENCY`, `PUBLIC_MEDIA_CLEANUP_SCAN_INTERVAL_MS`. `PUBLIC_MEDIA_RETENTION_MODE` stays `report_only`.

`TIP_PAYMENTS_MODE=sepay_optional` (`packages/config/src/increment-four.ts`; the same refusals as `manual_only`):

- the keyring
- `AUTH_PRIMARY_STEP_UP_TTL_SECONDS`, and `TIP_RECENT_AUTH_SECONDS` (default 3600) not above it
- `AUTH_OWNER_TOTP_STEP_UP_TTL_SECONDS`, and `TIP_TOTP_AUTH_SECONDS` (default 3600) not above it
- `TIP_GUEST_RECEIPT_TTL_SECONDS` not below `TIP_INTENT_TTL_SECONDS` (both defaulted; only matters if either is overridden)

The tip amounts belong to the versioned database policy, not to settings. The `TIP_*` limit settings are all defaulted.

`COMMISSION_INTAKE_MODE=enabled` and `COMMISSION_PAYMENTS_MODE=sepay_optional` (`packages/config/src/increment-six.ts`):

- the keyring
- `COMMISSION_RECENT_AUTH_SECONDS` (default 3600) not above `AUTH_PRIMARY_STEP_UP_TTL_SECONDS`
- `COMMISSION_TOTP_AUTH_SECONDS` (default 3600) not above `AUTH_OWNER_TOTP_STEP_UP_TTL_SECONDS`
- payments also need fulfilment and resolution enabled (below)

Commission amounts, capacity and deadlines belong to the approved domain policy, not to settings.

`COMMISSION_FILES_MODE=enabled` (`packages/config/src/increment-seven.ts`). Compose gives each service its own key pair under the same in-container names, so Coolify holds both pairs:

- the keyring
- `COMMISSION_FILES_S3_ENDPOINT` (must be an `https` URL)
- `COMMISSION_FILES_S3_REGION`
- `COMMISSION_FILES_QUARANTINE_BUCKET` and `COMMISSION_FILES_CLEAN_BUCKET` (different buckets)
- `COMMISSION_FILES_WEB_ACCESS_KEY_ID` and `COMMISSION_FILES_WEB_SECRET_ACCESS_KEY` (web)
- `COMMISSION_FILES_WORKER_ACCESS_KEY_ID` and `COMMISSION_FILES_WORKER_SECRET_ACCESS_KEY` (worker)

Optional and defaulted: `COMMISSION_FILES_S3_FORCE_PATH_STYLE` (default `true`), `COMMISSION_FILES_SCAN_CONCURRENCY`. The worker reaches clamd at `clamd:3310` from compose. `COMMISSION_FILE_RETENTION_MODE` stays `report_only`.

`COMMISSION_FULFILLMENT_MODE=enabled` needs files enabled; `COMMISSION_RESOLUTION_MODE=enabled` needs fulfilment enabled (`packages/config/src/increment-seven.ts`, `increment-eight.ts`). No extra setting. Resolution deadlines use `VN_BUSINESS_CALENDAR_VERSION` and `VN_BUSINESS_HOLIDAYS`, which compose already requires.

`TRUST_ENFORCEMENT_MODE=enabled` (`packages/config/src/increment-eight.ts`): no extra setting.

`SEPAY_INGRESS_MODE=enabled` (`packages/config/src/increment-five.ts`):

- `SEPAY_ENVIRONMENT=live` (production must pair with `live`)
- the keyring
- leave `SEPAY_OAUTH_CLIENT_ID`, `SEPAY_OAUTH_CLIENT_SECRET` and `SEPAY_OAUTH_REDIRECT_URI` empty: setting any one of them requires all three, and no SePay-approved app exists.

Not switch settings, but required to be healthy before the switch-on: the email adapter (`SECURITY_EMAIL_ADAPTER=smtp` with the complete `SMTP_*` set, see `ops/runbooks/notifications.md`).

### Settings dry run

Presence alone proves little: the HTTPS endpoints, the distinct buckets and the step-up limits are only checked once a mode is on, so production running with every switch `disabled` says nothing about them. A refusal at switch-on is an outage, because Coolify removes the old containers before the new ones start.

New settings reach the containers only after a deploy. So first add the missing settings in Coolify and redeploy the current `main` with the switches still `disabled` (nothing changes for users), then run the configuration check read-only inside the running web and worker containers with the candidate mode values injected into that one command only. It runs the same settings parsing and mode refusals each service runs at start, changes nothing, connects to nothing, and prints `ok` or one line per refusal: the setting name and a fixed reason, never a value. The image must already contain `/app/dist/ops/config-check.mjs`. Leave `CREATOR_IDENTITY_MODE` out, so it stays `disabled`.

```
docker ps --format '{{.Names}}' | grep -E '^(web|worker)-'
docker exec -e CREATOR_PUBLISHING_MODE=general_audience -e TIP_PAYMENTS_MODE=sepay_optional -e COMMISSION_INTAKE_MODE=enabled -e COMMISSION_PAYMENTS_MODE=sepay_optional -e COMMISSION_FILES_MODE=enabled -e COMMISSION_FULFILLMENT_MODE=enabled -e COMMISSION_RESOLUTION_MODE=enabled -e TRUST_ENFORCEMENT_MODE=enabled -e SEPAY_INGRESS_MODE=enabled <web container> node /app/dist/ops/config-check.mjs --service=web
docker exec -e CREATOR_PUBLISHING_MODE=general_audience -e TIP_PAYMENTS_MODE=sepay_optional -e COMMISSION_INTAKE_MODE=enabled -e COMMISSION_PAYMENTS_MODE=sepay_optional -e COMMISSION_FILES_MODE=enabled -e COMMISSION_FULFILLMENT_MODE=enabled -e COMMISSION_RESOLUTION_MODE=enabled -e TRUST_ENFORCEMENT_MODE=enabled -e SEPAY_INGRESS_MODE=enabled <worker container> node /app/dist/ops/config-check.mjs --service=worker
```

Both must print `ok` before the switch PR merges. A line such as `PUBLIC_MEDIA_S3_ENDPOINT must use HTTPS when deployed` or `COMMISSION_RECENT_AUTH_SECONDS requires and cannot exceed the primary identity step-up lifetime` names the setting to fix in Coolify. Fix it, redeploy with the switches still `disabled`, and run both commands again: refusals are reported one settings area at a time, so a fix can reveal the next one. Exit code 2 with a usage line means a mistyped `--service`. The output contains no values and may go into the evidence.

`COMMISSION_RECENT_AUTH_SECONDS` and `COMMISSION_TOTP_AUTH_SECONDS` are passed through compose only from the switch PR on, so before it deploys the running containers use their 3600-second default whatever Coolify holds. If the check refuses either, set both in Coolify to values not above the identity step-up lifetimes, and add the same two values with `-e` to both commands above to confirm `ok`. They are lifetimes in seconds, not secrets.

The check does not test credentials or reachability. For those, read the current `/api/health/ready`: once publishing is on, web readiness also requires `publicMediaStorage` and `publicMediaWorkerScan` to be `up`, and the payload already reports both while publishing is `disabled` whenever the six `PUBLIC_MEDIA_*` settings are present. Both must read `up` before the switch PR merges. Commission file storage and the scanner are proven by W2-03, not by this check.

## Switch-on and post-deploy checks

The switch PR changes the nine mode values in `compose.prod.yaml` for both web and worker. Before merging, check that each mode change has a recorded approval, that both services use the same approved values, and that `CREATOR_IDENTITY_MODE` stays `disabled` until its own approval (Jira PAW-150). Every push is deployment-affecting.

After Coolify deploys, all read-only:

1. Web and worker `/api/health/ready` report ready and the exact revision of the merged commit. Source and build revision must match on web, worker and migration images. Web started only after the worker was healthy (I6-F2).
2. In the running web and worker containers, verify that the nine mode variables match the approved values and that `CREATOR_IDENTITY_MODE` reads `disabled`.
3. Worker readiness. With the switches on, these scans gate it and must read `up`: `tipExpiryScan`, `commissionCleanupScan`, `commissionFulfillmentScan`, `commissionResolutionScan`, `commissionFilesScan` and `sepayRecoveryScan` (the SePay recovery scan runs with `sepay_optional` even with no connection; a failing one takes worker readiness down, and with it the next web start). `sepay` reads `contract_pending`. The tip expiry scan must have succeeded within 3 times `TIP_EXPIRY_SCAN_INTERVAL_MS` (default 60 seconds); metric `pawket_worker_scan_healthy{scan="tip_expiry"}` is 1.
4. `pawket_tip_payments_enabled` is 1. If the Grafana rules are loaded (OS-4), `PawketMetricsAbsent` and the disk alerts are quiet.
5. A signed-out visitor still sees only the public pages; private pages and APIs refuse. Whether a creator application is accepted is confirmed by the owner in the smoke script, not here, since submitting one writes production data.

If any check fails, stop and go to Rollback. Do not change settings in Coolify to diagnose.

## Smoke script

Owner, on production, after the post-deploy checks pass and the policies are published. Synthetic data only, between the owner's own accounts. Record each result as pass or fail plus the time; no screenshots of personal or bank data.

### Part 1: creators, tips and trust (the wave 1 smoke, spec section 6.5 step 3)

The step 2 verification deposit and its refund are real transfers between the owner's own accounts. The 10,000 VND tip is a real tip to the owner's own receiving account and is never marked as sent to anyone else.

1. **Brand-new sign-up.** A brand-new account signs up through the Pawket flow with real email. Expected: the verification email arrives from the SMTP adapter, the link works, the account is signed in through authentik and can open its own settings.
2. **Creator onboarding.** Nothing in production records an approved creator yet, and the O2a approval rules have never run on production data, so the smoke onboards one. Real money moves twice, the deposit in and the refund out; use only the owner's own bank accounts. The applicant is the owner's non-owner account (the step 1 account will do): signed in through authentik, email verified, aged 18 or over.
   1. *Apply.* The applicant opens `/creator/apply`, fills in the profile and portfolio, adds the receiving account, accepts the policies and submits. Expected: the policy step shows the published privacy notice and creator terms revisions; the submission is accepted, not refused with 409 `policies_unpublished`; the page shows the application as submitted. Relies on the privacy and retention acceptance, including the `us-east-1` note.
   2. *Issue the deposit challenge.* The owner, on `/admin/creator-applications`, claims the application, opens its detail with a fresh TOTP step-up and issues the deposit challenge for the current revision and receiving account (another step-up). Expected: the challenge is issued, and the applicant's `/creator/apply` page shows the deposit instruction: the exact amount, the operating account, a transfer reference and an expiry. Relies on the operating bank ownership and access acceptance and the deposit acceptance.
   3. *Deposit.* Before that expiry, the applicant transfers exactly that amount with that reference from the receiving account, then reports it sent on the page. Expected: the page shows the report as received.
   4. *Verify.* The owner reconciles the receipt against the operating account statement as in `ops/runbooks/daily-deposit-reconciliation-and-refunds.md` (fresh step-up; amount, reference, source bank and source account must match). Expected: the deposit matches the challenge; the challenge and the receiving-account proof become verified; a refund obligation appears in the refund queue with a not-before date on the fifth and a due date on the seventh Vietnam business day after receipt, taken from the production calendar snapshot. Relies on the reconciliation, liability (the deposit is held as a liability, never revenue) and production business-calendar snapshot acceptances.
   5. *Approve.* The owner claims the application again if the 15-minute review claim has lapsed, and approves it with a fresh step-up. Expected: the decision is accepted and the applicant's `/creator` opens the page workbench. Under O2a, approval is refused with 409 `ATTESTATIONS_INVALID` if a privacy or creator-terms acceptance names a legacy fixed version or anything other than a published revision of that policy; with `PROOF_EXPIRED` if the proof was verified more than 30 days ago; with `RECEIVING_ACCOUNT_UNVERIFIED` if the challenge for this revision is not verified. On a refusal the owner requests changes, the applicant resubmits against the published revisions, and a new deposit may be needed for the new revision. Relies on the deposit and the privacy and retention acceptances.
   6. *Refund.* From the not-before date and by the due date, the owner reveals the refund destination with a fresh step-up, sends the same amount from the operating account to the locked receiving account, and records the refund with a fresh step-up. Expected: the obligation shows as sent, the applicant receives the refund notice, and `PawketRefundDueToday` and `PawketRefundOverdue` stay quiet or clear. Relies on the refund and the accounting and legal handling acceptances. This sub-step ends days after the others; steps 3 to 9 and part 2 do not wait for it, but the smoke has not passed until the refund is recorded.
3. **Publish a page.** The creator approved in step 2 edits and publishes a creator page. Expected: the page is public at its handle, appears in the directory, and a signed-out visitor can read it; the owner's primary account cannot publish for it.
4. **Guest tips.** A guest (signed out) opens the page and starts a 10,000 VND tip. Expected: an instruction with the creator's published receiving details and a VietQR is shown, a guest receipt is reachable by the receipt link, and an unauthorised receipt request is not found.
5. **Scan the QR.** Scan the VietQR with at least three banking apps (closes I4-scan). Expected: each app shows the right payee, amount and reference; abandon each at the confirmation screen unless it is the one sending the real tip. Record app names and pass or fail.
6. **Manual confirmation.** The creator (owner) confirms the tip received from the creator queue. Expected: the tip moves to confirmed, the guest receipt shows it, nothing else changes, and no automatic fund movement occurs.
7. **Notification.** Expected: the creator gets the notification by email and in the in-app bell.
8. **Report, hide, appeal, decide.** A showcase is reported through the public report form. Expected: it appears in the report queue, the owner hides it (the page serves without it), the creator receives the enforcement notice and files an appeal, and the owner decides the appeal. Expected final state: the decision is recorded, the creator is notified, and a reversed decision restores the showcase.
9. **Unpublish and republish.** The creator unpublishes the page, then republishes. Expected: while unpublished it is not found; afterwards it is served again with the same content.

### Part 2: commissions

Within what the owner approved under W2-03 (S13). The buyer is a second account of the owner's, never the creator account; the payment is a real transfer from the owner's own account to the creator's receiving account and back again as the refund.

1. **Package.** The creator from part 1 opens commission slots and publishes a package. Expected: the package is listed on `/packages`, on the home commission section and on the creator page; a signed-out visitor can read it.
2. **Request and quote.** The buyer sends a brief with one reference file; the creator quotes. Expected: the reference file is scanned and becomes viewable to both parties only after a clean scan; the buyer sees the quote and the terms.
3. **Accept and pay.** The buyer accepts and pays the smallest amount the policy allows by bank transfer to the creator's account, with the shown reference. Expected: the payment instructions show the creator's published receiving details and a VietQR.
4. **Manual confirmation.** The creator confirms the payment. Expected: the order moves to in progress and both parties are notified by email and in-app; a party with a linked Discord account also gets the direct message (the first real notice DM in production).
5. **Thread and delivery.** The parties exchange a message; the creator uploads a draft, then a final delivery. Expected: each file is scanned before either party can open it; the buyer can request changes within the allowed revisions.
6. **Dispute and refund.** The buyer opens a dispute before completing; the owner decides a full refund; the creator sends the refund to the buyer's revealed destination and records it; the buyer confirms receipt. Expected: the case, the decision and the refund are recorded, both parties are notified, and `PawketRefundDueToday` and `PawketRefundOverdue` stay quiet or clear.
7. **Report.** A package is reported. Expected: it appears in the report queue; the owner can hide and restore it.

Then the controller reruns the read-only post-deploy checks and records the result in `docs/audits/open-findings.md` as a production entry with environment, revision, time (with timezone), evidence and severity.

## Rollback

Rollback is a revert PR that sets the switches back to `disabled`, merged and deployed like any change. Config is read at process start, so the web and worker containers restart on the deploy. Preserve all domain state; rollback never edits or deletes rows.

Configuration refuses some combinations, so a partial rollback follows the dependencies (`ops/runbooks/commission-resolution.md`): commission payments need fulfilment and resolution; resolution needs fulfilment; fulfilment needs files. To stop commissions, turn off intake and payments first; turning off fulfilment and resolution also needs payments off, and once paid orders exist fulfilment never runs without resolution (R31). Publishing, tips, trust enforcement and SePay ingress can each go off alone.

A one-switch rollback is a PR that sets that switch back to `disabled` in both the web and the worker service of `compose.prod.yaml` (two lines, never one service alone) and, in the same PR, edits the tests that pin its value, or the checks fail:

- `packages/config/tests/increment-ten-full-switch-on.test.ts` and the `fullSwitchOnValues` in `packages/config/tests/config-check.test.ts`: expect `disabled` for that switch and keep the others.
- The older compose test for that switch: `increment-four.test.ts` for `TIP_PAYMENTS_MODE`; `increment-six.test.ts` for intake and payments; `increment-seven.test.ts` and `increment-seven-compose.test.ts` for files and fulfilment; `increment-eight-compose.test.ts` for resolution; `increment-eight.test.ts` for `TRUST_ENFORCEMENT_MODE`; the `composePublishingModes` evidence in `increment-three-release-gate.test.ts` for `CREATOR_PUBLISHING_MODE` (its validator accepts `disabled` whenever web and worker agree). All in `packages/config/tests/`.

Rolling back publishing alone also stops new tips (see below).

Do not prune the Docker build cache on the VM shortly before a planned switch-on. Every deploy, including a rollback, rebuilds `pawket-postgres`, `pawket-alloy` and clamd from upstream sources (Docker Hub base images, the PostgreSQL apt archives, GitHub releases); with a cold cache an outage of any of them fails the deploy. The running containers stay up, because the build fails before they are replaced, but the rollback waits until the source is back.

Pinned behaviour when each switch goes off and on again (evidence is real-PostgreSQL integration tests):

`CREATOR_PUBLISHING_MODE` back to `disabled`: `packages/catalog/tests/switch-off-rehearsal.integration.test.ts:81`.

- Published pages, showcases and packages stop being served. The page lookup returns not found, the directory lists nobody, the commission package list is empty.
- No data changes while off: the published revision pointer and handle claims are identical. Turning the switch on again serves the same revision with no republish needed.
- New tips are refused while publishing is off (`apps/web/tests/tip-creation.integration.test.ts:150`).
- Not covered by a test: the sitemap output and the web routes' own handling of the mode. Check them by hand after rollback.

`TIP_PAYMENTS_MODE` back to `disabled`:

- Open tip intents still expire: `apps/worker/tests/tip-worker.integration.test.ts:101` (an overdue intent and its tip become `expired`, one `tip.expired.v1` outbox event, a second scan finds nothing); worker wiring `apps/worker/tests/worker-runtime.integration.test.ts:1468`.
- Creator confirmation is refused with 503 `payments_disabled` (`packages/tips/tests/creator-tip-http.test.ts:34`, `apps/web/tests/tip-confirmation.integration.test.ts:355`). The creator can still read their committed tip history.
- Guest receipts still load but with no payment instructions and no claim action (`packages/tips/tests/tip-http.test.ts:81`); creating a new tip is refused (`apps/web/tests/tip-creation.integration.test.ts:150`).
- Readiness note: the tip expiry scan keeps running and keeps gating worker readiness while tips are off. A failing scan therefore makes the worker `not_ready` even then, which also blocks the web container starting. After rollback check worker readiness first. The expiry alert stays silent while tips are off.
- Turning it on again needs a restart of web and worker; no state is stored in the switch.

`TRUST_ENFORCEMENT_MODE` back to `disabled`:

- Penalties still expire and one pause is recorded and then closed when enforcement returns: `packages/trust/tests/enforcement-maintenance.integration.test.ts:132`.
- Appeal deadlines pause. After a disabled period the appeal window closes at resume plus 48 hours: `packages/trust/tests/appeal-service.integration.test.ts:96`. Appeals are refused with `enforcement_disabled` while off: `appeal-service.integration.test.ts:224`.
- R21, as decided in OS-7: with enforcement off an active capability penalty cannot be lifted by the legacy reinstate path until it expires (pinned by `enforcement-maintenance.integration.test.ts:147`). Owner decision: `<OS-7 decision for R21: fixed or accepted, date, owner's words. The owner fills this line; do not invent it.>`

Commission switches back to `disabled`: follow "Fulfilment pause and resume" in `ops/runbooks/commission-operations.md` and the pause order in `ops/runbooks/commission-resolution.md`. Paid orders keep their financial record, slot and delivery obligation; the fulfilment scan records one durable pause while off.

`SEPAY_INGRESS_MODE` back to `disabled`: SePay webhooks are refused; with no connection nothing else changes (`ops/runbooks/sepay-reconciliation.md`).

After the revert deploys, run the post-deploy checks 1 to 3 with the expected values reversed (`disabled`), then record the rollback, the revision and the time in `docs/audits/open-findings.md`.

## Escalation and forbidden actions

Escalate to the owner at once for: a failed readiness that a restart does not fix, a revision mismatch, any observed fund movement, a policy that cannot be published, a smoke step that fails twice, or any open P1 or P2 finding.

- Do not enable any switch, or merge the switch PR, without the recorded approval for that switch.
- Do not change a setting in Coolify to diagnose a release.
- Do not edit publication, tip, order, refund, penalty or appeal rows by hand.
- Do not mark the synthetic 10,000 VND tip as sent, and do not move or hold funds.
- Do not enable retention enforcement or creator identity, and do not register a SePay app or set SePay client credentials, as part of the switch-on.
- Do not put secrets, setting values, account ids or personal data into this runbook, a PR or an audit record.
