import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { notificationDiscordLinkAttempts, notificationDiscordLinks, type PawketDatabase } from "@pawket/database";
import { decryptSensitiveField, encryptSensitiveField, hashOpaqueToken, type EncryptionKeyring } from "@pawket/security";
import { NotificationError } from "../policy.js";
import { DISCORD_CATEGORIES, NOTIFICATION_DISCORD_POLICY, isDiscordCategory, type DiscordCategory, type DiscordUnreachableReason, type NotificationsDiscordMode } from "./policy.js";
import type { DiscordClient, DiscordResult } from "./client.js";
import { renderDiscordTestMessage } from "./copy.js";

type Actor = { userId: string; sessionId: string };
export type DiscordLinkResult = "linked" | "unreachable" | "cancelled" | "expired" | "in_use" | "failed";
export type DiscordLinkOutcome = DiscordLinkResult | "revoke_failed" | "test_sent" | "test_failed";
export type DiscordLinkView = { state: "unlinked" } | {
  state: "active" | "unreachable"; displayName: string; reason: DiscordUnreachableReason | null;
  categories: Record<DiscordCategory, boolean>; testAvailableAt: string | null;
};
export type DiscordLinkService = {
  readonly mode: NotificationsDiscordMode;
  start(actor: Actor): Promise<{ authorizationUrl: string; browserBinding: string }>;
  complete(input: { actor: Actor | null; state: string | null; code: string | null; error: string | null; browserBinding: string | null }): Promise<DiscordLinkResult>;
  read(userId: string): Promise<DiscordLinkView>;
  unlink(userId: string): Promise<void>;
  setCategory(userId: string, input: { category: DiscordCategory; enabled: boolean; at: Date }): Promise<void>;
  sendTest(userId: string): Promise<DiscordLinkView>;
};

const opaque = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/u.test(value);
const identifier = (value: unknown): value is string => typeof value === "string" && value.length >= 1 && value.length <= 200;
const verifierBinding = (recordId: string) => ({ recordType: "notification_discord_link_attempt", recordId, fieldName: "verifier" } as const);
function invalid(): never { throw new NotificationError("invalid_request"); }
function discordAccountConflict(error: unknown): boolean {
  for (let depth = 0; depth < 4 && error !== null && typeof error === "object"; depth++) {
    if ("code" in error && error.code === "23505" && "constraint_name" in error && error.constraint_name === "notification_discord_links_discord_user_uidx") return true;
    error = "cause" in error ? error.cause : null;
  }
  return false;
}

