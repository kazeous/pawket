import { randomUUID } from "node:crypto";
import type { ServerEnv } from "@pawket/config";
import { findOperationalEmailUser, type PawketDatabase } from "@pawket/database";
import { queueSecurityEmailHandoff, recordSecurityEmailAttentionRequired } from "@pawket/identity/security-email-handoff";
import { createDiscordClient, createDiscordSender, createNotificationMaintenance, createNotificationMaterializer, type NotificationDeadlinePort, type NotificationEmailPort,
  type NotificationMaintenanceFailure, type NotificationsDiscordMode } from "@pawket/notifications";
import { readCommissionCompletionDueAt } from "@pawket/orders";
import { effectiveResolutionDeadline } from "@pawket/resolutions";
import { effectiveEnforcementDeadline } from "@pawket/trust";
import { recordNotificationOperation, recordSecurityEmailMetrics } from "@pawket/observability";
import type { EncryptionKeyring } from "@pawket/security";
import type { DiscordWorkerConfiguration, NotificationWorkerConfiguration, NotificationWorkerMaintenance, NotificationWorkerMaterializer } from "./worker-runtime.js";

type EmailOutcome = "queued" | "attention_required";

/** The worker's notification email port: purpose `notification`, no source outbox event id (P7), templateData limited to four fields. */
export function createNotificationEmailPort(input: { keyring: EncryptionKeyring; id?: () => string; onQueued?: (outcome: EmailOutcome) => void }): NotificationEmailPort {
  const id = input.id ?? randomUUID;
  return {
    async queue(tx, notice) {
      // Account notices are in-app only; the worker refuses a notification email in that category.
      if (notice.category === "account") throw new Error("Invalid notification email");
      const user = await findOperationalEmailUser(tx, notice.userId); if (!user) throw new Error("Invalid notification email");
      const templateData = { kind: notice.kind, variant: notice.variant ?? "", category: notice.category, linkPath: notice.linkPath };
      const handoffId = id(); const shared = { id: handoffId, userId: notice.userId, purpose: "notification" as const, templateData, now: notice.at };
      const outcome: EmailOutcome = user.emailVerified ? "queued" : "attention_required";
      if (user.emailVerified) await queueSecurityEmailHandoff(tx, { ...shared, destination: user.email, keyring: input.keyring });
      else await recordSecurityEmailAttentionRequired(tx, { ...shared, failureCode: "no_verified_destination" });
      input.onQueued?.(outcome);
      return { handoffId, outcome };
    },
  };
}

/** A Discord delivery that failed to queue; the notice and email still commit, so this counter is the only trace of the lost DM. */
const recordDiscordEnqueueFailure = () => recordNotificationOperation({ operation: "discord", outcome: "enqueue_failed" });

/** One materializer per event so email metrics are recorded only after that event's transaction commits. */
export function createWorkerNotificationMaterializer(input: { db: PawketDatabase; keyring: EncryptionKeyring; discord?: NotificationsDiscordMode; now?: () => Date }): NotificationWorkerMaterializer {
  return {
    async materialize(event) {
      const outcomes: EmailOutcome[] = [];
      const email = createNotificationEmailPort({ keyring: input.keyring, onQueued: (outcome) => outcomes.push(outcome) });
      const result = await createNotificationMaterializer({ db: input.db, mode: "enabled", email, discord: input.discord, onDiscordFailure: recordDiscordEnqueueFailure, now: input.now }).materialize(event);
      for (const outcome of outcomes) {
        recordSecurityEmailMetrics({ purpose: "notification", outcome });
        recordNotificationOperation({ operation: "email", outcome });
      }
      return result;
    },
  };
}

/** Effective deadlines read through their owning modules (spec section 9); `packages/notifications` depends on none of them. */
export const workerNotificationDeadlines: NotificationDeadlinePort = Object.freeze({
  resolution: (tx, deadline) => effectiveResolutionDeadline(tx, deadline),
  completion: (tx, order) => readCommissionCompletionDueAt(tx, order),
  enforcement: (tx, deadline) => effectiveEnforcementDeadline(tx, deadline),
});

