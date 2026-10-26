import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { notificationDiscordLinks, notificationDiscordLinkAttempts } from "@pawket/database";
import { createEncryptionKeyring, decryptSensitiveField, hashOpaqueToken } from "@pawket/security";
import { createDiscordClient } from "../src/discord/client.js";
import { createDiscordLinkService, type DiscordLinkOutcome } from "../src/discord/link-service.js";
import { createNotificationFixture, type Party } from "./notification-fixture.js";

type FakeServer = { origin: string; requests: { method: string; path: string; body: Record<string, unknown> | null }[];
  failNext(route: string, response: { status: number; body?: object }): void; close(): Promise<void> };
const fakeModule = new URL("../../../scripts/testing/fake-discord-server.mjs", import.meta.url).href;
const { startFakeDiscordServer, FAKE_DISCORD } = await import(fakeModule) as {
  startFakeDiscordServer(): Promise<FakeServer>; FAKE_DISCORD: Readonly<{ clientId: string; clientSecret: string; botToken: string;
    userId: string; guildId: string; channelId: string; displayName: string; username: string }>;
};
const f = createNotificationFixture("discord_link");
const keyring = createEncryptionKeyring({ activeKeyId: "discord-tests", keys: { "discord-tests": new Uint8Array(32).fill(83) } });
const appBaseUrl = "https://pawket.example";
const redirectUri = `${appBaseUrl}/api/v1/notifications/discord/callback`;
let at: Date; let fake: FakeServer; let service: ReturnType<typeof createDiscordLinkService>;
let client: ReturnType<typeof createDiscordClient>; let outcomes: DiscordLinkOutcome[];
beforeAll(f.initialize, 60_000); afterAll(f.dispose, 30_000);
beforeEach(async () => {
  at = new Date("2026-10-25T03:00:00.000Z"); outcomes = [];
  await f.db.delete(notificationDiscordLinks);
  fake = await startFakeDiscordServer();
  client = createDiscordClient({ origin: fake.origin, appBaseUrl, botToken: FAKE_DISCORD.botToken, clientId: FAKE_DISCORD.clientId, clientSecret: FAKE_DISCORD.clientSecret });
  service = createDiscordLinkService({ db: f.db, mode: "enabled", keyring, client, guildId: FAKE_DISCORD.guildId, redirectUri, now: () => at,
    onOutcome: (outcome) => outcomes.push(outcome) });
});
afterEach(async () => { await fake.close(); });
const links = (userId: string) => f.db.select().from(notificationDiscordLinks).where(eq(notificationDiscordLinks.userId, userId));
async function begin(existing?: Party) {
  const actor = existing ?? { userId: await f.person(), sessionId: "FAKE-SESSION-MARKER" };
  const started = await service.start(actor); const url = new URL(started.authorizationUrl);
  const callback = { actor, state: url.searchParams.get("state"), code: "FAKE-CODE-1", error: null, browserBinding: started.browserBinding };
  return { actor, started, url, callback };
}
async function linked() { const attempt = await begin(); expect(await service.complete(attempt.callback)).toBe("linked"); return attempt; }

