import { afterEach, describe, expect, test } from "vitest";

import { startWorkerTelemetryServer, type WorkerTelemetryHandle } from "../src/telemetry-server.js";
import { createWorkerHealthState, workerReadiness } from "../src/worker-health.js";

const token = "worker-metrics-token-12345678901234567890";
const revision = {
  revision: "af05d661ef806fa7f2e3f63af12ad211e3d8b178",
  buildRevision: "af05d661ef806fa7f2e3f63af12ad211e3d8b178",
  revisionMatch: true,
} as const;

describe("worker telemetry server", () => {
  let handle: WorkerTelemetryHandle | undefined;

  afterEach(async () => {
    await handle?.stop();
    handle = undefined;
  });

  async function start() {
    const state = createWorkerHealthState();
    const now = Date.now();
    state.initializedAt = now;
    state.lastPollSucceededAt = now;
    state.lastRefundScanSucceededAt = now;
    handle = await startWorkerTelemetryServer({
      port: 0,
      host: "127.0.0.1",
      token,
      revision,
      state,
      registry: {
        contentType: "text/plain; version=0.0.4",
        metrics: async () => "pawket_worker_test_metric 1\n",
      },
    });
    return { state, baseUrl: `http://127.0.0.1:${handle.port}` };
  }

  test("serves liveness but rejects readiness when the Increment 3 cleanup scan is not configured", async () => {
    const { baseUrl } = await start();

    const live = await fetch(`${baseUrl}/health/live`);
    const ready = await fetch(`${baseUrl}/health/ready`);

    expect(live.status).toBe(200);
    expect(await live.json()).toEqual({ status: "ok", service: "worker", ...revision });
    expect(ready.status).toBe(503);
    expect(await ready.json()).toEqual({
      status: "not_ready",
      initialized: true,
      poll: "up",
      refundScan: "up",
      tipExpiryScan: "not_configured",
      commissionCleanupScan: "not_configured",
      commissionFulfillmentScan: "not_configured",
      commissionResolutionScan: "not_configured",
      trustEnforcementScan: "not_configured",
      notificationScan: "not_configured",
      discordDelivery: "not_configured",
      oidcCleanupScan: "not_configured",
      sepay: "disabled",
      sepayRecoveryScan: "not_configured",
      publicMediaCleanupScan: "not_configured",
      commissionFilesScan: "not_configured",
      commissionFileScanner: "not_configured",
      ...revision,
    });
  });

  test("commission cleanup remains a readiness dependency while payment controls are paused", () => {
    const state = createWorkerHealthState();
    Object.assign(state, { initializedAt: 1_000, lastPollSucceededAt: 1_000, lastRefundScanSucceededAt: 1_000,
      publicMediaCleanupConfigured: true, lastPublicMediaCleanupScanSucceededAt: 1_000,
      commissionCleanupConfigured: true, commissionCleanupMaximumAgeMs: 1_000 });
    expect(workerReadiness({ state, revision, now: 1_000 })).toMatchObject({ status: "not_ready", commissionCleanupScan: "down" });
    state.lastCommissionCleanupSucceededAt = 1_000;
    expect(workerReadiness({ state, revision, now: 1_000 })).toMatchObject({ status: "ready", commissionCleanupScan: "up" });
    expect(workerReadiness({ state, revision, now: 2_001 })).toMatchObject({ status: "not_ready", commissionCleanupScan: "down" });
  });
  test("OIDC transient cleanup is a readiness dependency when configured", () => {
    const state = createWorkerHealthState();
    Object.assign(state, { initializedAt: 1_000, lastPollSucceededAt: 1_000, lastRefundScanSucceededAt: 1_000,
      publicMediaCleanupConfigured: true, lastPublicMediaCleanupScanSucceededAt: 1_000, oidcCleanupConfigured: true });
    expect(workerReadiness({ state, revision, now: 1_000 })).toMatchObject({ status: "not_ready", oidcCleanupScan: "down" });
    state.lastOidcCleanupSucceededAt = 1_000;
    expect(workerReadiness({ state, revision, now: 1_000 })).toMatchObject({ status: "ready", oidcCleanupScan: "up" });
    expect(workerReadiness({ state, revision, now: 181_001 })).toMatchObject({ status: "not_ready", oidcCleanupScan: "down" });
  });

  test("includes configured public-media cleanup freshness in readiness", () => {
    const state = createWorkerHealthState();
    state.initializedAt = 1_000;
    state.lastPollSucceededAt = 1_000;
    state.lastRefundScanSucceededAt = 1_000;
    state.publicMediaCleanupConfigured = true;
    state.lastPublicMediaCleanupScanSucceededAt = 1_000;
    state.oldestPublicMediaCleanupCandidateAt = 500;
    state.publicMediaCleanupMaximumAgeMs = 1_000;

    expect(
      workerReadiness({
        state,
        revision,
        now: 1_500,
      }),
    ).toEqual(expect.objectContaining({
      status: "ready",
      publicMediaCleanupScan: "up",
    }));

    expect(
      workerReadiness({
        state,
        revision,
        now: 2_001,
      }),
    ).toEqual(expect.objectContaining({
      status: "not_ready",
      publicMediaCleanupScan: "down",
    }));
  });

  test("protects metrics with the shared bearer-token boundary", async () => {
    const { baseUrl } = await start();

    const denied = await fetch(`${baseUrl}/metrics`);
    const allowed = await fetch(`${baseUrl}/metrics`, {
      headers: { authorization: `Bearer ${token}` },
    });

    expect(denied.status).toBe(401);
    expect(denied.headers.get("cache-control")).toBe("no-store");
    expect(allowed.status).toBe(200);
    expect(await allowed.text()).toContain("pawket_worker_test_metric 1");
  });

  test("requires a fresh tip expiry scan only when tip operations are enabled", () => {
    const state = createWorkerHealthState();
    Object.assign(state, { initializedAt: 1_000, lastPollSucceededAt: 1_000, lastRefundScanSucceededAt: 1_000,
      publicMediaCleanupConfigured: true, lastPublicMediaCleanupScanSucceededAt: 1_000 });
    expect(workerReadiness({ state, revision, now: 1_000 })).toMatchObject({ status: "ready", tipExpiryScan: "not_configured" });
    state.tipExpiryConfigured = true; state.tipExpiryMaximumAgeMs = 1_000;
    expect(workerReadiness({ state, revision, now: 1_000 })).toMatchObject({ status: "not_ready", tipExpiryScan: "down" });
    state.lastTipExpiryScanSucceededAt = 1_000;
    expect(workerReadiness({ state, revision, now: 1_000 })).toMatchObject({ status: "ready", tipExpiryScan: "up" });
    expect(workerReadiness({ state, revision, now: 2_001 })).toMatchObject({ status: "not_ready", tipExpiryScan: "down" });
  });

  test("fails readiness for stale polls, stopping workers, and revision mismatch", () => {
    const state = createWorkerHealthState();
    state.initializedAt = 1_000;
    state.lastPollSucceededAt = 1_000;
    state.lastRefundScanSucceededAt = 1_000;

    expect(
      workerReadiness({
        state,
        revision,
        now: 12_000,
        maximumPollAgeMs: 10_000,
        maximumRefundScanAgeMs: 20_000,
      }),
    ).toEqual(expect.objectContaining({ status: "not_ready", poll: "down" }));

    state.stopping = true;
    expect(workerReadiness({ state, revision, now: 1_000 }).status).toBe("not_ready");

    state.stopping = false;
    expect(
      workerReadiness({
        state,
        revision: { ...revision, buildRevision: "different", revisionMatch: false },
        now: 1_000,
      }).status,
    ).toBe("not_ready");
  });

  test("separates provider contract status from enabled recovery failure and stale scans", () => {
    const state = createWorkerHealthState();
    Object.assign(state, { initializedAt: 1_000, lastPollSucceededAt: 1_000, lastRefundScanSucceededAt: 1_000,
      publicMediaCleanupConfigured: true, lastPublicMediaCleanupScanSucceededAt: 1_000, sepayStatus: "contract_pending",
      sepayRecoveryConfigured: true, sepayRecoveryMaximumAgeMs: 1_000 });
    expect(workerReadiness({ state, revision, now: 1_000 })).toMatchObject({ status: "not_ready", sepay: "contract_pending", sepayRecoveryScan: "down" });
    state.lastSePayRecoverySucceededAt = 1_000;
    expect(workerReadiness({ state, revision, now: 1_000 })).toMatchObject({ status: "ready", sepay: "contract_pending", sepayRecoveryScan: "up" });
    expect(workerReadiness({ state, revision, now: 2_001 })).toMatchObject({ status: "not_ready", sepayRecoveryScan: "down" });
  });

  test("returns fixed responses for unsupported methods and paths", async () => {
    const { baseUrl } = await start();

    expect((await fetch(`${baseUrl}/unknown`)).status).toBe(404);
    expect((await fetch(`${baseUrl}/health/live`, { method: "POST" })).status).toBe(405);
  });
});
