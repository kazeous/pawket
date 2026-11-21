import { z } from "zod";
import type { CreatorPublishingMode } from "@pawket/config/increment-three";
import type { TipPaymentsMode } from "@pawket/config/increment-four";
import type { CommissionIntakeMode } from "@pawket/config/increment-six";

const emptyToUndefined = (value: unknown) => value === "" ? undefined : value;

export const incrementFourteenEnvShape = {
  CREATOR_IDENTITY_MODE: z.enum(["disabled", "enabled"]).default("disabled"),
  CREATOR_IDENTITY_PROVIDER: z.preprocess(emptyToUndefined, z.enum(["fake"]).optional()),
  CREATOR_IDENTITY_WEBHOOK_SECRET: z.preprocess(
    emptyToUndefined,
    z.string().min(32).max(4096).regex(/^[^\s\p{Cc}]+$/u).optional(),
  ),
};

export type IncrementFourteenServerEnv = z.infer<z.ZodObject<typeof incrementFourteenEnvShape>>;
export type CreatorIdentityMode = IncrementFourteenServerEnv["CREATOR_IDENTITY_MODE"];
export type CreatorIdentityProviderName = NonNullable<IncrementFourteenServerEnv["CREATOR_IDENTITY_PROVIDER"]>;

type Dependencies = {
  CREATOR_PUBLISHING_MODE: CreatorPublishingMode;
  TIP_PAYMENTS_MODE: TipPaymentsMode;
  COMMISSION_INTAKE_MODE: CommissionIntakeMode;
  PII_ACTIVE_KEY_ID?: string;
  PII_KEYRING_JSON?: Record<string, string>;
  PII_LOOKUP_HMAC_KEY?: string;
};

export class IncrementFourteenConfigError extends Error {
  constructor(readonly failures: ReadonlyArray<{ field: string; reason: string }>) {
    super(failures.map(({ field, reason }) => `${field} ${reason}`).join("; "));
    this.name = "IncrementFourteenConfigError";
  }
}

export function resolveIncrementFourteenEnv(
  parsed: IncrementFourteenServerEnv & Dependencies,
  appEnv: "local" | "test" | "staging" | "production",
): IncrementFourteenServerEnv {
  const failures: Array<{ field: string; reason: string }> = [];
  const { CREATOR_IDENTITY_MODE, CREATOR_IDENTITY_PROVIDER, CREATOR_IDENTITY_WEBHOOK_SECRET } = parsed;
  const deployed = appEnv === "staging" || appEnv === "production";
  const commerceEnabled = parsed.CREATOR_PUBLISHING_MODE !== "disabled" ||
    parsed.TIP_PAYMENTS_MODE !== "disabled" || parsed.COMMISSION_INTAKE_MODE !== "disabled";

  if (deployed && CREATOR_IDENTITY_PROVIDER === "fake") {
    failures.push({ field: "CREATOR_IDENTITY_PROVIDER", reason: "fake is allowed only in local and test" });
  }
  if (deployed && commerceEnabled && CREATOR_IDENTITY_MODE !== "enabled") {
    failures.push({
      field: "CREATOR_IDENTITY_MODE",
      reason: "must be enabled before publishing, tips or commission intake in deployed environments",
    });
  }
  if (CREATOR_IDENTITY_MODE === "enabled") {
    if (!CREATOR_IDENTITY_PROVIDER || !CREATOR_IDENTITY_WEBHOOK_SECRET) {
      failures.push({ field: "CREATOR_IDENTITY_MODE", reason: "requires CREATOR_IDENTITY_PROVIDER and CREATOR_IDENTITY_WEBHOOK_SECRET" });
    }
    if (!parsed.PII_ACTIVE_KEY_ID || !parsed.PII_KEYRING_JSON?.[parsed.PII_ACTIVE_KEY_ID] || !parsed.PII_LOOKUP_HMAC_KEY) {
      failures.push({ field: "CREATOR_IDENTITY_MODE", reason: "requires the validated encryption keyring and lookup HMAC key" });
    }
  }
  if (failures.length > 0) throw new IncrementFourteenConfigError(failures);
  return { CREATOR_IDENTITY_MODE, CREATOR_IDENTITY_PROVIDER, CREATOR_IDENTITY_WEBHOOK_SECRET };
}
