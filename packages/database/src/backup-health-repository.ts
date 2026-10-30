import { sql } from "drizzle-orm";

import type { PawketDatabase } from "./client.js";

export const BACKUP_RUN_KINDS = ["base_full", "base_diff", "restore_check"] as const;
export type BackupRunKind = (typeof BACKUP_RUN_KINDS)[number];

export type BackupHealth = Readonly<{
  runs: Readonly<Record<BackupRunKind, Readonly<{ lastSuccessAt: Date | null; lastOutcome: "succeeded" | "failed" | null }>>>;
  walArchive: Readonly<{ lastArchivedAt: Date | null; lastFailedAt: Date | null; readySegments: number }>;
}>;

type Timestamp = Date | string | null;
type RunRow = { kind: string; last_success_at: Timestamp; last_outcome: string | null };
type ArchiveRow = { last_archived_at: Timestamp; last_failed_at: Timestamp; ready_segments: number };

// restore_marker rows are internal to the restore check and are never exported, so only
// the exported kinds are selected here.
// Raw execute() returns timestamptz as driver text, so normalise to Date.
function toDate(value: Timestamp | undefined): Date | null {
  return value == null ? null : new Date(value);
}

export async function readBackupHealth(db: PawketDatabase): Promise<BackupHealth> {
  const runRows = (await db.execute(sql`
    select k.kind,
      (select max(r.finished_at) from ops_backup_runs r where r.kind = k.kind and r.outcome = 'succeeded') as last_success_at,
      (select r.outcome from ops_backup_runs r where r.kind = k.kind order by r.finished_at desc limit 1) as last_outcome
    from unnest(${sql.raw(`array['${BACKUP_RUN_KINDS.join("','")}']::text[]`)}) as k(kind)
  `)) as unknown as RunRow[];
  const [archive] = (await db.execute(sql`
    select
      (select last_archived_time from pg_stat_archiver) as last_archived_at,
      (select last_failed_time from pg_stat_archiver) as last_failed_at,
      (select count(*)::int from pg_ls_archive_statusdir() where name like '%.ready') as ready_segments
  `)) as unknown as ArchiveRow[];

  const byKind = new Map(runRows.map((row) => [row.kind, row]));
  const run = (kind: BackupRunKind) => {
    const row = byKind.get(kind);
    return {
      lastSuccessAt: toDate(row?.last_success_at),
      lastOutcome: (row?.last_outcome ?? null) as "succeeded" | "failed" | null,
    };
  };
  return {
    runs: { base_full: run("base_full"), base_diff: run("base_diff"), restore_check: run("restore_check") },
    walArchive: {
      lastArchivedAt: toDate(archive?.last_archived_at),
      lastFailedAt: toDate(archive?.last_failed_at),
      readySegments: archive?.ready_segments ?? 0,
    },
  };
}
