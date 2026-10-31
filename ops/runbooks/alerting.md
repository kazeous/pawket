# Alerting

This runbook covers one-time setup of metrics forwarding and alerting in Grafana Cloud, followed by detection and response for the availability and disk alerts. All first checks are read-only.

The scrape agent labels targets with the jobs `pawket-web`, `pawket-worker` and `pawket-host`. Never put tokens, passwords or connection strings into an incident, a ticket or evidence.

## Grafana Cloud stack

Owner steps, once:

1. Create a Grafana Cloud stack in a region of your choice (the free tier is enough for the current series estimate of 2,000 to 3,000 active series against a 10,000 limit). Turn multi-factor authentication on for the account before anything else; the stack will hold an aggregate business figure (`pawket_refund_liability_outstanding_vnd`).
2. Create an access policy and token with the scope `metrics:write` only. This is the metrics-write token; it goes into Coolify only.
3. Create a second access policy and token with the scope `rules:write` only, for the rule sync in CI. Do not reuse the metrics-write token.
4. Note the stack's Prometheus remote-write URL and its numeric metrics username (instance id). They are placeholders below: `<remote-write-url>` and `<metrics-user>`.

## Enable the agent

The `alloy` service ships in every deploy and idles, logging `metrics forwarding not configured`, until all three settings below exist. Set them in Coolify as runtime-only variables (not build-time): Coolify passes build-time variables into every image build, and these must never end up in an image.

| Coolify variable | Value |
| --- | --- |
| `GRAFANA_CLOUD_PROM_URL` | `<remote-write-url>` |
| `GRAFANA_CLOUD_PROM_USER` | `<metrics-user>` |
| `GRAFANA_CLOUD_PROM_TOKEN` | the metrics-write token |

Redeploy, then check:

- The `alloy` container logs show Alloy starting and no remote-write errors (HTTP 401 means a wrong user or token, 404 a wrong URL). The agent listens on `127.0.0.1:12345` inside its own container only.
- In Grafana Cloud Explore, `up{job="pawket-web"}`, `up{job="pawket-worker"}` and `node_filesystem_avail_bytes{job="pawket-host",mountpoint="/"}` return samples within about two minutes.
- Record the `device` and `fstype` of the `mountpoint="/"` series in the evidence (OS-4). If no such series exists, `PawketHostDiskMetricsMissing` fires after fifteen minutes; fix the selector in the disk rules and that alert together.

The agent runs as root inside the container because it reads the read-only host mounts `/proc`, `/sys` and `/`. It never writes to them and exposes no port.

## Synthetic check

In Grafana Cloud, Synthetic Monitoring, create an HTTP check:

- URL: `https://pawket.kazeous.com/api/health/ready`, method GET, expecting status 200.
- Frequency: every 2 minutes, from two probe locations in different regions.
- Alert: sensitivity set so it alerts after 3 consecutive failures, routed through the notification policy below.

## Contact points and policy

In Grafana Cloud Alerting:

- Contact point `owner-email`: the owner's email address.
- Contact point `owner-discord`: a Discord webhook into a private, owner-only channel of the Pawket server. The webhook URL is a secret; it lives in Grafana Cloud only.
- Notification policy: default contact points both of the above, group by `alertname`, repeat interval 4 hours, and send resolved notifications (leave "disable resolved message" off on both contact points).

## Rule sync token

The repository rules in `ops/alerts/pawket.rules.yml` are the source of truth and are synced to the ruler namespace `pawket` by CI on pushes to `main`. Add these GitHub repository secrets (never commit them):

| GitHub secret | Value |
| --- | --- |
| `GRAFANA_RULER_URL` | the stack's Mimir ruler address, `<ruler-url>` |
| `GRAFANA_RULER_USER` | `<metrics-user>` |
| `GRAFANA_RULER_TOKEN` | the rules-write token |

Without all three the CI step prints a warning and does nothing. The `alerts-sync` job runs only on pushes to `main` that change `ops/alerts`; it syncs only the `pawket` namespace and never touches other rule groups. Run it by hand with `corepack pnpm alerts:sync` after exporting the three variables.

## Production series check

After the agent has run for about an hour, in Grafana Cloud open the usage view or run `count({__name__=~".+"})` in Explore and record the number of active series (S-A3). If it is above 7,000 (70 percent of the free tier), reduce the HTTP latency histogram buckets in the application first; do not drop alert metrics. Record the number and the time in the evidence.

## Test notification

Proves delivery to both contact points. It does not touch Pawket's production state.

1. In Grafana Cloud, create a temporary alert rule in a test folder named `pawket-delivery-test`, with an expression that is always true (`vector(1) > 0`), no `for` delay, and the label `severity=warning`.
2. Confirm an email and a Discord message arrive for it, then that the rule shows as firing.
3. Delete the temporary rule, and confirm resolved notices arrive. Do not leave the test folder or rule behind.

## Evidence template

Record in `docs/audits/open-findings.md` (finding I3-alerts), without secrets:

```
Environment: production
Revision: <commit>
Time: <timestamp with timezone>
Agent: alloy running, series for web / worker / host present (yes/no)
Root filesystem series: device=<device> fstype=<fstype>
Active series: <number>
Synthetic check: 2 probes, 2-minute interval, last result <ok/failed>
Email delivery: <received at time>
Discord delivery: <received at time>
Resolved notices: <received at time>
Temporary rule removed: yes
```

## Fallback

If Grafana Cloud free-tier terms change or the account cannot be used, run self-hosted Prometheus and Alertmanager with an external uptime check instead (the option not chosen for go-live). Reuse the same rules file unchanged, keep the same job labels, and scrape `web:3000/api/metrics` and `worker:9464/metrics` with the metrics token. If only the host metrics are unavailable, fall back to a worker-side probe of its own filesystem plus PostgreSQL size metrics.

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
