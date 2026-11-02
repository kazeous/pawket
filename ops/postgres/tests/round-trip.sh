#!/usr/bin/env bash
# Round trip for the pawket-postgres image (ops/postgres): WAL archiving and pgBackRest backups to a
# disposable S3 server, the monthly restore check, a point-in-time restore and a failing restore
# check. It builds pawket-postgres:ci, creates only its own network, volumes and containers, publishes
# Postgres on an ephemeral loopback port and removes everything except the image on exit.
# Every key, password and passphrase below is a fake test value.
set -euo pipefail

# Git Bash on Windows rewrites container paths such as /tmp/pitr; this is a no-op elsewhere.
export MSYS_NO_PATHCONV=1

repo_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)
image=pawket-postgres:ci
s3mock_image=adobe/s3mock:5.2.0@sha256:7a37f0d796e81a28b970c892dcae532797014616b3312b467af8f0274ebf0c26

run=pawket-round-trip-$$-$RANDOM
pg=$run-postgres
s3=$run-s3mock
backup=$run-backup
scheduler=$run-scheduler
volumes=("$run-data" "$run-socket" "$run-spool" "$run-scratch")
work=$(mktemp -d)

db=pawket_round_trip
db_user=pawket
db_password=round-trip-database-password
bucket=pawket-round-trip
revision=$(cd "$repo_root" && git rev-parse HEAD 2>/dev/null || echo local)
expected_revision=local
if [[ "$revision" =~ ^[0-9a-f]{40}$ ]]; then expected_revision=$revision; fi

# Production reads the real AWS endpoint from pgbackrest.conf; the round trip points pgBackRest at
# s3mock through the CI overrides the image contract allows.
backup_env=(
  -e PAWKET_BACKUP_MODE=enabled
  -e PGBACKREST_REPO1_S3_BUCKET="$bucket"
  -e PGBACKREST_REPO1_S3_KEY=round-trip-access-key
  -e PGBACKREST_REPO1_S3_KEY_SECRET=round-trip-secret-key
  -e PGBACKREST_REPO1_CIPHER_PASS=round-trip-cipher-pass
  -e PGBACKREST_REPO1_S3_ENDPOINT=s3mock:9191
  -e PGBACKREST_REPO1_S3_REGION=us-east-1
  -e PGBACKREST_REPO1_S3_URI_STYLE=path
  -e PGBACKREST_REPO1_STORAGE_VERIFY_TLS=n
  -e PGBACKREST_PG1_USER="$db_user"
  -e POSTGRES_DB="$db"
  -e POSTGRES_USER="$db_user"
)

cleanup() {
  local status=$?
  trap - EXIT
  if [ "$status" -ne 0 ]; then
    echo "Round trip failed (exit $status). Recent postgres log lines:" >&2
    docker logs --tail 60 "$pg" >&2 2>&1 || true
  fi
  for container in "$pg" "$s3" "$backup" "$scheduler"; do
    docker rm -f "$container" >/dev/null 2>&1 || true
  done
  for volume in "${volumes[@]}"; do
    docker volume rm "$volume" >/dev/null 2>&1 || true
  done
  docker network rm "$run" >/dev/null 2>&1 || true
  rm -rf "$work"
  exit "$status"
}
trap cleanup EXIT

pass() { echo "PASS $1"; }
fail() {
  echo "FAIL $1" >&2
  exit 1
}

# Runs a job and keeps its output out of the log unless it fails.
quietly() {
  local log=$work/step.log
  if ! "$@" >"$log" 2>&1; then
    cat "$log" >&2
    return 1
  fi
}

wait_for() {
  local what=$1
  shift
  for _ in $(seq 1 120); do
    if "$@" >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  fail "timed out waiting for $what"
}

sql() {
  docker exec "$pg" psql -X -q -t -A -v ON_ERROR_STOP=1 -U "$db_user" -d "$db" -c "$1" | tr -d '\r'
}

