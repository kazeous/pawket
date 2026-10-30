import { describe, expect, test } from "vitest";
import { UnsafeStructuredDataError } from "@pawket/security/structured-data";
import { metricsRegistry, setBackupHealthMetrics, setBackupHealthReadMetric } from "../src/index.js";

describe("backup and WAL archive health metrics", () => {
  test("maps missing timestamps to 0 and outcomes to 1, 0 and -1", async () => {
    setBackupHealthMetrics({
      runs: {
        base_full: { lastSuccessSeconds: 100, lastOutcome: "failed" },
        base_diff: { lastSuccessSeconds: null, lastOutcome: null },
        restore_check: { lastSuccessSeconds: 50, lastOutcome: "succeeded" },
      },
      walArchive: { lastArchivedSeconds: null, lastFailedSeconds: 7, readySegments: 2 },
    });
    setBackupHealthReadMetric(true);
    const text = await metricsRegistry.metrics();
    expect(text).toContain('pawket_backup_last_success_timestamp_seconds{kind="base_full"} 100');
    expect(text).toContain('pawket_backup_last_success_timestamp_seconds{kind="base_diff"} 0');
    expect(text).toContain('pawket_backup_last_success_timestamp_seconds{kind="restore_check"} 50');
    expect(text).toContain('pawket_backup_last_outcome{kind="base_full"} 0');
    expect(text).toContain('pawket_backup_last_outcome{kind="base_diff"} -1');
    expect(text).toContain('pawket_backup_last_outcome{kind="restore_check"} 1');
    expect(text).toContain("pawket_postgres_wal_archived_last_timestamp_seconds 0");
    expect(text).toContain("pawket_postgres_wal_archive_failed_last_timestamp_seconds 7");
    expect(text).toContain("pawket_postgres_wal_unarchived_segments 2");
    expect(text).toContain("pawket_backup_health_read_ok 1");
    setBackupHealthReadMetric(false);
    expect(await metricsRegistry.metrics()).toContain("pawket_backup_health_read_ok 0");
  });

  test("rejects negative or non-finite values", () => {
    const base = {
      base_full: { lastSuccessSeconds: 1, lastOutcome: "succeeded" },
      base_diff: { lastSuccessSeconds: 1, lastOutcome: "succeeded" },
      restore_check: { lastSuccessSeconds: 1, lastOutcome: "succeeded" },
    } as const;
    expect(() => setBackupHealthMetrics({ runs: base, walArchive: { lastArchivedSeconds: -1, lastFailedSeconds: null, readySegments: 0 } })).toThrow(UnsafeStructuredDataError);
    expect(() => setBackupHealthMetrics({ runs: base, walArchive: { lastArchivedSeconds: null, lastFailedSeconds: null, readySegments: 1.5 } })).toThrow(UnsafeStructuredDataError);
    expect(() => setBackupHealthReadMetric("yes" as unknown as boolean)).toThrow(UnsafeStructuredDataError);
  });
});
