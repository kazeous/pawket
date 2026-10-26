# Notifications operations

## What the switch gates

`NOTIFICATIONS_MODE` (`disabled` | `enabled`) defaults to `disabled` in web and worker. While disabled:

- no notification rows, reminder ledger rows or notification email handoffs are written;
- the worker builds no notification maintenance (no digest, reminder or retention scan) and reports `notificationScan: "not_configured"`;
- the header bell renders nothing, `/notifications` and `/settings/notifications` return not found, and every `/api/v1/notifications/*` route returns 404 `{ "code": "not_available" }`.

The existing emails (`application_outcome`, `creator_status`, `refund_status`, `tip_status`, `enforcement_notice`, `security_notice`) behave the same in both modes. Domain state never depends on notifications: orders, disputes, refunds and penalties keep their own deadlines, scans and emails.

Enabling never replays past events. The reminder scan does pick up deadlines that are already open, once each (the ledger prevents duplicates). Configuration refuses any `COMMISSION_PAYMENTS_MODE` other than `disabled` unless `NOTIFICATIONS_MODE=enabled` (P9).

## Enabling checklist

1. The owner's approval to enable notifications is recorded (`docs/decisions/active-decisions.md`), with date and revision.
2. SMTP is healthy: the worker runs with `SECURITY_EMAIL_ADAPTER=smtp` and a complete `SMTP_*` configuration, `PawketEmailBacklogWarning`, `PawketEmailBacklogCritical` and `PawketEmailAttentionRequired` are quiet, and a recent security email was delivered.
3. Web and worker run the same revision and both set `NOTIFICATIONS_MODE=enabled`. Change both services together; a mixed pair shows a bell without a scan, or a scan without a bell.
4. After the deploy: the worker readiness body shows `notificationScan: "up"` within two minutes, `pawket_worker_scan_healthy{scan="notification"}` is 1, and the first scan's log line has no `notification_reminder_failed` or `notification_digest_failed` entries.

## What the scan does

The worker runs one maintenance pass every 60 seconds (one in flight, drained on shutdown):

- **Digests.** Unread thread-message items whose `email_due_at` has passed get one email each, at most one per order and recipient per hour (later bursts are deferred to the end of that hour). A digest more than one hour past due (a long outage, or the switch turned back on) is moved to `suppressed` instead of sent; the in-app item stays. Closed accounts and `messages` email opt-outs are suppressed at send time.
- **Reminders.** For each deadline clock (spec section 9) the scan reads pending subjects whose stored deadline is within 24 hours, reads the effective deadline through the owning module (resolution pauses, fulfillment pauses and enforcement pauses), and writes a ledger row in `notification_reminders` keyed by subject, clock, stage and effective deadline before creating the notices. A `due_24h` reminder goes to the acting party, 24 hours before the deadline, unless the clock started less than 36 hours before it. `delivery_due` and `dispute_response` also get a scan-made `deadline_missed` notice to both parties; every other clock's end is announced by its domain event. A pause or owner extension moves the effective deadline and so re-arms a reminder. Appeal-window reminders (content hides and restrictions only) are informational and respect the `moderation` email opt-out; every other reminder is action-required and always emailed.
- **Retention.** Items 90 days after creation and ledger rows 90 days after their effective deadline are deleted, at most one batch (200) of each per pass.

Each digest item and each reminder candidate runs in its own transaction. A failing one is rolled back, counted, logged by id, and retried on the next pass; the rest of the batch continues.

## Metrics, logs and the stale alert

