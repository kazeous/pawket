import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { createDatabase, identityUsers, notificationDiscordDeliveries as deliveries, notificationDiscordLinks as links, notifications } from "@pawket/database";
import { createDiscordClient } from "../src/discord/client.js";
import { createDiscordSender } from "../src/discord/sender.js";
import { renderDiscordMessage } from "../src/discord/copy.js";
import { createNotificationFixture } from "./notification-fixture.js";

type FakeServer = { origin: string; requests: { method: string; path: string; body: Record<string, unknown> | null }[];
  failNext(route: string, response: { status: number; body?: object }): void; close(): Promise<void> };
const fakeModule = new URL("../../../scripts/testing/fake-discord-server.mjs", import.meta.url).href;
const { startFakeDiscordServer, FAKE_DISCORD } = await import(fakeModule) as {
  startFakeDiscordServer(): Promise<FakeServer>; FAKE_DISCORD: Readonly<{ botToken: string; userId: string; channelId: string; displayName: string }>;
};
const f = createNotificationFixture("discord_sender"); const appBaseUrl = "https://pawket.example";
const T = new Date("2026-10-25T03:00:00.000Z");
let at: Date; let fake: FakeServer; let client: ReturnType<typeof createDiscordClient>; let nextDiscordId: bigint;
beforeAll(f.initialize, 60_000); afterAll(f.dispose, 30_000);
beforeEach(async () => {
  await f.db.delete(notifications); await f.db.delete(links);
  at = new Date(T); nextDiscordId = BigInt(FAKE_DISCORD.userId); fake = await startFakeDiscordServer();
  client = createDiscordClient({ origin: fake.origin, appBaseUrl, botToken: FAKE_DISCORD.botToken });
});
afterEach(async () => { await fake.close(); });
const sender = (extra: Partial<Parameters<typeof createDiscordSender>[0]> = {}) => createDiscordSender({ db: f.db, mode: "enabled", client, appBaseUrl, now: () => at, ...extra });
const messages = () => fake.requests.filter((r) => /\/channels\/\d+\/messages$/u.test(r.path));
const row = async (id: string) => (await f.db.select().from(deliveries).where(eq(deliveries.id, id)))[0]!;
async function recipient() {
  const userId = await f.person();
  await f.db.insert(links).values({ userId, discordUserId: (nextDiscordId++).toString(), displayName: FAKE_DISCORD.displayName,
    state: "active", categories: ["orders", "messages"], linkedAt: at, updatedAt: at });
  return userId;
}
async function delivery(userId: string, options: { due?: Date; collapseKey?: string; readAt?: Date; state?: "sending"; attempts?: number; lease?: Date } = {}) {
  const notificationId = randomUUID(); const id = randomUUID(); const subjectId = randomUUID();
  await f.db.insert(notifications).values({ id: notificationId, recipientUserId: userId, kind: options.collapseKey ? "order_messages" : "order_completed",
    category: options.collapseKey ? "messages" : "orders", actionRequired: false, subjectType: "commission_order", subjectId,
    linkPath: `/commissions/${subjectId}`, sourceKey: randomUUID(), collapseKey: options.collapseKey ?? null, lastSequence: options.collapseKey ? 1 : null, readAt: options.readAt ?? null,
    emailState: "none", createdAt: at, updatedAt: at });
  await f.db.insert(deliveries).values({ id, notificationId, userId, availableAt: options.due ?? at, state: options.state ?? "pending",
    attempts: options.attempts ?? 0, leaseExpiresAt: options.lease ?? null, createdAt: at, updatedAt: at });
  return id;
}
const messageRoute = () => `/api/v10/channels/${FAKE_DISCORD.channelId}/messages`;

