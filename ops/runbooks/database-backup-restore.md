# Database backup and restore

PostgreSQL runs from the `pawket-postgres` image (`ops/postgres`): the official PostgreSQL 18 image plus pgBackRest, with WAL archiving on and about five minutes of possible data loss (`archive_timeout=300`). A second service, `backup`, runs from the same image and holds only the schedule: a full backup on Sunday 02:00, a differential on Monday to Saturday 02:00 and a restore check at 04:00 on the 1st, all in Asia/Ho_Chi_Minh time. Backups are encrypted (`aes-256-cbc`) before they leave the VM and kept in an S3 bucket in `us-east-1`; four full backups and the WAL they need are retained.

This file covers, in order: the owner steps to set backups up (OS-1 to OS-3), day-to-day operation, the off-VM rehearsal and the authentik confirmation (OS-5), rollback, and the evidence template. Detection and response for the alerts is last. Never write a key, passphrase, connection string, bucket name or account id into this file, an incident, a commit or a chat; use placeholders such as `<bucket>` and `<account-id>`.

Everything here is a read-only check unless a step says it changes something. Backups are inert until `PAWKET_BACKUP_MODE=enabled`: while it is `disabled` the archive command reports success without copying anything, and `full`, `diff` and the restore check do nothing.

## Pre-deploy volume backup

OS-1. The deploy that introduces `pawket-postgres` replaces the database image. Coolify removes the old container before the new one starts, so take a restorable copy of the data first and ship this change alone.

First, a read-only pre-check on the running database. The new image starts PostgreSQL with `archive_mode=on`, which refuses to start if `wal_level` is `minimal`, and a leftover `archive_*` setting in the data directory's configuration files could conflict with the new archive command. `<superuser>` and `<database>` are the production `POSTGRES_USER` and `POSTGRES_DB`:

```
docker exec <postgres container> psql -U <superuser> -d <database> -Atc "show server_version; show wal_level; select name, setting from pg_file_settings where name in ('wal_level', 'archive_mode', 'archive_command', 'archive_library', 'archive_timeout')"
```

Expected: a server version starting with `18.` (the new image pins 18.6; minor releases keep the same data format, but if production is newer than 18.6, tell the controller so the pinned image is updated first), `replica` or `logical`, and no `archive_*` rows (a `wal_level` row is fine if it says `replica` or `logical`). If `wal_level` is `minimal` or any `archive_*` row appears, stop and send the controller that output before deploying.

1. In Coolify open the Pawket application's persistent storage and trigger the volume backup of `postgres-data` (the `postgres_data` volume). Wait for it to finish.
2. Confirm the archive exists at its destination and open it far enough to see that it is not empty. Do not restore it; confirming existence and size is the requirement.
3. Record the time, the archive size and the Pawket revision that is running now (see the evidence template). Keep the archive until the new image has run for a week and the first full backup and restore check have succeeded.

Deploy with `PAWKET_BACKUP_MODE` unset or `disabled`. Expect a short database restart once the new image has built on the VM. From now on the image tag follows the deployed commit, so every deploy restarts the database briefly, as it already does for clamd. Afterwards run the usual health and revision check, then confirm the settings took effect (replace `<postgres container>` with the name from `docker ps`; Coolify names containers `<service>-<resource id>-<timestamp>`):

```
docker exec <postgres container> sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "show archive_mode; show archive_timeout; show archive_command"'
```

The output must show `on`, `5min` and a command that starts with `/usr/local/bin/pawket-archive-push`. If the container is not healthy, follow "Rollback to the stock image" below rather than editing it by hand.

## Bucket and IAM

OS-2. This is done once in the owner's AWS account, outside this repository. Use the console or the AWS CLI; only the resulting settings matter.

Create a dedicated bucket `<bucket>` in `us-east-1` with:

