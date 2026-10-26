import { NotificationError } from "../policy.js";
import { NOTIFICATION_DISCORD_POLICY } from "./policy.js";

export type DiscordFailure =
  | { kind: "rate_limited"; retryAfterMs: number; global: boolean }
  | { kind: "unauthorized" } | { kind: "cannot_dm" } | { kind: "unknown_channel" } | { kind: "unknown_user" }
  | { kind: "too_many_servers" } | { kind: "banned" }
  | { kind: "rejected"; status: number; code: number | null } | { kind: "unavailable" };
export type DiscordResult<T> = { ok: true; value: T } | { ok: false; failure: DiscordFailure };
export type DiscordClient = {
  authorizeUrl(input: { state: string; codeChallenge: string; redirectUri: string }): string;
  exchangeCode(input: { code: string; codeVerifier: string; redirectUri: string }): Promise<DiscordResult<{ accessToken: string }>>;
  currentUser(accessToken: string): Promise<DiscordResult<{ id: string; displayName: string }>>;
  addGuildMember(input: { guildId: string; userId: string; accessToken: string }): Promise<DiscordResult<{ added: boolean }>>;
  revokeToken(accessToken: string): Promise<DiscordResult<null>>;
  openDm(discordUserId: string): Promise<DiscordResult<{ channelId: string }>>;
  sendMessage(channelId: string, content: string): Promise<DiscordResult<null>>;
};

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const snowflake = (value: unknown): value is string => typeof value === "string" && /^[0-9]{17,20}$/u.test(value);
/** Ids go into request paths that carry the bot token, so anything but a Discord id is refused before a request is made. */
function pathId(value: string): string {
  if (!snowflake(value)) throw new NotificationError("invalid_request");
  return value;
}
const unavailable = (): DiscordResult<never> => ({ ok: false, failure: { kind: "unavailable" } });
const displayName = (value: unknown): string => typeof value === "string" ? [...value.replace(/\p{Cc}/gu, "").trim()].slice(0, 100).join("") : "";

function failure(status: number, body: unknown, headers: Headers): DiscordFailure | null {
  const data = object(body) ? body : {};
  if (status === 429) {
    const header = headers.get("retry-after");
    const seconds = typeof data.retry_after === "number" && Number.isFinite(data.retry_after) ? data.retry_after
      : header !== null && header.trim() !== "" ? Number(header) : NaN;
    const retryAfterMs = Math.min(NOTIFICATION_DISCORD_POLICY.retryAfterMaxMs, Math.max(NOTIFICATION_DISCORD_POLICY.retryAfterMinMs,
      Number.isFinite(seconds) ? Math.ceil(seconds * 1_000) : NOTIFICATION_DISCORD_POLICY.retryAfterMinMs));
    return { kind: "rate_limited", retryAfterMs, global: typeof data.global === "boolean" ? data.global : headers.get("x-ratelimit-global") === "true" };
  }
  const code = typeof data.code === "number" && Number.isSafeInteger(data.code) ? data.code : null;
  switch (code) {
    // 50278 ("no mutual guilds") is what Discord sends when DMs from Pawket server members are off, or the user left the server.
    case 50007: case 50278: return { kind: "cannot_dm" };
    case 10003: return { kind: "unknown_channel" };
    case 10013: return { kind: "unknown_user" };
    case 30001: return { kind: "too_many_servers" };
    case 40007: return { kind: "banned" };
  }
  if (status === 401) return { kind: "unauthorized" };
  if (status >= 400 && status < 500) return { kind: "rejected", status, code };
  return status >= 200 && status < 300 ? null : { kind: "unavailable" };
}

/** Only closed failure fields cross this boundary; provider bodies and fetch errors may echo credentials. */
export function createDiscordClient(input: {
  origin: string; appBaseUrl: string; botToken: string; clientId?: string; clientSecret?: string; fetch?: typeof fetch; timeoutMs?: number;
}): DiscordClient {
  const fetcher = input.fetch ?? fetch;
  const bot = `Bot ${input.botToken}`;
  function oauth() {
    if (!input.clientId || !input.clientSecret) throw new NotificationError("dependency_unavailable");
    return `Basic ${Buffer.from(`${input.clientId}:${input.clientSecret}`).toString("base64")}`;
  }
  async function request<T>(path: string, options: RequestInit, read: (body: Record<string, unknown> | null, status: number) => T | undefined): Promise<DiscordResult<T>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? NOTIFICATION_DISCORD_POLICY.requestTimeoutMs);
    try {
      const headers = new Headers(options.headers); headers.set("User-Agent", `DiscordBot (${input.appBaseUrl}, 1)`);
      const response = await fetcher(new URL(path, input.origin), { ...options, headers, signal: controller.signal, redirect: "error" });
      // An unparseable body (a Cloudflare page, an empty 200) is classified by status alone; each reader decides what a success needs.
      let body: unknown = null;
      try { if (response.status !== 204) body = await response.json(); } catch { body = null; }
      const failed = failure(response.status, body, response.headers);
      if (failed) return { ok: false, failure: failed };
      const value = read(object(body) ? body : null, response.status);
      return value === undefined ? unavailable() : { ok: true, value };
    } catch { return unavailable(); }
    finally { clearTimeout(timer); }
  }
  const form = (body: Record<string, string>): RequestInit => ({ method: "POST",
    headers: { Authorization: oauth(), "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body).toString() });
  const json = (method: "POST" | "PUT", body: object): RequestInit => ({ method,
    headers: { Authorization: bot, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return {
    authorizeUrl(options) {
      oauth();
      const url = new URL("/oauth2/authorize", input.origin);
      url.search = new URLSearchParams({ response_type: "code", client_id: input.clientId!, scope: "identify guilds.join", state: options.state,
        code_challenge: options.codeChallenge, code_challenge_method: "S256", redirect_uri: options.redirectUri }).toString();
      return url.toString();
    },
    async exchangeCode(options) {
      return request("/api/oauth2/token", form({ grant_type: "authorization_code", code: options.code, redirect_uri: options.redirectUri, code_verifier: options.codeVerifier }),
        (body) => typeof body?.access_token === "string" && body.access_token.length > 0 ? { accessToken: body.access_token } : undefined);
    },
    currentUser(accessToken) {
      return request("/api/v10/users/@me", { method: "GET", headers: { Authorization: `Bearer ${accessToken}` } }, (body) => {
        const name = displayName(body?.global_name) || displayName(body?.username);
        return snowflake(body?.id) && name ? { id: body.id, displayName: name } : undefined;
      });
    },
    async addGuildMember(options) {
      return request(`/api/v10/guilds/${pathId(options.guildId)}/members/${pathId(options.userId)}`, json("PUT", { access_token: options.accessToken }),
        (_body, status) => status === 201 || status === 204 ? { added: status === 201 } : undefined);
    },
    async revokeToken(accessToken) {
      return request("/api/oauth2/token/revoke", form({ token: accessToken, token_type_hint: "access_token" }), () => null);
    },
    async openDm(discordUserId) {
      return request("/api/v10/users/@me/channels", json("POST", { recipient_id: pathId(discordUserId) }),
        (body) => snowflake(body?.id) ? { channelId: body.id } : undefined);
    },
    async sendMessage(channelId, content) {
      return request(`/api/v10/channels/${pathId(channelId)}/messages`, json("POST", { content, allowed_mentions: { parse: [] }, flags: 4 }), () => null);
    },
  };
}