/** Counter increments are bounded per call; larger counts are recorded in bounded steps. */
function recordCount(operation: "digest" | "reminder" | "retention" | "discord", outcome: string, count: number): void {
  for (let left = count; left > 0; left -= 500) recordNotificationOperation({ operation, outcome, count: Math.min(left, 500) });
}

/** One maintenance run per call; email and outcome metrics are recorded once the run returns. */
export function createWorkerNotificationMaintenance(input: { db: PawketDatabase; keyring: EncryptionKeyring; discord?: NotificationsDiscordMode; now?: () => Date; batch?: number;
  onFailure?: (failure: NotificationMaintenanceFailure) => void }): NotificationWorkerMaintenance {
  return {
    async runOnce() {
      const outcomes: EmailOutcome[] = [];
      const email = createNotificationEmailPort({ keyring: input.keyring, onQueued: (outcome) => outcomes.push(outcome) });
      const result = await createNotificationMaintenance({ db: input.db, mode: "enabled", email, discord: input.discord, onDiscordFailure: recordDiscordEnqueueFailure, deadlines: workerNotificationDeadlines, now: input.now,
        batch: input.batch, onFailure: input.onFailure }).runOnce();
      // Rare: an email queued inside an item transaction that later rolled back is still counted; the handoff row is the source of truth.
      for (const outcome of outcomes) {
        recordSecurityEmailMetrics({ purpose: "notification", outcome });
        recordNotificationOperation({ operation: "email", outcome });
      }
      recordCount("digest", "queued", result.digestsQueued);
      recordCount("digest", "deferred", result.digestsDeferred);
      recordCount("digest", "suppressed", result.digestsSuppressed);
      recordCount("digest", "failed", result.digestsFailed);
      recordCount("reminder", "created", result.remindersCreated);
      recordCount("reminder", "failed", result.remindersFailed);
      recordCount("retention", "deleted", result.deleted);
      return result;
    },
  };
}

export function createWorkerNotificationConfiguration(env: Pick<ServerEnv, "NOTIFICATIONS_MODE"> & Partial<Pick<ServerEnv, "NOTIFICATIONS_DISCORD_MODE">>, keyring: EncryptionKeyring): NotificationWorkerConfiguration {
  return { mode: env.NOTIFICATIONS_MODE, createMaterializer: (db) => createWorkerNotificationMaterializer({ db, keyring, discord: env.NOTIFICATIONS_DISCORD_MODE }),
    createMaintenance: (db, onFailure) => createWorkerNotificationMaintenance({ db, keyring, discord: env.NOTIFICATIONS_DISCORD_MODE, onFailure }) };
}

export function createWorkerDiscordConfiguration(env: Pick<ServerEnv, "NOTIFICATIONS_DISCORD_MODE" | "APP_BASE_URL"> &
  Partial<Pick<ServerEnv, "NOTIFICATIONS_DISCORD_BOT_TOKEN" | "NOTIFICATIONS_DISCORD_API_ORIGIN">>): DiscordWorkerConfiguration {
  if (env.NOTIFICATIONS_DISCORD_MODE === "enabled" && !env.NOTIFICATIONS_DISCORD_BOT_TOKEN) throw new Error("NOTIFICATIONS_DISCORD_BOT_TOKEN is required");
  return { mode: env.NOTIFICATIONS_DISCORD_MODE, createSender(db, onFailure) {
    const client = env.NOTIFICATIONS_DISCORD_MODE === "enabled" ? createDiscordClient({ origin: env.NOTIFICATIONS_DISCORD_API_ORIGIN ?? "https://discord.com",
      appBaseUrl: env.APP_BASE_URL, botToken: env.NOTIFICATIONS_DISCORD_BOT_TOKEN! }) : null;
    const sender = createDiscordSender({ db, mode: env.NOTIFICATIONS_DISCORD_MODE, client, appBaseUrl: env.APP_BASE_URL, onFailure });
    return { async runOnce() {
      const result = await sender.runOnce();
      for (const outcome of ["sent", "deferred", "skipped", "failed", "retried"] as const) recordCount("discord", outcome, result[outcome]);
      if (result.pauseReason && result.deferred > 0) recordNotificationOperation({ operation: "discord", outcome: result.pauseReason });
      return result;
    } };
  } };
}
