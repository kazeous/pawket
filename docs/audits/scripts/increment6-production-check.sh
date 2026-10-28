#!/usr/bin/env bash
# Increment 6 production audit, host part. READ ONLY.
# Run on the Coolify host as a user that can use docker. It prints container
# names/status, the non-secret mode flags, worker readiness and aggregate row
# counts. It prints no row contents, IDs, secrets or connection strings.
# The database part runs inside BEGIN READ ONLY ... ROLLBACK.
set -euo pipefail
APP=u1uutbkhr7anco5v9mzmroh5
pick() { docker ps --filter "name=^$1-$APP-" --format '{{.Names}}' | head -1; }
WEB=$(pick web); WORKER=$(pick worker); PG=$(pick postgres)
if [ -z "$WEB" ] || [ -z "$WORKER" ] || [ -z "$PG" ]; then
  echo "container not found: web='$WEB' worker='$WORKER' postgres='$PG'"; exit 1
fi

echo "== containers"
docker ps -a --filter "name=-$APP-" --format '{{.Names}}  {{.Status}}  created {{.CreatedAt}}'
for s in web worker; do
  n=$(docker ps --filter "name=^$s-$APP-" --format '{{.Names}}' | wc -l)
  if [ "$n" -eq 1 ]; then echo "running $s containers: 1"; else echo "running $s containers: $n  <-- expected exactly 1 (leftover from an earlier deploy?)"; fi
done

echo "== mode flags"
for c in "$WEB" "$WORKER"; do
  echo "-- ${c%%-*}"
  docker exec "$c" node -e 'for (const v of ["APP_REVISION","COMMISSION_INTAKE_MODE","COMMISSION_PAYMENTS_MODE","TIP_PAYMENTS_MODE","CREATOR_PUBLISHING_MODE","SEPAY_INGRESS_MODE","PUBLIC_MEDIA_RETENTION_MODE"]) console.log(v + "=" + (process.env[v] ?? "(unset)"))'
done

echo "== worker readiness"
docker exec "$WORKER" node -e "fetch('http://127.0.0.1:9464/health/ready').then(async (r) => console.log(r.status, await r.text())).catch((e) => console.log('error', e.message))"

echo "== database aggregates (read only)"
docker exec -i "$PG" sh -c 'psql -X -q -v ON_ERROR_STOP=1 -At -F " " -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '5s';
SELECT 'migrations', count(*) FROM drizzle.__drizzle_migrations
UNION ALL SELECT 'creator_pages', count(*) FROM creator_pages
UNION ALL SELECT 'commission_policy_revisions', count(*) FROM commission_policy_revisions
UNION ALL SELECT 'commission_policy_current', count(*) FROM commission_policy_current
UNION ALL SELECT 'creator_commission_settings', count(*) FROM creator_commission_settings
UNION ALL SELECT 'commission_packages', count(*) FROM commission_packages
UNION ALL SELECT 'commission_package_revisions', count(*) FROM commission_package_revisions
UNION ALL SELECT 'commission_orders', count(*) FROM commission_orders
UNION ALL SELECT 'commission_reservations', count(*) FROM commission_reservations
UNION ALL SELECT 'commission_events', count(*) FROM commission_events
UNION ALL SELECT 'payment_intents_all', count(*) FROM payment_intents
UNION ALL SELECT 'payment_intents_commission', count(*) FROM payment_intents WHERE commission_order_id IS NOT NULL
UNION ALL SELECT 'outbox_commission_all', count(*) FROM system_outbox WHERE event_type LIKE 'commission.%' OR aggregate_type LIKE 'commission%'
UNION ALL SELECT 'outbox_commission_unpublished', count(*) FROM system_outbox WHERE (event_type LIKE 'commission.%' OR aggregate_type LIKE 'commission%') AND published_at IS NULL
UNION ALL SELECT 'outbox_unpublished_all', count(*) FROM system_outbox WHERE published_at IS NULL
UNION ALL SELECT 'outbox_unpublished_with_error', count(*) FROM system_outbox WHERE published_at IS NULL AND last_error IS NOT NULL;
ROLLBACK;
SQL
echo "== done $(date -u +%Y-%m-%dT%H:%M:%SZ)"
