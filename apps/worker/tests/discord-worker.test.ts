import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { afterEach, expect, test, vi } from "vitest";
import { metricsRegistry } from "@pawket/observability";
import type { DiscordSendResult } from "@pawket/notifications";
import { createWorkerDiscordConfiguration } from "../src/notification-wiring.js";
import { createWorkerHealthState, workerReadiness } from "../src/worker-health.js";
import { startWorker, type WorkerRuntimeDependencies } from "../src/worker-runtime.js";

afterEach(() => vi.useRealTimers());
const result: DiscordSendResult = { sent: 1, deferred: 0, skipped: 0, failed: 0, retried: 0, pausedUntil: null, pauseReason: null };
const revision = { revision: "a".repeat(40), buildRevision: "a".repeat(40), revisionMatch: true } as const;
const fakeModule = new URL("../../../scripts/testing/fake-discord-server.mjs", import.meta.url).href;
const { FAKE_DISCORD } = await import(fakeModule) as { FAKE_DISCORD: Readonly<{ botToken: string }> };
async function runtime(mode: "disabled" | "enabled" = "enabled") {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-25T00:00:00Z"));
  const sender = { runOnce: vi.fn().mockResolvedValue(result) }; const createSender = vi.fn(() => sender);
  const state = createWorkerHealthState(); const resource = { connect: async () => undefined, quit: async () => undefined,
    close: vi.fn(async () => undefined), disconnect: async () => undefined };
  const logger = { info: vi.fn(), error: vi.fn() }; const dispatch = vi.fn().mockResolvedValue({ claimed: 0, enqueued: 0, failed: 0 });
  const handle = await startWorker({ databaseUrl: "unused", valkeyUrl: "unused", concurrency: 1, batchSize: 2, leaseMs: 30_000,
    signalSource: new EventEmitter(), logger, healthState: state, discord: { mode, createSender },
    dependencies: { createDatabase: () => ({ db: {}, close: resource.close }), createProducerConnection: () => resource,
      createWorkerConnection: () => resource, createQueue: () => resource, createWorker: () => resource, dispatch,
      scanRefundWindows: async () => ({}), readBacklogMetrics: async () => ({}), hostname: () => "synthetic", randomUUID,
    } as unknown as Partial<WorkerRuntimeDependencies> });
  await vi.advanceTimersByTimeAsync(0);
  return { sender, createSender, state, resource, logger, dispatch, handle };
}
test("the worker refuses to start Discord delivery without a bot token", () => {
  expect(() => createWorkerDiscordConfiguration({ NOTIFICATIONS_DISCORD_MODE: "enabled", APP_BASE_URL: "https://pawket.example" }))
    .toThrow("NOTIFICATIONS_DISCORD_BOT_TOKEN");
});
test("Discord worker configuration builds with only a bot token", () => {
  const config = createWorkerDiscordConfiguration({ NOTIFICATIONS_DISCORD_MODE: "enabled", APP_BASE_URL: "https://pawket.example", NOTIFICATIONS_DISCORD_BOT_TOKEN: FAKE_DISCORD.botToken });
  expect(config.createSender({} as never, vi.fn()).runOnce).toBeTypeOf("function");
});
test("startWorker builds no sender while disabled", async () => {
  const r = await runtime("disabled");
  try {
    await vi.advanceTimersByTimeAsync(120_000); expect(r.createSender).not.toHaveBeenCalled(); expect(r.sender.runOnce).not.toHaveBeenCalled();
    expect(workerReadiness({ state: r.state, revision })).toMatchObject({ discordDelivery: "not_configured" });
    const config = createWorkerDiscordConfiguration({ NOTIFICATIONS_DISCORD_MODE: "disabled", APP_BASE_URL: "https://pawket.example" });
    expect(config.mode).toBe("disabled");
  } finally { await r.handle.stop(); }
});
test("Discord delivery runs every five seconds and publishes health and metrics", async () => {
  const r = await runtime();
  try {
    expect(r.createSender).toHaveBeenCalledOnce(); expect(r.sender.runOnce).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(4_000); expect(r.sender.runOnce).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1_000); expect(r.sender.runOnce).toHaveBeenCalledTimes(2);
    expect(workerReadiness({ state: r.state, revision })).toMatchObject({ discordDelivery: "up" });
    const metrics = await metricsRegistry.metrics(); expect(metrics).toContain('pawket_worker_scan_healthy{scan="discord_delivery"} 1');
    expect(metrics).toContain(`pawket_worker_last_success_timestamp_seconds{scan="discord_delivery"} ${Date.now() / 1_000}`);
    r.sender.runOnce.mockResolvedValue({ ...result, sent: 0, deferred: 1, pausedUntil: new Date(Date.now() + 300_000), pauseReason: "unauthorized" });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(workerReadiness({ state: r.state, revision })).toMatchObject({ discordDelivery: "down" });
    expect(await metricsRegistry.metrics()).toContain('pawket_worker_scan_healthy{scan="discord_delivery"} 0');
    r.sender.runOnce.mockResolvedValue(result); await vi.advanceTimersByTimeAsync(5_000);
    expect(workerReadiness({ state: r.state, revision })).toMatchObject({ discordDelivery: "up" });
  } finally { await r.handle.stop(); }
});
test("Discord delivery does not overlap or block polling and shutdown drains it", async () => {
  const r = await runtime(); const pending = Promise.withResolvers<DiscordSendResult>();
  try {
    r.sender.runOnce.mockReturnValueOnce(pending.promise); await vi.advanceTimersByTimeAsync(20_000);
    expect(r.sender.runOnce).toHaveBeenCalledTimes(2); expect(r.dispatch.mock.calls.length).toBeGreaterThanOrEqual(20);
    let stopped = false; const stopping = r.handle.stop().then(() => { stopped = true; });
    await vi.advanceTimersByTimeAsync(1_000); expect(stopped).toBe(false); expect(r.resource.close).not.toHaveBeenCalled();
    pending.resolve(result); await stopping;
  } finally { pending.resolve(result); await r.handle.stop(); }
});
test("a thrown Discord run is logged safely and does not renew its last success", async () => {
  const r = await runtime();
  try {
    const lastSuccess = r.state.lastDiscordDeliverySucceededAt; r.sender.runOnce.mockRejectedValue(new Error("FAKE-PRIVATE-ERROR-MARKER"));
    await vi.advanceTimersByTimeAsync(61_000);
    expect(r.state.lastDiscordDeliverySucceededAt).toBe(lastSuccess);
    expect(workerReadiness({ state: r.state, revision })).toMatchObject({ discordDelivery: "down" });
    expect(r.logger.error).toHaveBeenCalledWith({ category: "discord_delivery_failed" }, "Discord delivery failed");
    expect(JSON.stringify(r.logger.error.mock.calls)).not.toContain("FAKE-PRIVATE-ERROR-MARKER");
  } finally { await r.handle.stop(); }
});