- `pawket_worker_scan_healthy{scan="notification"}` is 1 after a pass with no failures and 0 while a pass runs or after any failure.
- `pawket_worker_last_success_timestamp_seconds{scan="notification"}` records the last pass with no failures.
- `pawket_notification_operations_total{operation,outcome}` counts `digest` (`queued`, `deferred`, `suppressed`, `failed`), `reminder` (`created`, `failed`), `retention` (`deleted`), `email` and `materialize` outcomes. Labels never carry kinds, recipients, links or content.
- Worker readiness reports `notificationScan`: `not_configured` while disabled, `down` before the first full success or when it is more than 180 seconds old, otherwise `up`. It is reported but is not a readiness dependency: a notification problem never takes the worker out of rotation (spec section 14).
- Logs carry fixed categories and ids only: `notification_maintenance_failed` (the pass threw), `notification_digest_failed` (`notificationId`), `notification_reminder_failed` (`clock`, `subjectId`; `subjectId` is null when a whole clock's read failed).

`PawketNotificationScanStale` is a warning when the scan has been unhealthy, or its last full success is at least 900 seconds old, for 15 minutes. It never fires while the switch is disabled, because the series is not published.

When it fires:

1. Check worker revision, readiness and database/Valkey connectivity through the usual operator access.
2. Read the failure categories in the worker log. A recurring `notification_reminder_failed` subject id usually means one subject row the clock reader cannot interpret, or a lock held for a long time; read that subject's state and version without opening private text. A failure with `subjectId: null` means a clock's read itself failed (schema or connectivity).
3. A recurring `notification_digest_failed` id: read that item's `email_state`, `email_due_at`, `read_at` and recipient `access_status`.
4. Restore connectivity or ship a reviewed forward fix; confirm the metric returns to 1. Do not insert ledger rows, mark items read or rewrite `email_state` by hand: the scan is idempotent and catches up by itself.

Read-only queries, using the application's search path:

```sql
SELECT count(*) AS pending_digests, min(email_due_at) AS oldest_due_at
FROM notifications WHERE email_state = 'pending' AND read_at IS NULL;

SELECT clock, stage, count(*) AS rows, max(created_at) AS last_written
FROM notification_reminders GROUP BY clock, stage ORDER BY clock, stage;

SELECT kind, variant, email_state, count(*) FROM notifications
WHERE created_at > now() - interval '1 day' GROUP BY kind, variant, email_state ORDER BY 4 DESC;
```

## A backlog of `attention_required` handoffs

A notification whose recipient has no verified address gets `email_state = 'attention_required'` and an `identity_email_handoffs` row with `purpose = 'notification'`, `status = 'attention_required'` and `failure_code = 'no_verified_destination'`. The in-app item is present; nothing is wrong with the scan. A steady trickle is normal (unverified buyers). A sudden rise means verification or the sender changed:

```sql
SELECT failure_code, count(*) FROM identity_email_handoffs
WHERE purpose = 'notification' AND status = 'attention_required' AND created_at > now() - interval '1 day'
GROUP BY failure_code;
```

SMTP-side failures follow `ops/runbooks/provider-outage.md`: handoffs retry three times and then become terminal `attention_required`. Never replay notification handoffs by hand; a reminder or digest email is a convenience, and the in-app item and the domain page remain the source of truth.

## Disabling

Setting `NOTIFICATIONS_MODE=disabled` in both services is safe at any time and loses no domain state: orders, disputes, refunds, penalties and their own emails are unaffected. The bell and inbox disappear; existing items and ledger rows stay in the database (and age out under retention once re-enabled). On re-enabling, past events are not replayed, open clocks are picked up once, and digests more than one hour overdue are suppressed rather than sent as a backlog. If commission payments are enabled, disabling notifications must be paired with disabling commission payments (configuration refuses the combination).

## Discord (Stage B)

`NOTIFICATIONS_DISCORD_MODE` ships `disabled` and requires `NOTIFICATIONS_MODE=enabled` when enabled. While disabled, no Discord deliveries are enqueued, no sender is built, settings show no Discord controls, the preferences response has no Discord field, and Discord routes return 404. In-app notices and emails keep their existing behaviour. With notification maintenance enabled, expired link attempts and links of closed accounts are cleaned up even when Discord is disabled: attempts an hour after expiry, at most 200 attempts and 200 closed links per pass. Deliveries are deleted with their 90-day notice by cascade. A user may hold at most five unexpired link attempts (each lasts ten minutes); a further start answers 429 `rate_limited`.

Owner setup, before the separately approved change that enables the switch:

1. Create a Discord application and bot. No privileged Gateway intents are needed. Choose the Pawket server, invite the bot with only Create Instant Invite (permissions `1`), and keep Membership Screening off so joined users are not pending.
2. Register exactly `{APP_BASE_URL}/api/v1/notifications/discord/callback` as the OAuth redirect URI. Pawket requests only `identify guilds.join`, sends PKCE S256 (Discord accepted it in the 2026-10-25 production test run), joins the server once and immediately revokes the user's access token. Discord keeps Pawket listed under the user's Authorized Apps after the revoke; that listing is not a failed revoke. A failed revoke is counted as `pawket_notification_operations_total{operation="discord_link",outcome="revoke_failed"}` on the web's `/api/metrics`.
3. Configure `NOTIFICATIONS_DISCORD_CLIENT_ID`, `NOTIFICATIONS_DISCORD_CLIENT_SECRET`, `NOTIFICATIONS_DISCORD_GUILD_ID` and `NOTIFICATIONS_DISCORD_BOT_TOKEN` in Coolify, with build-time availability as for `OIDC_*`, before enabling. Web receives all four; worker receives only the bot token. Check all four names and values before deploying: with Discord enabled, a missing web setting stops the web runtime from building, so every page that builds it answers 500 (and `/api/v1/*` 503). Readiness now catches this: `/api/health/ready` answers 503 with `discordConfiguration: "incomplete"` (no setting names or values), so the deploy fails its health check instead of serving 500s. Before this check, readiness still answered `ready` (2026-10-25 incident: `NOTIFICATIONS_DISCORD_GUILD_ID` was missing). The worker refuses to start without the bot token. Readiness only sees a missing setting, not a wrong value, so after any deploy that touches these settings, still load `/` and `/sign-in`, not just the health endpoint. Never put values in logs, tickets or source. The optional fake API origin is for local/test only and is refused in staging and production.
4. Rehearse with an owner-controlled account: link from notification settings, confirm every category starts off, send a test message, turn off DMs from Pawket server members and confirm the test shows the fix line, turn DMs back on and confirm the test passes, then unlink. The bot does not need a Gateway connection; test DMs were delivered without one. A real notice DM needs a Discord-eligible notice (orders, messages, drafts, disputes), so it can only be checked once commissions are enabled: the DM then links to `/notifications`, with only the category and fixed generic copy, and the in-app item and required email also arrive.

The worker runs one batch every five seconds, at most ten deliveries, one in flight, drained on shutdown. It caches DM channels and rechecks account closure, link state and category choices before sending. Read message items are skipped; message DMs follow the 15-minute digest delay and one-per-order hourly cap. Message deliveries more than one hour overdue and other deliveries more than 24 hours overdue are dropped. Other transient failures retry up to five attempts, with backoff starting at 60 seconds and doubling up to one hour. A crash after the HTTP send but before recording success can repeat one DM (at-least-once delivery).

- `pawket_notification_operations_total{operation="discord",outcome}` counts `sent`, `deferred`, `skipped`, `failed`, `retried`, `rate_limited`, `unauthorized` and `enqueue_failed`. Labels contain no recipient ids, channel ids, content or credentials. `enqueue_failed` means a notice committed with its email but its Discord delivery could not be queued, so that DM is lost; a steady rate points to a database fault, not to Discord.
- `pawket_worker_scan_healthy{scan="discord_delivery"}` is 1 after a completed run and 0 during a run, on a thrown failure or during an unauthorized pause. `pawket_worker_last_success_timestamp_seconds{scan="discord_delivery"}` records the last completed run without an unauthorized pause.
- Readiness reports `discordDelivery: "not_configured"` while disabled, `up` after a run completed within 60 seconds and the sender is not paused for authorization, otherwise `down`. This field never gates overall worker readiness.
- `PawketDiscordDeliveryStale` warns when the scan is unhealthy, or the last completed run is at least 900 seconds old, for 15 minutes. No series is published while disabled, so the alert stays quiet.
- Logs contain only `discord_delivery_failed` (optionally `deliveryId`) or `discord_unauthorized`; never provider responses, error text or tokens.

For the stale alert, check worker revision, database connectivity and the fixed failure categories. Read delivery state, attempts, available time and failure code without opening private content. A 429 defers by Discord's `retry_after` and pauses the whole sender without consuming an attempt. A 401 means the bot token was revoked or rotated: rotate it in **both** web and worker, then redeploy and repeat the test. The worker pauses five minutes without consuming an attempt. Never loop on 401 or 403: Discord counts invalid requests and can temporarily ban the IP. Errors 50007 and 50278 mark the link `unreachable` with reason `dm_closed` and skip that user's other pending deliveries. Discord sends 50278 ("no mutual guilds") when the user turned off DMs from Pawket server members or left the server; settings tell them to allow those DMs and send a test, or to link again to rejoin. Error 10013 marks `account_missing`; error 10003 clears the channel cache and opens it again on the next attempt. Other 4xx failures are terminal.

Setting `NOTIFICATIONS_DISCORD_MODE=disabled` in both services is safe at any time. In-app notices, emails and domain state continue. Pending rows stay for retention; re-enabling drops stale deliveries instead of flooding users with an old backlog. Disabling `NOTIFICATIONS_MODE` also requires disabling Discord.
