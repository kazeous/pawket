import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { identityUsers, notificationDiscordDeliveries, notificationDiscordLinks, notifications, commissionThreadEntries } from "@pawket/database";
import { enqueueDiscordDelivery } from "../src/discord/delivery.js";
import { createNotificationMaterializer, writeNotice } from "../src/materializer.js";
import { createNotificationMaintenance } from "../src/maintenance.js";
import { NOTIFICATION_POLICY } from "../src/policy.js";
import type { DiscordCategory, NotificationsDiscordMode } from "../src/discord/policy.js";
import type { NoticeDraft } from "../src/catalog.js";
import type { NotificationDeadlinePort } from "../src/ports.js";
import { createNotificationFixture, createTestEmailPort, fixtureAt, type CommittedRow, type FixtureOrder } from "./notification-fixture.js";

const fakeModule = new URL("../../../scripts/testing/fake-discord-server.mjs", import.meta.url).href;
const { FAKE_DISCORD } = await import(fakeModule) as { FAKE_DISCORD: Readonly<{ userId: string; displayName: string }> };
const f = createNotificationFixture("discord_enqueue");
const T = new Date("2026-10-02T03:00:00.000Z"); const DAY = 86_400_000;
let nextDiscordId = BigInt(FAKE_DISCORD.userId);
beforeAll(f.initialize, 60_000); afterAll(f.dispose, 30_000);
beforeEach(async () => { await f.db.delete(notificationDiscordLinks); nextDiscordId = BigInt(FAKE_DISCORD.userId); });
const event = (row: CommittedRow) => ({ outboxEventId: row.id, eventType: row.eventType, eventVersion: row.eventVersion, aggregateType: row.aggregateType, aggregateId: row.aggregateId });
const itemsFor = (sourceKey: string) => f.db.select().from(notifications).where(eq(notifications.sourceKey, sourceKey));
const deliveriesFor = (userId: string) => f.db.select().from(notificationDiscordDeliveries).where(eq(notificationDiscordDeliveries.userId, userId));
async function link(userId: string, categories: DiscordCategory[] = [], state: "active" | "unreachable" = "active") {
  await f.db.insert(notificationDiscordLinks).values({ userId, discordUserId: (nextDiscordId++).toString(), displayName: FAKE_DISCORD.displayName,
    categories, state, unreachableReason: state === "unreachable" ? "dm_closed" : null, linkedAt: T, updatedAt: T });
}
const orderEvent = (order: { orderId: string }, type = "commission.completed.v1") => f.outbox(type, "commission_order", order.orderId,
  { orderId: order.orderId, version: 2, state: type === "commission.requested.v1" ? "requested" : "completed", reason: null, correlationId: randomUUID() });
function materializer(discord: NotificationsDiscordMode | undefined = "enabled", at = T, fail = false) {
  const email = createTestEmailPort({ fail });
  return { email, service: createNotificationMaterializer({ db: f.db, mode: "enabled", discord, email: email.port, now: () => at }) };
}
const deadlines: NotificationDeadlinePort = {
  resolution: async (_tx, deadline) => new Date(deadline),
  completion: async (_tx, order) => new Date(Math.max(order.reviewEndsAt.getTime(), order.completionFloorAt?.getTime() ?? 0)),
  enforcement: async (_tx, deadline) => new Date(deadline),
};
async function message(order: FixtureOrder) {
  const messageId = await f.message(order.orderId, order.buyer.userId);
  const [entry] = await f.db.select().from(commissionThreadEntries).where(eq(commissionThreadEntries.entryId, messageId));
  return f.outbox("commission.message_sent.v1", "commission_order", order.orderId, { orderId: order.orderId, messageId, sequence: entry!.sequence, correlationId: randomUUID() });
}

