import type { ServerEnv } from "@pawket/config";

const DISCORD_WEB_SETTINGS = [
  "NOTIFICATIONS_DISCORD_CLIENT_ID",
  "NOTIFICATIONS_DISCORD_CLIENT_SECRET",
  "NOTIFICATIONS_DISCORD_GUILD_ID",
  "NOTIFICATIONS_DISCORD_BOT_TOKEN",
] as const;

/** Names, never values, of the Discord settings web lacks while Discord is enabled. Shared by the runtime and readiness. */
export function missingDiscordWebSettings(
  env: Pick<ServerEnv, "NOTIFICATIONS_DISCORD_MODE" | (typeof DISCORD_WEB_SETTINGS)[number]>,
): string[] {
  if (env.NOTIFICATIONS_DISCORD_MODE !== "enabled") return [];
  return DISCORD_WEB_SETTINGS.filter((field) => !env[field]);
}
