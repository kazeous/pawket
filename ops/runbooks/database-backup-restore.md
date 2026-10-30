# Database backup and restore

Setup, schedule, restore and restore-check procedures are added by later Increment 10 tasks. This file currently holds only the detection and response for the backup alerts. All first checks are read-only.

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

Safe response: do not delete any backup or lower retention. Fix the cause, re-run the restore check and confirm success. If a restore genuinely fails, take a fresh full backup and check again.

Escalation: owner immediately; a failing restore check can mean there is no usable recovery path.

### PawketBackupHealthUnreadable (warning)

Meaning: the worker cannot read backup health from the database, so the other backup alerts may be stale or silent.

First checks: worker `/health/ready` and logs for the fixed backup-health category, database connectivity and permissions for the worker role, and whether `ops_backup_runs` exists after the latest migration.

Safe response: restore database connectivity or finish the missing migration. Do not treat the other backup alerts as healthy while this one is firing.

Escalation: owner if it lasts more than a day.
