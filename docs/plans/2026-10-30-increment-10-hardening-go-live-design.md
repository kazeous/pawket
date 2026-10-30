# Increment 10 — hardening and go-live design

Status: **approved by the owner on 2026-10-30** ("approved spec, open items: o1: us-east-1, o2 and o3 is fine"), written the
same day after a discovery session (decisions H1–H11 in §0, each answered in conversation). Open items O1–O3 are settled in
§13. Each stage still needs its own owner-approved implementation plan before any build.

Sources: foundation design `2026-08-23-pawket-mvp-foundation-design.md` §12.4, §15, §18–§20, §22.4–§22.5 and §23;
`current-plan.md` (Increment 10); `../progress/current-status.md` and `../audits/open-findings.md` as of `c85fdb3`.

## 0. Decisions from discovery (owner, 2026-10-30)

| ID | Decision |
| --- | --- |
| H1 | **Staged go-live.** Wave 1: `CREATOR_PUBLISHING_MODE=general_audience`, `TIP_PAYMENTS_MODE=manual_only`, `TRUST_ENFORCEMENT_MODE=enabled`. Wave 2: every commission switch. `SEPAY_INGRESS_MODE` stays `disabled` in both waves until I5 provider evidence exists |
| H2 | **One spec, three stages ordered by the waves**, each with its own implementation plan: Stage A (recoverable and observable, wave 1 gates, wave 1 switch-on), Stage B (storage portability), Stage C (wave 2 gates, wave 2 switch-on) |
| H3 | **The provider migration rehearsal covers object storage only** (foundation §12.4). The VM stays on Oracle. Increment 10 moves no production files; the migration job ships disabled |
| H4 | **PostgreSQL backups:** daily base backup plus continuous WAL archive, encrypted, to a dedicated **AWS S3** bucket (a different provider from the VM) |
| H5 | **Restore drill:** an automated monthly restore check that reports a metric and alerts on failure, plus one manual restore off the Oracle VM before wave 1 |
| H6 | **Alerts run on Grafana Cloud (free tier):** an agent on the VM forwards metrics, the repository's rules load into the hosted ruler, an outside check probes readiness, notices go to email and Discord |
| H7 | **I6-F1 accepted as risk:** Coolify keeps deploying on push without waiting for `main` CI. PR checks before merge remain the control |
| H8 | **Hardening scope is the wave gates only.** Every deferred item is sorted into wave 1 gate, wave 2 gate or after launch (§9); only gates are fixed in Increment 10 |
| H9 | **Live proof per wave:** the owner runs a scripted smoke test with their own accounts (including a real minimum tip in wave 1 and a real refund round trip in wave 2); agents run read-only checks before and after. Real creators come only after the smoke passes, and only creators the owner already approved |
| H10 | **Trust enforcement turns on with wave 1** (penalty ladder, appeals, help center), so community rules, the enforcement and appeals policy, I8B copy choices, R11 and R15 become wave 1 gates |
| H11 | **authentik's own backup is outside this repository and this increment.** It is an owner step in the off-VM rehearsal, because restoring Pawket without the account system leaves nobody able to sign in |

Section approvals during discovery (2026-10-30): §4 backup and restore, §5 metrics and alerts, §6 wave 1, §7 storage portability,
§8 wave 2 and §10–§11 testing and deploy safety were each approved in conversation as presented. This document writes them down;
the owner's review of this file is the approval that matters.

## 1. Purpose and success criteria

Increment 10 is the last increment before real money. It makes production recoverable and observable, proves the storage
migration path, runs the production audit deferred since 2026-10-07, and turns switches on wave by wave with recorded approvals.

Success means:

- every switch that turns on has recorded owner approval and evidence for each of its gates (§9);
- production can be restored from off-VM backups, proven monthly by an automated check and once without the Oracle VM;
- the owner is told, by email and Discord, when production is down, when backups or WAL archiving stop, when disk runs low,
  and for every existing Pawket alert rule;
- an asset can move between OCI and AWS without changing its logical identity or taking reads offline (foundation §23), proven
  on synthetic files;
