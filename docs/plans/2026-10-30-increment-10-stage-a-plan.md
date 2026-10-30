# Increment 10 Stage A — recoverable, observable, wave 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> Owner's working pattern (`current-plan.md`): Codex implements each task with **no git writes**; Claude reviews, runs the real suites and commits. "Commit" steps below are the controller's.

**Goal:** Make production restorable (pgBackRest to encrypted AWS S3 with a monthly restore check) and observable (Grafana Cloud alerts), close the wave 1 engineering gates, and prepare the wave 1 switch-on.

**Architecture:** A `pawket-postgres` image adds pgBackRest to the unchanged Postgres 18 base and archives WAL; a sibling `backup` service runs scheduled backups and the restore check and records each run in `ops_backup_runs` through an insert-only role; the worker turns those rows and Postgres archive status into metrics. A Grafana Alloy service forwards metrics to Grafana Cloud, where the repository's rules run and notify. Wave 1 gates are small code changes (R11, R15, tip expiry while off, published privacy and creator terms) plus a draft switch PR that merges only on recorded owner approval.

**Tech Stack:** PostgreSQL 18 (official `bookworm` image), pgBackRest (PGDG), supercronic, Grafana Alloy, mimirtool, TypeScript/Drizzle/Vitest, Next.js 16 (`after`), promtool, GitHub Actions, Docker Compose under Coolify.

**Spec:** `docs/plans/2026-10-30-increment-10-hardening-go-live-design.md` (approved 2026-10-30; decisions H1–H11, O1–O3). Read §4, §5, §6, §9–§12 before any task.

## Global Constraints

- Every switch keeps its current value until Task 14 merges with recorded owner approval. `SEPAY_INGRESS_MODE=disabled`; retention modes stay `report_only`.
- Wave 1 values: `CREATOR_PUBLISHING_MODE=general_audience`, `TIP_PAYMENTS_MODE=manual_only`, `TRUST_ENFORCEMENT_MODE=enabled`.
- Backups: bucket in `us-east-1`; `archive_timeout=300`; `archive-push-queue-max=4GiB`; `repo1-retention-full=4`; `repo1-cipher-type=aes-256-cbc`; full Sunday 02:00, differential Monday–Saturday 02:00, restore check 04:00 on the 1st, all `CRON_TZ=Asia/Ho_Chi_Minh`.
- Postgres 18 official image: `PGDATA=/var/lib/postgresql/18/docker`, volume mounted at `/var/lib/postgresql` (unchanged), socket `/var/run/postgresql`.
- New Compose settings use optional interpolation `${NAME:-}` or `${NAME:-default}`, never `:?` (memory "Coolify build-time env"). No repository-file bind mounts (memory "Coolify: no repo bind mounts"); the only bind mounts allowed are Alloy's absolute host paths `/proc`, `/sys`, `/`.
- Pin every container image by tag and `@sha256` digest, and every downloaded binary by version and checksum, resolved at implementation time and recorded in the task report.
- Metric labels are bounded enums; no personal data, keys, paths or URLs in metrics, logs or `ops_backup_runs`. Rule `expr:` is one line, uses no `=~` inside braces, and every rule has `severity` and an existing `runbook:` file (`packages/observability/tests/alert-rules.test.ts`).
- Each new migration bumps every hard-coded journal count (`grep -rnE "\b62\b" packages/database/tests` today: `creator-migrator`, `payments-migrator`, `public-media-schema` integration suites).
- UI copy Vietnamese; docs, runbooks and code comments English. New Vietnamese strings are listed in the task report for the owner's copy review.
- Secrets live only in Coolify, GitHub secrets or the owner's password manager; never in the repository, test output or evidence.
- `apps/web/AGENTS.md`: read the bundled Next.js docs (`node_modules/next/dist/docs/`) before using a Next API.

## Review Focus

1. **Backups switched on with a missing or wrong S3 setting** must fail loudly (archive command non-zero, alert), never skip silently. Pinned in Task 7 (`archive-push refuses when enabled without a bucket`).
2. **Restore check and a scheduled backup at the same time** must serialize, not corrupt either. Pinned in Task 7 (`full backup and restore check started together both succeed`).
3. **Worker database role without `pg_monitor`** (non-superuser `DATABASE_URL`) must only zero `pawket_backup_health_read_ok`, never readiness. Pinned in Task 3 (`a failing reader … keeps readiness ready`).
4. **A restore check that fails midway** must still delete the restored production copy. Pinned in Task 7 (`a failed restore check records restore_failed and leaves the scratch volume empty`).
5. **A creator submits while privacy or creator terms are unpublished** must get a clear refusal, never an acceptance bound to no published text. Pinned in Task 11 (`submit refuses with policies_unpublished`).

---

## Release units and owner steps

Each unit is its own branch from current `main` and its own PR (memory: never `gh pr merge --auto`; run gitleaks before push).

| Unit | Tasks | Deploy notes |
| --- | --- | --- |
| A1 `claude/i10-a1-backup-health` | 2, 3, 4, 5, 6 | Ordinary deploy. Metrics read zero until backups run |
| A2 `claude/i10-a2-postgres-backup` | 7, 8 | **Ships alone** after OS-1. Postgres restarts once on the new image with `PAWKET_BACKUP_MODE=disabled` |
| A3 `claude/i10-a3-alerting` | 9, 10 | Ordinary deploy; Alloy idles until OS-4 |
| A4 `claude/i10-a4-wave-one-gates` | 11, 12, 13 | Ordinary deploy; creator applications are refused until OS-6 publishes the two policies |
| A5 `claude/i10-a5-wave-one-switches` | 14 | Draft PR; merges only after OS-7 to OS-11 |

Owner steps (OS) the plan depends on, in order:

- **OS-1** (before A2 deploys): trigger the Coolify volume backup of `postgres-data`, confirm the archive and S3 object exist, record time and size (spec §11).
- **OS-2** (after A2): create the `us-east-1` bucket and the two IAM users exactly as `ops/runbooks/database-backup-restore.md` says; store keys and the cipher passphrase in the password manager.
- **OS-3** (after OS-2): set the `PAWKET_BACKUP_*` settings in Coolify, set `PAWKET_BACKUP_MODE=enabled`, redeploy, run `pawket-backup stanza-create`, a first `pawket-backup full`, and a manual `pawket-restore-check`; send the controller the `ops_backup_runs` rows (no contents).
- **OS-4** (after A3): Grafana Cloud stack with MFA, metrics-write and rules-write tokens, synthetic check, contact points; Coolify and GitHub secrets; first rule sync; test alert (runbook `alerting.md`).
- **OS-5**: off-VM restore rehearsal and the authentik backup confirmation (`database-backup-restore.md`).
- **OS-6** (after A4): publish community rules, enforcement and appeals policy, privacy notice and creator terms on `/admin/policies`.
- **OS-7**: I8B copy choices O1–O7; decisions on R21 and the Stage B spec deviations (spec §9); I2 Gate 4 acceptances including the `us-east-1` cross-border note (O1); tip disclosure acceptance.
- **OS-8**: public media storage evidence (spec §6.2) per `ops/runbooks/public-media-backup-restore.md`.
- **OS-9**: Coolify has every setting the wave 1 modes require (Task 14 lists them).
- **OS-10**: read-only wave 1 production audit by the controller (spec §6.4), findings in `docs/audits/open-findings.md`.
- **OS-11**: approval per switch recorded in `docs/decisions/active-decisions.md`; then merge A5, post-deploy checks, smoke per `ops/runbooks/go-live.md`.