test("no delivery while Discord is disabled", async () => {
  const order = await f.paidOrder(); await link(order.buyer.userId, ["orders"]);
  for (const discord of [undefined, "disabled"] as const) {
    const email = createTestEmailPort(); const row = await orderEvent(order);
    const service = createNotificationMaterializer({ db: f.db, mode: "enabled", discord, email: email.port, now: () => T });
    expect(await service.materialize(event(row))).toEqual({ created: 2, emailed: 2 });
    expect(await deliveriesFor(order.buyer.userId)).toEqual([]);
    const request = await f.requestedOrder({ expiresAt: new Date(fixtureAt.getTime() + 3 * DAY) }); await link(request.creator.userId, ["orders"]);
    const at = new Date(fixtureAt.getTime() + 2.5 * DAY);
    await createNotificationMaintenance({ db: f.db, mode: "enabled", discord, email: email.port, deadlines, now: () => at }).runOnce();
    expect(await deliveriesFor(request.creator.userId)).toEqual([]);
    expect(await f.db.select().from(notifications).where(and(eq(notifications.subjectId, request.orderId), eq(notifications.kind, "reminder_due"))))
      .toMatchObject([{ emailState: "queued" }]);
  }
  const disabled = createNotificationMaterializer({ db: f.db, mode: "disabled", discord: "enabled", email: createTestEmailPort().port });
  expect(await disabled.materialize(event(await orderEvent(order)))).toEqual({ created: 0, emailed: 0 });
  expect(await deliveriesFor(order.buyer.userId)).toEqual([]);
});
test("an active link with orders on gets one delivery per order notice", async () => {
  const order = await f.paidOrder(); await link(order.buyer.userId, ["orders"]); await link(order.creator.userId, ["orders"]);
  await f.optOut(order.buyer.userId, "orders"); const row = await orderEvent(order);
  expect(await materializer().service.materialize(event(row))).toEqual({ created: 2, emailed: 1 });
  for (const item of await itemsFor(row.id)) {
    expect(await deliveriesFor(item.recipientUserId)).toMatchObject([{ notificationId: item.id, userId: item.recipientUserId,
      state: "pending", attempts: 0, availableAt: T, createdAt: T, updatedAt: T, leaseExpiresAt: null, sentAt: null, failureCode: null }]);
  }
});
test("a new link with no categories gets no delivery", async () => {
  const order = await f.paidOrder(); await link(order.buyer.userId); const row = await orderEvent(order);
  expect(await materializer().service.materialize(event(row))).toEqual({ created: 2, emailed: 2 });
  expect(await deliveriesFor(order.buyer.userId)).toEqual([]);
});
test("an unreachable link gets no delivery", async () => {
  const order = await f.paidOrder(); await link(order.buyer.userId, ["orders"], "unreachable"); const row = await orderEvent(order);
  expect(await materializer().service.materialize(event(row))).toEqual({ created: 2, emailed: 2 });
  expect(await deliveriesFor(order.buyer.userId)).toEqual([]);
});
test("moderation, owner_queue, tips and account notices never get a delivery", async () => {
  const userId = await f.person(); await link(userId, ["orders", "messages", "deliveries", "disputes_refunds"]);
  const drafts: NoticeDraft[] = [
    { recipientUserId: userId, kind: "penalty_applied", variant: "warning", category: "moderation", actionRequired: false, subjectType: "trust_penalty", subjectId: randomUUID(), linkPath: "/help/cases", email: "now" },
    { recipientUserId: userId, kind: "owner_case_opened", variant: "dispute", category: "owner_queue", actionRequired: false, subjectType: "trust_case", subjectId: randomUUID(), linkPath: `/admin/cases/${randomUUID()}`, email: "now" },
    { recipientUserId: userId, kind: "tip_status", variant: "created", category: "tips", actionRequired: false, subjectType: "tip", subjectId: randomUUID(), linkPath: "/creator/tips", email: "never" },
    { recipientUserId: userId, kind: "account_application", variant: "approved", category: "account", actionRequired: false, subjectType: "creator_application", subjectId: randomUUID(), linkPath: "/creator/apply", email: "never" },
  ];
  const email = createTestEmailPort();
  for (const notice of drafts) await f.db.transaction((tx) => writeNotice(tx, { notice, sourceKey: randomUUID(), at: T, id: randomUUID, email: email.port, discord: "enabled" }));
  expect(await f.db.select().from(notifications).where(eq(notifications.recipientUserId, userId))).toHaveLength(4);
  expect(await deliveriesFor(userId)).toEqual([]);
});
test("a message item gets one delivery due 15 minutes later and collapsed messages add none", async () => {
  const order = await f.paidOrder(); await link(order.creator.userId, ["messages"]); await f.optOut(order.creator.userId, "messages");
  const first = await message(order); const second = await message(order);
  expect(await materializer().service.materialize(event(first))).toEqual({ created: 1, emailed: 0 });
  expect(await materializer("enabled", new Date(T.getTime() + 60_000)).service.materialize(event(second))).toEqual({ created: 0, emailed: 0 });
  const [item] = await itemsFor(first.id);
  expect(item).toMatchObject({ collapsedCount: 2, emailState: "suppressed" });
  expect(await deliveriesFor(order.creator.userId)).toMatchObject([{ notificationId: item!.id, state: "pending", availableAt: new Date(T.getTime() + NOTIFICATION_POLICY.digestDelayMs) }]);
});
test("a reminder notice gets a delivery", async () => {
  const order = await f.requestedOrder({ expiresAt: new Date(fixtureAt.getTime() + 3 * DAY) }); await link(order.creator.userId, ["orders"]);
  const at = new Date(fixtureAt.getTime() + 2.5 * DAY); const email = createTestEmailPort();
  const service = createNotificationMaintenance({ db: f.db, mode: "enabled", discord: "enabled", email: email.port, deadlines, now: () => at });
  await service.runOnce(); await service.runOnce();
  const [item] = await f.db.select().from(notifications).where(and(eq(notifications.subjectId, order.orderId), eq(notifications.kind, "reminder_due")));
  expect(item).toMatchObject({ recipientUserId: order.creator.userId, actionRequired: true, emailState: "queued" });
  expect(await deliveriesFor(order.creator.userId)).toMatchObject([{ notificationId: item!.id, availableAt: at }]);
});
test("replaying an event adds no second delivery", async () => {
  const order = await f.paidOrder(); await link(order.buyer.userId, ["orders"]); const row = await orderEvent(order);
  await Promise.all([materializer().service.materialize(event(row)), materializer().service.materialize(event(row))]);
  const deliveries = await deliveriesFor(order.buyer.userId); expect(deliveries).toHaveLength(1);
  expect(await f.db.transaction((tx) => enqueueDiscordDelivery(tx, { notificationId: deliveries[0]!.notificationId, userId: order.buyer.userId, category: "orders", availableAt: T, at: T }))).toBe(false);
  expect(await deliveriesFor(order.buyer.userId)).toHaveLength(1);
});
test("an action-required notice with Discord on still queues its email", async () => {
  const order = await f.paidOrder(); await link(order.creator.userId, ["orders"]); await f.optOut(order.creator.userId, "orders");
  const row = await orderEvent(order, "commission.requested.v1"); const run = materializer();
  expect(await run.service.materialize(event(row))).toEqual({ created: 1, emailed: 1 });
  const [item] = await itemsFor(row.id); expect(item).toMatchObject({ actionRequired: true, emailState: "queued" }); expect(item!.emailHandoffId).not.toBeNull();
  expect(await deliveriesFor(order.creator.userId)).toMatchObject([{ notificationId: item!.id }]);
  const broken = await f.paidOrder(); await link(broken.creator.userId, ["orders"]); const failing = await orderEvent(broken, "commission.requested.v1");
  await expect(materializer("enabled", T, true).service.materialize(event(failing))).rejects.toThrow("synthetic email failure");
  expect(await itemsFor(failing.id)).toEqual([]); expect(await deliveriesFor(broken.creator.userId)).toEqual([]);
  // A broken extra channel must leave the Stage A item and handoff intact.
  await f.db.execute(sql.raw("create function fail_discord_enqueue() returns trigger language plpgsql as $$ begin raise exception 'Synthetic Discord enqueue failure'; end $$"));
  await f.db.execute(sql.raw("create trigger fail_discord_enqueue before insert on notification_discord_deliveries for each row execute function fail_discord_enqueue()"));
  try {
    const source = await orderEvent(broken, "commission.requested.v1"); let failures = 0;
    const reporting = createNotificationMaterializer({ db: f.db, mode: "enabled", discord: "enabled", email: createTestEmailPort().port, now: () => T,
      onDiscordFailure: () => { failures += 1; } });
    expect(await reporting.materialize(event(source))).toEqual({ created: 1, emailed: 1 });
    expect(await itemsFor(source.id)).toMatchObject([{ emailState: "queued" }]); expect(await deliveriesFor(broken.creator.userId)).toEqual([]);
    expect(failures).toBe(1);
    // The reminder scan reports the same failure; its notice and email still commit.
    const request = await f.requestedOrder({ expiresAt: new Date(fixtureAt.getTime() + 3 * DAY) }); await link(request.creator.userId, ["orders"]);
    await createNotificationMaintenance({ db: f.db, mode: "enabled", discord: "enabled", email: createTestEmailPort().port, deadlines,
      now: () => new Date(fixtureAt.getTime() + 2.5 * DAY), onDiscordFailure: () => { failures += 1; } }).runOnce();
    expect(failures).toBe(2); expect(await deliveriesFor(request.creator.userId)).toEqual([]);
  } finally {
    await f.db.execute(sql.raw("drop trigger fail_discord_enqueue on notification_discord_deliveries"));
    await f.db.execute(sql.raw("drop function fail_discord_enqueue()"));
  }
});
test("a closed account gets no delivery", async () => {
  const order = await f.paidOrder(); await link(order.buyer.userId, ["orders"]);
  await f.db.update(identityUsers).set({ accessStatus: "closed" }).where(eq(identityUsers.id, order.buyer.userId));
  const row = await orderEvent(order);
  expect(await materializer().service.materialize(event(row))).toEqual({ created: 1, emailed: 1 });
  expect((await itemsFor(row.id)).map((item) => item.recipientUserId)).toEqual([order.creator.userId]);
  expect(await deliveriesFor(order.buyer.userId)).toEqual([]);
});
