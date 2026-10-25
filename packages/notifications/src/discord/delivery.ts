import { and, arrayContains, eq } from "drizzle-orm";
import { notificationDiscordDeliveries, notificationDiscordLinks, type PawketTransaction } from "@pawket/database";
import type { NotificationCategory } from "../catalog.js";
import { isDiscordCategory } from "./policy.js";

/** An extra channel may fail without rolling back the Stage A item or email; a savepoint still commits with its notice. */
export async function enqueueDiscordDelivery(tx: PawketTransaction, input: {
  notificationId: string; userId: string; category: NotificationCategory; availableAt: Date; at: Date; onFailure?: () => void;
}): Promise<boolean> {
  if (!isDiscordCategory(input.category)) return false;
  try {
    return await tx.transaction(async (savepoint) => {
      const links = notificationDiscordLinks;
      const [link] = await savepoint.select({ userId: links.userId }).from(links).where(and(eq(links.userId, input.userId),
        eq(links.state, "active"), arrayContains(links.categories, [input.category]))).limit(1);
      if (!link) return false;
      const [row] = await savepoint.insert(notificationDiscordDeliveries).values({ notificationId: input.notificationId, userId: input.userId,
        state: "pending", availableAt: input.availableAt, createdAt: input.at, updatedAt: input.at })
        .onConflictDoNothing({ target: notificationDiscordDeliveries.notificationId }).returning({ id: notificationDiscordDeliveries.id });
      return row !== undefined;
    });
  } catch {
    // Reported so a persistent fault shows in metrics instead of silently dropping every DM.
    try { input.onFailure?.(); } catch { /* reporting never changes the notice */ }
    return false;
  }
}