- each wave's smoke test passes in production before any real creator is invited.

## 2. Scope and non-goals

In scope: §4–§8. Not in scope:

- Moving the VM, Coolify, PostgreSQL, Valkey or clamd to another provider (H3). A host move needs its own rehearsal if it is
  ever planned.
- A production OCI→AWS cutover or deleting OCI objects (H3).
- SePay activation, the I5 provider evidence, and the SePay-only deferred minors (H1).
- Retention enforcement: `RETENTION_MODE`, `PUBLIC_MEDIA_RETENTION_MODE` and `COMMISSION_FILE_RETENTION_MODE` stay
  `report_only`; enforcing each is a separate later approval.
- Deferred items sorted as "after launch" in §9 (H8).
- authentik's backup and recovery (H11), CI-gated deploys (H7), a separate staging environment.
- Everything under "Later, not scheduled" in `current-plan.md`.

## 3. Stages and order

```text
Stage A  ─ A1 backups + restore check ─┐
           A2 metrics + alerts ────────┼─ A3 wave 1 gates ─ wave 1 audit ─ wave 1 switch-on + owner smoke
                                       │
Stage B  ─ storage portability (starts once Stage A infrastructure is live; lands before wave 2 switch-on)
Stage C  ─ wave 2 gates ─ wave 2 audit ─ wave 2 switch-on + owner smoke
```

- Each stage gets its own implementation plan, written when the stage starts and reviewed by the owner (as in I7–I9).
- Owner content work for Stage C (policies, copy, storage steps S6–S16) can run while Stages A and B are built.
- Stage B is not a wave 1 gate: foundation §19 asks for the rehearsal before a provider *cutover*, and rows created during wave 1
  default to `oci` when the pointer is added.

## 4. Stage A1: database backup and restore

### 4.1 Tool and image

- **pgBackRest** for base backups, WAL archiving, point-in-time restore, repository encryption (`aes-256-cbc`) and `check`/`verify`.
- `postgres:18-bookworm` is replaced by a `pawket-postgres` image built from `ops/postgres/Dockerfile`: the same base image
  (digest-pinned, same Debian release, so collation behaviour is unchanged), plus pgBackRest from the PGDG repository that the
  official image already configures. Configuration is baked into the image; Coolify cannot mount repository files (decision
  "Coolify: no repo bind mounts").
- Secrets come from Coolify: S3 access key and secret, bucket, region, and the repository cipher passphrase (pgBackRest reads
  `PGBACKREST_*` environment variables). The passphrase is also kept in the owner's password manager; without it no backup is
  readable.
- PostgreSQL settings: `archive_mode=on`, `archive_command` = `pgbackrest --stanza=pawket archive-push %p` with asynchronous,
  compressed push, and `archive_timeout=300`. Data loss is bounded to about five minutes of committed work.
- `archive-push-queue-max` caps the local WAL queue (default 4 GiB, tuned in the plan to the disk). If S3 is unreachable long
  enough to hit the cap, pgBackRest drops queued WAL to keep the database up. That breaks point-in-time coverage until the next
  full backup, and the archive alerts (§5.3) fire long before it.
- The stanza is created once (`stanza-create`, then `check`) as a runbook step after the first deploy.

### 4.2 Schedule and retention

- A new `backup` service, built from the same image, runs only a scheduler (supercronic, pinned). It shares the
  `postgres_data` volume and a socket volume with `postgres`. Spike S-A1 (§12) proves this works under Coolify; the fallback is
  running the scheduler inside the `postgres` container.
- Weekly full backup (Sunday 02:00 Vietnam time), differential on the other days at 02:00, monthly restore check on the 1st at
  04:00. Times are configuration.
- Retention: four full backups (`repo1-retention-full=4`) with the WAL they need, so any point in about the last four weeks
  can be restored.

### 4.3 Bucket and credentials

- A dedicated bucket in the owner's AWS account in `us-east-1` (O1), with versioning, default server-side encryption,
  every public-access block on, and a bucket policy that refuses non-TLS requests.