export function createDiscordLinkService(input: {
  db: PawketDatabase; mode: NotificationsDiscordMode; keyring: EncryptionKeyring; client: DiscordClient | null; guildId: string | null; redirectUri: string;
  now?: () => Date; random?: (bytes: number) => string; onOutcome?: (outcome: DiscordLinkOutcome) => void;
}): DiscordLinkService {
  const clock = input.now ?? (() => new Date()); const random = input.random ?? ((bytes) => randomBytes(bytes).toString("base64url"));
  const available = () => { if (input.mode !== "enabled") throw new NotificationError("not_available"); };
  const client = () => { if (!input.client || !input.guildId) throw new NotificationError("dependency_unavailable"); return input.client; };
  const report = (outcome: DiscordLinkOutcome) => { try { input.onOutcome?.(outcome); } catch { /* reporting never changes the link outcome */ } };
  const result = (outcome: DiscordLinkResult) => { report(outcome); return outcome; };
  function now() { const at = clock(); if (!(at instanceof Date) || !Number.isFinite(at.getTime())) invalid(); return new Date(at); }
  function user(userId: string) { if (!identifier(userId)) invalid(); }
  async function revoke(accessToken: string) {
    try { if (!(await client().revokeToken(accessToken)).ok) report("revoke_failed"); }
    catch { report("revoke_failed"); }
  }
  async function read(userId: string): Promise<DiscordLinkView> {
    available(); user(userId);
    const [link] = await input.db.select().from(notificationDiscordLinks).where(eq(notificationDiscordLinks.userId, userId)).limit(1);
    if (!link) return { state: "unlinked" };
    if (link.state !== "active" && link.state !== "unreachable") throw new NotificationError("dependency_unavailable");
    return { state: link.state, displayName: link.displayName, reason: link.unreachableReason as DiscordUnreachableReason | null,
      categories: Object.fromEntries(DISCORD_CATEGORIES.map((category) => [category, link.categories.includes(category)])) as Record<DiscordCategory, boolean>,
      testAvailableAt: link.lastTestAt ? new Date(link.lastTestAt.getTime() + NOTIFICATION_DISCORD_POLICY.testSpacingMs).toISOString() : null };
  }
  return {
    mode: input.mode,
    async start(actor) {
      available(); if (!actor || !identifier(actor.userId) || !identifier(actor.sessionId)) invalid();
      const provider = client(); const at = now(); const id = randomUUID();
      const state = random(32); const verifier = random(32); const browserBinding = random(32);
      if (!opaque(state) || !opaque(verifier) || !opaque(browserBinding)) throw new NotificationError("dependency_unavailable");
      const authorizationUrl = provider.authorizeUrl({ state, codeChallenge: createHash("sha256").update(verifier).digest("base64url"), redirectUri: input.redirectUri });
      // Each start writes a row until retention; a few live attempts per user is enough for retries and caps that growth.
      const attempts = notificationDiscordLinkAttempts;
      const [live] = await input.db.select({ count: sql<number>`count(*)::int` }).from(attempts)
        .where(and(eq(attempts.userId, actor.userId), isNull(attempts.claimedAt), gt(attempts.expiresAt, at)));
      if (Number(live?.count ?? 0) >= NOTIFICATION_DISCORD_POLICY.liveLinkAttemptsPerUser) throw new NotificationError("rate_limited");
      await input.db.insert(notificationDiscordLinkAttempts).values({ id, userId: actor.userId, sessionId: actor.sessionId,
        stateHash: hashOpaqueToken(state, "notification-discord-state"), browserBindingHash: hashOpaqueToken(browserBinding, "notification-discord-browser"),
        verifierEnvelope: encryptSensitiveField({ keyring: input.keyring, plaintext: verifier, binding: verifierBinding(id) }),
        createdAt: at, expiresAt: new Date(at.getTime() + NOTIFICATION_DISCORD_POLICY.linkAttemptMs) });
      return { authorizationUrl, browserBinding };
    },
    async complete(callback) {
      available();
      if (!callback.actor || !identifier(callback.actor.userId) || !identifier(callback.actor.sessionId) || !opaque(callback.state) || !opaque(callback.browserBinding)) return result("expired");
      try {
        const at = now(); const attempts = notificationDiscordLinkAttempts;
        // A single autocommitted UPDATE claims the attempt before any provider call, including a cancelled response.
        const [attempt] = await input.db.update(attempts).set({ claimedAt: at }).where(and(
          eq(attempts.stateHash, hashOpaqueToken(callback.state, "notification-discord-state")),
          eq(attempts.browserBindingHash, hashOpaqueToken(callback.browserBinding, "notification-discord-browser")),
          eq(attempts.userId, callback.actor.userId), eq(attempts.sessionId, callback.actor.sessionId), isNull(attempts.claimedAt), gt(attempts.expiresAt, at))).returning();
        if (!attempt) return result("expired");
        if (callback.error !== null) return result("cancelled");
        if (typeof callback.code !== "string" || callback.code.length === 0 || callback.code.length > 4_096) return result("failed");
        const provider = client();
        const verifier = decryptSensitiveField({ keyring: input.keyring, envelope: attempt.verifierEnvelope, binding: verifierBinding(attempt.id) });
        const grant = await provider.exchangeCode({ code: callback.code, codeVerifier: verifier, redirectUri: input.redirectUri });
        if (!grant.ok) return result("failed");
        let discordUser: { id: string; displayName: string }; let state: "active" | "unreachable" = "active";
        let reason: DiscordUnreachableReason | null = null;
        try {
          const current = await provider.currentUser(grant.value.accessToken);
          if (!current.ok) return result("failed");
          discordUser = current.value;
          const [existing] = await input.db.select({ userId: notificationDiscordLinks.userId }).from(notificationDiscordLinks)
            .where(eq(notificationDiscordLinks.discordUserId, discordUser.id)).limit(1);
          if (existing && existing.userId !== callback.actor.userId) return result("in_use");
          const joined = await provider.addGuildMember({ guildId: input.guildId!, userId: discordUser.id, accessToken: grant.value.accessToken });
          if (!joined.ok) {
            if (joined.failure.kind !== "too_many_servers" && joined.failure.kind !== "banned") return result("failed");
            state = "unreachable"; reason = "server_join_failed";
          }
        } finally { await revoke(grant.value.accessToken); }
        try {
          await input.db.insert(notificationDiscordLinks).values({ userId: callback.actor.userId, discordUserId: discordUser.id, displayName: discordUser.displayName,
            state, unreachableReason: reason, categories: [], linkedAt: at, updatedAt: at })
            .onConflictDoUpdate({ target: notificationDiscordLinks.userId, set: { discordUserId: discordUser.id, displayName: discordUser.displayName,
              state, unreachableReason: reason, dmChannelId: null, updatedAt: at } });
        } catch (error) { if (discordAccountConflict(error)) return result("in_use"); throw error; }
        return result(state === "active" ? "linked" : "unreachable");
      } catch { return result("failed"); }
    },
    read,
    async unlink(userId) { available(); user(userId); await input.db.delete(notificationDiscordLinks).where(eq(notificationDiscordLinks.userId, userId)); },
    async setCategory(userId, preference) {
      available(); user(userId);
      if (!preference || !isDiscordCategory(preference.category) || typeof preference.enabled !== "boolean"
        || !(preference.at instanceof Date) || !Number.isFinite(preference.at.getTime())) invalid();
      const links = notificationDiscordLinks; const category = preference.category;
      const [changed] = await input.db.update(links).set({ updatedAt: preference.at, categories: preference.enabled
        ? sql`case when ${links.categories} @> array[${category}]::text[] then ${links.categories} else array_append(${links.categories}, ${category}) end`
        : sql`array_remove(${links.categories}, ${category})` }).where(eq(links.userId, userId)).returning({ userId: links.userId });
      if (!changed) invalid();
    },
    async sendTest(userId) {
      available(); user(userId); const provider = client(); const at = now(); const links = notificationDiscordLinks;
      const link = await input.db.transaction(async (tx) => {
        const [row] = await tx.select().from(links).where(eq(links.userId, userId)).for("update");
        if (!row) invalid();
        if (row.lastTestAt && at.getTime() - row.lastTestAt.getTime() < NOTIFICATION_DISCORD_POLICY.testSpacingMs) throw new NotificationError("rate_limited");
        await tx.update(links).set({ lastTestAt: at, updatedAt: at }).where(eq(links.userId, userId));
        return row;
      });
      // Cache and state updates never recreate a link that was unlinked, or overwrite a different Discord account.
      const sameLink = and(eq(links.userId, userId), eq(links.discordUserId, link.discordUserId));
      async function open() {
        const opened = await provider.openDm(link.discordUserId);
        if (opened.ok) await input.db.update(links).set({ dmChannelId: opened.value.channelId, updatedAt: at }).where(sameLink);
        return opened;
      }
      try {
        let channel: DiscordResult<{ channelId: string }> = link.dmChannelId ? { ok: true, value: { channelId: link.dmChannelId } } : await open();
        const content = renderDiscordTestMessage(new URL(input.redirectUri).origin);
        let sent: DiscordResult<unknown> = channel.ok ? await provider.sendMessage(channel.value.channelId, content) : channel;
        if (!sent.ok && sent.failure.kind === "unknown_channel") {
          channel = await open(); sent = channel.ok ? await provider.sendMessage(channel.value.channelId, content) : channel;
        }
        if (sent.ok) { await input.db.update(links).set({ state: "active", unreachableReason: null, updatedAt: at }).where(sameLink); report("test_sent"); }
        else {
          report("test_failed");
          const reason = sent.failure.kind === "cannot_dm" ? "dm_closed" : sent.failure.kind === "unknown_user" ? "account_missing" : null;
          if (!reason) throw new NotificationError("dependency_unavailable");
          await input.db.update(links).set({ state: "unreachable", unreachableReason: reason, updatedAt: at }).where(sameLink);
        }
        return read(userId);
      } catch (error) {
        if (!(error instanceof NotificationError)) report("test_failed");
        throw new NotificationError("dependency_unavailable");
      }
    },
  };
}