---

### Task 1: Spikes S-A1 to S-A4 (local, throwaway)

**Files:**
- Modify: this plan, a new final section `## Spike results` (the only kept output; prototype files stay in the scratchpad)

**Interfaces:**
- Produces: confirmed values used by Tasks 7–9 (PGDATA path, socket trust, s3mock HTTPS behaviour, Alloy filesystem labels, series count). A failed spike stops the plan: report the fallback (spec §12) to the owner before Task 7 or 9 starts.

- [ ] **Step 1: S-A1 sibling backup.** In a scratch Compose project, build `postgres:18-bookworm` plus `pgbackrest` from PGDG; run `postgres` with volumes `data:/var/lib/postgresql`, `sock:/var/run/postgresql`, and a second container from the same image as user `postgres` with the same three volumes plus a spool volume. From the second container run `pgbackrest stanza-create`, `backup --type=full`, then `restore` into a scratch path.
  Expected: all succeed; `ls /var/lib/postgresql/18/docker/PG_VERSION` exists; `psql -h /var/run/postgresql -U <POSTGRES_USER> -c 'select 1'` connects without a password (socket trust).
- [ ] **Step 2: S-A4 S3 test server.** Repeat step 1 against `adobe/s3mock:5.2.0` on its HTTPS port 9191 with `repo1-storage-verify-tls=n`, `repo1-s3-uri-style=path`.
  Expected: pgBackRest backs up and restores. If not, try a digest-pinned MinIO with a self-signed certificate and record which one Task 7 uses.
- [ ] **Step 3: S-A2 Alloy host mounts.** Run `grafana/alloy` with `/proc:/host/proc:ro`, `/sys:/host/sys:ro`, `/:/host/root:ro,rslave` and the Unix exporter (`procfs_path`, `sysfs_path`, `rootfs_path`).
  Expected: `node_filesystem_avail_bytes{mountpoint="/"}` appears. Record the exact `mountpoint` and `fstype` labels (Task 4 rules use `mountpoint="/"`).
