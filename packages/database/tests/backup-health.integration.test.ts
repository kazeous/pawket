import { randomUUID } from "node:crypto";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, test } from "vitest";

import { readBackupHealth, type PawketDatabase } from "../src/index.js";
import * as schema from "../src/schema.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required for backup health integration tests");

const client = postgres(databaseUrl, { max: 1, onnotice: () => undefined });
const db = drizzle(client, { schema }) as PawketDatabase;
const revision = "a".repeat(40);

type RunInput = {
  kind: string;
  outcome: string;
  startedAt: Date;
  finishedAt: Date;
  failureCode?: string | null;
  markerId?: string | null;
};

async function insertRun(run: RunInput, sql: Pick<typeof client, "unsafe"> = client) {
  await sql.unsafe(
    `insert into ops_backup_runs (id, kind, started_at, finished_at, outcome, failure_code, marker_id, revision)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [randomUUID(), run.kind, run.startedAt.toISOString(), run.finishedAt.toISOString(), run.outcome, run.failureCode ?? null, run.markerId ?? null, revision] as never[],
  );
}

async function sqlState(promise: PromiseLike<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    return ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code;
  }
  return undefined;
}

// Each forbidden statement runs in its own transaction so one failure cannot abort the next check.
async function asReporter<T>(work: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  let result: T | undefined;
  await client
    .begin(async (tx) => {
      await tx.unsafe("set local role pawket_backup_reporter");
      result = await work(tx);
      throw new RollbackSignal();
    })
    .catch((error) => {
      if (!(error instanceof RollbackSignal)) throw error;
    });
  return result as T;
}

class RollbackSignal extends Error {}

async function reporterState(statement: string): Promise<string | undefined> {
  return sqlState(asReporter((tx) => tx.unsafe(statement)));
}

beforeEach(async () => {
  await client.unsafe("delete from ops_backup_runs");
});

afterAll(async () => {
  await client.unsafe("delete from ops_backup_runs");
  await client.end();
});

describe("backup health", () => {
  test("reports no runs and a readable archive status on an empty table", async () => {
    const health = await readBackupHealth(db);
    expect(health.runs.base_full).toEqual({ lastSuccessAt: null, lastOutcome: null });
    expect(health.runs.base_diff).toEqual({ lastSuccessAt: null, lastOutcome: null });
    expect(health.runs.restore_check).toEqual({ lastSuccessAt: null, lastOutcome: null });
    expect(Number.isSafeInteger(health.walArchive.readySegments) && health.walArchive.readySegments >= 0).toBe(true);
  });

  test("reports the latest success and the latest outcome per kind and ignores restore markers", async () => {
    const t1 = new Date("2026-10-01T02:10:00.000Z");
    const t2 = new Date("2026-10-02T02:10:00.000Z");
    const t3 = new Date("2026-10-03T02:10:00.000Z");
    await insertRun({ kind: "base_full", outcome: "succeeded", startedAt: new Date(t1.getTime() - 60_000), finishedAt: t1 });
    await insertRun({ kind: "base_full", outcome: "failed", failureCode: "backup_failed", startedAt: new Date(t2.getTime() - 60_000), finishedAt: t2 });
    await insertRun({ kind: "restore_marker", outcome: "succeeded", startedAt: new Date(t3.getTime() - 60_000), finishedAt: t3 });
    const health = await readBackupHealth(db);
    expect(health.runs.base_full).toEqual({ lastSuccessAt: t1, lastOutcome: "failed" });
    expect(health.runs.base_diff).toEqual({ lastSuccessAt: null, lastOutcome: null });
    expect(health.runs.restore_check).toEqual({ lastSuccessAt: null, lastOutcome: null });
  });

  test("the reporter role can insert runs but cannot read, change or delete them", async () => {
    const id = randomUUID();
    await asReporter((tx) =>
      tx.unsafe(
        `insert into ops_backup_runs (id, kind, started_at, finished_at, outcome, revision)
         values ('${id}', 'base_diff', now() - interval '1 minute', now(), 'succeeded', 'local')`,
      ),
    );
    // asReporter rolls back, so repeat the insert for real to prove it persisted through the same grants.
    await client.begin(async (tx) => {
      await tx.unsafe("set local role pawket_backup_reporter");
      await tx.unsafe(
        `insert into ops_backup_runs (id, kind, started_at, finished_at, outcome, revision)
         values ('${id}', 'base_diff', now() - interval '1 minute', now(), 'succeeded', 'local')`,
      );
    });
    const [row] = await client.unsafe<{ count: number }[]>(`select count(*)::int as count from ops_backup_runs where id = '${id}'`);
    expect(row?.count).toBe(1);

    expect(await reporterState("select count(*) from ops_backup_runs")).toBe("42501");
    expect(await reporterState("update ops_backup_runs set outcome = outcome")).toBe("42501");
    expect(await reporterState("delete from ops_backup_runs")).toBe("42501");
  });

  test("the reporter role can count migrations and switch WAL, nothing else", async () => {
    const counted = await asReporter((tx) => tx.unsafe<{ count: number }[]>("select count(*)::int as count from drizzle.__drizzle_migrations"));
    expect(counted[0]?.count).toBeGreaterThan(0);
    await asReporter((tx) => tx.unsafe("select pg_switch_wal()"));
    expect(await reporterState("select 1 from identity_users limit 1")).toBe("42501");
  });

  test("constraints refuse a failed run without a code, a succeeded restore check without a marker, and an unknown kind", async () => {
    const startedAt = new Date("2026-10-01T02:00:00.000Z");
    const finishedAt = new Date("2026-10-01T02:05:00.000Z");
    expect(await sqlState(insertRun({ kind: "base_full", outcome: "failed", startedAt, finishedAt }))).toBe("23514");
    expect(await sqlState(insertRun({ kind: "restore_check", outcome: "succeeded", startedAt, finishedAt }))).toBe("23514");
    expect(await sqlState(insertRun({ kind: "base_weekly", outcome: "succeeded", startedAt, finishedAt }))).toBe("23514");
  });
});