- Object Ownership: bucket owner enforced (ACLs disabled).
- Block Public Access: all four settings on.
- Versioning: enabled.
- Default encryption: SSE-S3 (AES-256).
- A bucket policy that refuses requests that do not use TLS:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "DenyInsecureTransport",
      "Effect": "Deny",
      "Principal": "*",
      "Action": "s3:*",
      "Resource": [
        "arn:aws:s3:::<bucket>",
        "arn:aws:s3:::<bucket>/*"
      ],
      "Condition": { "Bool": { "aws:SecureTransport": "false" } }
    }
  ]
}
```

- A lifecycle rule applied to the whole bucket: noncurrent versions expire after 30 days and incomplete multipart uploads abort after 7 days. Do not add an expiry for current versions; pgBackRest expires its own backups. Object Lock is not used, because pgBackRest has to delete expired objects.

```json
{
  "Rules": [
    {
      "ID": "pawket-backup-housekeeping",
      "Status": "Enabled",
      "Filter": { "Prefix": "" },
      "NoncurrentVersionExpiration": { "NoncurrentDays": 30 },
      "AbortIncompleteMultipartUpload": { "DaysAfterInitiation": 7 }
    }
  ]
}
```

Create two IAM users. Neither gets console access or any other policy.

`pawket-backup-vm` is the key stored in Coolify. It can write and delete current objects, but it is explicitly denied deleting versions and changing versioning, lifecycle or the bucket policy, so a compromised VM can hide current backups but cannot destroy their history within 30 days:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ListAndLocate",
      "Effect": "Allow",
      "Action": ["s3:ListBucket", "s3:GetBucketLocation"],
      "Resource": "arn:aws:s3:::<bucket>"
    },
    {
      "Sid": "ReadWriteCurrentObjects",
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::<bucket>/*"
    },
    {
      "Sid": "NoHistoryOrPolicyChanges",
      "Effect": "Deny",
      "Action": [
        "s3:DeleteObjectVersion",
        "s3:PutBucketVersioning",
        "s3:PutLifecycleConfiguration",
        "s3:PutBucketPolicy",
        "s3:DeleteBucketPolicy"
      ],
      "Resource": [
        "arn:aws:s3:::<bucket>",
        "arn:aws:s3:::<bucket>/*"
      ]
    }
  ]
}
```

