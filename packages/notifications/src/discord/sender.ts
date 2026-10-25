import { and, asc, desc, eq, gt, lte, ne, or } from "drizzle-orm";
import { identityUsers, notificationDiscordDeliveries as deliveries, notificationDiscordLinks as links, notifications,
  type PawketDatabase, type PawketTransaction } from "@pawket/database";
import { NOTIFICATION_POLICY, NotificationError } from "../policy.js";
import { renderDiscordMessage } from "./copy.js";
import type { DiscordClient, DiscordResult } from "./client.js";
import { NOTIFICATION_DISCORD_POLICY as policy, isDiscordCategory, type NotificationsDiscordMode } from "./policy.js";

export type DiscordSendResult = { sent: number; deferred: number; skipped: number; failed: number; retried: number;
  pausedUntil: Date | null; pauseReason: "rate_limited" | "unauthorized" | null };
export type DiscordSendFailure = { deliveryId: string } | { kind: "unauthorized" };
type Claim = { delivery: typeof deliveries.$inferSelect; notice: typeof notifications.$inferSelect; link: typeof links.$inferSelect };
const due = (at: Date) => or(and(eq(deliveries.state, "pending"), lte(deliveries.availableAt, at)),
  and(eq(deliveries.state, "sending"), lte(deliveries.leaseExpiresAt, at)));