- [ ] **Step 4: S-A3 series count.** Start the local stack (`compose.dev.yaml`), then `curl -s -H "Authorization: Bearer $METRICS_TOKEN" http://127.0.0.1:3000/api/metrics | grep -vc '^#'` and the same for the worker on 9464.
  Expected: a number well under the free-tier active-series limit (record the limit from Grafana's current pricing page). Production is re-measured in OS-4.
- [ ] **Step 5: Owner production facts (read-only, via Coolify terminal).** Ask the owner for `select version();` and `select rolsuper from pg_roles where rolname = current_user;` using the app's `DATABASE_URL`.
  Expected: Postgres 18.x (Task 7's base digest must not be an older minor); `rolsuper = t` (else Task 3's reader needs `GRANT pg_monitor` in Task 2's migration).
- [ ] **Step 6: Record results** in `## Spike results` (values only, no secrets) and commit with the plan.

### Task 2: `ops_backup_runs`, reporter role and health reader

**Files:**
- Create: `packages/database/src/schema/ops-backup-runs.ts`, `packages/database/src/backup-health-repository.ts`, `packages/database/migrations/0062_increment_10_backup_runs.sql` (+ drizzle snapshot/journal via `db:generate`)
- Modify: `packages/database/src/schema/index.ts`, `packages/database/src/index.ts`, the three migrator suites (62 → 63)
- Test: `packages/database/tests/backup-health.integration.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const BACKUP_RUN_KINDS = ["base_full", "base_diff", "restore_check"] as const;
  export type BackupRunKind = typeof BACKUP_RUN_KINDS[number];
  export type BackupHealth = Readonly<{
    runs: Readonly<Record<BackupRunKind, Readonly<{ lastSuccessAt: Date | null; lastOutcome: "succeeded" | "failed" | null }>>>;
    walArchive: Readonly<{ lastArchivedAt: Date | null; lastFailedAt: Date | null; readySegments: number }>;
  }>;
  export async function readBackupHealth(db: PawketDatabase): Promise<BackupHealth>;
  ```
  Table `ops_backup_runs`: `id uuid pk` (no default; the writer supplies it, because an insert-only role cannot use `RETURNING`), `kind text` in (`base_full`,`base_diff`,`restore_marker`,`restore_check`), `started_at`, `finished_at` (timestamptz, not null, `finished_at >= started_at`), `outcome text` in (`succeeded`,`failed`), `backup_label text null` (`^[0-9]{8}-[0-9]{6}F(_[0-9]{8}-[0-9]{6}[DI])?$`), `marker_id uuid null`, `failure_code text null` in (`not_configured`,`backup_failed`,`archive_timeout`,`restore_failed`,`recovery_failed`,`marker_missing`,`migrations_mismatch`,`owner_missing`,`verify_failed`), `revision text not null` (`^[0-9a-f]{40}$` or `local`), `created_at default now()`. Checks: `failure_code is not null` ⇔ `outcome = 'failed'`; `kind = 'restore_check' and outcome = 'succeeded'` ⇒ `marker_id is not null`; `marker_id` only on `restore_check`. Index on `(kind, finished_at desc)`.
  `restore_marker` rows are written by the restore check (Task 7) and are never exported.
  Role `pawket_backup_reporter` (LOGIN, no password, so socket-only via trust): `INSERT` on `ops_backup_runs`; `USAGE` on schema `drizzle`; `SELECT` on `drizzle.__drizzle_migrations`; `EXECUTE` on `pg_switch_wal()`. Created idempotently (`DO $$ … IF NOT EXISTS … $$`) because roles are cluster-wide.

- [ ] **Step 1: Write the failing tests**
  ```ts
  test("reports no runs and a readable archive status on an empty table", async () => {
    const health = await readBackupHealth(db);
    expect(health.runs.base_full).toEqual({ lastSuccessAt: null, lastOutcome: null });
    expect(Number.isSafeInteger(health.walArchive.readySegments) && health.walArchive.readySegments >= 0).toBe(true);
  });
  test("reports the latest success and the latest outcome per kind and ignores restore markers", async () => {
    // insert base_full succeeded finished t1, base_full failed (backup_failed) finished t2 > t1, restore_marker succeeded t3
    expect(health.runs.base_full).toEqual({ lastSuccessAt: t1, lastOutcome: "failed" });
    expect(health.runs.restore_check).toEqual({ lastSuccessAt: null, lastOutcome: null });
  });
  test("the reporter role can insert runs but cannot read, change or delete them", async () => {
    // SET ROLE pawket_backup_reporter: insert succeeds; select/update/delete on ops_backup_runs reject with SQLSTATE 42501
  });
  test("the reporter role can count migrations and switch WAL, nothing else", async () => {
    // SET ROLE: select count(*) from drizzle.__drizzle_migrations returns a positive integer (no fixed number: later migrations change it);
    // select pg_switch_wal() succeeds; select from identity_users rejects 42501
  });
  test("constraints refuse a failed run without a code, a succeeded restore check without a marker, and an unknown kind", async () => { /* 23514 each */ });
  ```
- [ ] **Step 2: Run** `corepack pnpm test:integration packages/database/tests/backup-health.integration.test.ts` — Expected: FAIL (table and module missing).
- [ ] **Step 3: Implement** the schema file, run `corepack pnpm --filter @pawket/database db:generate --name increment_10_backup_runs`, rename to `0062_increment_10_backup_runs.sql` if needed, append the role statements after a `--> statement-breakpoint`. `readBackupHealth` reads the latest row and latest succeeded row per exported kind, `pg_stat_archiver.last_archived_time/last_failed_time`, and `count(*) from pg_ls_archive_statusdir() where name like '%.ready'`. If Task 1 step 5 found `rolsuper = f`, add `GRANT pg_monitor TO CURRENT_USER` to the migration.
- [ ] **Step 4: Bump** every migration journal count from 62 to 63.
- [ ] **Step 5: Run** the new test file and `corepack pnpm test:integration packages/database` — Expected: PASS.
- [ ] **Step 6: Commit** `feat(database): record backup runs and read backup health`.

### Task 3: Worker backup-health metrics

**Files:**
- Modify: `packages/observability/src/metrics.ts`, `apps/worker/src/worker-runtime.ts`
- Test: `packages/observability/tests/backup-health-metrics.test.ts`, `apps/worker/tests/backup-health-worker.test.ts`

**Interfaces:**
- Consumes: `readBackupHealth`, `BackupHealth` (Task 2).
- Produces:
  ```ts
  export type BackupHealthMetricsInput = Readonly<{
    runs: Readonly<Record<"base_full" | "base_diff" | "restore_check", Readonly<{ lastSuccessSeconds: number | null; lastOutcome: "succeeded" | "failed" | null }>>>;
    walArchive: Readonly<{ lastArchivedSeconds: number | null; lastFailedSeconds: number | null; readySegments: number }>;
  }>;
  export function setBackupHealthMetrics(input: BackupHealthMetricsInput): void;
  export function setBackupHealthReadMetric(ok: boolean): void;
  ```
  Gauges: `pawket_backup_last_success_timestamp_seconds{kind}` (null → 0), `pawket_backup_last_outcome{kind}` (succeeded 1, failed 0, none -1), `pawket_postgres_wal_archived_last_timestamp_seconds` and `pawket_postgres_wal_archive_failed_last_timestamp_seconds` (null → 0), `pawket_postgres_wal_unarchived_segments`, `pawket_backup_health_read_ok` (1/0). Worker dependency `readBackupHealth` is injectable like `readBacklogMetrics`; refresh interval `BACKUP_HEALTH_REFRESH_INTERVAL_MS = 60_000`.

- [ ] **Step 1: Write the failing tests**
  ```ts
  // packages/observability/tests/backup-health-metrics.test.ts
  test("maps missing timestamps to 0 and outcomes to 1, 0 and -1", async () => {
    setBackupHealthMetrics({ runs: { base_full: { lastSuccessSeconds: 100, lastOutcome: "failed" }, base_diff: { lastSuccessSeconds: null, lastOutcome: null },
      restore_check: { lastSuccessSeconds: 50, lastOutcome: "succeeded" } }, walArchive: { lastArchivedSeconds: null, lastFailedSeconds: 7, readySegments: 2 } });
    // registry text contains: pawket_backup_last_success_timestamp_seconds{kind="base_full"} 100, …{kind="base_diff"} 0,
    // pawket_backup_last_outcome{kind="base_full"} 0, {kind="base_diff"} -1, {kind="restore_check"} 1,
    // pawket_postgres_wal_archived_last_timestamp_seconds 0, pawket_postgres_wal_archive_failed_last_timestamp_seconds 7, pawket_postgres_wal_unarchived_segments 2
  });
  // apps/worker/tests/backup-health-worker.test.ts
  test("exports backup health from the injected reader at most once a minute", …);   // two polls 30 s apart → reader called once; 61 s → twice
  test("a failing reader sets pawket_backup_health_read_ok to 0, logs only its category, and keeps readiness ready", …);
  // reader rejects with an Error carrying SQLSTATE 42501; log entry is exactly { category: "backup_health_read_failed" }; workerReadiness(...).status === "ready"
  ```
- [ ] **Step 2: Run** `corepack pnpm test packages/observability/tests/backup-health-metrics.test.ts apps/worker/tests/backup-health-worker.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** the gauges and setters; in the worker add `refreshBackupHealthIfDue(at)` guarded by a current-promise flag like the other scans, called from the poll loop only when a database is configured; it never reads or writes `healthState`.
- [ ] **Step 4: Run** the two files and `corepack pnpm test apps/worker` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(worker): export backup and WAL archive health`.

### Task 4: Alert rules and their runbooks

**Files:**
- Modify: `ops/alerts/pawket.rules.yml`, `ops/alerts/pawket.rules.test.yml`
- Create: `ops/runbooks/database-backup-restore.md` (sections: Detection and response per backup alert; setup sections are added by Task 8), `ops/runbooks/alerting.md` (Detection and response for the availability and disk alerts; setup added by Task 9)

**Interfaces:**
- Consumes: metric names from Task 3; Alloy job names `pawket-web`, `pawket-worker`, `pawket-host` (Task 9).
- Produces (one-line `expr`, exactly):

| Alert | expr | for | severity | runbook |
| --- | --- | --- | --- | --- |
| `PawketMetricsAbsent` | `absent(up{job="pawket-web"} == 1) or absent(up{job="pawket-worker"} == 1)` | 5m | critical | alerting.md |
| `PawketHostDiskLow` | `node_filesystem_avail_bytes{job="pawket-host",mountpoint="/"} / node_filesystem_size_bytes{job="pawket-host",mountpoint="/"} < 0.15` | 10m | warning | alerting.md |
| `PawketHostDiskCritical` | same ratio `< 0.05` | 10m | critical | alerting.md |
| `PawketWalArchiveFailing` | `pawket_postgres_wal_archive_failed_last_timestamp_seconds > pawket_postgres_wal_archived_last_timestamp_seconds` | 5m | critical | database-backup-restore.md |
| `PawketWalArchiveStale` | `pawket_postgres_wal_unarchived_segments > 1` | 15m | critical | database-backup-restore.md |
| `PawketBackupStale` | `time() - max(pawket_backup_last_success_timestamp_seconds{kind="base_full"} or pawket_backup_last_success_timestamp_seconds{kind="base_diff"}) > 93600` | 10m | critical | database-backup-restore.md |
| `PawketBackupFailed` | `pawket_backup_last_outcome{kind="base_full"} == 0 or pawket_backup_last_outcome{kind="base_diff"} == 0` | 1m | warning | database-backup-restore.md |
| `PawketRestoreCheckStale` | `time() - pawket_backup_last_success_timestamp_seconds{kind="restore_check"} > 3024000` | 1h | warning | database-backup-restore.md |
| `PawketRestoreCheckFailed` | `pawket_backup_last_outcome{kind="restore_check"} == 0` | 1m | critical | database-backup-restore.md |
| `PawketBackupHealthUnreadable` | `pawket_backup_health_read_ok == 0` | 15m | warning | database-backup-restore.md |

  If Task 1 recorded a different root `mountpoint`, use it in both disk rules.

- [ ] **Step 1: Write the failing promtool tests** in `pawket.rules.test.yml`, one fires-and-quiet pair per alert, e.g. `PawketWalArchiveStale`: series `pawket_postgres_wal_unarchived_segments` values `3x20` → quiet at 14m, fires at 15m; values `1x20` → never fires. `PawketMetricsAbsent`: `up{job="pawket-web"}` `1x10` with no worker series → fires at 5m; both `1x10` → quiet. `PawketBackupStale`: base_full at 0 and base_diff at `0+60x…` reaching within 26 h → quiet; both 0 → fires.
- [ ] **Step 2: Run** `corepack pnpm alerts:validate` — Expected: FAIL (rules missing).
- [ ] **Step 3: Add** the rules and both runbooks. Each runbook entry says what the alert means, the first read-only checks, the safe response, and escalation. `database-backup-restore.md` also states that `PawketWalArchiveStale` can fill the disk and links `archive-push-queue-max`. `alerting.md` records the known gap that `PawketMigrationFailed` has no metric producer (after-launch item).
- [ ] **Step 4: Run** `corepack pnpm alerts:validate` and `corepack pnpm test packages/observability/tests/alert-rules.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(alerts): add availability, disk, WAL archive, backup and restore check alerts`.

### Task 5: R15 — trust scan health stops gating worker readiness

**Files:**
- Modify: `apps/worker/src/worker-health.ts:97-180`
- Test: `apps/worker/tests/worker-health.test.ts:23-33`, `apps/worker/tests/trust-enforcement-worker.test.ts:46`

**Interfaces:**
- Produces: `WorkerReadinessResult.trustEnforcementScan` unchanged in shape; it is no longer part of `ready` (same treatment as `notificationScan`, R13). `PawketTrustEnforcementScanStale` remains the alert.

- [ ] **Step 1: Change the tests first:** the 181 001 ms cases expect `{ status: "ready", trustEnforcementScan: "down" }`; add `test("a penalty that keeps failing to expire leaves the worker ready while the trust scan reports down")` in `trust-enforcement-worker.test.ts` (createService reports one failed penalty on every run; after 181 s readiness is `ready`, scan `down`, `pawket_worker_scan_healthy{scan="trust_enforcement"} 0`).
- [ ] **Step 2: Run** `corepack pnpm test apps/worker/tests/worker-health.test.ts apps/worker/tests/trust-enforcement-worker.test.ts` — Expected: FAIL.
- [ ] **Step 3: Remove** `trustEnforcementScan !== "down"` from `ready` and give the field the same doc comment as `notificationScan`.
- [ ] **Step 4: Run** the same files and `corepack pnpm test apps/worker` — Expected: PASS.
- [ ] **Step 5: Commit** `fix(worker): keep readiness independent of trust scan health (R15)`.

### Task 6: R11 — locked-account link requests answer before any lookup

**Files:**
- Modify: `apps/web/src/platform/help-link-http.ts:42-52`, the runtime file that calls `createHelpLinkHttpHandlers` (find with `grep -rn createHelpLinkHttpHandlers apps/web/src`)
- Test: the existing help-link HTTP unit test file (`grep -rln createHelpLinkHttpHandlers apps/web/tests`); if none exists, create `apps/web/tests/help-link-http.test.ts`

**Interfaces:**
- Produces: `Input.defer: (task: () => Promise<void>) => void`. The runtime passes `(task) => after(task)` from `next/server` (confirm `after` in `node_modules/next/dist/docs/` first). `linkRequest` validates origin, body and network key, schedules `requestLink` through `defer`, and returns 204 without awaiting it.

- [ ] **Step 1: Write the failing tests**
  ```ts
  test("linkRequest answers 204 before the address lookup runs", async () => {
    const deferred: Array<() => Promise<void>> = []; const requestLink = vi.fn(async () => {});
    const response = await handlers({ defer: (task) => deferred.push(task), requestLink }).linkRequest(validRequest);
    expect(response.status).toBe(204); expect(requestLink).not.toHaveBeenCalled();
    await deferred[0]!(); expect(requestLink).toHaveBeenCalledWith({ email: "locked@example.test", networkKeyHmac: expect.any(String) });
  });
  test("a deferred lookup failure is logged with a fixed message only", …); // logger.error called once with "Help-link resend failed"
  test("an invalid body or missing network key schedules nothing and still answers 204", …);
  ```
- [ ] **Step 2: Run** the test file with `corepack pnpm test <file>` — Expected: FAIL.
- [ ] **Step 3: Implement** `defer` in the handler input and the runtime wiring.
- [ ] **Step 4: Run** the file and `corepack pnpm test apps/web` — Expected: PASS. Then `corepack pnpm --filter @pawket/web build` to prove `after` is valid in the route.
- [ ] **Step 5: Commit** `fix(web): answer help-link requests before the lookup (R11)`.

### Task 7: `pawket-postgres` image, backup scripts and CI round trip

**Files:**
- Create: `ops/postgres/Dockerfile`, `ops/postgres/pgbackrest.conf`, `ops/postgres/backup.crontab`, `ops/postgres/bin/pawket-archive-push`, `ops/postgres/bin/pawket-backup`, `ops/postgres/bin/pawket-restore`, `ops/postgres/bin/pawket-restore-check`, `ops/postgres/bin/pawket-record-run`, `ops/postgres/bin/pawket-backup-scheduler`, `ops/postgres/tests/round-trip.sh`, `ops/postgres/tests/fixture.sql`
- Modify: `.github/workflows/verify.yml` (new job `backup-round-trip`; `arm64-images` builds `ops/postgres`; `release-gate.needs` adds `backup-round-trip`), `packages/config/tests/release-gate-contract.test.ts` if it pins jobs

**Interfaces:**
- Consumes: `ops_backup_runs` and `pawket_backup_reporter` (Task 2); S3 test server choice (Task 1).
- Produces: image contract used by Task 8 and the runbook.
  - Base `postgres:18-bookworm@sha256:<pinned>` plus `pgbackrest`, `jq`, supercronic (pinned, checksum-verified). `CMD ["postgres", "-c", "archive_mode=on", "-c", "archive_command=/usr/local/bin/pawket-archive-push %p", "-c", "archive_timeout=300"]`.
  - `pgbackrest.conf`: stanza `pawket`, `pg1-path=/var/lib/postgresql/18/docker`, `pg1-socket-path=/var/run/postgresql`, `repo1-type=s3`, `repo1-path=/pawket`, `repo1-s3-endpoint=s3.us-east-1.amazonaws.com`, `repo1-s3-region=us-east-1`, `repo1-s3-uri-style=host`, `repo1-cipher-type=aes-256-cbc`, `repo1-retention-full=4`, `repo1-retention-full-type=count`, `compress-type=zst`, `archive-async=y`, `spool-path=/var/spool/pgbackrest`, `archive-push-queue-max=4GiB`, `start-fast=y`, `log-level-file=off`. Secrets only from env: `PGBACKREST_REPO1_S3_BUCKET`, `PGBACKREST_REPO1_S3_KEY`, `PGBACKREST_REPO1_S3_KEY_SECRET`, `PGBACKREST_REPO1_CIPHER_PASS`. CI may override endpoint, region, URI style, port and TLS verification through `PGBACKREST_*` env.
  - `PAWKET_BACKUP_MODE` (`disabled` default | `enabled`). Exit codes for every script: 0 success or disabled no-op, 1 failure, 2 usage.
  - `pawket-archive-push <wal-path>`: `disabled` → exit 0; `enabled` → `exec pgbackrest --stanza=pawket archive-push "$1"` (fails when any required setting is empty).
  - `pawket-backup <stanza-create|full|diff>`: `stanza-create` requires `enabled`; `full`/`diff` no-op when disabled; holds `flock /var/spool/pgbackrest/pawket-job.lock`; records `base_full`/`base_diff` with the label from `pgbackrest info --output=json`.
  - `pawket-restore <empty-dir> [--time <ISO-8601>]`: `pgbackrest restore --pg1-path=<dir>` (`--type=time --target=<ts> --target-action=promote` when `--time`); never starts Postgres.
  - `pawket-restore-check`: the spec §4.5 sequence under the same lock. Records a `restore_marker` row, `pg_switch_wal()` as the reporter, waits ≤ 600 s for that segment in `pg_stat_archiver.last_archived_wal` (`archive_timeout`), restores into `/var/lib/pawket-restore/data`, starts `postgres -D … -c listen_addresses='' -c unix_socket_directories=/var/lib/pawket-restore/sock -c port=5433 -c archive_mode=off`, waits ≤ 1 800 s for `pg_is_in_recovery() = false` (`recovery_failed`), checks marker (`marker_missing`), migrations count equals production's count read at the start (`migrations_mismatch`), exactly one `identity_role_grants` row with `role='owner' and state='active'` (`owner_missing`), `pgbackrest verify` (`verify_failed`). A `trap` stops the instance (`pg_ctl -m immediate`) and empties `/var/lib/pawket-restore` on every exit. Records `restore_check` with `marker_id`.
  - `pawket-record-run <kind> <outcome> <started-iso> [--label L] [--marker UUID] [--failure CODE]`: generates the id with `cat /proc/sys/kernel/random/uuid`, inserts as `pawket_backup_reporter` over `/var/run/postgresql` into `$POSTGRES_DB`, `revision` from `APP_REVISION` (else `local`).
  - `pawket-backup-scheduler`: `exec supercronic /etc/pawket/backup.crontab`. Crontab: `CRON_TZ=Asia/Ho_Chi_Minh`, `0 2 * * 0 pawket-backup full`, `0 2 * * 1-6 pawket-backup diff`, `0 4 1 * * pawket-restore-check`.

- [ ] **Step 1: Write the round-trip script first** (`ops/postgres/tests/round-trip.sh`, `set -euo pipefail`, its own Docker network and named volumes, `trap` teardown). Cases, each printing `PASS <name>` or exiting non-zero:
  1. `archive-push refuses when enabled without a bucket` — `docker run -e PAWKET_BACKUP_MODE=enabled pawket-postgres:ci pawket-archive-push /dev/null` exits non-zero.
  2. `archive-push is a no-op while disabled` — same with `disabled` exits 0.
  3. Start the S3 server and `postgres` (`enabled`, CI overrides), run `corepack pnpm --filter @pawket/database db:migrate` against its published port, load `fixture.sql` (one identity user with an active owner grant, table `ci_round_trip(phase text)`).
  4. `stanza and full backup` — `pawket-backup stanza-create`, `pawket-backup full`; one `base_full succeeded` row with a label.
  5. Insert phase `a`, capture `T` from `select now()`, sleep 2 s, insert phase `b`, `pawket-backup diff`.
  6. `restore check succeeds` — newest `restore_check` row is `succeeded` with a `marker_id` that matches a `restore_marker` row.
  7. `point-in-time restore to T keeps a and drops b` — `pawket-restore /tmp/pitr --time "$T"`, start Postgres on it, `select phase` returns only `a`.
  8. `full backup and restore check started together both succeed` — start both in parallel; both rows `succeeded`.
  9. `a failed restore check records restore_failed and leaves the scratch volume empty` — run with a wrong `PGBACKREST_REPO1_CIPHER_PASS`; newest row `failed`/`restore_failed`; `ls -A` on the scratch volume is empty.
- [ ] **Step 2: Run** `bash ops/postgres/tests/round-trip.sh` — Expected: FAIL (image missing).
- [ ] **Step 3: Implement** the Dockerfile, config, crontab and scripts.
- [ ] **Step 4: Run** `bash ops/postgres/tests/round-trip.sh` — Expected: `PASS` for all nine cases. Then `docker buildx build --platform linux/arm64 --output type=cacheonly ops/postgres` — Expected: success.
- [ ] **Step 5: Add** the `backup-round-trip` job (ubuntu-24.04, same checkout/ancestry/pnpm/node/install steps as `integration`, `timeout-minutes: 25`, runs the script), the arm64 build step, and the release-gate dependency. Run `corepack pnpm test packages/config` — Expected: PASS.
- [ ] **Step 6: Commit** `feat(ops): pawket-postgres image with pgBackRest backups and restore check`.

### Task 8: Compose wiring for `postgres` and `backup`, and the backup runbook

**Files:**
- Modify: `compose.prod.yaml`, `scripts/validate-coolify-compose.mjs`, `.env.example`, `ops/runbooks/database-backup-restore.md`
- Test: `packages/config/tests/increment-ten-compose.test.ts`, `packages/config/tests/coolify-compose-validator.test.ts`, `packages/config/tests/compose-deploy-order.test.ts`

**Interfaces:**
- Consumes: the image contract (Task 7).
- Produces: `postgres` uses `image: pawket-postgres:${SOURCE_COMMIT:?Enable SOURCE_COMMIT in Coolify}` with `build.context: ./ops/postgres`, keeps its healthcheck and `postgres_data`, adds `postgres_socket:/var/run/postgresql` and `pgbackrest_spool:/var/spool/pgbackrest`, and env `PAWKET_BACKUP_MODE: ${PAWKET_BACKUP_MODE:-disabled}`, `PGBACKREST_REPO1_S3_BUCKET: ${PAWKET_BACKUP_S3_BUCKET:-}`, `PGBACKREST_REPO1_S3_KEY: ${PAWKET_BACKUP_S3_ACCESS_KEY_ID:-}`, `PGBACKREST_REPO1_S3_KEY_SECRET: ${PAWKET_BACKUP_S3_SECRET_ACCESS_KEY:-}`, `PGBACKREST_REPO1_CIPHER_PASS: ${PAWKET_BACKUP_CIPHER_PASS:-}`. New `backup` service: same image and build, `user: postgres`, `entrypoint: ["/usr/local/bin/pawket-backup-scheduler"]`, `restart: unless-stopped`, `exclude_from_hc: true`, the same backup env plus `POSTGRES_DB`, `POSTGRES_USER` and `APP_REVISION: ${SOURCE_COMMIT:?Enable SOURCE_COMMIT in Coolify}`, volumes `postgres_data`, `postgres_socket`, `pgbackrest_spool`, `restore_scratch:/var/lib/pawket-restore`, `depends_on: postgres: service_healthy`. Nothing depends on `backup`. The validator allows one `exclude_from_hc` marker each on `migrate`, `clamd`, `backup` and `alloy`, and redacts `PAWKET_BACKUP_S3_ACCESS_KEY_ID`, `PAWKET_BACKUP_S3_SECRET_ACCESS_KEY`, `PAWKET_BACKUP_CIPHER_PASS`.

- [ ] **Step 1: Write the failing tests**
  ```ts
  test("postgres runs the baked pawket-postgres image with every backup setting optional", …);   // image/build lines; each PGBACKREST_/PAWKET_BACKUP_ line matches /\$\{[A-Z_]+:-[a-z]*\}$/
  test("backup shares data, socket and spool, runs as postgres, is excluded from the health check, and nothing depends on it", …);
  test("web, worker and migrate still wait for a healthy postgres", …);           // compose-deploy-order additions
  test("the validator accepts the backup marker and rejects one on web", …);       // coolify-compose-validator
  test(".env.example keeps PAWKET_BACKUP_MODE=disabled", …);
  ```
- [ ] **Step 2: Run** `corepack pnpm test packages/config` — Expected: FAIL.
- [ ] **Step 3: Implement** the Compose, validator and `.env.example` changes. Complete the runbook with: OS-1 pre-deploy volume backup; the deploy; bucket creation (`us-east-1`, versioning, SSE-S3, all public-access blocks, deny non-TLS, lifecycle: noncurrent versions expire after 30 days, incomplete multipart uploads abort after 7 days); IAM `pawket-backup-vm` (allow `s3:ListBucket`, `s3:GetBucketLocation`, `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject` on the bucket; explicit deny `s3:DeleteObjectVersion`, `s3:PutBucketVersioning`, `s3:PutLifecycleConfiguration`, `s3:PutBucketPolicy`, `s3:DeleteBucketPolicy`) and `pawket-backup-restore` (allow `s3:ListBucket`, `s3:GetBucketLocation`, `s3:GetObject` only) as JSON; the Coolify settings; enabling; `docker exec <backup> pawket-backup stanza-create|full`; a manual `pawket-restore-check`; the read-only query of `ops_backup_runs`; the off-VM rehearsal on Docker Desktop with only the restore key and passphrase (spec §4.6 handling rules); the authentik backup confirmation (H11); rollback to `postgres:18-bookworm`; the evidence template.
- [ ] **Step 4: Run** `corepack pnpm test packages/config` and `corepack pnpm compose:validate` (CI env) — Expected: PASS.
- [ ] **Step 5: Commit** `feat(ops): run pawket-postgres and the backup service in production compose`.

### Task 9: Grafana Alloy agent

**Files:**
- Create: `ops/alloy/Dockerfile`, `ops/alloy/config.alloy`, `ops/alloy/pawket-alloy`
- Modify: `compose.prod.yaml`, `scripts/validate-coolify-compose.mjs` (redact `GRAFANA_CLOUD_PROM_TOKEN`), `.github/workflows/verify.yml` (`arm64-images` builds `ops/alloy`), `ops/runbooks/alerting.md`
- Test: `packages/config/tests/increment-ten-compose.test.ts`, `packages/config/tests/alloy-config.test.ts`

**Interfaces:**
- Produces: jobs `pawket-web` (`web:3000`, `/api/metrics`), `pawket-worker` (`worker:9464`, `/metrics`), `pawket-host` (Unix exporter); scrape interval `60s`; bearer token `sys.env("METRICS_TOKEN")`; keep regex exactly `pawket_.+|up|node_(cpu_seconds_total|memory_MemAvailable_bytes|memory_MemTotal_bytes|load1|load5|load15|filesystem_avail_bytes|filesystem_size_bytes)`; remote write URL, username and password from `GRAFANA_CLOUD_PROM_URL`, `GRAFANA_CLOUD_PROM_USER`, `GRAFANA_CLOUD_PROM_TOKEN`. `pawket-alloy` (entrypoint): if any of the three is empty, log `metrics forwarding not configured` once and `exec sleep infinity`; else `exec alloy run --server.http.listen-addr=127.0.0.1:12345 --storage.path=/var/lib/alloy/data /etc/alloy/config.alloy`. Compose `alloy`: `image: pawket-alloy:${SOURCE_COMMIT:?…}`, `build.context: ./ops/alloy`, `restart: unless-stopped`, `exclude_from_hc: true`, volumes `/proc:/host/proc:ro`, `/sys:/host/sys:ro`, `/:/host/root:ro,rslave`, `alloy_data:/var/lib/alloy/data`, env `METRICS_TOKEN: ${METRICS_TOKEN:?Set METRICS_TOKEN in Coolify}` and the three Grafana settings with `:-`; no `depends_on`, and nothing depends on it.

- [ ] **Step 1: Write the failing tests**
  ```ts
  test("alloy scrapes web and worker every 60 s with the metrics token and forwards only the allowed families", …); // string assertions on config.alloy
  test("alloy mounts only /proc, /sys and / read-only, is excluded from the health check, and nothing depends on it", …);
  test("no Grafana setting uses required interpolation", …);
  ```
- [ ] **Step 2: Run** `corepack pnpm test packages/config` — Expected: FAIL.
- [ ] **Step 3: Implement** the image, config, entrypoint and Compose service. Complete `alerting.md`: Grafana Cloud stack in a region of the owner's choice, MFA on, metrics-write token, rules-write token, synthetic HTTP check of `https://pawket.kazeous.com/api/health/ready` every 2 minutes from two probes alerting after 3 consecutive failures, contact points (owner email; Discord webhook to a private owner-only channel), notification policy (group by `alertname`, repeat 4 h, send resolved), Coolify settings, GitHub secrets for Task 10, the production series check (S-A3), the always-firing test rule procedure, the evidence template, and the fallback (spec §12).
- [ ] **Step 4: Verify** `corepack pnpm test packages/config`, `corepack pnpm compose:validate` — Expected: PASS. Locally: `docker build -t pawket-alloy:ci ops/alloy && docker run -d --name alloy-idle pawket-alloy:ci`; after 10 s `docker logs alloy-idle` shows `metrics forwarding not configured` and `docker inspect -f '{{.State.Running}}' alloy-idle` prints `true`.
- [ ] **Step 5: Commit** `feat(ops): forward metrics to Grafana Cloud with Alloy`.

### Task 10: Alert rule sync to Grafana Cloud

**Files:**
- Create: `scripts/sync-alert-rules.mjs`
- Modify: `package.json` (`"alerts:sync": "node scripts/sync-alert-rules.mjs"`), `.github/workflows/verify.yml` (job `alerts-sync`)
- Test: `packages/observability/tests/alert-rule-sync.test.ts`

**Interfaces:**
- Produces: `export function buildSyncInvocation({ namespacedRulesDirectory }): string[]` (docker args) and `export async function syncAlertRules({ environment, spawn }): Promise<number>` (exit code). The script writes `namespace: pawket\n` followed by `ops/alerts/pawket.rules.yml` to a temp dir and runs `docker run --rm --mount type=bind,source=<tmp>,target=/rules,readonly -e MIMIR_ADDRESS -e MIMIR_TENANT_ID -e MIMIR_API_KEY grafana/mimirtool:<pinned> rules sync --rule-files=/rules/pawket.mimir.yml`, mapping `GRAFANA_RULER_URL`, `GRAFANA_RULER_USER`, `GRAFANA_RULER_TOKEN` into those three variables. Missing any → prints `::warning::Alert rule sync is not configured` and returns 0. CI job `alerts-sync`: `if: github.event_name == 'push' && github.ref == 'refs/heads/main'`, `needs: checks`, checkout `fetch-depth: 2`, skips when `git diff --quiet HEAD^ HEAD -- ops/alerts`, else runs the script with the three secrets. Not part of `release-gate`.

- [ ] **Step 1: Write the failing tests**
  ```ts
  test("prefixes the rules with namespace pawket and passes credentials only through the environment", …); // args contain no token; env passed to spawn has MIMIR_API_KEY
  test("skips with a warning when any ruler setting is missing", …);        // returns 0, spawn not called
  test("propagates a mimirtool failure exit code", …);
  ```
- [ ] **Step 2: Run** `corepack pnpm test packages/observability/tests/alert-rule-sync.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** the script and the CI job.
- [ ] **Step 4: Run** the test file and `corepack pnpm test packages/config` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(alerts): sync repository rules to the Grafana Cloud ruler`.

### Task 11: Publish privacy and creator terms; bind creator acceptances to them (O2)

**Files:**
- Modify: `packages/trust/src/enforcement-policy.ts` (`TRUST_POLICY_KINDS`), `packages/trust/src/trust-policy-service.ts`, `packages/database/src/schema/trust-enforcement.ts` (both kind checks), new migration `0063_increment_10_platform_policies.sql`, migrator counts 63 → 64, `packages/identity/src/creator-application-service.ts`, `apps/web/src/ui/trust/owner-trust-client.ts`, `apps/web/src/ui/help/help-policy.tsx`, `apps/web/src/app/creator/apply/page.tsx`, the owner policies API (`.length(2)` → 4), the web runtime wiring, browser-test fixtures that submit creator applications
- Create: `packages/identity/src/creator-policy-reference.ts`
- Test: trust policy service tests, `packages/database/tests` (constraint), identity creator-application tests, `apps/web` owner policies schema test

**Interfaces:**
- Produces: `TRUST_POLICY_KINDS = ["community_rules", "enforcement_appeals", "privacy", "creator_terms"]`; trust service `readCurrentRevisionId(tx: PawketTransaction, kind: TrustPolicyKind): Promise<string | null>`;
  ```ts
  export type CreatorPolicyReferencePort = Readonly<{ readCurrentRevisionIds(tx: PawketTransaction): Promise<{ privacy: string | null; creatorTerms: string | null }> }>;
  ```
  (injected into the creator application service; wired in the web runtime from the trust policy service). Submit refuses with new code `policies_unpublished` (HTTP 409) when either is null; attestations for `privacy` and `creator_terms` store `policy-revision:<uuid>`; the other three keep their fixed versions. Labels: `privacy: "Chính sách quyền riêng tư"`, `creator_terms: "Điều khoản dành cho nghệ sĩ"`. Help sections get ids `policy-<kind>`; the apply page links its two checkboxes to `/help#policy-privacy` and `/help#policy-creator_terms`, and shows `Pawket chưa công bố đủ chính sách cho nghệ sĩ. Vui lòng thử lại sau.` for the refusal.

- [ ] **Step 1: Write the failing tests**
  ```ts
  test("publishes and reads privacy and creator_terms revisions", …);                         // trust
  test("policies publish while TRUST_ENFORCEMENT_MODE is disabled", …);                       // owner API or service, whichever gates on mode
  test("the kind checks accept the two new kinds and still refuse an unknown kind", …);       // database, 23514
  test("submit refuses with policies_unpublished when privacy or creator terms is unpublished", …); // identity; no revision or attestation rows written
  test("submit records policy-revision:<id> for privacy and creator_terms", …);              // identity
  test("the owner policies schema accepts all four policies", …);                            // web
  ```
- [ ] **Step 2: Run** the affected unit and integration files — Expected: FAIL.
- [ ] **Step 3: Implement**; check every reader of `creator_application_attestations.policy_version` (`grep -rn policyVersion apps packages --include=*.ts*`) still displays correctly; publish synthetic (`approval_kind = 'synthetic'`) privacy and creator-terms revisions in the browser fixtures that submit applications.
- [ ] **Step 4: Run** `corepack pnpm test`, `corepack pnpm test:integration`, and the browser suites that cover creator application, help and admin policies — Expected: PASS. If a UI baseline changes, attach before/after screenshots for the owner instead of updating silently.
- [ ] **Step 5: Commit** `feat(trust): publish privacy notice and creator terms and bind applications to them`.

### Task 12: Switch-off rehearsal for wave 1, and tip expiry while tips are off

**Files:**
- Modify: `apps/worker/src/worker-runtime.ts:907-933` (`tipExpiryEnabled`)
- Test: `packages/catalog/tests/switch-off-rehearsal.integration.test.ts`, `apps/worker/tests/tip-worker.integration.test.ts`, the tips HTTP tests, `packages/trust/tests/switch-off-rehearsal.integration.test.ts` (only for behaviour no existing test pins)

**Interfaces:**
- Produces: the tip expiry scan runs whenever `options.tipPayments` is configured, in every mode; `pawket_tip_payments_enabled` still follows `isTipPaymentsEnabled(mode)`. Off-path behaviour pinned for `ops/runbooks/go-live.md` (Task 13).

- [ ] **Step 1: Write the failing tests**
  ```ts
  test("a published page, its showcases and packages stop being served when publishing turns off and return unchanged when it turns back on", …);
  // general_audience: readPage found; disabled: readPage { kind: "not_found" }, directory { items: [] }, package read null; general_audience again: same publishedRevisionId
  test("open tip intents expire while TIP_PAYMENTS_MODE is disabled", …);          // worker integration
  test("creator confirmation is refused with payments_disabled while tips are off and the guest receipt still loads without instructions", …);
  test("penalties still expire and appeal deadlines extend by the pause while enforcement is off", …); // skip if an existing test already pins both; cite it in the task report
  test("penalty writers lock the creator before the user row and never take the commission fence after the user row", …);
  // spec §9 W1 lock-order row. Search packages/trust/tests for an existing pin first (lockUser, pg_locks, "lock order"); add this only if none exists,
  // asserting acquisition order from pg_locks/pg_blocking_pids with two concurrent transactions
  ```
  Update existing expectations that a disabled tip mode reports `tipExpiryScan: "not_configured"`.
- [ ] **Step 2: Run** the new and changed files — Expected: the tip expiry test FAILS; the others pass or fail only where behaviour differs from the spec (report any such difference before changing code).
- [ ] **Step 3: Implement** `const tipExpiryEnabled = options.tipPayments !== undefined;` and set the metric from the mode.
- [ ] **Step 4: Run** `corepack pnpm test apps/worker packages/tips packages/catalog` and `corepack pnpm test:integration` — Expected: PASS.
- [ ] **Step 5: Commit** `fix(worker): expire open tip intents while tips are off; pin wave 1 switch-off behaviour`.

### Task 13: Go-live runbook

**Files:**
- Create: `ops/runbooks/go-live.md`

**Interfaces:**
- Consumes: spec §6 and §9 (W1 rows), the off-path behaviour from Task 12, OS-1 to OS-11.
- Produces: the checklist Task 14 and OS-10/OS-11 follow. Wave 2 sections are added by the Stage C plan.

- [ ] **Step 1: Write** sections: approval record format (switch, date, owner's words, in `active-decisions.md`); wave 1 gate checklist with one line per W1 row of spec §9 and where its evidence lives; required Coolify settings for each wave 1 mode (from `packages/config/src/increment-three.ts`, `increment-four.ts`, `increment-eight.ts` refusal rules); audit procedure (spec §6.4, read-only, `BEGIN READ ONLY … ROLLBACK`, `pnpm audit --prod`); switch-on and post-deploy checks; the wave 1 smoke script (spec §6.5 step 3, each step with its expected result); rollback by revert PR with the pinned off-path behaviour (pages hidden and restored unchanged, intents expire, confirmations refused while off, penalties expire and appeal deadlines pause; R21 as decided in OS-7).
- [ ] **Step 2: Check** every W1 row in spec §9 appears once: `grep -c` of the checklist lines equals the W1 row count (record both numbers in the task report).
- [ ] **Step 3: Commit** `docs(ops): wave 1 go-live runbook`.

### Task 14: Wave 1 switch PR (draft until OS-11)

**Files:**
- Modify: `compose.prod.yaml` (web and worker), the existing compose tests that pin these three switches to `disabled`
- Create: `packages/config/tests/increment-ten-wave-one.test.ts`

**Interfaces:**
- Consumes: OS-9 confirmation that every required setting exists in Coolify.

- [ ] **Step 1: Write the failing tests**
  ```ts
  test("web and worker run CREATOR_PUBLISHING_MODE=general_audience, TIP_PAYMENTS_MODE=manual_only and TRUST_ENFORCEMENT_MODE=enabled together", …);
  test("every commission switch and SEPAY_INGRESS_MODE stay disabled and retention modes stay report_only", …);
  ```
- [ ] **Step 2: Run** `corepack pnpm test packages/config` — Expected: FAIL.
- [ ] **Step 3: Change** the six lines; update the older compose tests' disabled expectations for these three switches only.
- [ ] **Step 4: Run** `corepack pnpm test packages/config` and `corepack pnpm compose:validate` — Expected: PASS.
- [ ] **Step 5: Open a draft PR**; do not merge. It merges only after OS-7 to OS-10 have evidence and OS-11 approvals are recorded; then follow `ops/runbooks/go-live.md`.

---

## After the stage

Update `docs/progress/current-status.md`, `docs/plans/current-plan.md` and `docs/audits/open-findings.md` in place: I3-alerts closed with evidence, R11 and R15 resolved, I10-D2 resolved once OS-6 is done, local and production evidence kept apart. Write the Stage B plan.

## Spike results

Task 1, 2026-10-30, local Docker Desktop 29.8.2 (amd64) plus owner production facts. Throwaway; nothing kept.

- **S-A1 sibling backup: works.** `postgres:18-bookworm@sha256:5c4783a8cc3f0074912164f94dfa1be4e043438f0f707cf968d7af9a0d31a2c8`
  (PostgreSQL 18.6) with PGDG `pgbackrest` 2.60.0. PGDATA `/var/lib/postgresql/18/docker`; postgres UID/GID 999:999; socket
  `/var/run/postgresql` (mode 3775) shared by volume; `local all all trust`, so the sibling connects without a password.
  stanza-create, check, full, diff, archive-push and restore all passed; the restored copy recovered with the inserted row.
  Needed beyond the brief: `pg1-user=<POSTGRES_USER>` (the superuser is not named `postgres`), and `log-path` and `spool-path`
  created and owned by postgres in the image. archive-push fails until the stanza exists.
- **S-A4 S3 test server: works** with `adobe/s3mock:5.2.0@sha256:7a37f0d796e81a28b970c892dcae532797014616b3312b467af8f0274ebf0c26`
  on HTTPS 9191 (`COM_ADOBE_TESTING_S3MOCK_STORE_INITIAL_BUCKETS`), `repo1-s3-endpoint=host:port` (no scheme),
  `repo1-s3-uri-style=path`, `repo1-storage-verify-tls=n`, encrypted repository. No MinIO needed.
- **S-A2 Alloy host mounts: works with changes.** `grafana/alloy` v1.21.3. `/:/host/root:ro,rslave` is refused on Docker Desktop;
  plain `:ro` works. Filesystem series carry `device`, `fstype`, `mountpoint`, with the rootfs prefix stripped. Docker Desktop's
  VM has no `mountpoint="/"` series, so the root series must be confirmed on the production VM (OS-4). Exporter output is readable
  at `/api/v0/component/prometheus.exporter.unix.<name>/metrics` on Alloy's HTTP port.
- **S-A3 series: estimate 2,000–3,000** active series for web and worker (40 at start, +15 per method/route/status combination,
  ~100 realistic combinations), from code, not a live scrape. Grafana Cloud free tier: 10k active series, 14-day retention
  (grafana.com/pricing, 2026-10-30). The unrestricted Unix exporter can add 1,000+ series.
- **Step 5 (owner, production):** PostgreSQL 18.6 (Debian 18.6-1.pgdg12+2) on aarch64; `rolsuper = t` for `$POSTGRES_USER`.

Rulings from these results (binding on later tasks):

- Task 7/8: pgBackRest gets `pg1-user` from `PGBACKREST_PG1_USER: ${POSTGRES_USER:?Set POSTGRES_USER in Coolify}` in both
  `postgres` and `backup`; the image creates `/var/log/pgbackrest` and `/var/spool/pgbackrest` owned by postgres.
- Task 7/8: `pawket-backup stanza-create` runs whenever the S3 settings are present, in either mode, so OS-3 becomes: set the
  `PAWKET_BACKUP_*` settings with the mode still `disabled`, redeploy, `stanza-create`, then set `enabled` and redeploy. WAL
  archiving never starts before the stanza exists. `full`/`diff` stay no-ops while disabled.
- Task 2: no `GRANT pg_monitor` (superuser confirmed).
- Task 9: mount `/:/host/root:ro` without `rslave` (only later-added mounts need propagation; root filesystem usage does not).
  Restrict the Unix exporter to collectors `cpu`, `meminfo`, `loadavg`, `filesystem`, and exclude pseudo and container
  filesystems (`fs_types_exclude` tmpfs, overlay, squashfs, nsfs, proc, sysfs, cgroup2, devtmpfs; `mount_points_exclude`
  `^/(dev|proc|run|sys|var/lib/docker/.+)($|/)`), in addition to the keep regex.
- Task 4: keep `mountpoint="/"` and add `PawketHostDiskMetricsMissing`
  (`absent(node_filesystem_size_bytes{job="pawket-host",mountpoint="/"})`, for 15m, warning, runbook `alerting.md`) so a wrong
  label shows up as an alert instead of silencing the disk alerts. OS-4 records the production `device`/`fstype`.