- The VM's IAM user (`pawket-backup-vm`) may put, get, list and delete current objects in that bucket only. It is explicitly
  denied deleting object versions and changing versioning, lifecycle or bucket policy. A lifecycle rule removes noncurrent
  versions after 30 days and aborts incomplete multipart uploads after 7 days. A compromised VM can hide current backups but
  cannot destroy their history within 30 days.
- A separate read-only IAM user (`pawket-backup-restore`: get and list only) exists for restores. Its key is kept in the owner's
  password manager, not on the VM. Object lock is not used, because pgBackRest's retention expiry has to delete objects.

### 4.4 Run records and health

- New table `ops_backup_runs` (owned by the platform foundation in `packages/database`, like the operational email repository):
  `id`, `kind` (`base_full` | `base_diff` | `restore_check`), `started_at`, `finished_at`, `outcome` (`succeeded` | `failed`),
  `backup_label` (pgBackRest label, not secret), `marker_id` (restore check only), `failure_code` (closed list), `revision`.
  No free text, no paths, no credentials.
- A login role `pawket_backup_reporter` may only insert into `ops_backup_runs`, read the migrations journal row count, and
  execute `pg_switch_wal()`. The `backup` service uses it to record every run.
- The worker exports, from `ops_backup_runs`: `pawket_backup_last_success_timestamp_seconds{kind}` and
  `pawket_backup_last_outcome{kind}`; from `pg_stat_archiver` and the current WAL position:
  `pawket_postgres_wal_archived_last_timestamp_seconds`, `pawket_postgres_wal_archive_failed_last_timestamp_seconds` and
  `pawket_postgres_wal_unarchived_segments`. These read-only queries never affect worker readiness (same rule as R13).

### 4.5 Monthly restore check

1. Record a `restore_check` start row (its id is the marker), call `pg_switch_wal()`, and wait until that segment is archived.
2. Restore the latest backup and the archived WAL into a scratch directory on an ephemeral volume.
3. Start a throwaway PostgreSQL on it with `listen_addresses=''` (socket in the scratch directory, no TCP), recover to the end of
   the archive.
4. Require: recovery finished without error; the marker row is present (this proves the full chain from base backup through
   the latest WAL); the migrations journal count equals production's count at step 1; an active owner grant exists;
   `pgbackrest verify` reports no errors.
5. Stop the throwaway instance, delete the scratch data, record `succeeded` or `failed` with a closed failure code.

The check never connects the restored copy to anything and never writes to production except its own run rows.

### 4.6 Off-VM rehearsal (once, before wave 1)

Runbook `ops/runbooks/database-backup-restore.md`. The owner builds the image locally at the deployed revision and restores the
latest backup on Docker Desktop, using only the restore credentials and passphrase from the password manager, then repeats the
§4.5 checks by hand. This proves the backups are recoverable without the Oracle VM and that the passphrase exists elsewhere.

The restored copy holds production personal data. It is owner-run only, kept on an encrypted disk, deleted after the rehearsal,
and never read by agents or copied into the repository. Evidence (time, backup label, marker check, migration count, no
contents) goes to `../audits/open-findings.md` under its own environment heading.

The same runbook carries the owner step from H11: confirm authentik has its own working off-VM backup.

## 5. Stage A2: metrics and alerts

### 5.1 Agent

- A new `alloy` service runs Grafana Alloy from an image built from `ops/alloy/Dockerfile` (digest-pinned base, `config.alloy`
  baked in). It is excluded from the Coolify health check and nothing depends on it; its failure never affects web or worker.
- It scrapes web `http://web:3000/api/metrics` and worker `http://worker:9464/metrics` every 60 s over the internal network with
  the existing `METRICS_TOKEN`, and remote-writes to Grafana Cloud with a token scoped to writing metrics only (Coolify secret).
- VM metrics (CPU, memory, load, filesystem) come from Alloy's built-in Unix exporter through read-only host mounts of `/proc`,
  `/sys` and `/`. These are host paths, not repository files; spike S-A2 proves Coolify accepts them.