test("sends a due delivery once and caches the DM channel", async () => {
  const userId = await recipient(); const id = await delivery(userId); const service = sender();
  expect(await service.runOnce()).toMatchObject({ sent: 1, failed: 0, pausedUntil: null });
  expect(await row(id)).toMatchObject({ state: "sent", attempts: 1, sentAt: at, leaseExpiresAt: null, failureCode: null });
  expect(await f.db.select().from(links)).toMatchObject([{ dmChannelId: FAKE_DISCORD.channelId }]);
  expect(messages()[0]!.body).toEqual({ content: renderDiscordMessage({ category: "orders", actionRequired: false, appBaseUrl }), allowed_mentions: { parse: [] }, flags: 4 });
  await delivery(userId); expect(await service.runOnce()).toMatchObject({ sent: 1 }); await service.runOnce();
  expect(messages()).toHaveLength(2); expect(fake.requests.filter((r) => r.path === "/api/v10/users/@me/channels")).toHaveLength(1);
});
test("two concurrent runs send each delivery once", async () => {
  const userId = await recipient(); const ids = await Promise.all(Array.from({ length: 6 }, () => delivery(userId)));
  const other = createDatabase(f.scopedUrl);
  try {
    const results = await Promise.all([sender().runOnce(), sender({ db: other.db }).runOnce()]);
    expect(results.reduce((n, r) => n + r.sent, 0)).toBe(6); expect(messages()).toHaveLength(6);
    for (const id of ids) expect(await row(id)).toMatchObject({ state: "sent", attempts: 1 });
  } finally { await other.close(); }
});
test("an expired lease is retried", async () => {
  const id = await delivery(await recipient(), { state: "sending", attempts: 1, lease: new Date(at.getTime() - 1) });
  expect(await sender().runOnce()).toMatchObject({ sent: 1 }); expect(await row(id)).toMatchObject({ state: "sent", attempts: 2 });
});
test("429 defers by retry_after, keeps the attempt count and pauses the sender", async () => {
  const userId = await recipient(); const id = await delivery(userId); await delivery(userId, { due: new Date(at.getTime() + 1) });
  fake.failNext("/api/v10/users/@me/channels", { status: 429, body: { retry_after: 2.5, global: true } });
  const service = sender(); const resume = new Date(at.getTime() + 2_500);
  expect(await service.runOnce()).toMatchObject({ deferred: 1, pausedUntil: resume, pauseReason: "rate_limited" });
  expect(await row(id)).toMatchObject({ state: "pending", attempts: 0, availableAt: resume, leaseExpiresAt: null });
  at = new Date(at.getTime() + 2_499); await service.runOnce(); expect(fake.requests).toHaveLength(1);
  at = resume; expect(await service.runOnce()).toMatchObject({ sent: 2, pausedUntil: null, pauseReason: null });
});
test("401 pauses five minutes, keeps the delivery pending and sends nothing else", async () => {
  const userId = await recipient(); const id = await delivery(userId, { due: new Date(at.getTime() - 1) }); await delivery(userId);
  fake.failNext(messageRoute(), { status: 401 }); const onFailure = vi.fn(); const service = sender({ onFailure });
  const resume = new Date(at.getTime() + 300_000);
  expect(await service.runOnce()).toMatchObject({ deferred: 1, pausedUntil: resume, pauseReason: "unauthorized" });
  expect(await row(id)).toMatchObject({ state: "pending", attempts: 0, availableAt: resume });
  expect(onFailure).toHaveBeenCalledExactlyOnceWith({ kind: "unauthorized" }); expect(messages()).toHaveLength(1);
  at = new Date(resume.getTime() - 1); await service.runOnce(); expect(messages()).toHaveLength(1);
  at = resume; expect(await service.runOnce()).toMatchObject({ sent: 2 });
});
test("50278 is handled like 50007: the link is dm_closed and nothing is retried", async () => {
  const userId = await recipient(); const id = await delivery(userId, { due: new Date(at.getTime() - 1) });
  const other = await delivery(userId, { due: new Date(at.getTime() + 60_000) });
  fake.failNext(messageRoute(), { status: 403, body: { code: 50278 } });
  expect(await sender().runOnce()).toMatchObject({ failed: 1, skipped: 1 });
  expect(await row(id)).toMatchObject({ state: "failed", failureCode: "unreachable" });
  expect(await row(other)).toMatchObject({ state: "skipped", failureCode: "unreachable" });
  expect(await f.db.select().from(links)).toMatchObject([{ state: "unreachable", unreachableReason: "dm_closed" }]);
});
test("50007 marks the link dm_closed, fails the delivery and skips the user's other pending deliveries", async () => {
  const userId = await recipient(); const id = await delivery(userId, { due: new Date(at.getTime() - 1) });
  const other = await delivery(userId, { due: new Date(at.getTime() + 60_000) });
  fake.failNext(messageRoute(), { status: 403, body: { code: 50007 } });
  expect(await sender().runOnce()).toMatchObject({ failed: 1, skipped: 1 });
  expect(await row(id)).toMatchObject({ state: "failed", failureCode: "unreachable" });
  expect(await row(other)).toMatchObject({ state: "skipped", failureCode: "unreachable", attempts: 0 });
  expect(await f.db.select().from(links)).toMatchObject([{ state: "unreachable", unreachableReason: "dm_closed" }]);
});
test("10003 clears the cached channel and the retry opens a new DM", async () => {
  const userId = await recipient(); await f.db.update(links).set({ dmChannelId: FAKE_DISCORD.channelId }).where(eq(links.userId, userId));
  const id = await delivery(userId); const service = sender(); fake.failNext(messageRoute(), { status: 404, body: { code: 10003 } });
  expect(await service.runOnce()).toMatchObject({ retried: 1 }); expect(await row(id)).toMatchObject({ state: "pending", availableAt: at });
  expect(await f.db.select().from(links)).toMatchObject([{ dmChannelId: null }]);
  expect(await service.runOnce()).toMatchObject({ sent: 1 });
  expect(fake.requests.filter((r) => r.path === "/api/v10/users/@me/channels")).toHaveLength(1); expect(messages()).toHaveLength(2);
});
test("5xx retries with doubling backoff and fails after five attempts", async () => {
  const id = await delivery(await recipient()); const service = sender();
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    fake.failNext(messageRoute(), { status: 503 });
    expect(await service.runOnce()).toMatchObject(attempt === 5 ? { failed: 1, retried: 0 } : { failed: 0, retried: 1 });
    const value = await row(id); expect(value.attempts).toBe(attempt);
    if (attempt < 5) { expect(value.availableAt).toEqual(new Date(at.getTime() + 60_000 * 2 ** (attempt - 1))); at = value.availableAt; }
    else expect(value).toMatchObject({ state: "failed", failureCode: "retry_limit", leaseExpiresAt: null });
  }
  await service.runOnce(); expect(messages()).toHaveLength(5);
});
test("other 4xx fails without retry", async () => {
  const id = await delivery(await recipient()); fake.failNext(messageRoute(), { status: 403, body: { code: 50013 } }); const service = sender();
  expect(await service.runOnce()).toMatchObject({ failed: 1 }); expect(await row(id)).toMatchObject({ state: "failed", failureCode: "rejected" });
  await service.runOnce(); expect(messages()).toHaveLength(1);
});
test("unlink before send skips not_linked", async () => {
  const id = await delivery(await recipient()); await f.db.delete(links);
  expect(await sender().runOnce()).toMatchObject({ skipped: 1 }); expect(await row(id)).toMatchObject({ state: "skipped", failureCode: "not_linked" });
  expect(fake.requests).toEqual([]);
});
test("category turned off before send skips", async () => {
  const id = await delivery(await recipient()); await f.db.update(links).set({ categories: [] });
  expect(await sender().runOnce()).toMatchObject({ skipped: 1 }); expect(await row(id)).toMatchObject({ state: "skipped", failureCode: "category_off" });
  expect(fake.requests).toEqual([]);
});
test("closed account skips", async () => {
  const userId = await recipient(); const id = await delivery(userId); await f.db.update(identityUsers).set({ accessStatus: "closed" }).where(eq(identityUsers.id, userId));
  expect(await sender().runOnce()).toMatchObject({ skipped: 1 }); expect(await row(id)).toMatchObject({ state: "skipped", failureCode: "account_closed" });
  expect(fake.requests).toEqual([]);
});
test("reading a message item before it is due skips read_before_send", async () => {
  const id = await delivery(await recipient(), { collapseKey: `messages:${randomUUID()}`, due: new Date(at.getTime() + 900_000) });
  await f.db.update(notifications).set({ readAt: at }); const service = sender(); expect(await service.runOnce()).toMatchObject({ skipped: 0 });
  at = new Date(at.getTime() + 900_000); expect(await service.runOnce()).toMatchObject({ skipped: 1 });
  expect(await row(id)).toMatchObject({ state: "skipped", failureCode: "read_before_send" }); expect(fake.requests).toEqual([]);
});
test("a second message burst within the hour is deferred to one hour after the last DM", async () => {
  const userId = await recipient(); const collapseKey = `messages:${randomUUID()}`; const first = await delivery(userId, { collapseKey }); const service = sender();
  expect(await service.runOnce()).toMatchObject({ sent: 1 });
  await f.db.update(notifications).set({ readAt: at }).where(eq(notifications.id, (await row(first)).notificationId));
  at = new Date(at.getTime() + 900_000); const second = await delivery(userId, { collapseKey });
  expect(await service.runOnce()).toMatchObject({ deferred: 1 }); expect(await row(second)).toMatchObject({ state: "pending", attempts: 0, availableAt: new Date(T.getTime() + 3_600_000) });
  at = new Date(T.getTime() + 3_600_000); expect(await service.runOnce()).toMatchObject({ sent: 1 }); expect(messages()).toHaveLength(2);
});
test("deliveries more than 24 hours late are skipped stale", async () => {
  const userId = await recipient(); const stale = await delivery(userId, { due: new Date(at.getTime() - 86_400_001) });
  const boundary = await delivery(userId, { due: new Date(at.getTime() - 86_400_000) });
  expect(await sender().runOnce()).toMatchObject({ skipped: 1, sent: 1 }); expect(await row(stale)).toMatchObject({ failureCode: "stale" }); expect((await row(boundary)).state).toBe("sent");
});
test("a message delivery more than an hour past due is skipped stale", async () => {
  const userId = await recipient(); const id = await delivery(userId, { collapseKey: `messages:${randomUUID()}`, due: new Date(at.getTime() - 3_600_001) });
  await delivery(userId, { collapseKey: `messages:${randomUUID()}`, due: new Date(at.getTime() - 3_600_000) });
  expect(await sender().runOnce()).toMatchObject({ skipped: 1, sent: 1 }); expect(await row(id)).toMatchObject({ state: "skipped", failureCode: "stale" });
});
test("disabled sender sends nothing", async () => {
  const id = await delivery(await recipient()); const db = { select: vi.fn(() => { throw new Error("disabled read"); }) } as unknown as typeof f.db;
  expect(await sender({ mode: "disabled", client: null, db }).runOnce()).toEqual({ sent: 0, deferred: 0, skipped: 0, failed: 0, retried: 0, pausedUntil: null, pauseReason: null });
  expect(db.select).not.toHaveBeenCalled(); expect(await row(id)).toMatchObject({ state: "pending", attempts: 0 }); expect(fake.requests).toEqual([]);
});
test("a failing delivery does not stop the batch", async () => {
  const userId = await recipient(); const broken = await delivery(userId, { due: new Date(at.getTime() - 1) }); const good = await delivery(userId); const onFailure = vi.fn();
  await f.db.execute(sql.raw(`create function fail_discord_send() returns trigger language plpgsql as $$ begin if new.id = '${broken}'::uuid then raise exception 'synthetic'; end if; return new; end $$`));
  await f.db.execute(sql.raw("create trigger fail_discord_send before update on notification_discord_deliveries for each row execute function fail_discord_send()"));
  try {
    expect(await sender({ onFailure }).runOnce()).toMatchObject({ sent: 1, failed: 1 });
    expect(await row(broken)).toMatchObject({ state: "pending", attempts: 0 }); expect((await row(good)).state).toBe("sent");
    expect(onFailure).toHaveBeenCalledExactlyOnceWith({ deliveryId: broken }); expect(messages()).toHaveLength(1);
  } finally {
    await f.db.execute(sql.raw("drop trigger fail_discord_send on notification_discord_deliveries")); await f.db.execute(sql.raw("drop function fail_discord_send()"));
  }
});
test("sends at most 10 per run", async () => {
  const userId = await recipient(); for (let i = 0; i < 12; i += 1) await delivery(userId);
  const service = sender(); expect(await service.runOnce()).toMatchObject({ sent: 10 }); expect(messages()).toHaveLength(10);
  expect(await service.runOnce()).toMatchObject({ sent: 2 }); expect(messages()).toHaveLength(12);
});
test("10013 marks the link account_missing and skips its other pending deliveries", async () => {
  const userId = await recipient(); const id = await delivery(userId); const other = await delivery(userId, { due: new Date(at.getTime() + 1) });
  fake.failNext("/api/v10/users/@me/channels", { status: 404, body: { code: 10013 } });
  expect(await sender().runOnce()).toMatchObject({ failed: 1, skipped: 1 });
  expect(await row(id)).toMatchObject({ state: "failed", failureCode: "unreachable" }); expect(await row(other)).toMatchObject({ state: "skipped", failureCode: "unreachable" });
  expect(await f.db.select().from(links)).toMatchObject([{ state: "unreachable", unreachableReason: "account_missing" }]);
});
test("an unreachable link and an exhausted delivery make no Discord request", async () => {
  const userId = await recipient(); const unreachable = await delivery(userId);
  await f.db.update(links).set({ state: "unreachable", unreachableReason: "dm_closed" }).where(eq(links.userId, userId));
  const exhausted = await delivery(await recipient(), { attempts: 5 });
  expect(await sender().runOnce()).toMatchObject({ failed: 1, skipped: 1 });
  expect(await row(unreachable)).toMatchObject({ failureCode: "unreachable" }); expect(await row(exhausted)).toMatchObject({ failureCode: "retry_limit" }); expect(fake.requests).toEqual([]);
});
test("a live lease is left to its owner and a late result cannot overwrite a newer claim", async () => {
  const id = await delivery(await recipient()); const started = Promise.withResolvers<void>(); const finish = Promise.withResolvers<void>();
  const firstClient = { ...client, async sendMessage(channelId: string, content: string) {
    const response = await client.sendMessage(channelId, content); started.resolve(); await finish.promise; return response;
  } };
  const first = sender({ client: firstClient }).runOnce(); await started.promise;
  try {
    expect(await sender().runOnce()).toMatchObject({ sent: 0 }); expect(messages()).toHaveLength(1);
    at = new Date(at.getTime() + 30_000); expect(await sender().runOnce()).toMatchObject({ sent: 1 });
    finish.resolve(); expect(await first).toMatchObject({ sent: 0 }); expect(await row(id)).toMatchObject({ state: "sent", attempts: 2, sentAt: at });
  } finally { finish.resolve(); await first; }
});
test("a concurrent message burst waits for the in-flight delivery before applying the hourly cap", async () => {
  const userId = await recipient(); const collapseKey = `messages:${randomUUID()}`; const firstId = await delivery(userId, { collapseKey });
  const started = Promise.withResolvers<void>(); const finish = Promise.withResolvers<void>();
  const firstClient = { ...client, async sendMessage(channelId: string, content: string) {
    const response = await client.sendMessage(channelId, content); started.resolve(); await finish.promise; return response;
  } };
  const first = sender({ client: firstClient }).runOnce(); await started.promise; const other = createDatabase(f.scopedUrl);
  try {
    await f.db.update(notifications).set({ readAt: at }).where(eq(notifications.id, (await row(firstId)).notificationId));
    const second = await delivery(userId, { collapseKey }); const service = sender({ db: other.db });
    expect(await service.runOnce()).toMatchObject({ deferred: 1, sent: 0 }); expect(messages()).toHaveLength(1);
    finish.resolve(); await first; at = new Date(at.getTime() + 30_000);
    expect(await service.runOnce()).toMatchObject({ deferred: 1 }); expect(await row(second)).toMatchObject({ availableAt: new Date(T.getTime() + 3_600_000) });
    at = new Date(T.getTime() + 3_600_000); expect(await service.runOnce()).toMatchObject({ sent: 1 }); expect(messages()).toHaveLength(2);
  } finally { finish.resolve(); await first; await other.close(); }
});
