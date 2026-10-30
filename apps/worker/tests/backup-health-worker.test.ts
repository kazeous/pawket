import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { afterEach, expect, test, vi } from "vitest";
import { metricsRegistry } from "@pawket/observability";
import { startWorker, type WorkerRuntimeDependencies } from "../src/worker-runtime.js";
import { createWorkerHealthState, workerReadiness } from "../src/worker-health.js";

afterEach(() => vi.useRealTimers());
const revision = { revision: "a".repeat(40), buildRevision: "a".repeat(40), revisionMatch: true } as const;
const health = {
  runs: {
    base_full: { lastSuccessAt: new Date("2026-10-11T19:00:00Z"), lastOutcome: "succeeded" },
    base_diff: { lastSuccessAt: null, lastOutcome: null },
    restore_check: { lastSuccessAt: null, lastOutcome: "failed" },
  },
  walArchive: { lastArchivedAt: new Date("2026-10-11T23:59:00Z"), lastFailedAt: null, readySegments: 3 },
};

async function runtime(readBackupHealth: ReturnType<typeof vi.fn>) {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-12T00:00:00Z"));
  const resource = { connect: async () => undefined, quit: async () => undefined, close: vi.fn(async () => undefined), disconnect: async () => undefined };
  const state = createWorkerHealthState(); const logger = { info: vi.fn(), error: vi.fn() };
  const handle = await startWorker({ databaseUrl: "unused", valkeyUrl: "unused", concurrency: 1, batchSize: 2, leaseMs: 30_000,
    signalSource: new EventEmitter(), logger, healthState: state,
    dependencies: { createDatabase: () => ({ db: {}, close: resource.close }), createProducerConnection: () => resource,
      createWorkerConnection: () => resource, createQueue: () => resource, createWorker: () => resource,
      dispatch: vi.fn().mockResolvedValue({ claimed: 0, enqueued: 0, failed: 0 }),
      scanRefundWindows: async () => ({}), readBacklogMetrics: async () => ({}), readBackupHealth, hostname: () => "synthetic", randomUUID,
    } as unknown as Partial<WorkerRuntimeDependencies> });
  await vi.advanceTimersByTimeAsync(0);
  return { state, handle, logger };
}

test("exports backup health from the injected reader at most once a minute", async () => {
  const read = vi.fn().mockResolvedValue(health);
  const r = await runtime(read);
  try {
    expect(read).toHaveBeenCalledOnce();
    const text = await metricsRegistry.metrics();
    expect(text).toContain(`pawket_backup_last_success_timestamp_seconds{kind="base_full"} ${new Date("2026-10-11T19:00:00Z").getTime() / 1_000}`);
    expect(text).toContain('pawket_backup_last_outcome{kind="restore_check"} 0');
    expect(text).toContain("pawket_postgres_wal_unarchived_segments 3");
    expect(text).toContain("pawket_backup_health_read_ok 1");
    await vi.advanceTimersByTimeAsync(30_000); expect(read).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(31_000); expect(read).toHaveBeenCalledTimes(2);
  } finally { await r.handle.stop(); }
});

test("a failing reader sets pawket_backup_health_read_ok to 0, logs only its category, and keeps readiness ready", async () => {
  // Baseline: the same runtime with a healthy reader. A failing reader must leave healthState and readiness identical.
  const baseline = await runtime(vi.fn().mockResolvedValue(health));
  const expectedState = structuredClone(baseline.state); const expectedReadiness = workerReadiness({ state: baseline.state, revision });
  await baseline.handle.stop();
  const read = vi.fn().mockRejectedValue(Object.assign(new Error("permission denied for table ops_backup_runs"), { code: "42501" }));
  const r = await runtime(read);
  try {
    expect(read).toHaveBeenCalled();
    expect(await metricsRegistry.metrics()).toContain("pawket_backup_health_read_ok 0");
    const calls = r.logger.error.mock.calls.filter(([entry]) => (entry as { category?: string }).category === "backup_health_read_failed");
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toEqual({ category: "backup_health_read_failed" });
    expect(JSON.stringify(calls)).not.toMatch(/42501|ops_backup_runs|permission/);
    expect(r.state).toEqual({ ...expectedState, stopping: false });
    expect(workerReadiness({ state: r.state, revision })).toEqual(expectedReadiness);
  } finally { await r.handle.stop(); }
});
