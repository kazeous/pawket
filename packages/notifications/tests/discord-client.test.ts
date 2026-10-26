import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createDiscordClient, type DiscordClient } from "../src/discord/client.js";
import { NotificationError } from "../src/policy.js";

type RecordedRequest = { method: string; path: string; headers: Record<string, string>; body: Record<string, unknown> | null; rawBody: string };
type FakeServer = { origin: string; requests: RecordedRequest[];
  failNext(route: string, response: { status: number; body?: object; headers?: Record<string, string> }): void; close(): Promise<void> };
const fakeModule = new URL("../../../scripts/testing/fake-discord-server.mjs", import.meta.url).href;
const { startFakeDiscordServer, FAKE_DISCORD } = await import(fakeModule) as {
  startFakeDiscordServer(): Promise<FakeServer>; FAKE_DISCORD: Readonly<{ clientId: string; clientSecret: string; botToken: string;
    userId: string; guildId: string; channelId: string; displayName: string; username: string; accessToken: string; refreshToken: string }>;
};
const appBaseUrl = "https://pawket.example";
const redirectUri = `${appBaseUrl}/api/v1/notifications/discord/callback`;
const exchange = { code: "FAKE-CODE-1", codeVerifier: "FAKE-VERIFIER-MARKER", redirectUri };
const observed: { method: string; result?: unknown; error?: unknown }[] = [];
function expectNoSecrets(entry: typeof observed[number]) {
  const result = entry.result as { ok?: boolean; value?: Record<string, unknown> } | undefined;
  // Only the successful exchange's required accessToken field is intentionally returned to the link service.
  const safe = entry.method === "exchangeCode" && result?.ok ? { ...entry, result: { ...result, value: { ...result.value, accessToken: "[ephemeral]" } } } : entry;
  const serialized = JSON.stringify(safe, (_key, value: unknown) => value instanceof Error ? { ...value, name: value.name, message: value.message, stack: value.stack } : value);
  for (const marker of [FAKE_DISCORD.botToken, FAKE_DISCORD.clientSecret, "FAKE-ACCESS-TOKEN-MARKER", FAKE_DISCORD.refreshToken]) expect(serialized).not.toContain(marker);
}
async function record<T>(method: string, action: () => T | Promise<T>): Promise<T> {
  try { const result = await action(); observed.push({ method, result }); return result; }
  catch (error) { observed.push({ method, error }); throw error; }
}
let fake: FakeServer; let client: DiscordClient;
function configured(options: Partial<Parameters<typeof createDiscordClient>[0]> = {}) {
  return createDiscordClient({ origin: fake.origin, appBaseUrl, botToken: FAKE_DISCORD.botToken,
    clientId: FAKE_DISCORD.clientId, clientSecret: FAKE_DISCORD.clientSecret, ...options });
}
beforeEach(async () => { observed.length = 0; fake = await startFakeDiscordServer(); client = configured(); });
afterEach(async () => { try { for (const entry of observed) expectNoSecrets(entry); } finally { await fake.close(); } });

