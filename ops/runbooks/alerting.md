# Alerting

This runbook covers one-time setup of metrics forwarding and alerting in Grafana Cloud, followed by detection and response for the availability and disk alerts. All first checks are read-only.

The scrape agent labels targets with the jobs `pawket-web`, `pawket-worker` and `pawket-host`. Never put tokens, passwords or connection strings into an incident, a ticket or evidence.

## Grafana Cloud stack

Owner steps, once:

1. Create a Grafana Cloud stack in a region of your choice (the free tier is enough for the current series estimate of 2,000 to 3,000 active series against a 10,000 limit). Turn multi-factor authentication on for the account before anything else; the stack will hold an aggregate business figure (`pawket_refund_liability_outstanding_vnd`).
2. Create an access policy and token with the scope `metrics:write` only. This is the metrics-write token; it goes into Coolify only.
3. Check the stack's alerting mode before anything else in this file. Stacks created since April 2026 cannot create data source-managed (Mimir ruler) alert rules, and their built-in Grafana Alertmanager handles only Grafana-managed alerts. The repository rules are therefore imported as Grafana-managed rules through Grafana's Prometheus conversion API (see "Rule sync token"); no `rules:write` access-policy token is used. If the stack unexpectedly offers only data source-managed rules, stop and tell the controller.
4. Note the stack's Prometheus remote-write URL and its numeric metrics username (instance id). They are placeholders below: `<remote-write-url>` and `<metrics-user>`. Also note the stack's Grafana URL, `https://<stack>.grafana.net`, as `<grafana-url>`.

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
- Alert: sensitivity set so it alerts after 3 consecutive failures, routed through the notification policy below. Confirm on this stack that the check's alert is a Grafana-managed rule routed to `owner`: create a temporary second check against a URL that always fails (for example `https://pawket.kazeous.com/api/health/not-a-route`), wait for the notification at both email and Discord, then delete that check.

## Contact points and policy

In Grafana Cloud Alerting, before the first rule sync:

- Contact point `owner`, with two integrations: Email to the owner's address, and Discord, a webhook into a private, owner-only channel of the Pawket server. A notification policy routes to one contact point, so both integrations sit in this one. The webhook URL is a secret; it lives in Grafana Cloud only. Leave "Disable resolved message" off on both integrations.
- Default notification policy: contact point `owner`, group by `alertname`, repeat interval 4 hours.
- Quiet-period mute (see "Quiet period"): a mute timing `pawket-quiet-period` with no time fields set, so it covers all times, and a child policy under the default policy with the matcher `grafana_folder = pawket`, contact point `owner` and that mute timing. The default policy itself cannot take a mute timing. The matcher holds back only the repository rules, which the sync files in the folder `pawket`; the synthetic check and the delivery test keep notifying.

## Rule sync token

The repository rules in `ops/alerts/pawket.rules.yml` are the source of truth. CI imports them on pushes to `main` with mimirtool into Grafana-managed alerting, through the conversion API at `<grafana-url>/api/convert/`. The namespace `pawket` becomes the Grafana folder `pawket`, and each rule group becomes an evaluation group that runs every minute against the stack's Prometheus data source. Groups hold at most 20 rules, Grafana Cloud's limit (a test enforces it). Imported rules are marked as provisioned, so Grafana does not let them be edited in the UI: change the repository instead.

Owner steps, once:

1. Create a service account `pawket-alert-sync` (Administration, Users and access, Service accounts) with no basic role, and give it exactly these roles: Alerting: Rules Reader, Rules Writer, Set provisioning status; Data sources: Reader; Folders: Creator, Reader, Writer. Add a token to it. The token is shown once: store it in the password manager with its expiry date.
2. Find the Prometheus data source UID: Connections, Data sources, the stack's Prometheus data source (named like `grafanacloud-<stack>-prom`). The UID is the last part of its page address, `.../connections/datasources/edit/<prometheus-datasource-uid>`.
3. Add these GitHub repository secrets (never commit them):

   | GitHub secret | Value |
   | --- | --- |
   | `GRAFANA_ALERTING_URL` | `<grafana-url>` |
   | `GRAFANA_ALERTING_TOKEN` | the service account token |
   | `GRAFANA_ALERTING_DATASOURCE_UID` | `<prometheus-datasource-uid>` |

Without all three the CI step prints a warning and does nothing. The `alerts-sync` job runs only on pushes to `main` that change `ops/alerts`. It syncs only the `pawket` namespace, one group at a time (`--concurrency=1`), and never touches other folders. The values reach mimirtool only through the container environment, never its command line.

The first sync, and any sync after rotating the token, is by hand from an up-to-date checkout of `main` with Docker running. Read the values at a hidden prompt, then unset them:

