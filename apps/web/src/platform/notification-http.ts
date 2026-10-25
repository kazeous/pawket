import { z } from "zod";
import { readOpaqueCookie } from "@pawket/identity";
import { DISCORD_CATEGORIES, NOTIFICATION_POLICY, OPTIONAL_EMAIL_CATEGORIES, NotificationError, type DiscordLinkService, type NotificationInbox } from "@pawket/notifications";
import { COMMISSION_PRIVATE_HEADERS, CommissionHttpFailure, commissionJson, readCommissionBody } from "./commission-http.js";

type Input = Readonly<{
  appBaseUrl: string;
  authenticate(headers: Headers): Promise<{ userId: string; sessionId: string } | null>;
  inbox: NotificationInbox;
  discord: DiscordLinkService;
}>;

const uuid = z.uuid();
// Exactly one target per request; a body naming two targets matches none of the strict shapes.
const readBody = z.union([
  z.strictObject({ ids: z.array(uuid).min(1).max(NOTIFICATION_POLICY.readBatchMax) }),
  z.strictObject({ all: z.literal(true) }),
  z.strictObject({ orderId: uuid }),
]);
const CURSOR = /^[A-Za-z0-9_-]{1,200}$/u;
const preferenceBody = z.strictObject({ channel: z.literal("email"), category: z.enum(OPTIONAL_EMAIL_CATEGORIES), enabled: z.boolean() });
const discordPreferenceBody = z.strictObject({ channel: z.literal("discord"), category: z.enum(DISCORD_CATEGORIES), enabled: z.boolean() });
const emptyBody = z.strictObject({});
const fail = (status: number, code: string): never => { throw new CommissionHttpFailure(status, code); };

function failure(error: unknown): Response {
  if (error instanceof CommissionHttpFailure) return commissionJson(error.status, { code: error.code });
  if (error instanceof NotificationError) {
    if (error.code === "not_available") return commissionJson(404, { code: "not_available" });
    if (error.code === "invalid_request") return commissionJson(400, { code: "invalid_request" });
    if (error.code === "rate_limited") return commissionJson(429, { code: "rate_limited" });
  }
  return commissionJson(503, { code: "dependency_unavailable" });
}