- Only `pawket_*`, `up` and the VM metric families are forwarded; everything else is dropped at the agent. All Pawket labels are
  bounded enums or route templates with no personal data. `pawket_refund_liability_outstanding_vnd` is an aggregate business
  figure and is forwarded; the owner's Grafana Cloud account must have MFA on.
- The free tier's active-series limit is measured in spike S-A3. If the HTTP latency histograms push past it, their buckets are
  reduced, not the alert metrics.

### 5.2 Rules, checks and contacts

- `ops/alerts/pawket.rules.yml` stays the source of truth. A CI job on pushes to `main` that change `ops/alerts/**` syncs the
  rules to the Grafana Cloud ruler (namespace `pawket`), after the existing rule validation passes, with a token that can only
  write rules (GitHub secret).
- Grafana Cloud Synthetic Monitoring probes `https://pawket.kazeous.com/api/health/ready` every 2 minutes from two locations
  and alerts after three consecutive failures. It is configured in Grafana Cloud and documented in the runbook.
- Contact points: email to the owner and a webhook into a private, owner-only channel of the Pawket Discord server. Alerts are
  grouped by rule, repeat every 4 hours while firing, and resolved notices are sent. Addresses and webhook URLs live in Grafana
  Cloud only, never in the repository.

### 5.3 New alert rules

| Rule | Fires when |
| --- | --- |
| `PawketMetricsAbsent` | no `up` sample for web or worker for 5 minutes (dead VM, stopped agent or crashed service) |
| `PawketHostDiskLow` / `PawketHostDiskCritical` | root filesystem below 15% / 5% free for 10 minutes |
| `PawketWalArchiveFailing` | the last archive failure is newer than the last success for 5 minutes |
| `PawketWalArchiveStale` | more than one WAL segment waits for archiving for 15 minutes |
| `PawketBackupStale` / `PawketBackupFailed` | no successful base backup in 26 hours / the last base backup failed |
| `PawketRestoreCheckStale` / `PawketRestoreCheckFailed` | no successful restore check in 35 days / the last one failed |

Every new rule gets cases in `ops/alerts/pawket.rules.test.yml`.

### 5.4 Proof

Closes finding I3-alerts: a temporary always-firing rule in a test group proves delivery to email and Discord and is then
removed. The synthetic check is proven by its own result history. Neither touches Pawket's production state. Evidence goes to
`../audits/open-findings.md` with revision and time.

## 6. Stage A3: wave 1 gates, audit and switch-on

### 6.1 Switches

Turned on: `CREATOR_PUBLISHING_MODE=general_audience`, `TIP_PAYMENTS_MODE=manual_only`, `TRUST_ENFORCEMENT_MODE=enabled`.
Unchanged: every commission switch `disabled`, `SEPAY_INGRESS_MODE=disabled`, retention modes `report_only`, both notification
switches already `enabled`.

### 6.2 Gates

The wave 1 rows of §9, in four groups:

- **Infrastructure:** §4 and §5 live with evidence; the off-VM rehearsal done; one restore check succeeded in production.
- **Engineering (the only product code in A3):**
  - R15: a penalty that keeps failing to expire is reported through scan health instead of taking worker readiness down (which
    also blocks web from starting). Same pattern as R13.
  - R11: the locked-account "send a new link" response takes the same time whether or not the address matches.
  - Switch-off rehearsal: integration tests prove that turning each wave 1 switch off again with live-shaped data is safe
    (published pages and showcases stop being served, open tip intents still expire, enforcement deadlines honour the pause).
    The R21 consequence (with enforcement off, an active capability penalty cannot be lifted until expiry) is either fixed or
    accepted by the owner before switch-on.
  - Platform terms and privacy notice publication as in-app policy versions (O2).
