import { z } from "zod";
import type { CommissionPaymentsMode } from "@pawket/config/increment-six";

const optionalSetting = (schema: z.ZodString) => z.preprocess(
  (value) => typeof value === "string" && value.trim() === "" ? undefined : value,
  schema.optional(),
);
const snowflake = z.string().regex(/^[0-9]{17,20}$/u);

export const incrementNineEnvShape = {
  NOTIFICATIONS_MODE: z.enum(["disabled", "enabled"]).default("disabled"),
  NOTIFICATIONS_DISCORD_MODE: z.enum(["disabled", "enabled"]).default("disabled"),
  NOTIFICATIONS_DISCORD_CLIENT_ID: optionalSetting(snowflake),
  NOTIFICATIONS_DISCORD_CLIENT_SECRET: optionalSetting(z.string().min(16).max(256).regex(/^[^\s\p{Cc}]+$/u)),
  NOTIFICATIONS_DISCORD_GUILD_ID: optionalSetting(snowflake),
  NOTIFICATIONS_DISCORD_BOT_TOKEN: optionalSetting(z.string().min(50).max(200).regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u)),
  NOTIFICATIONS_DISCORD_API_ORIGIN: optionalSetting(z.string().max(2048).url()),
};
type Parsed = z.infer<z.ZodObject<typeof incrementNineEnvShape>>;
export type IncrementNineServerEnv = Parsed;
export type NotificationsMode = Parsed["NOTIFICATIONS_MODE"];
export type NotificationsDiscordMode = Parsed["NOTIFICATIONS_DISCORD_MODE"];
export class IncrementNineConfigError extends Error {
  constructor(readonly failures: ReadonlyArray<{ field: string; reason: string }>) {
    super(failures.map(({ field, reason }) => `${field} ${reason}`).join("; "));
    this.name = "IncrementNineConfigError";
  }
}
export function resolveIncrementNineEnv(parsed: Parsed & {
  COMMISSION_PAYMENTS_MODE: CommissionPaymentsMode;
  APP_ENV: "local" | "test" | "staging" | "production";
}): IncrementNineServerEnv {
  const failures: Array<{ field: string; reason: string }> = [];
  if (parsed.COMMISSION_PAYMENTS_MODE !== "disabled" && parsed.NOTIFICATIONS_MODE !== "enabled") {
    failures.push({ field: "COMMISSION_PAYMENTS_MODE", reason: "requires NOTIFICATIONS_MODE=enabled" });
  }
  if (parsed.NOTIFICATIONS_DISCORD_MODE === "enabled" && parsed.NOTIFICATIONS_MODE !== "enabled") {
    failures.push({ field: "NOTIFICATIONS_DISCORD_MODE", reason: "requires NOTIFICATIONS_MODE=enabled" });
  }
  if (parsed.NOTIFICATIONS_DISCORD_API_ORIGIN !== undefined && (parsed.APP_ENV === "staging" || parsed.APP_ENV === "production")) {
    failures.push({ field: "NOTIFICATIONS_DISCORD_API_ORIGIN", reason: "is only allowed in local and test" });
  }
  if (failures.length > 0) throw new IncrementNineConfigError(failures);
  return { NOTIFICATIONS_MODE: parsed.NOTIFICATIONS_MODE, NOTIFICATIONS_DISCORD_MODE: parsed.NOTIFICATIONS_DISCORD_MODE,
    NOTIFICATIONS_DISCORD_CLIENT_ID: parsed.NOTIFICATIONS_DISCORD_CLIENT_ID, NOTIFICATIONS_DISCORD_CLIENT_SECRET: parsed.NOTIFICATIONS_DISCORD_CLIENT_SECRET,
    NOTIFICATIONS_DISCORD_GUILD_ID: parsed.NOTIFICATIONS_DISCORD_GUILD_ID, NOTIFICATIONS_DISCORD_BOT_TOKEN: parsed.NOTIFICATIONS_DISCORD_BOT_TOKEN,
    NOTIFICATIONS_DISCORD_API_ORIGIN: parsed.NOTIFICATIONS_DISCORD_API_ORIGIN };
}
