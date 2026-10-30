# Alerting

Setup (Grafana Cloud rules, Alloy, contact points and test notifications) is added by a later Increment 10 task. This file currently holds only the detection and response for the availability and disk alerts. All first checks are read-only.

The scrape agent labels targets with the jobs `pawket-web`, `pawket-worker` and `pawket-host`. Never put tokens, passwords or connection strings into an incident.

## Known gap

`PawketMigrationFailed` has no metric producer today, so no alert can fire for a failed migration. This is an after-launch item; until then check the deploy log and the web and worker revision after every deploy.

## Detection and response

### PawketMetricsAbsent (critical)

Meaning: for five minutes there has been no healthy (`up == 1`) `pawket-web` target or no healthy `pawket-worker` target. Every other alert that depends on those series is blind while this fires.

First checks: Coolify service state for web, worker and the Alloy agent; Alloy logs for scrape or remote-write errors; the web and worker `/health/ready` endpoints; whether the Grafana Cloud credentials in Coolify are still valid.

Safe response: restart the affected service through Coolify only if it is down; fix an expired or wrong scrape or remote-write credential in Coolify. Do not disable authentication on the metrics endpoint.

Escalation: if a service is down and a restart does not recover it, or the outage lasts more than 30 minutes, tell the owner.

### PawketHostDiskLow (warning)

Meaning: the root filesystem of the production host has under 15 percent free for ten minutes.

First checks: free space and the largest consumers (Docker images and build cache, container logs, the PostgreSQL volume and `pg_wal`, the backup spool). If the WAL alerts also fire, unarchived WAL may be the cause.

Safe response: prune unused Docker images and build cache and rotate oversized logs. Do not delete database, volume or backup files by hand.

Escalation: owner if free space keeps falling or cannot be reclaimed safely.

### PawketHostDiskCritical (critical)

Meaning: the root filesystem has under 5 percent free for ten minutes. PostgreSQL and deploys can fail at any moment.

First checks and safe response: as for `PawketHostDiskLow`, urgently. Check `PawketWalArchiveStale` first, since a stuck archiver fills the disk.

Escalation: owner immediately; plan a larger disk if cleanup only buys a short time.

### PawketHostDiskMetricsMissing (warning)

Meaning: for fifteen minutes there has been no `node_filesystem_size_bytes` series for the host job with `mountpoint="/"`. The two disk alerts cannot fire while it is missing. The cause is either a stopped host collector or a root filesystem reported under a different mount point label.

First checks: Alloy logs and the host exporter output for the filesystem series; compare the reported `mountpoint`, `device` and `fstype` with the alert selector; confirm `pawket-host` is up.

Safe response: fix the collector. If the label differs on the production host, update the `mountpoint` selector in the two disk rules and this alert together, and record the production `device` and `fstype`.

Escalation: owner if the host cannot be observed for more than a day.