- **Owner content and acceptances:** community rules and the enforcement and appeals policy published on `/admin/policies`
  (drafts exist); I8B copy choices O1–O7; the I2 Gate 4 acceptances (SMTP, bot and password-abuse controls, operating bank
  ownership and access, deposit, refund, reconciliation, liability, accounting and legal handling, privacy and retention, the
  production business-calendar snapshot, owner bootstrap and MFA-recovery rehearsal); tip disclosure acceptance; platform
  terms and privacy notice text (O2); the decisions on the Stage B spec deviations listed in §9.
- **Public media storage (open since I3):** private, versioned OCI buckets; separate least-privilege credentials; CORS for the
  exact app origin; the derivative backup and restore rehearsal in `ops/runbooks/public-media-backup-restore.md`.

### 6.3 Discovery findings that feed wave 1

Local source review at `c85fdb3`, 2026-10-30; recorded in `../audits/open-findings.md`:

- Creator onboarding has no mode switch. The receiving-account proof deposit only starts when the owner issues the challenge from
  the admin route (step-up required), so it is owner-gated, not switch-gated. The audit confirms whether any challenge exists in
  production; the deposit and refund acceptances stay wave 1 gates.
- The creator application asks applicants to accept "Chính sách quyền riêng tư v1" and the creator terms, but no page publishes
  either text. Wave 1 gate (O2).

### 6.4 Audit

A read-only production audit on the exact candidate revision, covering I1–I4, the owner tip policy, the I8 Stage B pages and
APIs, I9 and authentik, using the method in `../audits/open-findings.md` and `../audits/scripts/increment6-production-check.sh`.
It includes the I6-F2 container-order check and a `pnpm audit` of production dependencies (no unaccepted high or critical
advisory). Results are recorded with revision, time and severity. An open P1 or P2 finding blocks the switch.

### 6.5 Switch-on, smoke and rollback

