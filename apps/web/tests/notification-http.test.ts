import { describe, expect, test, vi } from "vitest";
import { Readable } from "node:stream";
import { NodeNextRequest } from "next/dist/server/base-http/node.js";
import { NextRequestAdapter } from "next/dist/server/web/spec-extension/adapters/next-request.js";
import { NotificationError, type OptionalEmailCategory, type DiscordLinkView, type DiscordLinkResult } from "@pawket/notifications";
import { createNotificationHttpHandlers } from "../src/platform/notification-http.js";

const origin = "https://pawket.example.invalid";
const actor = { userId: "synthetic-user", sessionId: "synthetic-session" };
const orderId = "11111111-1111-4111-8111-111111111111";
const itemId = "22222222-2222-4222-8222-222222222222";
const listed = { items: [{ id: itemId, kind: "order_completed" as const, variant: null, title: "T", body: "B", actionLabel: "A", actionRequired: false,
  linkPath: `/commissions/${orderId}`, count: 1, createdAt: "2026-10-05T03:00:00.000Z", read: false }], nextCursor: "abc" };

function fixture(options: { anonymous?: boolean; mode?: "enabled" | "disabled"; discordMode?: "enabled" | "disabled"; appBaseUrl?: string } = {}) {
  const mode = options.mode ?? "enabled";
  const disabled = () => Promise.reject(new NotificationError("not_available"));
  const inbox = {
    mode,
    list: vi.fn(mode === "enabled" ? () => Promise.resolve(listed) : disabled),
    summary: vi.fn(mode === "enabled" ? () => Promise.resolve({ unread: 3 }) : disabled),
    markRead: vi.fn(mode === "enabled" ? () => Promise.resolve(1) : disabled),
    readPreferences: vi.fn(async () => ({ email: { orders: true, messages: true, deliveries: true, disputes_refunds: true, moderation: true } as Record<OptionalEmailCategory, boolean>, owner: false })),
    setPreference: vi.fn(async () => undefined),
  };
  const authenticate = vi.fn().mockResolvedValue(options.anonymous ? null : actor);
  const discord = { mode: options.discordMode ?? "disabled", start: vi.fn(async () => ({ authorizationUrl: "https://discord.example.invalid/oauth2/authorize", browserBinding: "A".repeat(43) })),
    complete: vi.fn(async (): Promise<DiscordLinkResult> => "linked"), read: vi.fn(async (): Promise<DiscordLinkView> => ({ state: "unlinked" })),
    unlink: vi.fn(async () => undefined), setCategory: vi.fn(async () => undefined), sendTest: vi.fn(async (): Promise<DiscordLinkView> => ({ state: "unlinked" })) };
  return { inbox, discord, authenticate, http: createNotificationHttpHandlers({ appBaseUrl: options.appBaseUrl ?? origin, authenticate, inbox, discord }) };
}
const get = (path: string, headers: Record<string, string> = {}) => new Request(`${origin}${path}`, { method: "GET", headers });
function post(body: unknown, options: { path?: string; headers?: Record<string, string> } = {}) {
  return new Request(`${origin}${options.path ?? "/api/v1/notifications/read"}`, { method: "POST",
    headers: { origin, "content-type": "application/json", ...options.headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
}
const privateHeaders = (response: Response) => {
  for (const header of ["cache-control", "referrer-policy", "x-content-type-options"]) expect(response.headers.has(header)).toBe(true);
  expect(response.headers.get("cache-control")).toContain("no-store");
};

describe("notification HTTP", () => {
  test("Discord routes return 404 when Discord is disabled", async () => {
    const f = fixture({ anonymous: true });
    for (const response of [await f.http.discordStart(post({}, { path: "/api/v1/notifications/discord/link" })),
      await f.http.discordUnlink(new Request(`${origin}/api/v1/notifications/discord/link`, { method: "DELETE", headers: { origin } })),
      await f.http.discordCallback(get("/api/v1/notifications/discord/callback")), await f.http.discordTest(post({}, { path: "/api/v1/notifications/discord/test" }))]) {
      expect(response.status).toBe(404); expect(await response.json()).toEqual({ code: "not_available" }); privateHeaders(response);
    }
    expect(f.authenticate).not.toHaveBeenCalled(); expect(f.discord.start).not.toHaveBeenCalled(); expect(f.discord.complete).not.toHaveBeenCalled();
  });
  test("start refuses a cross-site origin and a non-empty body", async () => {
    const f = fixture({ discordMode: "enabled" }); const path = "/api/v1/notifications/discord/link";
    expect((await f.http.discordStart(post({}, { path, headers: { origin: "https://foreign.invalid" } }))).status).toBe(403);
    expect((await f.http.discordStart(post({}, { path, headers: { "sec-fetch-site": "cross-site" } }))).status).toBe(403);
    expect((await f.http.discordStart(post({ userId: "other" }, { path }))).status).toBe(400);
    expect((await f.http.discordStart(post({}, { path: `${path}?x=1` }))).status).toBe(400);
    expect(f.discord.start).not.toHaveBeenCalled();
  });
  test("start sets an HttpOnly SameSite=Lax binding cookie", async () => {
    for (const base of [origin, "http://localhost:3000"]) {
      const f = fixture({ discordMode: "enabled", appBaseUrl: base });
      const response = await f.http.discordStart(new Request(`${base}/api/v1/notifications/discord/link`, {
        method: "POST", headers: { origin: base, "content-type": "application/json" }, body: "{}" }));
      expect(response.status).toBe(200); expect(await response.json()).toEqual({ authorizationUrl: "https://discord.example.invalid/oauth2/authorize" });
      expect(response.headers.get("set-cookie")).toBe(`${base.startsWith("https:") ? "__Host-" : ""}pawket.discord=${"A".repeat(43)}; Max-Age=600; Path=/; HttpOnly; SameSite=Lax${base.startsWith("https:") ? "; Secure" : ""}`);
      expect(f.discord.start).toHaveBeenCalledWith(actor); privateHeaders(response);
      const unlinked = await f.http.discordUnlink(new Request(`${base}/api/v1/notifications/discord/link`, { method: "DELETE", headers: { origin: base } }));
      expect(unlinked.status).toBe(204); expect(f.discord.unlink).toHaveBeenCalledWith(actor.userId);
    }
  });
  test("unlink accepts an empty Next.js DELETE stream and refuses a non-empty body", async () => {
    const f = fixture({ discordMode: "enabled" });
    for (const payload of ["", "{}", " ", "FAKE-BODY-MARKER"]) {
      const incoming = Object.assign(Readable.from(payload ? [Buffer.from(payload)] : []), { method: "DELETE", url: `${origin}/api/v1/notifications/discord/link`, headers: { origin } });
      const request = NextRequestAdapter.fromNodeNextRequest(new NodeNextRequest(incoming as unknown as ConstructorParameters<typeof NodeNextRequest>[0]), new AbortController().signal);
      expect(request.body).not.toBeNull();
      const response = await f.http.discordUnlink(request); expect(response.status).toBe(payload ? 400 : 204); privateHeaders(response);
    }
    expect(f.discord.unlink).toHaveBeenCalledExactlyOnceWith(actor.userId);
  });
  test("callback accepts a cross-site navigation and answers 303 to /settings/notifications?discord=<result> with no-store and a cleared cookie", async () => {
    const f = fixture({ discordMode: "enabled" }); const state = "S".repeat(43); const browserBinding = "A".repeat(43);
    const response = await f.http.discordCallback(get(`/api/v1/notifications/discord/callback?state=${state}&code=FAKE-CODE-1`, {
      origin: "https://discord.com", "sec-fetch-site": "cross-site", cookie: `__Host-pawket.discord=${browserBinding}` }));
    expect(response.status).toBe(303); expect(response.headers.get("location")).toBe(`${origin}/settings/notifications?discord=linked`);
    expect(response.headers.get("referrer-policy")).toBe("no-referrer"); expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("set-cookie")).toBe("__Host-pawket.discord=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax; Secure");
    expect(f.discord.complete).toHaveBeenCalledWith({ actor, state, code: "FAKE-CODE-1", error: null, browserBinding });
    expect(await response.text()).toBe(""); expect(response.headers.get("location")).not.toContain(state);
    f.discord.complete.mockResolvedValueOnce("cancelled");
    const cancelled = await f.http.discordCallback(get(`/api/v1/notifications/discord/callback?state=${state}&error=access_denied&error_description=FAKE-DESCRIPTION-MARKER`, {
      "sec-fetch-site": "cross-site", cookie: `__Host-pawket.discord=${browserBinding}` }));
    expect(cancelled.headers.get("location")).toBe(`${origin}/settings/notifications?discord=cancelled`);
    expect(f.discord.complete).toHaveBeenLastCalledWith({ actor, state, code: null, error: "access_denied", browserBinding });
    const calls = f.discord.complete.mock.calls.length;
    const repeated = await f.http.discordCallback(get(`/api/v1/notifications/discord/callback?state=${state}&state=${state}&code=FAKE-CODE-1`));
    expect(repeated.headers.get("location")).toBe(`${origin}/settings/notifications?discord=failed`);
    expect(f.discord.complete).toHaveBeenCalledTimes(calls);
    f.discord.complete.mockRejectedValueOnce(new Error("FAKE-CODE-SECRET-MARKER"));
    const failed = await f.http.discordCallback(get("/api/v1/notifications/discord/callback?code=FAKE-CODE-1"));
    expect(failed.status).toBe(303); expect(failed.headers.get("location")).toBe(`${origin}/settings/notifications?discord=failed`);
    expect(failed.headers.get("set-cookie")).toContain("Max-Age=0");
  });
  test("preferences GET includes discord only when enabled", async () => {
    for (const discordMode of ["enabled", "disabled"] as const) {
      const f = fixture({ discordMode }); const response = await f.http.preferences(get("/api/v1/notifications/preferences"));
      expect(response.status).toBe(200); const body = await response.json();
      if (discordMode === "enabled") { expect(body.discord).toEqual({ state: "unlinked" }); expect(f.discord.read).toHaveBeenCalledWith(actor.userId); }
      else { expect(body).not.toHaveProperty("discord"); expect(f.discord.read).not.toHaveBeenCalled(); }
    }
  });
  test("PUT accepts a Discord category when enabled and refuses moderation", async () => {
    const f = fixture({ discordMode: "enabled" });
    const put = (category: string) => new Request(`${origin}/api/v1/notifications/preferences`, { method: "PUT", headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ channel: "discord", category, enabled: true }) });
    expect((await f.http.setPreference(put("orders"))).status).toBe(204);
    expect(f.discord.setCategory).toHaveBeenCalledWith(actor.userId, { category: "orders", enabled: true, at: expect.any(Date) });
    expect((await f.http.setPreference(put("moderation"))).status).toBe(400); expect(f.discord.setCategory).toHaveBeenCalledTimes(1);
    expect(f.inbox.setPreference).not.toHaveBeenCalled();
  });
  test("test returns 429 rate_limited", async () => {
    const f = fixture({ discordMode: "enabled" }); const path = "/api/v1/notifications/discord/test";
    f.discord.sendTest.mockRejectedValueOnce(new NotificationError("rate_limited"));
    const limited = await f.http.discordTest(post({}, { path })); expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ code: "rate_limited" }); privateHeaders(limited);
    const response = await f.http.discordTest(post({}, { path })); expect(response.status).toBe(200); expect(await response.json()).toEqual({ discord: { state: "unlinked" } });
  });
  test("401 without a session", async () => {
    const f = fixture({ anonymous: true });
    for (const response of [await f.http.list(get("/api/v1/notifications")), await f.http.summary(get("/api/v1/notifications/summary")),
      await f.http.read(post({ all: true }))]) {
      expect(response.status).toBe(401); expect(await response.json()).toEqual({ code: "unauthenticated" }); privateHeaders(response);
    }
    expect(f.inbox.list).not.toHaveBeenCalled(); expect(f.inbox.summary).not.toHaveBeenCalled(); expect(f.inbox.markRead).not.toHaveBeenCalled();
  });

  test("404 when disabled", async () => {
    for (const anonymous of [false, true]) {
      const f = fixture({ mode: "disabled", anonymous });
      for (const response of [await f.http.list(get("/api/v1/notifications")), await f.http.summary(get("/api/v1/notifications/summary")),
        await f.http.read(post({ all: true }))]) {
        expect(response.status).toBe(404); expect(await response.json()).toEqual({ code: "not_available" }); privateHeaders(response);
      }
    }
    // A service that reports itself unavailable mid-flight is also a 404.
    const f = fixture(); f.inbox.summary.mockRejectedValue(new NotificationError("not_available"));
    const response = await f.http.summary(get("/api/v1/notifications/summary"));
    expect(response.status).toBe(404); expect(await response.json()).toEqual({ code: "not_available" });
  });

  test("list and summary return the viewer's own inbox", async () => {
    const f = fixture();
    const list = await f.http.list(get("/api/v1/notifications"));
    expect(list.status).toBe(200); expect(await list.json()).toEqual(listed); privateHeaders(list);
    expect(f.inbox.list).toHaveBeenCalledWith(actor.userId, null);
    await f.http.list(get("/api/v1/notifications?cursor=abc_-1"));
    expect(f.inbox.list).toHaveBeenLastCalledWith(actor.userId, "abc_-1");
    const summary = await f.http.summary(get("/api/v1/notifications/summary"));
    expect(summary.status).toBe(200); expect(await summary.json()).toEqual({ unread: 3 }); privateHeaders(summary);
    expect(f.inbox.summary).toHaveBeenCalledWith(actor.userId);
    // Unknown, repeated or malformed query parameters, a bad cursor and a cross-site read are refused.
    for (const path of ["/api/v1/notifications?userId=x", "/api/v1/notifications?cursor=a&cursor=b", "/api/v1/notifications?cursor=a%20b", "/api/v1/notifications?cursor="]) {
      expect((await f.http.list(get(path))).status).toBe(400);
    }
    expect((await f.http.summary(get("/api/v1/notifications/summary?x=1"))).status).toBe(400);
    f.inbox.list.mockRejectedValueOnce(new NotificationError("invalid_request"));
    expect((await f.http.list(get("/api/v1/notifications?cursor=forged"))).status).toBe(400);
    expect((await f.http.summary(get("/api/v1/notifications/summary", { "sec-fetch-site": "cross-site" }))).status).toBe(403);
    expect((await f.http.summary(get("/api/v1/notifications/summary", { origin: "https://foreign.invalid" }))).status).toBe(403);
    expect((await f.http.summary(new Request(`${origin}/api/v1/notifications/summary`, { method: "POST", headers: { origin } }))).status).toBe(405);
    f.inbox.summary.mockRejectedValueOnce(new Error("database down"));
    expect((await f.http.summary(get("/api/v1/notifications/summary"))).status).toBe(503);
  });

  test("read refuses a cross-site origin, a query string and a body with two targets", async () => {
    const f = fixture();
    expect((await f.http.read(post({ all: true }, { headers: { origin: "https://foreign.invalid" } }))).status).toBe(403);
    const missingOrigin = post({ all: true }); missingOrigin.headers.delete("origin");
    expect((await f.http.read(missingOrigin)).status).toBe(403);
    expect((await f.http.read(post({ all: true }, { headers: { "sec-fetch-site": "cross-site" } }))).status).toBe(403);
    expect((await f.http.read(post({ all: true }, { path: "/api/v1/notifications/read?all=1" }))).status).toBe(400);
    for (const body of [{ all: true, orderId }, { ids: [itemId], all: true }, { ids: [itemId], orderId }, {}, { all: false }, { ids: [] },
      { ids: Array.from({ length: 31 }, () => itemId) }, { ids: ["not-a-uuid"] }, { orderId: "x" }, { orderId, userId: actor.userId }, [], null, "not json"]) {
      const response = await f.http.read(post(body)); expect(response.status, JSON.stringify(body)).toBe(400);
    }
    expect((await f.http.read(post({ all: true }, { headers: { "content-type": "text/plain" } }))).status).toBe(415);
    expect((await f.http.read(new Request(`${origin}/api/v1/notifications/read`, { method: "GET", headers: { origin } }))).status).toBe(405);
    expect(f.inbox.markRead).not.toHaveBeenCalled();
  });

  test("read returns 204", async () => {
    const f = fixture();
    for (const target of [{ all: true }, { orderId }, { ids: Array.from({ length: 30 }, () => itemId) }] as const) {
      const response = await f.http.read(post(target));
      expect(response.status).toBe(204); expect(await response.text()).toBe(""); privateHeaders(response);
      expect(f.inbox.markRead).toHaveBeenLastCalledWith(actor.userId, target);
    }
    // Marking items that are already read, or someone else's, is still a quiet 204.
    f.inbox.markRead.mockResolvedValueOnce(0);
    expect((await f.http.read(post({ ids: [itemId] }))).status).toBe(204);
  });

  test("PUT refuses unknown categories and extra keys", async () => {
    const f = fixture();
    const put = (body: unknown, suffix = "", headers: Record<string, string> = {}) => new Request(`${origin}/api/v1/notifications/preferences${suffix}`,
      { method: "PUT", headers: { origin, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    for (const body of [{ channel: "email", category: "tips", enabled: false }, { channel: "email", category: "unknown", enabled: false },
      { channel: "discord", category: "orders", enabled: true }, { channel: "email", category: "orders", enabled: true, userId: "other" },
      { channel: "email", category: "orders", enabled: "true" }]) expect((await f.http.setPreference(put(body))).status).toBe(400);
    const valid = { channel: "email", category: "orders", enabled: false };
    expect((await f.http.setPreference(put(valid, "?x=1"))).status).toBe(400);
    expect((await f.http.setPreference(put(valid, "", { origin: "https://foreign.invalid" }))).status).toBe(403);
    expect((await f.http.setPreference(put(valid, "", { "sec-fetch-site": "cross-site" }))).status).toBe(403);
    expect(f.inbox.setPreference).not.toHaveBeenCalled();
    const response = await f.http.setPreference(put(valid)); expect(response.status).toBe(204); privateHeaders(response);
    expect(f.inbox.setPreference).toHaveBeenCalledWith(actor.userId, { ...valid, at: expect.any(Date) });
    const read = await f.http.preferences(get("/api/v1/notifications/preferences")); expect(read.status).toBe(200);
    expect(await read.json()).toEqual(await f.inbox.readPreferences());
    f.inbox.setPreference.mockRejectedValueOnce(new NotificationError("invalid_request"));
    expect((await f.http.setPreference(put({ ...valid, category: "owner_queue" }))).status).toBe(400);
  });

  test("preferences are 404 when disabled and 401 when anonymous", async () => {
    for (const options of [{ mode: "disabled" as const }, { anonymous: true }]) {
      const f = fixture(options);
      const request = new Request(`${origin}/api/v1/notifications/preferences`, { method: "PUT", headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({ channel: "email", category: "orders", enabled: false }) });
      const status = options.mode === "disabled" ? 404 : 401;
      expect((await f.http.preferences(get("/api/v1/notifications/preferences"))).status).toBe(status);
      expect((await f.http.setPreference(request)).status).toBe(status); expect(f.inbox.setPreference).not.toHaveBeenCalled();
    }
  });
});