/** Each claim commits before network I/O. A crash after sending can repeat a DM; a live lease prevents concurrent sends. */
export function createDiscordSender(input: { db: PawketDatabase; mode: NotificationsDiscordMode; client: DiscordClient | null; appBaseUrl: string;
  now?: () => Date; batch?: number; onFailure?: (failure: DiscordSendFailure) => void }) {
  const batch = input.batch ?? policy.sendBatch;
  if (!["disabled", "enabled"].includes(input.mode) || !Number.isSafeInteger(batch) || batch < 1 || batch > policy.sendBatch
    || (input.mode === "enabled" && !input.client)) throw new NotificationError("invalid_request");
  const now = input.now ?? (() => new Date());
  let pausedUntil: Date | null = null; let pauseReason: DiscordSendResult["pauseReason"] = null;
  const report = (failure: DiscordSendFailure) => { try { input.onFailure?.(failure); } catch { /* Reporting cannot interrupt delivery. */ } };
  const currentTime = () => { const at = now(); if (!(at instanceof Date) || !Number.isFinite(at.getTime())) throw new NotificationError("invalid_request"); return new Date(at); };

  async function claim(tx: PawketTransaction, id: string, at: Date): Promise<Claim | "skipped" | "failed" | "deferred" | null> {
    const [delivery] = await tx.select().from(deliveries).where(and(eq(deliveries.id, id), due(at))).limit(1).for("update", { skipLocked: true });
    if (!delivery) return null;
    const [notice] = await tx.select().from(notifications).where(eq(notifications.id, delivery.notificationId)).limit(1);
    const [user] = await tx.select({ accessStatus: identityUsers.accessStatus }).from(identityUsers).where(eq(identityUsers.id, delivery.userId)).limit(1);
    const [link] = await tx.select().from(links).where(eq(links.userId, delivery.userId)).limit(1);
    if (!notice || notice.recipientUserId !== delivery.userId) throw new NotificationError("dependency_unavailable");
    const finish = async (state: "skipped" | "failed", failureCode: string) => {
      await tx.update(deliveries).set({ state, failureCode, leaseExpiresAt: null, updatedAt: at }).where(eq(deliveries.id, id)); return state;
    };
    if (!user || user.accessStatus === "closed") return finish("skipped", "account_closed");
    if (!link) return finish("skipped", "not_linked");
    if (link.state === "unreachable") return finish("skipped", "unreachable");
    if (!isDiscordCategory(notice.category) || !link.categories.includes(notice.category)) return finish("skipped", "category_off");
    if (notice.collapseKey !== null) {
      if (notice.readAt !== null) return finish("skipped", "read_before_send");
      if (delivery.availableAt.getTime() < at.getTime() - NOTIFICATION_POLICY.digestSpacingMs) return finish("skipped", "stale");
      // Serialize message claims for this recipient without holding a transaction open across the HTTP request.
      const [locked] = await tx.select({ userId: links.userId }).from(links).where(eq(links.userId, link.userId)).limit(1).for("update", { skipLocked: true });
      if (!locked) return null;
      const [last] = await tx.select({ sentAt: deliveries.sentAt }).from(deliveries).innerJoin(notifications, eq(notifications.id, deliveries.notificationId))
        .where(and(eq(deliveries.userId, delivery.userId), eq(notifications.collapseKey, notice.collapseKey), eq(deliveries.state, "sent"),
          gt(deliveries.sentAt, new Date(at.getTime() - NOTIFICATION_POLICY.digestSpacingMs)))).orderBy(desc(deliveries.sentAt)).limit(1);
      // A different burst may still be in flight in another worker. Re-check its result after its lease, rather than sending beside it.
      const [sending] = await tx.select({ until: deliveries.leaseExpiresAt }).from(deliveries).innerJoin(notifications, eq(notifications.id, deliveries.notificationId))
        .where(and(eq(deliveries.userId, delivery.userId), ne(deliveries.id, id), eq(notifications.collapseKey, notice.collapseKey),
          eq(deliveries.state, "sending"), gt(deliveries.leaseExpiresAt, at))).limit(1);
      const availableAt = last?.sentAt ? new Date(last.sentAt.getTime() + NOTIFICATION_POLICY.digestSpacingMs) : sending?.until;
      if (availableAt) {
        await tx.update(deliveries).set({ state: "pending", availableAt, leaseExpiresAt: null, updatedAt: at }).where(eq(deliveries.id, id)); return "deferred";
      }
    } else if (delivery.availableAt.getTime() < at.getTime() - policy.staleAfterMs) return finish("skipped", "stale");
    if (delivery.attempts >= policy.maxAttempts) return finish("failed", "retry_limit");
    const [claimed] = await tx.update(deliveries).set({ state: "sending", attempts: delivery.attempts + 1,
      leaseExpiresAt: new Date(at.getTime() + policy.leaseMs), updatedAt: at }).where(eq(deliveries.id, id)).returning();
    return { delivery: claimed!, notice, link };
  }

  const sameLink = (link: Claim["link"]) => and(eq(links.userId, link.userId), eq(links.discordUserId, link.discordUserId), eq(links.linkedAt, link.linkedAt));
  async function send(item: Claim): Promise<DiscordResult<null>> {
    let channelId = item.link.dmChannelId;
    if (!channelId) {
      const opened = await input.client!.openDm(item.link.discordUserId); if (!opened.ok) return opened;
      channelId = opened.value.channelId;
      await input.db.update(links).set({ dmChannelId: channelId, updatedAt: currentTime() }).where(sameLink(item.link));
      item.link.dmChannelId = channelId;
    }
    return input.client!.sendMessage(channelId, renderDiscordMessage({ category: item.notice.category as Parameters<typeof renderDiscordMessage>[0]["category"],
      actionRequired: item.notice.actionRequired, appBaseUrl: input.appBaseUrl }));
  }

  async function record(item: Claim, response: DiscordResult<null>, at: Date, counts: DiscordSendResult): Promise<void> {
    const owned = and(eq(deliveries.id, item.delivery.id), eq(deliveries.state, "sending"), eq(deliveries.attempts, item.delivery.attempts));
    const failure = response.ok ? null : response.failure;
    // A provider pause applies even if this run lost the row's lease while the request was in flight.
    if (failure?.kind === "rate_limited" || failure?.kind === "unauthorized") {
      pausedUntil = new Date(at.getTime() + (failure.kind === "rate_limited" ? failure.retryAfterMs : policy.unauthorizedPauseMs)); pauseReason = failure.kind;
      if (failure.kind === "unauthorized") report({ kind: "unauthorized" });
    }
    const outcome = await input.db.transaction(async (tx) => {
      const update = (values: Partial<typeof deliveries.$inferInsert>) => tx.update(deliveries).set({ ...values, leaseExpiresAt: null, updatedAt: at }).where(owned).returning({ id: deliveries.id });
      if (!failure) return (await update({ state: "sent", sentAt: at })).length ? { sent: 1 } : {};
      switch (failure.kind) {
        case "rate_limited": case "unauthorized":
          return (await update({ state: "pending", attempts: item.delivery.attempts - 1, availableAt: pausedUntil! })).length ? { deferred: 1 } : {};
        case "cannot_dm": case "unknown_user": {
          if (!(await update({ state: "failed", failureCode: "unreachable" })).length) return {};
          const changed = await tx.update(links).set({ state: "unreachable", unreachableReason: failure.kind === "cannot_dm" ? "dm_closed" : "account_missing", updatedAt: at })
            .where(sameLink(item.link)).returning({ userId: links.userId });
          const skipped = changed.length ? await tx.update(deliveries).set({ state: "skipped", failureCode: "unreachable", updatedAt: at })
            .where(and(eq(deliveries.userId, item.delivery.userId), eq(deliveries.state, "pending"))).returning({ id: deliveries.id }) : [];
          return { failed: 1, skipped: skipped.length };
        }
        case "unknown_channel":
          if (!(await update({ state: "pending", availableAt: at })).length) return {};
          await tx.update(links).set({ dmChannelId: null, updatedAt: at }).where(and(sameLink(item.link), eq(links.dmChannelId, item.link.dmChannelId!)));
          return { retried: 1 };
        case "unavailable":
          if (item.delivery.attempts < policy.maxAttempts) return (await update({ state: "pending", availableAt: new Date(at.getTime()
            + Math.min(policy.retryBaseMs * 2 ** (item.delivery.attempts - 1), policy.retryMaxMs)) })).length ? { retried: 1 } : {};
          return (await update({ state: "failed", failureCode: "retry_limit" })).length ? { failed: 1 } : {};
        default:
          return (await update({ state: "failed", failureCode: "rejected" })).length ? { failed: 1 } : {};
      }
    });
    for (const key of ["sent", "deferred", "skipped", "failed", "retried"] as const) counts[key] += outcome[key] ?? 0;
  }

  return {
    async runOnce(): Promise<DiscordSendResult> {
      const counts: DiscordSendResult = { sent: 0, deferred: 0, skipped: 0, failed: 0, retried: 0, pausedUntil: null, pauseReason: null };
      if (input.mode !== "enabled") return counts;
      const at = currentTime();
      if (pausedUntil && pausedUntil > at) return { ...counts, pausedUntil: new Date(pausedUntil), pauseReason };
      pausedUntil = null; pauseReason = null;
      // Snapshot ids so an immediately retriable row or a broken row is attempted only once in this batch.
      const rows = await input.db.select({ id: deliveries.id }).from(deliveries).where(due(at)).orderBy(asc(deliveries.availableAt), asc(deliveries.id)).limit(batch);
      for (const { id } of rows) {
        try {
          const item = await input.db.transaction((tx) => claim(tx, id, currentTime()));
          if (typeof item === "string") counts[item] += 1;
          else if (item) { const response = await send(item); await record(item, response, currentTime(), counts); }
        } catch { counts.failed += 1; report({ deliveryId: id }); }
        if (pausedUntil) break;
      }
      return { ...counts, pausedUntil, pauseReason };
    },
  };
}