1. A PR flips the three switches in `compose.prod.yaml`. It merges only after the owner's approval for each switch is recorded
   in `../decisions/active-decisions.md` (switch, date, the owner's words).
2. After the deploy: read-only check of health, revision match and the switch values inside the running containers.
3. Owner smoke (script in `ops/runbooks/go-live.md`): a brand-new account signs up through the Pawket flow; the owner's
   non-owner account publishes a page; a guest sends a real 10,000 VND tip to the owner's own receiving account; the VietQR is
   scanned with at least three banking apps (closes I4-scan); the owner confirms the tip manually; the notification arrives by
   email and in-app; a showcase is reported, hidden, appealed and the appeal decided; the page is unpublished and republished.
4. Agents rerun the read-only checks. Then real creators, only ones the owner already approved.

Rollback is a revert PR that turns the switches off. It is safe only because the switch-off rehearsal (§6.2) passed.

## 7. Stage B: storage portability

### 7.1 Backend pointer

- An expand-only migration adds one backend column (closed set `oci` | `aws`, `not null`, default `oci`) per object
  reference, because one row can point at objects on two providers during a move:
  - durable, migrated by the job: the normalized master on `public_media_assets`, each `public_media_derivatives` row, and
    the clean object on `commission_files`;
  - transient, recorded at upload and never migrated: the public-media source (deleted after processing, `source_deleted_at`)
    and the commission-file quarantine object (2-day lifecycle).
- Existing rows become `oci` with no data move. New uploads take the configured write backend, and an in-flight upload keeps
  the backend it was written to, so changing the write backend never strands a file mid-processing.

### 7.2 Configuration and routing

- Each storage role (public media, commission files) gets an optional AWS backend block next to the existing OCI settings, with
  its own web and worker credentials (the S8 split), plus `PUBLIC_MEDIA_WRITE_BACKEND` and `COMMISSION_FILES_WRITE_BACKEND`
  (default `oci`). Configuration refuses an unknown or unconfigured write backend.
- The storage port resolves a client per row from `storage_backend`. Reads, signed downloads and deletes route by the row, so
  both providers serve at the same time. AWS is native S3; the existing S3 client mostly needs configuration
  (virtual-hosted addressing, no custom endpoint).
- The existing storage tests become one contract suite run per backend: on MinIO in CI, on real OCI and AWS buckets in the
  rehearsal.

### 7.3 Migration job

A worker job behind `STORAGE_MIGRATION_MODE` (`disabled` by default; production refuses anything else without both backends
configured). It is resumable, batched and rate-limited, and its direction is configuration. Per object:

1. Copy the pinned source version to the target backend under the same logical key.
2. Read the copy back and compare byte size and SHA-256 with the row. Commission files and derivatives store a hash;
   normalized masters do not, so the job hashes the pinned source version before copying.
3. In one transaction, set `storage_backend` and the target version id, only if the row is unchanged since step 1.
4. Write an audit row (asset id, from, to, outcome; no keys or URLs).

Rollback is the same job pointed back at `oci` while the source copies exist. Deleting source objects is not automated: it is a
later runbook step after a rollback window, a backup check and owner approval (foundation §12.4 step 7).

### 7.4 Rehearsal

Synthetic files only, from a local stack against real OCI and AWS rehearsal buckets, with no production database involved. It
proves copy, verify, pointer switch, reads from both providers during the move, a forced mismatch being refused, and rollback.
Evidence goes to `../audits/open-findings.md` under a local heading.

## 8. Stage C: wave 2 gates, audit and switch-on

### 8.1 Switches

`COMMISSION_INTAKE_MODE`, `COMMISSION_PAYMENTS_MODE=manual_only` (SePay stays closed), `COMMISSION_FILES_MODE`, and
`COMMISSION_FULFILLMENT_MODE` together with `COMMISSION_RESOLUTION_MODE` (R31). P9 is already satisfied (`NOTIFICATIONS_MODE` on).

### 8.2 Gates

The wave 2 rows of §9:

- **Owner content and acceptances:** commission and refund policy published with its separate legal review; the I6 open items
  (minimum-commission text, artist terms, paid-order retention, support and dispute owner); the I7 copy recheck on real
  screens; one vocabulary decision covering I7-vocab, I8-copy, I9B D1–D3 and the three `order_closed` variants; S13 approval of
  what synthetic data the smoke may create.
- **Commission file storage:** owner steps S6–S16 (buckets, credential split, lifecycle, OCI compatibility proof, a 250 MiB
  single-PUT upload, clamd health with fresh signatures).
- **Engineering:** the wave 2 rows of §9, and an independent review of the I6 commission code, which never had one.
- **Switch-off rehearsal with live orders:** turning intake or payments off never strands a paid order; fulfilment and
  resolution only switch off together.
- Stage B merged and its rehearsal passed.

### 8.3 Audit, switch-on and smoke

A read-only audit of I6, I7 and I8 Stages A and B on the candidate revision, the same way as §6.4. Then a switch-on PR with
the owner's recorded approval per switch, the read-only post-deploy check, and an owner smoke with two of the owner's accounts:
request, quote, a small real payment confirmed manually, a draft upload passing the scan, final delivery, completion; one
cancellation with a real refund through the buyer's refund VietQR; and the first real Discord notice DM (the step I9 could not
test). Real creators follow, as in wave 1.

## 9. Deferred-item triage

Sources: `../progress/current-status.md` and `../audits/open-findings.md` at `c85fdb3`. W1 = wave 1 gate, W2 = wave 2 gate,
After = after launch (stays listed, not fixed in Increment 10), None = belongs to SePay or needs no action.

