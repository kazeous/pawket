import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import * as schema from "../src/schema.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required for Discord notification schema tests");
const parsed = new URL(databaseUrl);
if (!["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) || !/test|ci/iu.test(parsed.pathname)) {
  throw new Error("Discord notification schema tests require a dedicated local test database");
}
const schemaName = `notifications_discord_${process.pid}_${Date.now()}`;
const journalSchema = `${schemaName}_journal`;
const client = postgres(databaseUrl, { max: 4, connection: { search_path: `${schemaName},public` }, onnotice: () => undefined });
const db = drizzle(client, { schema });
const at = "2026-10-25T00:00:00.000Z";
const discordUserId = "100000000000000001";
beforeAll(async () => {
  await client.unsafe(`create schema "${schemaName}"`);
  await migrate(db, { migrationsFolder: fileURLToPath(new URL("../migrations/", import.meta.url)), migrationsSchema: journalSchema });
}, 30_000);
afterAll(async () => {
  await client.unsafe(`drop schema if exists "${schemaName}" cascade`);
  await client.unsafe(`drop schema if exists "${journalSchema}" cascade`);
  await client.end();
}, 30_000);

async function refused(operation: PromiseLike<unknown>, code = "23514") {
  try { await operation; } catch (error) { expect(error).toMatchObject({ code }); return; }
  throw new Error(`Expected SQLSTATE ${code}`);
}
async function user() {
  const id = `discord-test-${randomUUID()}`;
  await db.insert(schema.identityUsers).values({ id, name: "Synthetic user", email: `${id}@example.invalid`, canonicalEmail: `${id}@example.invalid` });
  return id;
}
function link(userId: string, overrides: Record<string, unknown> = {}) {
  return client`insert into notification_discord_links ${client({ user_id: userId, discord_user_id: discordUserId,
    display_name: "FAKE-DISPLAY-NAME-MARKER", state: "active", linked_at: at, updated_at: at, ...overrides })}`;
}
async function item(userId: string) {
  const id = randomUUID();
  await db.insert(schema.notifications).values({ id, recipientUserId: userId, kind: "order_requested", category: "orders", actionRequired: true,
    subjectType: "commission_order", subjectId: randomUUID(), linkPath: "/notifications", sourceKey: randomUUID(), emailState: "none" });
  return id;
}
function delivery(userId: string, notificationId: string, overrides: Record<string, unknown> = {}) {
  return client`insert into notification_discord_deliveries ${client({ id: randomUUID(), notification_id: notificationId, user_id: userId,
    state: "pending", available_at: at, created_at: at, updated_at: at, ...overrides })}`;
}

describe("Discord notification database boundaries", () => {
  test("one link per Discord account", async () => {
    const first = await user(); const second = await user();
    await link(first);
    await refused(link(second), "23505");
    await refused(link(first, { discord_user_id: "100000000000000002" }), "23505");
    await refused(link(second, { discord_user_id: "FAKE-INVALID-ID-MARKER" }));
    await refused(link(second, { discord_user_id: "100000000000000002", dm_channel_id: "FAKE-INVALID-CHANNEL-MARKER" }));
    for (const display_name of ["", "A".repeat(101)]) await refused(link(second, { discord_user_id: "100000000000000002", display_name }));
  });
  test("categories outside the Discord list are refused", async () => {
    const id = await user();
    await refused(client`insert into notification_discord_links (user_id, discord_user_id, display_name, state, categories, linked_at, updated_at)
      values (${id}, '100000000000000003', 'FAKE-DISPLAY-NAME-MARKER', 'active', '{moderation}', ${at}, ${at})`);
    await link(id, { discord_user_id: "100000000000000003" });
    const [row] = await client`select categories from notification_discord_links where user_id = ${id}`;
    expect(row?.categories).toEqual([]);
    await client`update notification_discord_links set categories = '{orders,messages,deliveries,disputes_refunds}' where user_id = ${id}`;
  });
  test("unreachable needs a reason and active refuses one", async () => {
    const id = await user(); const discordId = "100000000000000004";
    await refused(link(id, { discord_user_id: discordId, state: "unreachable" }));
    await refused(link(id, { discord_user_id: discordId, unreachable_reason: "dm_closed" }));
    await refused(link(id, { discord_user_id: discordId, state: "unknown" }));
    await refused(link(id, { discord_user_id: discordId, state: "unreachable", unreachable_reason: "unknown" }));
    await link(id, { discord_user_id: discordId, state: "unreachable", unreachable_reason: "dm_closed" });
    for (const reason of ["server_join_failed", "account_missing"]) {
      await client`update notification_discord_links set unreachable_reason = ${reason} where user_id = ${id}`;
    }
    await client`update notification_discord_links set state = 'active', unreachable_reason = null where user_id = ${id}`;
  });
  test("a sending delivery needs a lease", async () => {
    const id = await user(); const notificationId = await item(id);
    await refused(delivery(id, notificationId, { state: "sending" }));
    await refused(delivery(id, notificationId, { lease_expires_at: at }));
    await refused(delivery(id, notificationId, { state: "sent" }));
    await refused(delivery(id, notificationId, { sent_at: at }));
    for (const state of ["skipped", "failed"]) await refused(delivery(id, notificationId, { state }));
    await refused(delivery(id, notificationId, { failure_code: "stale" }));
    await refused(delivery(id, notificationId, { state: "failed", failure_code: "unknown" }));
    await refused(delivery(id, notificationId, { state: "unknown" }));
    for (const attempts of [-1, 11]) await refused(delivery(id, notificationId, { attempts }));
    await delivery(id, notificationId, { state: "sending", lease_expires_at: at });
    await refused(delivery(id, notificationId), "23505");
    await client`update notification_discord_deliveries set state = 'sent', lease_expires_at = null, sent_at = ${at} where notification_id = ${notificationId}`;
    await client`update notification_discord_deliveries set state = 'skipped', sent_at = null, failure_code = 'stale' where notification_id = ${notificationId}`;
  });
  test("deleting a notification deletes its delivery", async () => {
    const id = await user(); const notificationId = await item(id);
    await delivery(id, notificationId);
    const [before] = await client`select attempts from notification_discord_deliveries where notification_id = ${notificationId}`;
    expect(before?.attempts).toBe(0);
    await client`delete from notifications where id = ${notificationId}`;
    expect(await client`select id from notification_discord_deliveries where notification_id = ${notificationId}`).toHaveLength(0);
  });
  test("attempt state hashes are unique", async () => {
    const id = await user(); const stateHash = "FAKE-STATE-HASH-MARKER";
    const attempt = (overrides: Record<string, unknown> = {}) => client`insert into notification_discord_link_attempts ${client({ id: randomUUID(),
      user_id: id, session_id: "FAKE-SESSION-MARKER", state_hash: stateHash, browser_binding_hash: "FAKE-BINDING-HASH-MARKER",
      verifier_envelope: JSON.stringify({ ciphertext: "FAKE-ENCRYPTED-VERIFIER-MARKER" }), created_at: at, expires_at: "2026-10-25T00:10:00.000Z", ...overrides })}`;
    for (const session_id of ["", "A".repeat(201)]) await refused(attempt({ session_id }));
    await refused(attempt({ expires_at: at }));
    await attempt();
    await refused(attempt(), "23505");
  });
});