```
read -rsp "Grafana URL: " GRAFANA_ALERTING_URL; echo
read -rsp "service account token: " GRAFANA_ALERTING_TOKEN; echo
read -rsp "Prometheus data source UID: " GRAFANA_ALERTING_DATASOURCE_UID; echo
export GRAFANA_ALERTING_URL GRAFANA_ALERTING_TOKEN GRAFANA_ALERTING_DATASOURCE_UID
corepack pnpm alerts:sync
unset GRAFANA_ALERTING_URL GRAFANA_ALERTING_TOKEN GRAFANA_ALERTING_DATASOURCE_UID
```

Pass arguments to `alerts:sync` directly, without `--`: pnpm forwards a `--` to the script, which then refuses to run. After the first sync, in Alerting, Alert rules, confirm the folder `pawket` holds the groups and rules of `ops/alerts/pawket.rules.yml` (7 evaluation groups and 52 rules at the time of writing), each group evaluated every 1m on the Prometheus data source. An HTTP 401 or 403 from the sync means a wrong token or a missing role. A 400 means Grafana refused a group or rule: send the controller the error text with the stack address replaced by `<grafana-url>`.

## Production series check

After the agent has run for about an hour, in Grafana Cloud open the usage view or run `count({__name__=~".+"})` in Explore and record the number of active series (S-A3). If it is above 7,000 (70 percent of the free tier), reduce the HTTP latency histogram buckets in the application first; do not drop alert metrics. Record the number and the time in the evidence.

## Quiet period

No repository rule notifies for real until it has been seen quiet on the healthy live system. Rules were tested against synthetic series only, and two of them (a permanent web-target backup alert, and an outbox freshness threshold below the 60-second scrape interval) were found by reading alone.

1. Finish OS-3 first (backups enabled, a successful full backup and restore check): until then the backup stale alerts are true and would read as rule bugs. Keep the `pawket-quiet-period` child policy and mute timing in place from before the first sync until 24 hours after it.
2. During those 24 hours, with the system healthy, open Alerting, Alert rules, filtered to the folder `pawket`, at least at the start, after about an hour, and at the end. Confirm that no rule is Firing or Pending and none is in the Error state. Rules whose metric does not exist here yet (for example `PawketMigrationFailed`, which has no producer, or a switched-off feature) should show Normal; if any shows No data, tell the controller before the quiet period ends, because a No data state can notify.
3. A rule that is true on a healthy system is a bug, never something to silence. Tell the controller; the fix goes through a pull request that changes the rule and its promtool cases, and CI syncs it after the merge. The 24 hours restart for a fixed rule.
4. When 24 hours have passed with nothing firing, delete the child policy and then the mute timing. From then on every rule notifies through the default policy.

Record the start and end times, and any rule fixed, in the evidence.

## Test notification

Proves that a rule imported through the same path as the repository rules (service account, conversion API, data source header, evaluation, notification policy) reaches email and Discord. Run it after the quiet period, with the three variables exported as for the first sync. It never touches the `pawket` folder or Pawket's production state.

1. `corepack pnpm alerts:sync --delivery-test=on`. This imports one always-firing rule, `PawketDeliveryTest` (`vector(1)`, `severity=warning`), into its own folder `pawket-delivery-test`.
2. Within about two minutes the rule shows as Firing. Confirm an email and a Discord message arrive for it, and record both times.
3. `corepack pnpm alerts:sync --delivery-test=off`. This syncs that folder with no groups, which deletes the rule. Confirm resolved notices arrive by email and Discord (allow about 10 minutes).
4. Confirm `PawketDeliveryTest` no longer appears under Alert rules. If an empty `pawket-delivery-test` folder remains, delete it. If the `off` step failed, run it again; it is safe to repeat. Never leave the rule behind.

CI never touches the `pawket-delivery-test` folder; only these two commands do.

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
Alerting mode: Grafana-managed (yes/no)
Rule import: folder pawket, <groups> groups / <rules> rules, every group 1m (yes/no)
Quiet period: <start> to <end>; rules found firing on a healthy system: <none | names and fix PRs>
Quiet-period child policy and mute timing removed: yes
Delivery test on, email: <received at time>
Delivery test on, Discord: <received at time>
Delivery test off, resolved notices: <received at time>
PawketDeliveryTest removed: yes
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

Safe response: prune unused Docker images and build cache and rotate oversized logs. Do not delete database, volume or backup files by hand. Do not prune the build cache shortly before a planned switch-on: every deploy rebuilds `pawket-postgres`, `pawket-alloy` and clamd from upstream sources (Docker Hub base images, the PostgreSQL apt archives, GitHub releases), so with a cold cache an outage of any of them fails every deploy, including a rollback revert. A failed build stops before any container is replaced, so the running site is not affected.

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