| Item | Bucket | Note |
| --- | --- | --- |
| I3-alerts (alerts not loaded) | W1 | §5 |
| I2-recovery (no pre-0039 backup) | W1 | Covered by §11: verified backup before risky deploys |
| I6-F1 deploy not gated on CI | None | Accepted (H7) |
| I6-F2 web before worker | W1 | Confirm in the §6.4 audit |
| I6-F3 commission sign-in drops `returnTo` | W2 | |
| I4-scan banking-app QR evidence | W1 | Wave 1 smoke |
| I4 manual-confirmation rehearsal, disclosures, abuse/support/monitoring owners | W1 | Owner acceptances and smoke |
| I3 storage, IAM, derivative restore, ingress isolation, report-queue rehearsal | W1 | §6.2 public media storage; report queue in the smoke |
| I2 Gate 1 rejection cooldown and reopen | W1 | Local suite evidence; no production record is created |
| I2 Gate 2 provider-link journeys, second-identity authorization matrix | W1 | Re-scoped to authentik; matrix from the integration suites, spot-checked in the smoke |
| I2 Gate 3 no-real-funds creator and payment evidence | W1 | Local evidence plus the read-only audit; the synthetic 10,000 VND obligation is never marked sent |
| I2 Gate 4 owner acceptances | W1 | §6.2 |
| I2 Gate 5 acceptance-matrix alignment | W1 | Retention enforcement stays a separate decision |
| I5 SePay contract and provider evidence | None | SePay stays closed (H1) |
| I5 unfinished independent review | None | With SePay |
| I6 independent review | W2 | §8.2 |
| I7-prereq S6–S16 | W2 | §8.2 |
| I7-copy, I7-vocab, I8-copy | W2 | One vocabulary decision |
| I8B-copy O1–O7 | W1 | H10 |
| I9 Stage A copy choices (`order_closed` variants, `refund_settled`, tone) | W2 | Part of the vocabulary decision |
| I9B-copy D1–D3 | W2 | Already live; folded into the vocabulary decision |
| I8B-risk R11 | W1 | §6.2 |
| I8B-risk R15 | W1 | §6.2 |
| R21 consequence (enforcement off blocks lifting) | W1 | Fix or accept before switch-on (§6.2) |
| Stage B spec deviations: penalty expiry writes no admin audit row; `lift` can undo a removal outside the appeal path; reversing an expired penalty keeps `expired` | W1 | Owner accepts or asks for a fix |
| Stage B deviation: a suspended buyer's pending proposals are not lapsed | W2 | Proposals exist only with commissions |
| Stage A lock order (never the commission fence after the user row) | W1 | Confirm with a test that the Stage B writers honour it |
| Before live SePay wiring (four provider-event items) | None | SePay |
| One failing row aborts the whole resolution scan | W2 | One bad order would stall every deadline |
| Late-claim button ignores the 30-day window | W2 | Misleads a party on a live order |
| Paused correction window shown as expired | W2 | Same |
| `disputeTriggerEndsAt` exclusive vs inclusive | W2 | Party rights depend on it |
| Evidence upload gated on fulfilment mode only | W2 | |
| Review panel keys file handling on title copy | W2 | Breaks when the vocabulary decision changes copy |
| Hidden files still expose sha256, size and type to parties | W2 | Files exist only with commissions |
| Raw ISO timestamps on owner screens; duplicate not-accepting alert; version-conflict text lost on remount | After | Owner-facing or cosmetic |
| Case/owner API minors (free-text reasons, raw 23514, idempotency scope, two creator locks, owner session ids, 503 mapping) | After | |
| N+1 reads (resolution overdue count, party warnings, package checks); missing refund purge index | After | |
| Refusal tests without message assertions; refund-port cursor test; service-helper rollback test | After | |
| I9 follow-ups: kind/category validator, metric labels, message-count race, stale clock bounds, telemetry precision | After | |
| Trust minors: fence key copied, cross-domain reads, restored hides counted, penalty events not version-bound, policy error copy | After | |
| Disabled outline buttons fail contrast while loading | After | Accessibility follow-up |
| Browser tests reading consumed bodies; flaky reference-files test; local worker crash | After | Fix if they flake |
| Braces advisory exception | W1, W2 | Re-check with `pnpm audit` in each wave's audit |
| `.gitattributes` for `clamd.conf`; `.superpowers/sdd/` cleanup; host and local-stack housekeeping | After | Owner or housekeeping |
| Real email via nodemailer 10; first brand-new sign-up; admin-assisted recovery | W1 | Wave 1 smoke and the MFA-recovery rehearsal |

## 10. Testing

- New code is test-first: the backup-health exporter (`ops_backup_runs` and WAL status), the R15 readiness change, the R11
  constant-time response, the switch-off rehearsals, backend routing, the migration job (integration on MinIO with two buckets
  standing in for two providers, including a forced checksum mismatch and a concurrent row change), and configuration refusals.