test("start stores a hashed state and an encrypted verifier and returns an authorization URL", async () => {
  const { actor, started, url, callback } = await begin();
  const [row] = await f.db.select().from(notificationDiscordLinkAttempts).where(eq(notificationDiscordLinkAttempts.userId, actor.userId));
  expect(url.origin).toBe(fake.origin); expect(url.pathname).toBe("/oauth2/authorize");
  expect(url.searchParams.get("scope")).toBe("identify guilds.join"); expect(url.searchParams.get("redirect_uri")).toBe(redirectUri);
  expect(callback.state).toMatch(/^[A-Za-z0-9_-]{43}$/u); expect(started.browserBinding).toMatch(/^[A-Za-z0-9_-]{43}$/u);
  expect(row).toMatchObject({ userId: actor.userId, sessionId: actor.sessionId, stateHash: hashOpaqueToken(callback.state!, "notification-discord-state"),
    browserBindingHash: hashOpaqueToken(started.browserBinding, "notification-discord-browser"), createdAt: at,
    expiresAt: new Date(at.getTime() + 600_000), claimedAt: null });
  const verifier = decryptSensitiveField({ keyring, envelope: row!.verifierEnvelope,
    binding: { recordType: "notification_discord_link_attempt", recordId: row!.id, fieldName: "verifier" } });
  expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/u);
  expect(url.searchParams.get("code_challenge")).toBe(createHash("sha256").update(verifier).digest("base64url"));
  expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  for (const value of [callback.state!, started.browserBinding, verifier]) expect(JSON.stringify(row)).not.toContain(value);
  expect(fake.requests).toHaveLength(0);
});
test("a sixth live link start is rate_limited until an attempt expires", async () => {
  const actor = { userId: await f.person(), sessionId: "FAKE-SESSION-MARKER" };
  for (let started = 0; started < 5; started++) await service.start(actor);
  await expect(service.start(actor)).rejects.toMatchObject({ code: "rate_limited" });
  expect(await f.db.select().from(notificationDiscordLinkAttempts).where(eq(notificationDiscordLinkAttempts.userId, actor.userId))).toHaveLength(5);
  await service.start({ userId: await f.person(), sessionId: "FAKE-SESSION-MARKER" });
  at = new Date(at.getTime() + 600_000);
  await service.start(actor);
  expect(fake.requests).toHaveLength(0);
});
test("a full link stores the id, display name and active state with no categories", async () => {
  const attempt = await begin(); const exchange = client.exchangeCode;
  client.exchangeCode = async (input) => {
    const [claimed] = await f.db.select().from(notificationDiscordLinkAttempts).where(eq(notificationDiscordLinkAttempts.userId, attempt.actor.userId));
    expect(claimed!.claimedAt).toEqual(at);
    return exchange(input);
  };
  expect(await service.complete(attempt.callback)).toBe("linked");
  expect(await links(attempt.actor.userId)).toMatchObject([{ discordUserId: FAKE_DISCORD.userId, displayName: FAKE_DISCORD.displayName,
    state: "active", unreachableReason: null, categories: [], dmChannelId: null }]);
  expect(await service.read(attempt.actor.userId)).toEqual({ state: "active", displayName: FAKE_DISCORD.displayName, reason: null,
    categories: { orders: false, messages: false, deliveries: false, disputes_refunds: false }, testAvailableAt: null });
  fake.failNext("/api/oauth2/token/revoke", { status: 503 });
  expect(await service.complete((await begin(attempt.actor)).callback)).toBe("linked");
  expect(outcomes).toContain("revoke_failed"); expect(outcomes).toContain("linked");
});
test("no access or refresh token is stored anywhere", async () => {
  await linked();
  for (const table of ["notification_discord_links", "notification_discord_link_attempts", "notification_discord_deliveries", "system_outbox"]) {
    const rows = await f.db.execute(sql.raw(`select row_to_json(t)::text as row from ${table} t`));
    expect(JSON.stringify(rows)).not.toContain("FAKE-ACCESS-TOKEN-MARKER"); expect(JSON.stringify(rows)).not.toContain("FAKE-REFRESH-TOKEN-MARKER");
  }
  expect(fake.requests.filter((request) => request.path === "/api/oauth2/token/revoke")).toHaveLength(1);
});
test("a callback from another session links nothing", async () => {
  const attempt = await begin();
  for (const actor of [{ ...attempt.actor, sessionId: "FAKE-OTHER-SESSION-MARKER" }, { userId: await f.person(), sessionId: attempt.actor.sessionId }]) {
    expect(await service.complete({ ...attempt.callback, actor })).toBe("expired");
  }
  expect(await links(attempt.actor.userId)).toEqual([]); expect(fake.requests).toHaveLength(0);
});
test("a callback without the matching browser binding links nothing", async () => {
  const attempt = await begin();
  for (const browserBinding of [null, "A".repeat(43)]) expect(await service.complete({ ...attempt.callback, browserBinding })).toBe("expired");
  expect(await links(attempt.actor.userId)).toEqual([]); expect(fake.requests).toHaveLength(0);
});
test("a replayed callback links nothing and does not call Discord again", async () => {
  const attempt = await begin();
  expect((await Promise.all([service.complete(attempt.callback), service.complete(attempt.callback)])).sort()).toEqual(["expired", "linked"]);
  const count = fake.requests.length;
  expect(await service.complete(attempt.callback)).toBe("expired"); expect(fake.requests).toHaveLength(count);
  expect(fake.requests.filter((request) => request.path === "/api/oauth2/token")).toHaveLength(1);
});
test("an expired attempt links nothing", async () => {
  const attempt = await begin(); at = new Date(at.getTime() + 600_000);
  expect(await service.complete(attempt.callback)).toBe("expired");
  expect(await service.complete({ ...attempt.callback, actor: null })).toBe("expired");
  expect(await links(attempt.actor.userId)).toEqual([]); expect(fake.requests).toHaveLength(0);
});
test("access_denied gives cancelled", async () => {
  const attempt = await begin();
  expect(await service.complete({ ...attempt.callback, code: null, error: "access_denied" })).toBe("cancelled");
  expect(await service.complete(attempt.callback)).toBe("expired"); expect(fake.requests).toHaveLength(0);
});
test("a Discord account linked to another Pawket user gives in_use and no server join", async () => {
  const first = await linked(); const second = await begin(); const count = fake.requests.filter((request) => request.method === "PUT").length;
  expect(await service.complete(second.callback)).toBe("in_use"); expect(await links(second.actor.userId)).toEqual([]);
  expect(await links(first.actor.userId)).toHaveLength(1);
  expect(fake.requests.filter((request) => request.method === "PUT")).toHaveLength(count);
  expect(fake.requests.filter((request) => request.path === "/api/oauth2/token/revoke")).toHaveLength(2);
});
test("a join refused with 30001 links as unreachable server_join_failed", async () => {
  const attempt = await begin();
  fake.failNext(`/api/v10/guilds/${FAKE_DISCORD.guildId}/members/${FAKE_DISCORD.userId}`, { status: 400, body: { code: 30001 } });
  expect(await service.complete(attempt.callback)).toBe("unreachable");
  expect(await links(attempt.actor.userId)).toMatchObject([{ state: "unreachable", unreachableReason: "server_join_failed", categories: [] }]);
});
test("a join refused with 50001 stores nothing and gives failed", async () => {
  const attempt = await begin();
  fake.failNext(`/api/v10/guilds/${FAKE_DISCORD.guildId}/members/${FAKE_DISCORD.userId}`, { status: 403, body: { code: 50001 } });
  expect(await service.complete(attempt.callback)).toBe("failed"); expect(await links(attempt.actor.userId)).toEqual([]);
  expect(fake.requests.filter((request) => request.path === "/api/oauth2/token/revoke")).toHaveLength(1);
});
test("relinking keeps categories and clears the cached DM channel", async () => {
  const attempt = await linked();
  await service.setCategory(attempt.actor.userId, { category: "messages", enabled: true, at });
  await f.db.update(notificationDiscordLinks).set({ dmChannelId: FAKE_DISCORD.channelId }).where(eq(notificationDiscordLinks.userId, attempt.actor.userId));
  const second = await begin(attempt.actor);
  fake.failNext("/api/v10/users/@me", { status: 200, body: { id: FAKE_DISCORD.clientId, global_name: FAKE_DISCORD.displayName } });
  expect(await service.complete(second.callback)).toBe("linked");
  expect(await links(attempt.actor.userId)).toMatchObject([{ discordUserId: FAKE_DISCORD.clientId, categories: ["messages"], dmChannelId: null }]);
});
test("unlink deletes the link", async () => {
  const attempt = await linked(); await service.unlink(attempt.actor.userId); await service.unlink(attempt.actor.userId);
  expect(await links(attempt.actor.userId)).toEqual([]); expect(await service.read(attempt.actor.userId)).toEqual({ state: "unlinked" });
});
test("setCategory adds and removes idempotently and refuses moderation", async () => {
  const attempt = await linked();
  for (let repeat = 0; repeat < 2; repeat++) await service.setCategory(attempt.actor.userId, { category: "orders", enabled: true, at });
  expect((await links(attempt.actor.userId))[0]!.categories).toEqual(["orders"]);
  for (let repeat = 0; repeat < 2; repeat++) await service.setCategory(attempt.actor.userId, { category: "orders", enabled: false, at });
  expect((await links(attempt.actor.userId))[0]!.categories).toEqual([]);
  await expect(service.setCategory(attempt.actor.userId, { category: "moderation" as "orders", enabled: true, at })).rejects.toMatchObject({ code: "invalid_request" });
  await expect(service.setCategory(await f.person(), { category: "orders", enabled: true, at })).rejects.toMatchObject({ code: "invalid_request" });
});
test("sendTest succeeds and restores an unreachable link", async () => {
  const attempt = await linked();
  await f.db.update(notificationDiscordLinks).set({ state: "unreachable", unreachableReason: "dm_closed" }).where(eq(notificationDiscordLinks.userId, attempt.actor.userId));
  expect(await service.sendTest(attempt.actor.userId)).toMatchObject({ state: "active", reason: null, testAvailableAt: new Date(at.getTime() + 60_000).toISOString() });
  const messagePath = `/api/v10/channels/${FAKE_DISCORD.channelId}/messages`;
  expect(fake.requests.find((request) => request.path === messagePath)!.body).toEqual({ content:
    `**Pawket · Tin thử**\nDiscord đã được liên kết. Bạn sẽ nhận thông báo Pawket tại đây theo nhóm bạn chọn.\n${appBaseUrl}/settings/notifications`,
    allowed_mentions: { parse: [] }, flags: 4 });
  at = new Date(at.getTime() + 60_000); await service.sendTest(attempt.actor.userId);
  expect(fake.requests.filter((request) => request.path === "/api/v10/users/@me/channels")).toHaveLength(1);
  at = new Date(at.getTime() + 60_000); fake.failNext(messagePath, { status: 404, body: { code: 10003 } });
  expect(await service.sendTest(attempt.actor.userId)).toMatchObject({ state: "active" });
  expect(fake.requests.filter((request) => request.path === "/api/v10/users/@me/channels")).toHaveLength(2);
});
test("sendTest with 50278 (DMs off for the Pawket server, or the user left it) marks dm_closed", async () => {
  const attempt = await linked();
  fake.failNext(`/api/v10/channels/${FAKE_DISCORD.channelId}/messages`, { status: 403, body: { code: 50278 } });
  expect(await service.sendTest(attempt.actor.userId)).toMatchObject({ state: "unreachable", reason: "dm_closed" });
  expect(outcomes).toContain("test_failed");
});
test("sendTest with 50007 marks dm_closed", async () => {
  const attempt = await linked();
  fake.failNext(`/api/v10/channels/${FAKE_DISCORD.channelId}/messages`, { status: 403, body: { code: 50007 } });
  expect(await service.sendTest(attempt.actor.userId)).toMatchObject({ state: "unreachable", reason: "dm_closed" });
  await expect(service.sendTest(attempt.actor.userId)).rejects.toMatchObject({ code: "rate_limited" });
  at = new Date(at.getTime() + 60_000);
  fake.failNext(`/api/v10/channels/${FAKE_DISCORD.channelId}/messages`, { status: 404, body: { code: 10013 } });
  expect(await service.sendTest(attempt.actor.userId)).toMatchObject({ state: "unreachable", reason: "account_missing" });
  at = new Date(at.getTime() + 60_000);
  fake.failNext(`/api/v10/channels/${FAKE_DISCORD.channelId}/messages`, { status: 503 });
  await expect(service.sendTest(attempt.actor.userId)).rejects.toMatchObject({ code: "dependency_unavailable" });
  expect(await service.read(attempt.actor.userId)).toMatchObject({ state: "unreachable", reason: "account_missing" });
});
test("a second sendTest within 60 seconds is rate_limited", async () => {
  const attempt = await linked(); const results = await Promise.allSettled([service.sendTest(attempt.actor.userId), service.sendTest(attempt.actor.userId)]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(results.find((result) => result.status === "rejected")).toMatchObject({ reason: { code: "rate_limited" } });
  await expect(service.sendTest(attempt.actor.userId)).rejects.toMatchObject({ code: "rate_limited" });
  await expect(service.sendTest(await f.person())).rejects.toMatchObject({ code: "invalid_request" });
});
test("disabled mode throws not_available", async () => {
  const disabled = createDiscordLinkService({ db: f.db, mode: "disabled", keyring, client: null, guildId: null, redirectUri });
  const actor = { userId: await f.person(), sessionId: "FAKE-SESSION-MARKER" };
  for (const operation of [() => disabled.start(actor), () => disabled.complete({ actor, state: null, code: null, error: null, browserBinding: null }),
    () => disabled.read(actor.userId), () => disabled.unlink(actor.userId), () => disabled.setCategory(actor.userId, { category: "orders", enabled: true, at }),
    () => disabled.sendTest(actor.userId)]) await expect(operation()).rejects.toMatchObject({ code: "not_available" });
  expect(await links(actor.userId)).toEqual([]); expect(fake.requests).toHaveLength(0);
});
