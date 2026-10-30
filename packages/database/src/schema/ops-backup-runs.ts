import { sql } from "drizzle-orm";
import { check, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

// One row per backup or restore-check run, written by the backup sidecar through the insert-only
// pawket_backup_reporter role (no default id: that role cannot use RETURNING). restore_marker rows
// belong to the restore check and are never exported. No paths, URLs or keys are stored here.
export const opsBackupRuns = pgTable("ops_backup_runs", {
  id: uuid("id").primaryKey(),
  kind: text("kind").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }).notNull(),
  finishedAt: timestamp("finished_at", { withTimezone: true, mode: "date" }).notNull(),
  outcome: text("outcome").notNull(),
  backupLabel: text("backup_label"),
  markerId: uuid("marker_id"),
  failureCode: text("failure_code"),
  revision: text("revision").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("ops_backup_runs_kind_finished_idx").on(table.kind, table.finishedAt.desc()),
  check("ops_backup_runs_kind_check", sql`${table.kind} in ('base_full','base_diff','restore_marker','restore_check')`),
  check("ops_backup_runs_outcome_check", sql`${table.outcome} in ('succeeded','failed')`),
  check("ops_backup_runs_time_check", sql`${table.finishedAt} >= ${table.startedAt}`),
  check("ops_backup_runs_label_check", sql`${table.backupLabel} is null or ${table.backupLabel} ~ '^[0-9]{8}-[0-9]{6}F(_[0-9]{8}-[0-9]{6}[DI])?$'`),
  check("ops_backup_runs_failure_code_check", sql`${table.failureCode} is null or ${table.failureCode} in ('not_configured','backup_failed','archive_timeout','restore_failed','recovery_failed','marker_missing','migrations_mismatch','owner_missing','verify_failed')`),
  check("ops_backup_runs_failure_pair_check", sql`(${table.failureCode} is not null) = (${table.outcome} = 'failed')`),
  check("ops_backup_runs_revision_check", sql`${table.revision} ~ '^[0-9a-f]{40}$' or ${table.revision} = 'local'`),
  check("ops_backup_runs_restore_marker_check", sql`not (${table.kind} = 'restore_check' and ${table.outcome} = 'succeeded') or ${table.markerId} is not null`),
  check("ops_backup_runs_marker_kind_check", sql`${table.markerId} is null or ${table.kind} = 'restore_check'`),
]);