- A CI backup round trip: pgBackRest backs up to MinIO, more rows are written, and a point-in-time restore must contain exactly
  the expected rows; the §4.5 checks run against it.
- `scripts/validate-coolify-compose.mjs` covers the new services (`postgres` on the custom image, `backup`, `alloy`): no
  repository-file bind mounts, healthchecks where required, every required setting declared, build-time settings marked.
- Alert rules: every new rule has cases in `pawket.rules.test.yml`; `validate-prometheus-rules` keeps running.
- Evidence goes to `../audits/open-findings.md`, local and production apart, each with revision, time and severity. Never
  secrets, signed URLs, backup contents or screenshots.

## 11. Deploy safety and rollback

- The PostgreSQL image swap is the riskiest deploy here, because Coolify removes old containers before the new ones are up
  (memory "Coolify: no repo bind mounts"). It ships alone, after a verified Coolify volume backup of `postgres-data`, with the new
  image already proven locally on a data directory created by the current `postgres:18-bookworm` image. Rollback is reverting
  to `postgres:18-bookworm`: same major version and Debian release, and the archive settings are configuration only.
- `backup` and `alloy` are excluded from the Coolify health check and nothing depends on them, so their failure cannot block a
  deploy; their alerts report it.
- New settings that Compose requires with `:?` must be available at build time in Coolify (memory "Coolify build-time env").
- Every switch-on is a revert-able PR. A switch turns off only by the rehearsed path (§6.2, §8.2); R31 holds throughout.

## 12. Risks and spikes (first tasks of the Stage A plan)

| ID | Question | Fallback |
| --- | --- | --- |
| S-A1 | Can pgBackRest back up from a sibling container sharing the data and socket volumes under Coolify (same UID, same paths)? | Scheduler inside the `postgres` container |
| S-A2 | Does Coolify accept read-only host mounts of `/proc`, `/sys` and `/` for Alloy? | Disk and memory from a worker-side probe of its own filesystem plus PostgreSQL size metrics |
| S-A3 | How many active series do web and worker expose, against the free-tier limit? | Reduce histogram buckets; then drop non-alert series |

Other risks: Grafana Cloud free-tier terms change (fallback: self-hosted Prometheus and Alertmanager plus an external uptime
check, the option not chosen in H6); long S3 outages fill the WAL queue (§4.1 cap and alerts); the off-VM rehearsal places
production personal data on the owner's machine (§4.6 handling rules); AWS cost is small but non-zero.

## 13. Open items (settled by the owner, 2026-10-30)

- **O1** The backup bucket is in `us-east-1`. Backups of personal data then sit outside Vietnam (any non-Vietnam region would),
  so the cross-border transfer is named in the I2 Gate 4 privacy and retention acceptance.
- **O2** Platform terms and privacy notice are published in-app: `privacy` and `creator_terms` become policy kinds published
  through the existing `/admin/policies` flow and shown under `/help/policies`, so each acceptance points at a published
  version (small wave 1 code). The owner provides the Vietnamese text and decides on legal review.
- **O3** Default times kept: base backups at 02:00 and the monthly restore check at 04:00 Vietnam time (§4.2).

## 14. Documentation and runbooks

- Decisions H1–H11 and the O1–O3 answers are recorded in `../decisions/active-decisions.md`.
- New runbooks: `ops/runbooks/database-backup-restore.md` (stanza creation, restore check, off-VM rehearsal, authentik step),
  `ops/runbooks/alerting.md` (Grafana Cloud setup, tokens, contact points, rule sync, test alert), `ops/runbooks/storage-migration.md`
  (backends, job, rehearsal, rollback, source deletion), `ops/runbooks/go-live.md` (per-wave approvals, switch-on, smoke scripts,
  rollback).
- `../plans/current-plan.md`, `../progress/current-status.md` and `../audits/open-findings.md` are updated in place as stages
  progress; each stage's implementation plan is saved beside this spec.