/** The viewer's own inbox: list, unread summary and mark-read. Disabled mode answers 404 on every route before anything else. */
export function createNotificationHttpHandlers(input: Input) {
  const origin = new URL(input.appBaseUrl).origin;
  const secure = new URL(input.appBaseUrl).protocol === "https:";
  const cookieName = `${secure ? "__Host-" : ""}pawket.discord`;
  const cookie = (value: string, maxAge: number) => `${cookieName}=${value}; Max-Age=${maxAge}; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
  async function run(request: Request, method: "GET" | "POST" | "PUT" | "DELETE",
    action: (actor: { userId: string; sessionId: string }) => Promise<Response>, discordOnly = false): Promise<Response> {
    try {
      if (input.inbox.mode !== "enabled") fail(404, "not_available");
      if (discordOnly && input.discord.mode !== "enabled") fail(404, "not_available");
      if (request.method !== method) fail(405, "method_not_allowed");
      const requestOrigin = request.headers.get("origin");
      if (request.headers.get("sec-fetch-site") === "cross-site" || ((method !== "GET" || requestOrigin !== null) && requestOrigin !== origin)) fail(403, "untrusted_origin");
      const actor = await input.authenticate(request.headers);
      if (!actor) fail(401, "unauthenticated");
      return await action(actor!);
    } catch (error) { return failure(error); }
  }
  function noQuery(request: Request) { if (new URL(request.url).search) fail(400, "invalid_request"); }
  function cursorQuery(request: Request): string | null {
    const params = new URL(request.url).searchParams;
    for (const name of params.keys()) if (name !== "cursor" || params.getAll(name).length !== 1) fail(400, "invalid_request");
    const cursor = params.get("cursor");
    if (cursor !== null && !CURSOR.test(cursor)) fail(400, "invalid_request");
    return cursor;
  }
  return {
    list: (request: Request) => run(request, "GET", async ({ userId }) => {
      const cursor = cursorQuery(request);
      return commissionJson(200, await input.inbox.list(userId, cursor));
    }),
    summary: (request: Request) => run(request, "GET", async ({ userId }) => {
      noQuery(request);
      return commissionJson(200, await input.inbox.summary(userId));
    }),
    read: (request: Request) => run(request, "POST", async ({ userId }) => {
      noQuery(request);
      const target = await readCommissionBody(request, readBody);
      await input.inbox.markRead(userId, target);
      return new Response(null, { status: 204, headers: COMMISSION_PRIVATE_HEADERS });
    }),
    preferences: (request: Request) => run(request, "GET", async ({ userId }) => {
      noQuery(request); const preferences = await input.inbox.readPreferences(userId);
      return commissionJson(200, input.discord.mode === "enabled" ? { ...preferences, discord: await input.discord.read(userId) } : preferences);
    }),
    setPreference: (request: Request) => run(request, "PUT", async ({ userId }) => {
      noQuery(request); const preference = await readCommissionBody(request, input.discord.mode === "enabled" ? z.union([preferenceBody, discordPreferenceBody]) : preferenceBody);
      if (preference.channel === "discord") await input.discord.setCategory(userId, { category: preference.category, enabled: preference.enabled, at: new Date() });
      else await input.inbox.setPreference(userId, { ...preference, at: new Date() });
      return new Response(null, { status: 204, headers: COMMISSION_PRIVATE_HEADERS });
    }),
    discordStart: (request: Request) => run(request, "POST", async (actor) => {
      noQuery(request); await readCommissionBody(request, emptyBody);
      const started = await input.discord.start(actor);
      const response = commissionJson(200, { authorizationUrl: started.authorizationUrl });
      response.headers.set("set-cookie", cookie(started.browserBinding, 600)); return response;
    }, true),
    discordUnlink: (request: Request) => run(request, "DELETE", async ({ userId }) => {
      noQuery(request);
      // Next.js supplies a stream even for an empty DELETE. Only actual bytes make this request invalid.
      if (request.body) {
        const reader = request.body.getReader();
        try {
          for (;;) { const chunk = await reader.read(); if (chunk.done) break;
            if (chunk.value.byteLength > 0) { void reader.cancel().catch(() => undefined); fail(400, "invalid_request"); } }
        } finally { reader.releaseLock(); }
      }
      await input.discord.unlink(userId); return new Response(null, { status: 204, headers: COMMISSION_PRIVATE_HEADERS });
    }, true),
    discordTest: (request: Request) => run(request, "POST", async ({ userId }) => {
      noQuery(request); await readCommissionBody(request, emptyBody);
      return commissionJson(200, { discord: await input.discord.sendTest(userId) });
    }, true),
    async discordCallback(request: Request): Promise<Response> {
      if (input.inbox.mode !== "enabled" || input.discord.mode !== "enabled") return commissionJson(404, { code: "not_available" });
      const redirect = (result: string) => new Response(null, { status: 303, headers: { ...COMMISSION_PRIVATE_HEADERS,
        location: new URL(`/settings/notifications?discord=${result}`, input.appBaseUrl).href, "set-cookie": cookie("", 0) } });
      try {
        if (request.method !== "GET") return redirect("failed");
        const query = new URL(request.url).searchParams;
        for (const name of ["code", "state", "error"]) if (query.getAll(name).length > 1) return redirect("failed");
        const actor = await input.authenticate(request.headers);
        return redirect(await input.discord.complete({ actor, state: query.get("state"), code: query.get("code"), error: query.get("error"),
          browserBinding: readOpaqueCookie(request.headers, cookieName) ?? null }));
      } catch { return redirect("failed"); }
    },
  };
}
