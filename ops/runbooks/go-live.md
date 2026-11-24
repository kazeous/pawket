# Wave 1 go-live

This runbook covers the original wave 1 smoke and rollback procedure for `CREATOR_PUBLISHING_MODE=general_audience`, `TIP_PAYMENTS_MODE=manual_only` and `TRUST_ENFORCEMENT_MODE=enabled`. Follow the approved full switch-on sequence in [Current status](../../docs/progress/current-status.md#next-actions-in-order). Creator identity stays off at go-live (see below).

Wave 2 sections (commissions) are out of scope here; the Stage C plan adds them.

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

1. Owner steps OS-6 to OS-9 are done (policies published, copy and acceptances decided, public media evidence, Coolify settings present).
2. The controller runs the read-only audit (OS-10) on the exact candidate revision and records it. An open P1 or P2 finding blocks the switch.
3. The owner records approval per switch (OS-11), then the switch PR (unit A5) merges.
4. Post-deploy checks, then the smoke script, then the controller reruns the read-only checks. Only then do creators the owner already approved start.

Never merge the switch PR with `gh pr merge --auto` (main is unprotected and it merges before CI). Run gitleaks before any push.

## Approval record format

AGENTS.md: a commerce switch is never enabled without the owner's recorded approval. Record one entry per switch in `docs/decisions/active-decisions.md`, before the switch PR merges:

```text
Switch: <CREATOR_PUBLISHING_MODE | TIP_PAYMENTS_MODE | TRUST_ENFORCEMENT_MODE | CREATOR_IDENTITY_MODE>
Value approved: <general_audience | manual_only | enabled>
Date: <YYYY-MM-DD>
Candidate revision: <40-character commit>
Owner's words: "<the owner's own sentence, copied from the chat, not paraphrased>"
Gate checklist: all lines below ticked, or each exception listed with the owner's acceptance
```

Rules:

- The words must be the owner's, in the chat, naming the switch. An agent never writes approval on the owner's behalf and never infers it from a general "go ahead".
- Record a separate approval for each switch, including creator identity.
- The R21 decision (OS-7) and the Stage B deviation decisions are separate entries with their own date and words.
- The approval covers the candidate revision recorded. A new revision with product changes needs its entry refreshed.

## Wave 1 gate checklist

One line per wave 1 row of the spec triage table (`docs/plans/2026-10-30-increment-10-hardening-go-live-design.md` section 9). Tick a line only when the evidence exists where the line says. "Local" evidence and "production" evidence are recorded separately and never mixed (`docs/audits/open-findings.md`).

Preconditions that apply before any line:

- [ ] Creator applications are refused with 409 `policies_unpublished` until the owner publishes the privacy notice and the creator terms on `/admin/policies` (OS-6). The owner also publishes the community rules and the enforcement and appeals policy there. Check (read-only, any agent): `/admin/policies` lists a published revision of all four policies. Submitting a test application is an owner action, never part of the controller's audit, because it creates production data.
- [ ] Switch values are unchanged until the switch PR merges: in `compose.prod.yaml` all three still read `disabled`.

Gate lines (spec section 9 wave 1 rows, in table order):

- [ ] **W1-01 I3-alerts**: the repository rules imported into Grafana-managed alerting (folder `pawket`) by the rule sync, the 24-hour quiet period passed with no rule firing on the healthy system, and the delivery test (`corepack pnpm alerts:sync --delivery-test=on`, then `--delivery-test=off`) received by email and Discord with resolved notices (OS-4); evidence: `ops/runbooks/alerting.md` evidence record.
- [ ] **W1-02 I2-recovery**: a verified backup exists before the switch deploy (backup stanza healthy, last full succeeded, one restore check succeeded in production); evidence: `ops/runbooks/database-backup-restore.md` evidence record and the `ops_backup_runs` row summary (no contents).
- [ ] **W1-03 I6-F2 web before worker**: container start order confirmed in the audit (worker ready before web starts); evidence: OS-10 audit entry in `docs/audits/open-findings.md`.
- [ ] **W1-04 I4-scan**: the VietQR scans correctly with at least three banking apps; evidence: smoke step 5, recorded as app names and pass/fail only.
- [ ] **W1-05 I4 manual-confirmation rehearsal, disclosures, abuse, support and monitoring owners**: owner acceptances recorded and the manual confirmation rehearsed; evidence: OS-7 entry in `docs/decisions/active-decisions.md` and smoke step 6.
- [ ] **W1-06 I3 storage, IAM, derivative restore, ingress isolation, report-queue rehearsal**: private versioned buckets, least-privilege credentials, exact-origin CORS and the derivative restore rehearsal (OS-8); evidence: `ops/runbooks/public-media-backup-restore.md` evidence record; the report queue is exercised in smoke step 8.
- [ ] **W1-07 I2 Gate 1 rejection cooldown and reopen**: local suite evidence; no production record is created; evidence: the passing identity integration suites named in the audit entry.
- [ ] **W1-08 I2 Gate 2 provider-link journeys and second-identity authorization matrix**: re-scoped to authentik; matrix from the integration suites, spot-checked in the smoke; evidence: audit entry plus smoke steps 1 to 3.
- [ ] **W1-09 I2 Gate 3 no-real-funds creator and payment evidence**: local evidence plus the read-only audit; the synthetic 10,000 VND obligation is never marked sent; evidence: audit entry (aggregate counts inside `BEGIN READ ONLY; ... ROLLBACK;`).
- [ ] **W1-10 I2 Gate 4 owner acceptances**: SMTP, bot and password-abuse controls, operating bank ownership and access, deposit, refund, reconciliation, liability, accounting and legal handling, privacy and retention including the `us-east-1` cross-border note, production business-calendar snapshot, owner bootstrap and MFA-recovery rehearsal; evidence: OS-7 entries in `docs/decisions/active-decisions.md`, and the deposit, reconciliation and refund acceptances exercised on production data in smoke step 2.
- [ ] **W1-11 I2 Gate 5 acceptance-matrix alignment**: matrix aligned with the accepted rows; retention enforcement stays a separate decision and stays `report_only`; evidence: `docs/progress/current-status.md` testing backlog updated.
- [ ] **W1-12 I8B-copy O1-O7**: the owner chose the copy options; evidence: OS-7 entry in `docs/decisions/active-decisions.md`; any new Vietnamese strings reviewed by the owner.
- [ ] **W1-13 I8B-risk R11**: the locked-account "send a new link" response takes the same time whether or not the address matches; evidence: `apps/web/tests/help-link-http.test.ts` ("linkRequest answers 204 before the address lookup runs"), shipped in PR #48.
- [ ] **W1-14 I8B-risk R15**: a penalty that keeps failing to expire is reported through scan health instead of taking worker readiness down; evidence: `apps/worker/tests/trust-enforcement-worker.test.ts` ("a penalty that keeps failing to expire leaves the worker ready while the trust scan reports down") and `apps/worker/tests/worker-health.test.ts`, shipped in PR #48.
- [ ] **W1-15 R21 consequence**: with enforcement off an active capability penalty cannot be lifted until expiry; fixed or accepted by the owner before switch-on; evidence: the OS-7 decision entry, and the existing pin `packages/trust/tests/enforcement-maintenance.integration.test.ts:147`.
- [ ] **W1-16 Stage B spec deviations**: penalty expiry writes no admin audit row; `lift` can undo a removal outside the appeal path; reversing an expired penalty keeps `expired`; each fixed or accepted by the owner; evidence: OS-7 decision entry.
- [ ] **W1-17 Stage A lock order**: never the commission fence after the user row; evidence: `packages/trust/tests/switch-off-rehearsal.integration.test.ts:27` (penalty apply, appeal submit, appeal decide and lift take the fence first).
- [ ] **W1-18 Braces advisory exception**: `corepack pnpm audit --prod` shows no unaccepted high or critical advisory, with the braces exception re-checked; evidence: audit entry (wave 1 part of the row, which is also a wave 2 row).
- [ ] **W1-19 Real email via nodemailer 10, first brand-new sign-up, admin-assisted recovery**: evidence: smoke steps 1 and 7, and the MFA-recovery rehearsal (`ops/runbooks/owner-mfa-break-glass.md`, `ops/runbooks/account-recovery.md`).

Infrastructure gates from spec section 6.2 that are not triage rows but still block the switch: the off-VM restore rehearsal (OS-5) and the authentik backup confirmation are done and recorded in `ops/runbooks/database-backup-restore.md` evidence.

## Required Coolify settings per mode

OS-9, in two parts: a presence check of the names below, then the dry run in "Settings dry run". Read names in Coolify, never copy or paste values into any record. The application refuses to start (readiness fails, the web container never comes up) if a required setting is missing or refused, so both parts must pass before the switch PR deploys. Settings that `compose.prod.yaml` already requires with `:?` are listed as well because the modes depend on them.

`CREATOR_PUBLISHING_MODE=general_audience` (`packages/config/src/increment-three.ts`; in a deployed environment all six must be set):

- `PUBLIC_MEDIA_S3_ENDPOINT` (must be an `https` URL)
- `PUBLIC_MEDIA_S3_REGION`
- `PUBLIC_MEDIA_S3_ACCESS_KEY_ID`
- `PUBLIC_MEDIA_S3_SECRET_ACCESS_KEY`
- `PUBLIC_MEDIA_QUARANTINE_BUCKET` (DNS-safe name)
- `PUBLIC_MEDIA_DERIVATIVE_BUCKET` (DNS-safe name, different from the quarantine bucket)

Optional and defaulted: `PUBLIC_MEDIA_S3_FORCE_PATH_STYLE`, `PUBLIC_MEDIA_PROCESSING_CONCURRENCY`, `PUBLIC_MEDIA_CLEANUP_SCAN_INTERVAL_MS`. `PUBLIC_MEDIA_RETENTION_MODE` stays `report_only`; `enforce` would additionally need `RETENTION_MODE=enforce`, `RETENTION_ENFORCEMENT_PAUSED=false` and `PUBLIC_MEDIA_RETENTION_ACCEPTANCE_REFERENCE`, none of which wave 1 uses.

`TIP_PAYMENTS_MODE=manual_only` (`packages/config/src/increment-four.ts`):

- `PII_ACTIVE_KEY_ID`, and a keyring in `PII_KEYRING_JSON` that contains that key id
- `PII_LOOKUP_HMAC_KEY`
- `AUTH_PRIMARY_STEP_UP_TTL_SECONDS`, and `TIP_RECENT_AUTH_SECONDS` not above it
- `AUTH_OWNER_TOTP_STEP_UP_TTL_SECONDS`, and `TIP_TOTP_AUTH_SECONDS` not above it
- `TIP_GUEST_RECEIPT_TTL_SECONDS` not below `TIP_INTENT_TTL_SECONDS` (both defaulted; only matters if either is overridden)

The tip amounts belong to the versioned database policy, not to settings. The `TIP_*` limit settings are all defaulted.

`TRUST_ENFORCEMENT_MODE=enabled` (`packages/config/src/increment-eight.ts`): no extra required setting. Its refusal rules concern the commission switches only (`COMMISSION_RESOLUTION_MODE` needs fulfilment enabled; commission payments need both), so with every commission switch `disabled` there is nothing to add.

Not wave 1 settings, but required to be healthy before it: the email adapter (`SECURITY_EMAIL_ADAPTER=smtp` with the complete `SMTP_*` set, see `ops/runbooks/notifications.md`), and the `PAWKET_BACKUP_*` settings from `ops/runbooks/database-backup-restore.md`.

### Settings dry run

Presence alone proves little: the HTTPS endpoint, the distinct buckets and the tip step-up limits are only checked once a mode is on, so production running with every switch `disabled` says nothing about them. A refusal at switch-on is an outage, because Coolify removes the old containers before the new ones start.

After the presence check, run the configuration check read-only inside the running web and worker containers with the candidate mode values injected into that one command only. It runs the same settings parsing and mode refusals each service runs at start, changes nothing, connects to nothing, and prints `ok` or one line per refusal: the setting name and a fixed reason, never a value. The image must already contain `/app/dist/ops/config-check.mjs`. The examples use the original wave 1 values. For the full switch-on, inject all approved candidate mode values. Leave `CREATOR_IDENTITY_MODE` out, so it stays `disabled`.

```
docker ps --format '{{.Names}}' | grep -E '^(web|worker)-'
docker exec -e CREATOR_PUBLISHING_MODE=general_audience -e TIP_PAYMENTS_MODE=manual_only -e TRUST_ENFORCEMENT_MODE=enabled <web container> node /app/dist/ops/config-check.mjs --service=web
docker exec -e CREATOR_PUBLISHING_MODE=general_audience -e TIP_PAYMENTS_MODE=manual_only -e TRUST_ENFORCEMENT_MODE=enabled <worker container> node /app/dist/ops/config-check.mjs --service=worker
```

Both must print `ok` before the switch PR merges. A line such as `PUBLIC_MEDIA_S3_ENDPOINT must use HTTPS when deployed` or `TIP_RECENT_AUTH_SECONDS requires and cannot exceed the primary identity step-up lifetime` names the setting to fix in Coolify. Fix it, redeploy with the switches still `disabled`, and run both commands again: refusals are reported one settings area at a time, so a fix can reveal the next one. Exit code 2 with a usage line means a mistyped `--service`. The output contains no values and may go into the evidence. The check does not test credentials or reachability. For those, read the current `/api/health/ready`: once publishing is on, web readiness also requires `publicMediaStorage` and `publicMediaWorkerScan` to be `up`, and the payload already reports both while publishing is `disabled` whenever the six `PUBLIC_MEDIA_*` settings are present. Both must read `up` before the switch PR merges.

## Audit procedure

Controller, OS-10, on the exact candidate revision, per spec section 6.4. Scope: I1 to I4, the owner tip policy, the I8 Stage B pages and APIs, I9 and authentik.

Rules:

- Read-only. No account is created on production by an agent, no row is written, no setting is changed.
- SQL runs only inside a read-only transaction and always ends in rollback:

  ```sql
  BEGIN READ ONLY;
  -- aggregate counts and existence checks only
  ROLLBACK;
  ```

  No `SELECT` of personal, payment or secret columns. Counts and yes/no answers only.
- Method as in `docs/audits/open-findings.md` ("Method for the final audit") and `docs/audits/scripts/increment6-production-check.sh` (edit its Coolify application id locally first; do not commit the edit).
- Include: container status and mode flags inside the running containers; `/api/health/ready` revision match for web and worker; signed-out access to every private page and API refused; the I6-F2 container-order check; whether any receiving-account proof challenge exists in production (the deposit and refund acceptances stay gates).
- Dependency check from the repository root: `corepack pnpm audit --prod`. No unaccepted high or critical advisory; re-check the braces exception.
- A successful build is not proof of correctness: verify the critical flows independently.

Recording: add the result to `docs/audits/open-findings.md` as a production entry with environment, revision, time (with timezone), evidence (what was run and the aggregate result, no secrets) and severity for each finding. Keep production and local results in separate entries; never merge them. An open P1 or P2 finding blocks the switch. Rerun the same read-only checks after the switch deploys (step 4 of the order of work).

Evidence template:

```text
Environment: production
Revision: <40-character commit>
Time: <YYYY-MM-DD HH:MM timezone>
Auditor: <controller>
Checks run: <list>
Result per check: <pass | finding id>
Findings: <id, severity P1-P4, one-line evidence>
```

## Switch-on and post-deploy checks

The switch-on PR changes the approved mode values in `compose.prod.yaml` for both web and worker. Before merging, check that each mode change has a recorded approval, that both services use the same approved values, and that `CREATOR_IDENTITY_MODE` stays `disabled` until its own approval (Jira PAW-150). Every push is deployment-affecting.

After Coolify deploys, all read-only:

1. Web and worker `/api/health/ready` report ready and the exact revision of the merged commit. Source and build revision must match on web, worker and migration images.
2. In the running web and worker containers, verify that the mode variables match the approved values and that `CREATOR_IDENTITY_MODE` reads `disabled`.
3. Worker readiness, including the tip expiry scan. Since Task 12 the scan runs, and gates worker readiness, whenever tip payments are wired, even while `TIP_PAYMENTS_MODE` is `disabled`. Check that readiness shows the tip expiry scan healthy (a success within 3 times `TIP_EXPIRY_SCAN_INTERVAL_MS`, default 60 seconds). Metric `pawket_worker_scan_healthy{scan="tip_expiry"}` is 1. Its alert only fires while `pawket_tip_payments_enabled == 1`, so after switch-on it can fire, and before switch-on a stuck scan is visible only through worker readiness and the `tip_expiry_failed` log category.
4. `pawket_tip_payments_enabled` is 1, and the other alerts are quiet (`PawketMetricsAbsent`, backup and WAL alerts, disk alerts).
5. A signed-out visitor still sees only the public pages; `/admin/policies` shows the four policies published. Whether a creator application is accepted is confirmed by the owner in the smoke script, not here, since submitting one writes production data.

If any check fails, stop and go to Rollback. Do not change settings in Coolify to diagnose.

## Wave 1 smoke script

Owner, per spec section 6.5 step 3, on production, after the post-deploy checks pass. Synthetic data only. The step 2 verification deposit and its refund are real transfers between the owner's own accounts. The 10,000 VND tip is a real tip to the owner's own receiving account and is never marked as sent to anyone else. Record each result as pass or fail plus the time; no screenshots of personal or bank data.

1. **Brand-new sign-up.** A brand-new account signs up through the Pawket flow with real email. Expected: the verification email arrives from the SMTP adapter, the link works, the account is signed in through authentik and can open its own settings.
2. **Creator onboarding.** Nothing in production records an approved creator yet, and the O2a approval rules have never run on production data, so the smoke onboards one. Real money moves twice, the deposit in and the refund out; use only the owner's own bank accounts. The applicant is the owner's non-owner account (the step 1 account will do): signed in through authentik, email verified, aged 18 or over.
   1. *Apply.* The applicant opens `/creator/apply`, fills in the profile and portfolio, adds the receiving account, accepts the policies and submits. Expected: the policy step shows the published privacy notice and creator terms revisions; the submission is accepted, not refused with 409 `policies_unpublished`; the page shows the application as submitted. Relies on the privacy and retention acceptance, including the `us-east-1` note.
   2. *Issue the deposit challenge.* The owner, on `/admin/creator-applications`, claims the application, opens its detail with a fresh TOTP step-up and issues the deposit challenge for the current revision and receiving account (another step-up). Expected: the challenge is issued, and the applicant's `/creator/apply` page shows the deposit instruction: the exact amount, the operating account, a transfer reference and an expiry. Relies on the operating bank ownership and access acceptance and the deposit acceptance.
   3. *Deposit.* Before that expiry, the applicant transfers exactly that amount with that reference from the receiving account, then reports it sent on the page. Expected: the page shows the report as received.
   4. *Verify.* The owner reconciles the receipt against the operating account statement as in `ops/runbooks/daily-deposit-reconciliation-and-refunds.md` (fresh step-up; amount, reference, source bank and source account must match). Expected: the deposit matches the challenge; the challenge and the receiving-account proof become verified; a refund obligation appears in the refund queue with a not-before date on the fifth and a due date on the seventh Vietnam business day after receipt, taken from the production calendar snapshot. Relies on the reconciliation, liability (the deposit is held as a liability, never revenue) and production business-calendar snapshot acceptances.
   5. *Approve.* The owner claims the application again if the 15-minute review claim has lapsed, and approves it with a fresh step-up. Expected: the decision is accepted and the applicant's `/creator` opens the page workbench. Under O2a, approval is refused with 409 `ATTESTATIONS_INVALID` if a privacy or creator-terms acceptance names a legacy fixed version or anything other than a published revision of that policy; with `PROOF_EXPIRED` if the proof was verified more than 30 days ago; with `RECEIVING_ACCOUNT_UNVERIFIED` if the challenge for this revision is not verified. On a refusal the owner requests changes, the applicant resubmits against the published revisions, and a new deposit may be needed for the new revision. Relies on the deposit and the privacy and retention acceptances.
   6. *Refund.* From the not-before date and by the due date, the owner reveals the refund destination with a fresh step-up, sends the same amount from the operating account to the locked receiving account, and records the refund with a fresh step-up. Expected: the obligation shows as sent, the applicant receives the refund notice, and `PawketRefundDueToday` and `PawketRefundOverdue` stay quiet or clear. Relies on the refund and the accounting and legal handling acceptances. This sub-step ends days after the others; steps 3 to 9 do not wait for it, but the smoke has not passed until the refund is recorded.
3. **Publish a page.** The creator approved in step 2 edits and publishes a creator page. Expected: the page is public at its handle, appears in the directory, and a signed-out visitor can read it; the owner's primary account cannot publish for it.
4. **Guest tips.** A guest (signed out) opens the page and starts a 10,000 VND tip. Expected: an instruction with the creator's published receiving details and a VietQR is shown, a guest receipt is reachable by the receipt link, and an unauthorised receipt request is not found.
5. **Scan the QR.** Scan the VietQR with at least three banking apps (closes I4-scan). Expected: each app shows the right payee, amount and reference; abandon each at the confirmation screen unless it is the one sending the real tip. Record app names and pass or fail.
6. **Manual confirmation.** The creator (owner) confirms the tip received from the creator queue. Expected: the tip moves to confirmed, the guest receipt shows it, nothing else changes, and no automatic fund movement occurs.
7. **Notification.** Expected: the creator gets the notification by email and in the in-app bell.
8. **Report, hide, appeal, decide.** A showcase is reported through the public report form. Expected: it appears in the report queue, the owner hides it (the page serves without it), the creator receives the enforcement notice and files an appeal, and the owner decides the appeal. Expected final state: the decision is recorded, the creator is notified, and a reversed decision restores the showcase.
9. **Unpublish and republish.** The creator unpublishes the page, then republishes. Expected: while unpublished it is not found; afterwards it is served again with the same content.

Then the controller reruns the read-only checks of the audit and the post-deploy checks and records the result in `docs/audits/open-findings.md`.

## Rollback

Rollback is a revert PR that sets the three switches back to `disabled`, merged and deployed like any change. It is safe only because the switch-off rehearsal passed (spec section 6.2). Config is read at process start, so the web and worker containers restart on the deploy. Preserve all domain state; rollback never edits or deletes rows.

One-switch rollback, for example tips only: a PR that sets that one switch back to `disabled` in both the web and the worker service of `compose.prod.yaml` (two lines, never one service alone) and, in the same PR, edits the tests that pin its wave 1 value, or CI fails:

- `packages/config/tests/increment-ten-wave-one.test.ts`: expect `disabled` for that switch in both services, and keep the other two at their wave 1 values.
- The older compose test for that switch: `packages/config/tests/increment-four.test.ts` ("manual-only tips in both deployed services") for `TIP_PAYMENTS_MODE`, `packages/config/tests/increment-eight.test.ts` ("deployed services enforce") for `TRUST_ENFORCEMENT_MODE`, or the `composePublishingModes` evidence in `packages/config/tests/increment-three-release-gate.test.ts` for `CREATOR_PUBLISHING_MODE` (its validator accepts `disabled` whenever web and worker agree).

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

After the revert deploys, run the post-deploy checks 1 to 3 with the expected values reversed (`disabled`), then record the rollback, the revision and the time in `docs/audits/open-findings.md`.

## Escalation and forbidden actions

Escalate to the owner at once for: a failed readiness that a restart does not fix, a revision mismatch, any observed fund movement, a policy that cannot be published, a smoke step that fails twice, or any open P1 or P2 finding.

- Do not enable any switch, or merge the switch PR, without the recorded approval for that switch.
- Do not change a setting in Coolify to diagnose a release.
- Do not edit publication, tip, penalty or appeal rows by hand.
- Do not mark the synthetic 10,000 VND tip as sent, and do not move or hold funds.
- Do not enable commissions, SePay ingress or retention enforcement as part of wave 1.
- Do not put secrets, setting values, account ids or personal data into this runbook, a PR or an audit record.