newest_restore_check() {
  sql "select r.outcome || '|' || coalesce(r.failure_code, '') || '|' ||
         (select count(*) from ops_backup_runs m where m.id = r.marker_id and m.kind = 'restore_marker')
       from ops_backup_runs r where r.kind = 'restore_check'
       order by r.finished_at desc, r.created_at desc limit 1"
}

scratch_contents() {
  docker exec "$backup" ls -A /var/lib/pawket-restore | tr -d '\r'
}

# Asynchronous archive-get would leave decrypted WAL in the shared spool volume.
no_prefetched_wal() {
  docker exec "$backup" test ! -e /var/spool/pgbackrest/archive/pawket/in
}

echo "Building $image"
(cd "$repo_root" && docker build --quiet --tag "$image" ops/postgres) >/dev/null

# 1
status=0
output=$(docker run --rm -e PAWKET_BACKUP_MODE=enabled -e PGBACKREST_REPO1_S3_KEY=round-trip-access-key \
  -e PGBACKREST_REPO1_S3_KEY_SECRET=round-trip-secret-key -e PGBACKREST_REPO1_CIPHER_PASS=round-trip-cipher-pass \
  "$image" pawket-archive-push /dev/null 2>&1) || status=$?
if [ "$status" -ne 1 ] || ! grep -q PGBACKREST_REPO1_S3_BUCKET <<<"$output"; then
  echo "$output" >&2
  fail "archive-push refuses when enabled without a bucket (exit $status)"
fi
pass "archive-push refuses when enabled without a bucket"

# 2
docker run --rm -e PAWKET_BACKUP_MODE=disabled "$image" pawket-archive-push /dev/null ||
  fail "archive-push is a no-op while disabled"
pass "archive-push is a no-op while disabled"

# Extra: the scheduled jobs default to disabled and do nothing, usage errors exit 2, and the
# scheduler entrypoint stays up on the baked crontab.
for job in "pawket-backup full" "pawket-backup diff" "pawket-restore-check"; do
  # shellcheck disable=SC2086
  docker run --rm --user postgres "$image" $job >/dev/null || fail "$job is a no-op while disabled"
done
for usage in "pawket-backup" "pawket-backup weekly" "pawket-restore" "pawket-record-run base_full"; do
  status=0
  # shellcheck disable=SC2086
  docker run --rm --user postgres "$image" $usage >/dev/null 2>&1 || status=$?
  [ "$status" -eq 2 ] || fail "$usage exits 2 (got $status)"
done
docker run -d --name "$scheduler" --user postgres --entrypoint pawket-backup-scheduler "$image" >/dev/null
sleep 3
[ "$(docker inspect -f '{{.State.Running}}' "$scheduler" | tr -d '\r')" = true ] || {
  docker logs "$scheduler" >&2
  fail "the backup scheduler starts"
}
docker rm -f "$scheduler" >/dev/null
pass "disabled jobs are no-ops, usage errors exit 2 and the scheduler starts"

# 3
docker network create "$run" >/dev/null
for volume in "${volumes[@]}"; do docker volume create "$volume" >/dev/null; done
docker run -d --name "$s3" --network "$run" --network-alias s3mock \
  -e COM_ADOBE_TESTING_S3MOCK_STORE_INITIAL_BUCKETS="$bucket" -e COM_ADOBE_TESTING_S3MOCK_STORE_REGION=us-east-1 \
  "$s3mock_image" >/dev/null
docker run -d --name "$pg" --network "$run" -p 127.0.0.1::5432 -e POSTGRES_PASSWORD="$db_password" \
  "${backup_env[@]}" -v "$run-data:/var/lib/postgresql" -v "$run-socket:/var/run/postgresql" \
  -v "$run-spool:/var/spool/pgbackrest" "$image" >/dev/null
