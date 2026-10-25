import { DISCORD_CATEGORIES, DISCORD_UNREACHABLE_REASONS } from "@pawket/database";

export { DISCORD_CATEGORIES, DISCORD_UNREACHABLE_REASONS, DISCORD_DELIVERY_STATES, DISCORD_DELIVERY_FAILURES } from "@pawket/database";
export type NotificationsDiscordMode = "disabled" | "enabled";
export type DiscordCategory = (typeof DISCORD_CATEGORIES)[number];
export type DiscordUnreachableReason = (typeof DISCORD_UNREACHABLE_REASONS)[number];

export const NOTIFICATION_DISCORD_POLICY = Object.freeze({
  linkAttemptMs: 600_000,
  liveLinkAttemptsPerUser: 5,
  linkAttemptRetentionMs: 3_600_000,
  testSpacingMs: 60_000,
  sendIntervalMs: 5_000,
  sendBatch: 10,
  leaseMs: 30_000,
  maxAttempts: 5,
  retryBaseMs: 60_000,
  retryMaxMs: 3_600_000,
  retryAfterMinMs: 1_000,
  retryAfterMaxMs: 3_600_000,
  unauthorizedPauseMs: 300_000,
  staleAfterMs: 86_400_000,
  requestTimeoutMs: 10_000,
  healthMaxAgeMs: 60_000,
});

export function isDiscordCategory(value: unknown): value is DiscordCategory {
  return typeof value === "string" && (DISCORD_CATEGORIES as readonly string[]).includes(value);
}