`pawket-backup-restore` is for restores and the rehearsal only. Its key lives in the owner's password manager and is never put on the VM or in Coolify:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ListAndLocate",
      "Effect": "Allow",
      "Action": ["s3:ListBucket", "s3:GetBucketLocation"],
      "Resource": "arn:aws:s3:::<bucket>"
    },
    {
      "Sid": "ReadObjects",
      "Effect": "Allow",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::<bucket>/*"
    }
  ]
}
```

Generate an access key for each user. Generate the repository passphrase (at least 32 random characters). Store all of these, and the bucket name, in the owner's password manager before using them anywhere. Without the passphrase no backup can be read, so confirm the password manager entry is saved and syncs to a second device before continuing.

## Enable backups

OS-3. Do the steps in this order. WAL archiving must never start before the stanza exists: `archive-push` fails until `stanza-create` has run, and every failed attempt leaves its WAL segment in `pg_wal`, where it piles up on the database volume. That is why the stanza is created while the mode is still `disabled`.

1. In Coolify set these as runtime variables only (not build-time: Coolify passes every build-time variable into each image build) for the Pawket application, leaving `PAWKET_BACKUP_MODE` at `disabled`:

   | Variable | Value |
   | --- | --- |
   | `PAWKET_BACKUP_S3_BUCKET` | `<bucket>` |
   | `PAWKET_BACKUP_S3_ACCESS_KEY_ID` | access key id of `pawket-backup-vm` |
   | `PAWKET_BACKUP_S3_SECRET_ACCESS_KEY` | secret key of `pawket-backup-vm` |
   | `PAWKET_BACKUP_CIPHER_PASS` | the repository passphrase |
   | `PAWKET_BACKUP_MODE` | `disabled` |

   Settings are optional in Compose, so a missing value never fails a deploy. Mark the key, secret and passphrase as secrets.
2. Redeploy. Find the backup container (`docker ps --format '{{.Names}}' | grep '^backup-'`).
3. Create the stanza. This works in either mode once the four S3 settings are present and writes the repository's metadata to the bucket:

   ```
   docker exec <backup container> pawket-backup stanza-create
   ```

   Expect `pawket-backup: stanza pawket is ready`. A message naming an unset setting means step 1 or the redeploy did not take; a pgBackRest error about credentials, region or the passphrase means a wrong value, so fix it and repeat. Never run the command with a different passphrase against a bucket that already has a stanza.
4. In Coolify set `PAWKET_BACKUP_MODE=enabled` and redeploy. The postgres container restarts once and starts archiving WAL.
5. Confirm archiving and the repository:

   ```
   docker exec <backup container> pgbackrest --stanza=pawket check
   docker exec <backup container> pgbackrest --stanza=pawket info
   ```

   `check` must succeed (it forces a WAL switch and waits for the archive).
6. Take the first full backup, which also records a `base_full` row:

   ```
   docker exec <backup container> pawket-backup full
   ```

   Expect `pawket-backup: full backup <label> succeeded`. It can take several minutes; record how long and the size shown by `pgbackrest info`.
7. Run a manual restore check. It restores the new backup and the archived WAL into the scratch volume, starts a throwaway PostgreSQL without network access, checks it, deletes the scratch data and records the result. Make sure the VM has free disk at least the size of the database first:

   ```
   docker exec <backup container> pawket-restore-check
   ```

   Expect `pawket-restore-check: restore check succeeded`. It can take up to about 40 minutes.
8. Read the run records (read-only) and send the controller only the columns shown, never contents:

   ```
   docker exec <postgres container> sh -c 'PGOPTIONS="-c default_transaction_read_only=on" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "select kind, outcome, started_at, finished_at, backup_label, failure_code, revision from ops_backup_runs order by finished_at desc limit 10"'
   ```

   Expect a `base_full` row (`succeeded`, with a label), a `restore_marker` row and a `restore_check` row (`succeeded`), all with the deployed revision.

If a step fails, leave `PAWKET_BACKUP_MODE` as it is when that is `disabled`. If it is already `enabled`, fix the cause before the next scheduled run; the alerts below describe what a failed run looks like.

## Operation

Run all of these from the VM with `docker exec <container> ...`. Backup commands run in the `backup` container as the `postgres` user.

- Status of the repository, backups and WAL range: `pgbackrest --stanza=pawket info`.
- Take a backup now (waits for a running backup or restore check, because they share a job lock): `pawket-backup full` or `pawket-backup diff`. Both do nothing while the mode is `disabled`.
- Run the restore check now: `pawket-restore-check`.
- Restore into an empty directory (never over a live data directory): `pawket-restore <empty-dir>` for the end of the archive, or `pawket-restore <empty-dir> --time <ISO-8601>` for a point in time. It does not start PostgreSQL.
- Recent runs (read-only): the `ops_backup_runs` query in "Enable backups", step 8.

Changing the schedule, retention or `archive_timeout` means changing `ops/postgres` and redeploying; do not edit files in a running container. Never change the passphrase or `repo1-cipher-type` on an existing repository: that needs a new stanza in a new bucket path.

Disk to watch: the `postgres_data` volume (WAL waits there if S3 is unreachable; pgBackRest drops queued WAL beyond 4 GiB to keep the database up), the `pgbackrest_spool` volume, and the `restore_scratch` volume during a restore check.

## Off-VM restore rehearsal

OS-5, once before wave 1 and again after any change of cloud account, bucket or passphrase. It proves that the backups can be restored without the Oracle VM and that the passphrase and restore key exist outside it.

Handling rules. The restored copy holds production personal data.

- Only the owner runs this. Agents never read the restored data, and nothing from it is copied into the repository, a chat or an issue.
- Use a computer whose disk is encrypted (for example BitLocker) and that is not shared.
- Use only the `pawket-backup-restore` key and the passphrase from the password manager. Do not copy anything from the VM or from Coolify.
- Type the key and passphrase at a hidden prompt so they are not saved in shell history, and unset them afterwards.
- Delete the container, volumes and image when finished, and empty any export of query output.
- Record only the evidence listed in the template: times, label, counts and yes or no results.

Steps, on Docker Desktop in Git Bash (or WSL). In Git Bash run `export MSYS_NO_PATHCONV=1` first; otherwise Git Bash rewrites the container paths below (such as `/var/lib/pawket-restore`) into Windows paths and the commands fail.

1. Build the image at the deployed revision. The revision is the one shown by the health check:

   ```
   git clone <repository url> pawket-rehearsal && cd pawket-rehearsal && git checkout <revision>
   docker build -t pawket-postgres:rehearsal ops/postgres
   ```

2. Read the secrets into the shell without echo, then start a container that only sleeps, as the `postgres` user, with a scratch volume. The values stay visible to `docker inspect` on this computer until step 6 removes the container, so do not leave it running unattended:

   ```
   read -rsp "restore access key id: " PAWKET_KEY; echo
   read -rsp "restore secret key: " PAWKET_SECRET; echo
   read -rsp "repository passphrase: " PAWKET_PASS; echo
   docker volume create pawket-rehearsal-data
   docker run -d --name pawket-rehearsal --user postgres --entrypoint sleep \
     -e PGBACKREST_REPO1_S3_BUCKET=<bucket> \
     -e PGBACKREST_REPO1_S3_KEY="$PAWKET_KEY" \
     -e PGBACKREST_REPO1_S3_KEY_SECRET="$PAWKET_SECRET" \
     -e PGBACKREST_REPO1_CIPHER_PASS="$PAWKET_PASS" \
     -v pawket-rehearsal-data:/var/lib/pawket-restore \
     pawket-postgres:rehearsal infinity
   unset PAWKET_KEY PAWKET_SECRET PAWKET_PASS
   ```

3. List the repository, then restore the latest backup and archived WAL into the volume and start a copy with no network and no archiving:

   ```
   docker exec pawket-rehearsal pgbackrest --stanza=pawket info
   docker exec pawket-rehearsal pawket-restore /var/lib/pawket-restore/data
   docker exec pawket-rehearsal sh -c 'mkdir -m 0700 /var/lib/pawket-restore/sock && pg_ctl -D /var/lib/pawket-restore/data -l /var/lib/pawket-restore/postgres.log -w -t 1800 start -o "-c listen_addresses= -c unix_socket_directories=/var/lib/pawket-restore/sock -c port=5433 -c archive_mode=off"'
   ```

   `info` must list the full backups, and a successful restore ends with `pawket-restore: restored into the target directory`. A passphrase error here means the password manager entry is wrong, which is the finding the rehearsal exists to make.
4. Repeat the restore-check assertions by hand. `<superuser>` and `<database>` are the production `POSTGRES_USER` and `POSTGRES_DB` from the password manager. Print counts and booleans only:

   ```
   docker exec pawket-rehearsal psql -h /var/lib/pawket-restore/sock -p 5433 -U <superuser> -d <database> -Atc "select pg_is_in_recovery()"
   docker exec pawket-rehearsal psql -h /var/lib/pawket-restore/sock -p 5433 -U <superuser> -d <database> -Atc "select count(*) from drizzle.__drizzle_migrations"
   docker exec pawket-rehearsal psql -h /var/lib/pawket-restore/sock -p 5433 -U <superuser> -d <database> -Atc "select count(*) from identity_role_grants where role = 'owner' and state = 'active'"
   docker exec pawket-rehearsal psql -h /var/lib/pawket-restore/sock -p 5433 -U <superuser> -d <database> -Atc "select id from ops_backup_runs where kind = 'restore_marker' order by finished_at desc limit 1"
   ```

   Expected: `f`; the same migration count production reports (`select count(*) from drizzle.__drizzle_migrations` on the VM); `1`; and the id of a `restore_marker` row that also appears in production's `ops_backup_runs` (run `pawket-restore-check` or compare with its latest marker). The marker proves the chain from base backup through the latest archived WAL.
5. Verify the repository itself: `docker exec pawket-rehearsal pgbackrest --stanza=pawket --output=text --verbose verify` must print `status: ok`.
6. Clean up, then confirm nothing is left:

   ```
   docker exec pawket-rehearsal pg_ctl -D /var/lib/pawket-restore/data -m immediate stop
   docker rm -f pawket-rehearsal
   docker volume rm pawket-rehearsal-data
   docker image rm pawket-postgres:rehearsal
   docker ps -a --filter name=pawket-rehearsal
   docker volume ls --filter name=pawket-rehearsal
   ```

Record the evidence under its own environment heading in `docs/audits/open-findings.md`.

## authentik backup confirmation

OS-5, in the same sitting (decision H11). authentik is outside this repository, but restoring Pawket without it leaves nobody able to sign in. Confirm and record, with no secrets:

- authentik has its own scheduled backup of its database and media, stored off the Oracle VM.
- The date and size of its most recent successful backup.
- Where its restore credentials and secret key are kept (the place, not the values), and that they are not only on the VM.
- Whether a restore of authentik has ever been rehearsed, and the date. If never, record that as an open finding rather than a pass.

## Rollback to the stock image

Use this if the new image does not start or the database is unhealthy after the swap. The major version and Debian release are unchanged, and the archive settings are command-line flags of the new image, so the data directory is compatible with the stock image.

1. Revert the pull request that introduced `pawket-postgres` and deploy the result. This puts `image: postgres:18-bookworm` back on the `postgres` service and removes the `backup` service and its volumes from the file. The `postgres_data` volume is untouched.
2. Confirm the database is healthy and the application is ready as usual.
3. If backups were enabled, the repository in S3 stays and remains readable, but WAL written while the stock image ran is not archived. After rolling forward again run `pawket-backup full` and record the gap in WAL coverage.
4. Only if the data directory itself is damaged, restore the pre-deploy volume backup from OS-1 into a new volume, with the owner present.

## Evidence template

Copy this into the audit entry or the message to the controller. Fill every line; write `n/a` rather than omitting one.

```
Environment: production | off-VM rehearsal
Date and time (Asia/Ho_Chi_Minh):
Pawket revision (40-hex SHA):
Step: OS-1 | OS-3 | OS-5 | other:

OS-1 volume backup
  Started / finished:
  Archive size:
  Archive confirmed present: yes | no

OS-3 first run
  stanza-create result: ready | failed (category only)
  pgbackrest check: passed | failed
  First full backup label / duration / repository size:
  Restore check result / duration:
  ops_backup_runs rows (kind, outcome, started_at, finished_at, backup_label, failure_code, revision):

OS-5 rehearsal
  Backup label restored:
  Recovered to end of archive: yes | no
  Migration count (restored / production):
  Active owner grants (expected 1):
  Marker id found in restored copy and in production: yes | no
  pgbackrest verify status: ok | other
  Cleanup done (container, volume, image, secrets unset): yes | no

authentik
  Own off-VM backup exists: yes | no
  Last successful backup (date, size):
  Restore rehearsed (date) or never:

Never record: access keys, secret keys, the passphrase, connection strings, bucket policy documents with
account ids, hostnames, or anything read from the restored data.
```

## Detection and response

Backup health reaches the alert rules from the worker: `pawket_backup_last_success_timestamp_seconds{kind}` (0 when never), `pawket_backup_last_outcome{kind}` (1 succeeded, 0 failed, -1 none), `pawket_postgres_wal_archived_last_timestamp_seconds`, `pawket_postgres_wal_archive_failed_last_timestamp_seconds`, `pawket_postgres_wal_unarchived_segments` and `pawket_backup_health_read_ok`. The `kind` values are `base_full`, `base_diff` and `restore_check`. Never copy repository keys, passphrases, S3 credentials or connection strings into an incident.

### PawketWalArchiveFailing (critical)

Meaning: the most recent WAL archive failure is newer than the most recent success for five minutes. Point-in-time recovery coverage has a gap and unarchived WAL is accumulating on the database volume.

First checks: read `pg_stat_archiver` (`last_archived_time`, `last_failed_time`, `failed_count`) and the pgBackRest `archive-push` log from the postgres container. Confirm object storage is reachable and that the stanza exists (`archive-push` fails until `stanza-create` has run). Check free disk on the database volume.

Safe response: fix the cause (storage outage, expired or wrong credentials set in Coolify, missing stanza) and let archiving resume on its own. Do not delete files from `pg_wal` or the pgBackRest spool by hand.

Escalation: if the disk is under 15 percent free or `PawketWalArchiveStale` also fires, treat it as a database availability incident and tell the owner immediately.

### PawketWalArchiveStale (critical)

Meaning: more than one WAL segment has waited to be archived for fifteen minutes. With `archive_timeout=300` there should rarely be more than one segment pending.

Disk risk: unarchived WAL stays in `pg_wal` and can fill the database volume, which stops PostgreSQL. pgBackRest's [`archive-push-queue-max`](https://pgbackrest.org/configuration.html#section-archive/option-archive-push-queue-max) (4 GiB) protects availability by dropping queued WAL once the queue passes that size. Dropping breaks point-in-time coverage until the next successful full backup, so a prolonged stale alert means a full backup must be run and verified after archiving recovers.

First checks: the same as `PawketWalArchiveFailing`, plus the pending segment count and the `pg_wal` size. Compare the archiver's last success time with the alert start.

Safe response: restore archiving first, then confirm the segment count falls to 0 or 1. If the queue limit was reached (pgBackRest logs the dropped segments), run a full backup and record the coverage gap and its window.

Escalation: owner decision if the limit was reached or the volume is close to full.

### PawketBackupStale (critical)

Meaning: neither a full nor a differential backup has succeeded for more than 26 hours (the schedule is a daily 02:00 run in Asia/Ho_Chi_Minh). A timestamp of 0 means none has ever succeeded.

First checks: `pawket_backup_last_success_timestamp_seconds` and `pawket_backup_last_outcome` per kind, the recent `ops_backup_runs` rows (kind, outcome, timestamps, bounded error category), the backup container and its scheduler, and `pgbackrest info` output.

Safe response: fix the cause shown by the failed runs, then trigger one backup run and confirm the success timestamp advances. Do not change the schedule or retention to silence the alert.

Escalation: owner if no backup has succeeded for 48 hours, or the repository is unreachable or its encryption setup is suspect.

### PawketBackupFailed (warning)

Meaning: the latest `base_full` or `base_diff` run failed; the `kind` label names which. `PawketBackupStale` takes over if no later run succeeds within 26 hours.

First checks and safe response: as for `PawketBackupStale`. The failed run's category in `ops_backup_runs` points at storage, credentials, locking or the PostgreSQL connection. The alert clears when the next run of the same kind succeeds: a successful differential does not clear a failed full, so after a failed Sunday full, run a full manually once the cause is fixed rather than waiting a week.

Escalation: repeated failures across two scheduled runs go to the owner.

### PawketRestoreCheckStale (warning)

Meaning: no restore check has succeeded for more than 35 days (the check runs at 04:00 on the 1st). A timestamp of 0 means none has ever succeeded.

First checks: `ops_backup_runs` rows of kind `restore_check`, whether the monthly run was skipped or errored, and free disk for the scratch restore.

Safe response: run the restore check manually once the cause is fixed and confirm the timestamp advances. An unverified backup is not a tested backup, so treat a long gap seriously.

Escalation: owner if two consecutive monthly checks are missing.

### PawketRestoreCheckFailed (critical)

Meaning: the latest restore check failed, so the newest backups may not be restorable.

First checks: the failed run's category in `ops_backup_runs`, the restore log for the scratch instance, and `pgbackrest info` for repository integrity and the stanza state.

A `not_configured` failure with `pawket-restore-check: refusing to use the scratch volume: ...` in the backup container's log means the scratch volume holds something the check did not create, or is the live data volume. The check refused before touching anything. Inspect the `restore_scratch` volume and the `backup` service's volume list read-only; never clear the scratch volume by hand until you have confirmed it is not the live data.

Safe response: do not delete any backup or lower retention. Fix the cause, re-run the restore check and confirm success. If a restore genuinely fails, take a fresh full backup and check again.

Escalation: owner immediately; a failing restore check can mean there is no usable recovery path.

### PawketBackupHealthUnreadable (warning)

Meaning: the worker cannot read backup health from the database, so the other backup alerts may be stale or silent.

First checks: worker `/health/ready` and logs for the fixed backup-health category, database connectivity and permissions for the worker role, and whether `ops_backup_runs` exists after the latest migration.

Safe response: restore database connectivity or finish the missing migration. Do not treat the other backup alerts as healthy while this one is firing.

Escalation: owner if it lasts more than a day.