# Production runs pawket-backup-scheduler here; sleep under --init (which reaps like supercronic does)
# keeps a scheduled job from firing in the middle of the run.
docker run -d --name "$backup" --network "$run" --init --user postgres --entrypoint sleep -e APP_REVISION="$revision" \
  "${backup_env[@]}" -v "$run-data:/var/lib/postgresql" -v "$run-socket:/var/run/postgresql" \
  -v "$run-spool:/var/spool/pgbackrest" -v "$run-scratch:/var/lib/pawket-restore" "$image" infinity >/dev/null
# The entrypoint's initdb server listens on the socket only, so wait for TCP.
wait_for "PostgreSQL" docker exec "$pg" pg_isready -q -h 127.0.0.1 -U "$db_user" -d "$db"
wait_for "the S3 server" docker exec "$backup" bash -c 'exec 3<>/dev/tcp/s3mock/9191'
port=$(docker port "$pg" 5432/tcp | head -n 1 | tr -d '\r')
port=${port##*:}
(
  cd "$repo_root"
  # The Windows corepack shim needs its path converted again.
  unset MSYS_NO_PATHCONV
  export DATABASE_URL="postgresql://$db_user:$db_password@127.0.0.1:$port/$db"
  quietly corepack pnpm --filter @pawket/database db:migrate
) || fail "database migrations"
docker exec -i "$pg" psql -X -q -v ON_ERROR_STOP=1 -U "$db_user" -d "$db" <"$repo_root/ops/postgres/tests/fixture.sql" ||
  fail "fixture load"
[ "$(sql "select count(*) > 0 from drizzle.__drizzle_migrations")" = t ] || fail "migrations journal is empty"
[ "$(sql "select count(*) from identity_role_grants where role = 'owner' and state = 'active'")" = 1 ] ||
  fail "fixture owner grant"
pass "postgres starts with WAL archiving, migrates and loads the fixture"

# 4
quietly docker exec -e PAWKET_BACKUP_MODE=disabled "$backup" pawket-backup stanza-create ||
  fail "stanza-create while backups are disabled"
quietly docker exec "$backup" pawket-backup full || fail "full backup"
[ "$(sql "select count(*) from ops_backup_runs where kind = 'base_full' and outcome = 'succeeded'
           and backup_label ~ '^[0-9]{8}-[0-9]{6}F\$' and revision = '$expected_revision'")" = 1 ] ||
  fail "one succeeded base_full row with a label"
pass "stanza and full backup"

# 5
# pgBackRest picks the backup set for a time target by stop time < target in whole seconds, so T must fall
# in a later second than the full backup's stop or no set qualifies (seen in CI on PR #52).
sleep 2
sql "insert into ci_round_trip (phase) values ('a')"
target=$(sql "select to_char(now() at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')")
sleep 2
sql "insert into ci_round_trip (phase) values ('b')"
quietly docker exec "$backup" pawket-backup diff || fail "differential backup"
[ "$(sql "select count(*) from ops_backup_runs where kind = 'base_diff' and outcome = 'succeeded'
           and backup_label ~ '^[0-9]{8}-[0-9]{6}F_[0-9]{8}-[0-9]{6}D\$'")" = 1 ] ||
  fail "one succeeded base_diff row with a label"
pass "phase a before T, phase b after T, then a differential backup"

# 6
quietly docker exec "$backup" pawket-restore-check || fail "restore check"
[ "$(newest_restore_check)" = "succeeded||1" ] || fail "newest restore_check row (got $(newest_restore_check))"
[ -z "$(scratch_contents)" ] || fail "scratch volume is empty after the restore check"
no_prefetched_wal || fail "no prefetched WAL is left in the spool volume after the restore check"
pass "restore check succeeds"

# 7
quietly docker exec "$backup" pawket-restore /tmp/pitr --time "$target" || fail "point-in-time restore"
phases=$(docker exec -i "$backup" bash -s -- "$db_user" "$db" <<'PITR' | tr -d '\r'
set -euo pipefail
mkdir -p /tmp/pitr-socket
PGBACKREST_ARCHIVE_ASYNC=n pg_ctl -D /tmp/pitr -l /tmp/pitr.log -W start \
  -o "-c listen_addresses='' -c unix_socket_directories=/tmp/pitr-socket -c port=5434 -c archive_mode=off" >/dev/null
state=""
for _ in $(seq 1 300); do
  state=$(psql -X -w -h /tmp/pitr-socket -p 5434 -U "$1" -d "$2" -tAc 'select pg_is_in_recovery()' 2>/dev/null || true)
  [ "$state" = f ] && break
  sleep 1
done
if [ "$state" != f ]; then
  echo "the point-in-time copy never left recovery" >&2
  tail -n 30 /tmp/pitr.log >&2
  exit 1
fi
psql -X -w -h /tmp/pitr-socket -p 5434 -U "$1" -d "$2" -tA -v ON_ERROR_STOP=1 \
  -c "select coalesce(string_agg(phase, ',' order by phase), '') from ci_round_trip"
pg_ctl -D /tmp/pitr -m immediate stop >/dev/null
PITR
) || fail "start the point-in-time copy"
[ "$phases" = a ] || fail "point-in-time restore to T keeps a and drops b (got '$phases')"
no_prefetched_wal || fail "the point-in-time copy fetched WAL synchronously"
pass "point-in-time restore to T keeps a and drops b"

# 8
docker exec "$backup" pawket-backup full >"$work/full.log" 2>&1 &
full_job=$!
docker exec "$backup" pawket-restore-check >"$work/check.log" 2>&1 &
check_job=$!
full_status=0
wait "$full_job" || full_status=$?
check_status=0
wait "$check_job" || check_status=$?
if [ "$full_status" -ne 0 ] || [ "$check_status" -ne 0 ]; then
  cat "$work/full.log" "$work/check.log" >&2
  fail "full backup and restore check started together (exit $full_status and $check_status)"
fi
[ "$(sql "select count(*) from ops_backup_runs where kind = 'base_full' and outcome = 'succeeded'")" = 2 ] ||
  fail "second base_full row"
[ "$(sql "select count(*) from ops_backup_runs where kind = 'restore_check' and outcome = 'succeeded'")" = 2 ] ||
  fail "second restore_check row"
# The job lock serialises them: one run finished before the other started.
[ "$(sql "select f.finished_at <= c.started_at or c.finished_at <= f.started_at
          from (select started_at, finished_at from ops_backup_runs where kind = 'base_full'
                order by finished_at desc limit 1) f,
               (select started_at, finished_at from ops_backup_runs where kind = 'restore_check'
                order by finished_at desc limit 1) c")" = t ] ||
  fail "the full backup and restore check ran one after the other"
pass "full backup and restore check started together both succeed"

# 9
status=0
docker exec -e PGBACKREST_REPO1_CIPHER_PASS=round-trip-wrong-cipher-pass "$backup" pawket-restore-check \
  >"$work/failed-check.log" 2>&1 || status=$?
[ "$status" -eq 1 ] || {
  cat "$work/failed-check.log" >&2
  fail "restore check with a wrong passphrase exits 1 (got $status)"
}
[ "$(newest_restore_check)" = "failed|restore_failed|1" ] ||
  fail "newest restore_check row is failed/restore_failed (got $(newest_restore_check))"
[ -z "$(scratch_contents)" ] || fail "scratch volume is empty after the failed restore check"
pass "a failed restore check records restore_failed and leaves the scratch volume empty"

# Extra: the restore check runs as the owner of the live data, so it must refuse a scratch volume it did
# not fill, before any work and without deleting anything.
markers=$(sql "select count(*) from ops_backup_runs where kind = 'restore_marker'")
docker exec "$backup" touch /var/lib/pawket-restore/PG_VERSION
status=0
docker exec "$backup" pawket-restore-check >"$work/stray-check.log" 2>&1 || status=$?
[ "$status" -eq 1 ] && grep -q "looks like a PostgreSQL data directory" "$work/stray-check.log" || {
  cat "$work/stray-check.log" >&2
  fail "restore check over a stray PG_VERSION exits 1 (got $status)"
}
[ "$(newest_restore_check)" = "failed|not_configured|0" ] ||
  fail "newest restore_check row is failed/not_configured (got $(newest_restore_check))"
docker exec "$backup" test -f /var/lib/pawket-restore/PG_VERSION || fail "the stray PG_VERSION was deleted"
[ "$(sql "select count(*) from ops_backup_runs where kind = 'restore_marker'")" = "$markers" ] ||
  fail "the refused restore check wrote a marker"
docker exec "$backup" rm /var/lib/pawket-restore/PG_VERSION
pass "a restore check refuses a scratch volume holding a stray PG_VERSION and deletes nothing"

# Extra: the same refusal when the live data volume is mounted as the scratch volume.
status=0
docker run --rm --user postgres --entrypoint pawket-restore-check "${backup_env[@]}" \
  -v "$run-data:/var/lib/postgresql" -v "$run-socket:/var/run/postgresql" -v "$run-spool:/var/spool/pgbackrest" \
  -v "$run-data:/var/lib/pawket-restore" "$image" >"$work/misbound-check.log" 2>&1 || status=$?
[ "$status" -eq 1 ] && grep -q "the scratch volume is the live data volume" "$work/misbound-check.log" || {
  cat "$work/misbound-check.log" >&2
  fail "restore check with the live data volume as scratch exits 1 (got $status)"
}
[ "$(newest_restore_check)" = "failed|not_configured|0" ] ||
  fail "newest restore_check row is failed/not_configured (got $(newest_restore_check))"
docker exec "$pg" test -s /var/lib/postgresql/18/docker/PG_VERSION || fail "the live data directory was touched"
[ "$(sql "select count(*) from ops_backup_runs where kind = 'restore_marker'")" = "$markers" ] ||
  fail "the refused restore check wrote a marker"
pass "a restore check refuses the live data volume as its scratch volume"

# Extra: pgbackrest verify exits 0 even when it finds invalid files, so prove the restore check reads its
# summary. Corrupt one file of the first full backup in s3mock's store; restoring the newest full never
# reads it, so only verify can notice.
first_full=$(sql "select backup_label from ops_backup_runs where kind = 'base_full' and outcome = 'succeeded'
                  order by finished_at limit 1")
docker exec "$s3" sh -c '
  set -e
  metadata=$(grep -l "\"key\":\"pawket/backup/pawket/$1/pg_data/PG_VERSION" /tmp/s3mockFileStore*/"$2"/*/objectMetadata.json)
  data=$(dirname "$metadata")/binaryData
  head -c "$(wc -c <"$data")" /dev/urandom >"$data"
' sh "$first_full" "$bucket" || fail "corrupt one file of the first full backup"
status=0
docker exec "$backup" pawket-restore-check >"$work/verify-check.log" 2>&1 || status=$?
[ "$status" -eq 1 ] || {
  cat "$work/verify-check.log" >&2
  fail "restore check over a corrupted repository exits 1 (got $status)"
}
[ "$(newest_restore_check)" = "failed|verify_failed|1" ] ||
  fail "newest restore_check row is failed/verify_failed (got $(newest_restore_check))"
[ -z "$(scratch_contents)" ] || fail "scratch volume is empty after the verify failure"
pass "a corrupted older backup file makes the restore check fail with verify_failed"

# Extra: archive-push failed before stanza-create, which once made the postmaster (as PID 1) reap the
# failed asynchronous pgBackRest process and restart every backend. Require those failures so the log
# check cannot pass vacuously.
[ "$(sql "select failed_count > 0 from pg_stat_archiver")" = t ] || fail "archive-push failed before stanza-create"
if docker logs "$pg" 2>&1 | grep -E "untracked child process|terminating any other active server processes" >&2; then
  fail "postgres never restarts after a failed archive-push"
fi
pass "postgres never restarts after a failed archive-push"

echo "All round-trip cases passed"