describe("Discord REST client", () => {
  test('authorizeUrl carries response_type code, the client id, scope "identify guilds.join", state, an S256 challenge and the exact redirect URI', async () => {
    const url = new URL(await record("authorizeUrl", () => client.authorizeUrl({ state: "FAKE-STATE-MARKER", codeChallenge: "FAKE-S256-CHALLENGE-MARKER", redirectUri })));
    expect(url.origin).toBe(fake.origin); expect(url.pathname).toBe("/oauth2/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({ response_type: "code", client_id: FAKE_DISCORD.clientId, scope: "identify guilds.join",
      state: "FAKE-STATE-MARKER", code_challenge: "FAKE-S256-CHALLENGE-MARKER", code_challenge_method: "S256", redirect_uri: redirectUri });
    const response = await fetch(url, { redirect: "manual" });
    expect(response.status).toBe(302);
    const callback = new URL(response.headers.get("location")!);
    expect(`${callback.origin}${callback.pathname}`).toBe(redirectUri);
    expect(Object.fromEntries(callback.searchParams)).toEqual({ code: "FAKE-CODE-1", state: "FAKE-STATE-MARKER" });
    fake.failNext("/oauth2/authorize", { status: 302, body: { error: "access_denied" } });
    const cancelled = await fetch(url, { redirect: "manual" });
    expect(Object.fromEntries(new URL(cancelled.headers.get("location")!).searchParams)).toEqual({ error: "access_denied", state: "FAKE-STATE-MARKER" });
  });
  test("exchangeCode posts form data with HTTP Basic client auth, the code, the redirect URI and the verifier", async () => {
    expect(await record("exchangeCode", () => client.exchangeCode(exchange))).toEqual({ ok: true, value: { accessToken: FAKE_DISCORD.accessToken } });
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]).toMatchObject({ method: "POST", path: "/api/oauth2/token", headers: {
      authorization: `Basic ${Buffer.from(`${FAKE_DISCORD.clientId}:${FAKE_DISCORD.clientSecret}`).toString("base64")}`,
      "content-type": "application/x-www-form-urlencoded",
    }, body: { grant_type: "authorization_code", code: exchange.code, redirect_uri: redirectUri, code_verifier: exchange.codeVerifier } });
    expect(Object.fromEntries(new URLSearchParams(fake.requests[0]!.rawBody))).toEqual(fake.requests[0]!.body);
  });
  test("currentUser prefers global_name, falls back to username and strips control characters", async () => {
    expect(await record("currentUser", () => client.currentUser(FAKE_DISCORD.accessToken)))
      .toEqual({ ok: true, value: { id: FAKE_DISCORD.userId, displayName: FAKE_DISCORD.displayName } });
    expect(fake.requests[0]).toMatchObject({ method: "GET", path: "/api/v10/users/@me", headers: { authorization: `Bearer ${FAKE_DISCORD.accessToken}` } });
    for (const global_name of [null, "", " \n\t "]) {
      fake.failNext("/api/v10/users/@me", { status: 200, body: { id: FAKE_DISCORD.userId, global_name, username: ` \u0000${FAKE_DISCORD.username}\u007f\n ` } });
      expect(await record("currentUser", () => client.currentUser(FAKE_DISCORD.accessToken)))
        .toEqual({ ok: true, value: { id: FAKE_DISCORD.userId, displayName: FAKE_DISCORD.username } });
    }
    fake.failNext("/api/v10/users/@me", { status: 200, body: { id: FAKE_DISCORD.userId, global_name: ` \u0085${"A".repeat(110)}\n `, username: FAKE_DISCORD.username } });
    expect(await record("currentUser", () => client.currentUser(FAKE_DISCORD.accessToken)))
      .toEqual({ ok: true, value: { id: FAKE_DISCORD.userId, displayName: "A".repeat(100) } });
    fake.failNext("/api/v10/users/@me", { status: 200, body: { id: FAKE_DISCORD.userId, global_name: `${"A".repeat(99)}😀😀`, username: FAKE_DISCORD.username } });
    expect(await record("currentUser", () => client.currentUser(FAKE_DISCORD.accessToken)))
      .toEqual({ ok: true, value: { id: FAKE_DISCORD.userId, displayName: `${"A".repeat(99)}😀` } });
  });
  test('addGuildMember sends "Bot <token>" and the access token, and reports 201 as added and 204 as already a member', async () => {
    const input = { guildId: FAKE_DISCORD.guildId, userId: FAKE_DISCORD.userId, accessToken: FAKE_DISCORD.accessToken };
    expect(await record("addGuildMember", () => client.addGuildMember(input))).toEqual({ ok: true, value: { added: true } });
    expect(await record("addGuildMember", () => client.addGuildMember(input))).toEqual({ ok: true, value: { added: false } });
    expect(fake.requests).toHaveLength(2);
    for (const request of fake.requests) expect(request).toMatchObject({ method: "PUT", path: `/api/v10/guilds/${input.guildId}/members/${input.userId}`,
      headers: { authorization: `Bot ${FAKE_DISCORD.botToken}`, "content-type": "application/json" }, body: { access_token: input.accessToken } });
  });
  test("revokeToken posts the token with token_type_hint access_token", async () => {
    expect(await record("revokeToken", () => client.revokeToken(FAKE_DISCORD.accessToken))).toEqual({ ok: true, value: null });
    expect(fake.requests[0]).toMatchObject({ method: "POST", path: "/api/oauth2/token/revoke", headers: {
      authorization: `Basic ${Buffer.from(`${FAKE_DISCORD.clientId}:${FAKE_DISCORD.clientSecret}`).toString("base64")}`,
      "content-type": "application/x-www-form-urlencoded",
    }, body: { token: FAKE_DISCORD.accessToken, token_type_hint: "access_token" } });
  });
  test("sendMessage posts exactly { content, allowed_mentions: { parse: [] }, flags: 4 }", async () => {
    expect(await record("openDm", () => client.openDm(FAKE_DISCORD.userId))).toEqual({ ok: true, value: { channelId: FAKE_DISCORD.channelId } });
    expect(fake.requests[0]).toMatchObject({ method: "POST", path: "/api/v10/users/@me/channels", headers: { authorization: `Bot ${FAKE_DISCORD.botToken}` },
      body: { recipient_id: FAKE_DISCORD.userId } });
    const content = "FAKE-MESSAGE-CONTENT-MARKER";
    expect(await record("sendMessage", () => client.sendMessage(FAKE_DISCORD.channelId, content))).toEqual({ ok: true, value: null });
    expect(fake.requests[1]).toMatchObject({ method: "POST", path: `/api/v10/channels/${FAKE_DISCORD.channelId}/messages`,
      headers: { authorization: `Bot ${FAKE_DISCORD.botToken}`, "content-type": "application/json" } });
    expect(fake.requests[1]!.body).toEqual({ content, allowed_mentions: { parse: [] }, flags: 4 });
  });
  test("classifies 429 with retry_after seconds and the global flag, clamped to 1 s..1 h", async () => {
    for (const [body, headers, retryAfterMs, global] of [
      [{ retry_after: 2.5, global: true, code: 50007 }, {}, 2_500, true],
      [{ retry_after: 0, global: false }, {}, 1_000, false],
      [{ retry_after: -2 }, {}, 1_000, false],
      [{ retry_after: 7_200 }, {}, 3_600_000, false],
      [{}, { "Retry-After": "1.75", "X-RateLimit-Global": "true" }, 1_750, true],
      [{ retry_after: "invalid" }, { "Retry-After": "3" }, 3_000, false],
      [{}, { "Retry-After": "invalid" }, 1_000, false],
    ] as const) {
      fake.failNext("/api/v10/users/@me/channels", { status: 429, body, headers });
      expect(await record("openDm", () => client.openDm(FAKE_DISCORD.userId)))
        .toEqual({ ok: false, failure: { kind: "rate_limited", retryAfterMs, global } });
    }
  });
  test("classifies 50007, 50278, 10003, 10013, 30001, 40007, 401, another 4xx, 5xx and a timeout", async () => {
    for (const [status, code, kind] of [[403, 50007, "cannot_dm"], [403, 50278, "cannot_dm"], [404, 10003, "unknown_channel"], [404, 10013, "unknown_user"],
      [400, 30001, "too_many_servers"], [403, 40007, "banned"], [401, 50007, "cannot_dm"], [401, null, "unauthorized"],
      [400, 50035, "rejected"], [403, null, "rejected"], [503, null, "unavailable"]] as const) {
      fake.failNext("/api/v10/users/@me/channels", { status, body: { code, message: FAKE_DISCORD.accessToken } });
      expect(await record("openDm", () => client.openDm(FAKE_DISCORD.userId)))
        .toEqual({ ok: false, failure: kind === "rejected" ? { kind, status, code } : { kind } });
    }
    const timeout = configured({ timeoutMs: 10, fetch: async (_url, options) => new Promise<Response>((_resolve, reject) => {
      options!.signal!.addEventListener("abort", () => reject(new Error(FAKE_DISCORD.botToken)), { once: true });
    }) });
    expect(await record("openDm", () => timeout.openDm(FAKE_DISCORD.userId))).toEqual({ ok: false, failure: { kind: "unavailable" } });
    const network = configured({ fetch: async () => { throw new Error(`${FAKE_DISCORD.botToken} ${FAKE_DISCORD.clientSecret} ${FAKE_DISCORD.accessToken}`); } });
    expect(await record("openDm", () => network.openDm(FAKE_DISCORD.userId))).toEqual({ ok: false, failure: { kind: "unavailable" } });
    for (const body of ["not-json", "null", "[]", "{}", '{"id":"invalid"}']) {
      const malformed = configured({ fetch: async () => new Response(body, { status: 200 }) });
      expect(await record("openDm", () => malformed.openDm(FAKE_DISCORD.userId))).toEqual({ ok: false, failure: { kind: "unavailable" } });
    }
  });
  test('every request sends User-Agent "DiscordBot (<appBaseUrl>, 1)"', async () => {
    await record("exchangeCode", () => client.exchangeCode(exchange));
    await record("currentUser", () => client.currentUser(FAKE_DISCORD.accessToken));
    await record("addGuildMember", () => client.addGuildMember({ guildId: FAKE_DISCORD.guildId, userId: FAKE_DISCORD.userId, accessToken: FAKE_DISCORD.accessToken }));
    await record("revokeToken", () => client.revokeToken(FAKE_DISCORD.accessToken));
    const worker = configured({ clientId: undefined, clientSecret: undefined });
    await record("openDm", () => worker.openDm(FAKE_DISCORD.userId));
    await record("sendMessage", () => worker.sendMessage(FAKE_DISCORD.channelId, "FAKE-MESSAGE-CONTENT-MARKER"));
    expect(fake.requests).toHaveLength(6);
    for (const request of fake.requests) expect(request.headers["user-agent"]).toBe(`DiscordBot (${appBaseUrl}, 1)`);
  });
  test("an unparseable body is classified by status and an empty success still succeeds", async () => {
    for (const [status, failure] of [[401, { kind: "unauthorized" }], [403, { kind: "rejected", status: 403, code: null }], [502, { kind: "unavailable" }]] as const) {
      const page = configured({ fetch: async () => new Response("<html>FAKE-CLOUDFLARE-PAGE</html>", { status }) });
      expect(await record("openDm", () => page.openDm(FAKE_DISCORD.userId))).toEqual({ ok: false, failure });
    }
    const empty = configured({ fetch: async () => new Response("", { status: 200 }) });
    expect(await record("revokeToken", () => empty.revokeToken(FAKE_DISCORD.accessToken))).toEqual({ ok: true, value: null });
    expect(await record("sendMessage", () => empty.sendMessage(FAKE_DISCORD.channelId, "FAKE-MESSAGE-CONTENT-MARKER"))).toEqual({ ok: true, value: null });
    expect(await record("openDm", () => empty.openDm(FAKE_DISCORD.userId))).toEqual({ ok: false, failure: { kind: "unavailable" } });
  });
  test("ids that are not Discord ids are refused before any request", async () => {
    const refused = new NotificationError("invalid_request");
    for (const id of ["../../users/@me", `${FAKE_DISCORD.channelId}/../x`, "", "1".repeat(21)]) {
      await expect(record<unknown>("openDm", () => client.openDm(id))).rejects.toEqual(refused);
      await expect(record<unknown>("sendMessage", () => client.sendMessage(id, "FAKE-MESSAGE-CONTENT-MARKER"))).rejects.toEqual(refused);
      await expect(record<unknown>("addGuildMember", () => client.addGuildMember({ guildId: id, userId: FAKE_DISCORD.userId, accessToken: FAKE_DISCORD.accessToken })))
        .rejects.toEqual(refused);
      await expect(record<unknown>("addGuildMember", () => client.addGuildMember({ guildId: FAKE_DISCORD.guildId, userId: id, accessToken: FAKE_DISCORD.accessToken })))
        .rejects.toEqual(refused);
    }
    expect(fake.requests).toHaveLength(0);
  });
  test("no result or thrown error contains the bot token, client secret or access token", async () => {
    for (const options of [{ clientId: undefined }, { clientSecret: undefined }]) {
      const worker = configured(options);
      for (const [method, action] of [
        ["authorizeUrl", () => worker.authorizeUrl({ state: "FAKE-STATE-MARKER", codeChallenge: "FAKE-CHALLENGE-MARKER", redirectUri })],
        ["exchangeCode", () => worker.exchangeCode(exchange)], ["revokeToken", () => worker.revokeToken(FAKE_DISCORD.accessToken)],
      ] as const) await expect(record<unknown>(method, action)).rejects.toEqual(new NotificationError("dependency_unavailable"));
    }
    expect(fake.requests).toHaveLength(0);
    const echo = { message: `${FAKE_DISCORD.botToken} ${FAKE_DISCORD.clientSecret} ${FAKE_DISCORD.accessToken} ${FAKE_DISCORD.refreshToken}`, code: 50035 };
    for (const [path, method, action] of [
      ["/api/oauth2/token", "exchangeCode", () => client.exchangeCode(exchange)],
      ["/api/oauth2/token/revoke", "revokeToken", () => client.revokeToken(FAKE_DISCORD.accessToken)],
      ["/api/v10/users/@me", "currentUser", () => client.currentUser(FAKE_DISCORD.accessToken)],
      [`/api/v10/guilds/${FAKE_DISCORD.guildId}/members/${FAKE_DISCORD.userId}`, "addGuildMember",
        () => client.addGuildMember({ guildId: FAKE_DISCORD.guildId, userId: FAKE_DISCORD.userId, accessToken: FAKE_DISCORD.accessToken })],
      ["/api/v10/users/@me/channels", "openDm", () => client.openDm(FAKE_DISCORD.userId)],
      [`/api/v10/channels/${FAKE_DISCORD.channelId}/messages`, "sendMessage", () => client.sendMessage(FAKE_DISCORD.channelId, "FAKE-MESSAGE-CONTENT-MARKER")],
    ] as const) {
      fake.failNext(path, { status: 400, body: echo });
      expect(await record<unknown>(method, action)).toEqual({ ok: false, failure: { kind: "rejected", status: 400, code: 50035 } });
    }
    expect(observed).toHaveLength(12);
    for (const entry of observed) expectNoSecrets(entry);
  });
});
