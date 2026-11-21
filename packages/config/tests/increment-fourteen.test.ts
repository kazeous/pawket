import { describe, expect, it } from "vitest";
import { z } from "zod";

import { incrementFourteenEnvShape, resolveIncrementFourteenEnv } from "../src/increment-fourteen.js";

const shape = z.object(incrementFourteenEnvShape);
const dependencies = {
  CREATOR_PUBLISHING_MODE: "disabled",
  TIP_PAYMENTS_MODE: "disabled",
  COMMISSION_INTAKE_MODE: "disabled",
  PII_ACTIVE_KEY_ID: "test-pii",
  PII_KEYRING_JSON: { "test-pii": Buffer.alloc(32, 1).toString("base64") },
  PII_LOOKUP_HMAC_KEY: Buffer.alloc(32, 2).toString("base64"),
} as const;
const enabled = {
  CREATOR_IDENTITY_MODE: "enabled",
  CREATOR_IDENTITY_PROVIDER: "fake",
  CREATOR_IDENTITY_WEBHOOK_SECRET: "x".repeat(32),
} as const;
type Settings = z.input<typeof shape> & Partial<Omit<
  Parameters<typeof resolveIncrementFourteenEnv>[0],
  keyof z.output<typeof shape>
>>;

function resolve(
  settings: Settings,
  appEnv: Parameters<typeof resolveIncrementFourteenEnv>[1] = "test",
) {
  return resolveIncrementFourteenEnv({ ...dependencies, ...settings, ...shape.parse(settings) }, appEnv);
}

describe("increment fourteen config", () => {
  it("defaults to disabled and accepts empty optional Compose settings", () => {
    expect(resolve({ CREATOR_IDENTITY_PROVIDER: "", CREATOR_IDENTITY_WEBHOOK_SECRET: "" })).toEqual({
      CREATOR_IDENTITY_MODE: "disabled",
      CREATOR_IDENTITY_PROVIDER: undefined,
      CREATOR_IDENTITY_WEBHOOK_SECRET: undefined,
    });
  });

  it.each([{}, { CREATOR_IDENTITY_PROVIDER: "fake" }, { CREATOR_IDENTITY_WEBHOOK_SECRET: enabled.CREATOR_IDENTITY_WEBHOOK_SECRET }])(
    "requires both provider and secret when enabled with %j",
    (settings) => expect(() => resolve({ ...settings, CREATOR_IDENTITY_MODE: "enabled" }))
      .toThrow("CREATOR_IDENTITY_MODE requires CREATOR_IDENTITY_PROVIDER and CREATOR_IDENTITY_WEBHOOK_SECRET"),
  );

  it("requires the keyring when enabled", () => {
    expect(() => resolve({ ...enabled, PII_ACTIVE_KEY_ID: undefined }))
      .toThrow("CREATOR_IDENTITY_MODE requires the validated encryption keyring and lookup HMAC key");
  });

  it.each(["staging", "production"] as const)("refuses the fake provider in %s even when disabled", (appEnv) => {
    expect(() => resolve(enabled, appEnv)).toThrow("CREATOR_IDENTITY_PROVIDER fake is allowed only in local and test");
    expect(() => resolve({ CREATOR_IDENTITY_PROVIDER: "fake" }, appEnv))
      .toThrow("CREATOR_IDENTITY_PROVIDER fake is allowed only in local and test");
  });

  it.each([
    ["CREATOR_PUBLISHING_MODE", "general_audience"],
    ["TIP_PAYMENTS_MODE", "manual_only"],
    ["TIP_PAYMENTS_MODE", "sepay_optional"],
    ["COMMISSION_INTAKE_MODE", "enabled"],
  ] as const)("gates %s=%s in deployed environments", (field, mode) => {
    for (const appEnv of ["staging", "production"] as const) {
      expect(() => resolve({ [field]: mode }, appEnv))
        .toThrow("CREATOR_IDENTITY_MODE must be enabled before publishing, tips or commission intake in deployed environments");
    }
  });

  it.each(["local", "test"] as const)("keeps existing commerce available while disabled in %s", (appEnv) => {
    const commerce = {
      CREATOR_PUBLISHING_MODE: "general_audience",
      TIP_PAYMENTS_MODE: "manual_only",
      COMMISSION_INTAKE_MODE: "enabled",
    } as const;
    expect(resolve(commerce, appEnv).CREATOR_IDENTITY_MODE).toBe("disabled");
    expect(resolve({ ...commerce, ...enabled }, appEnv)).toEqual(enabled);
  });

  it.each([
    "x".repeat(31),
    "x".repeat(4097),
    `${"x".repeat(31)} `,
    `${"x".repeat(31)}\n`,
    `${"x".repeat(31)}\u0000`,
  ])("rejects a webhook secret outside the length or character bounds", (secret) => {
    expect(() => resolve({ ...enabled, CREATOR_IDENTITY_WEBHOOK_SECRET: secret })).toThrow("CREATOR_IDENTITY_WEBHOOK_SECRET");
  });
});
