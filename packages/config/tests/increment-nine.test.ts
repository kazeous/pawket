import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { parseServerEnv } from "../src/index.js";
import { incrementNineEnvShape, IncrementNineConfigError, resolveIncrementNineEnv } from "../src/increment-nine.js";

const base = { NODE_ENV: "test", APP_ENV: "test", APP_REVISION: "synthetic",
  DATABASE_URL: "postgresql://test:test@localhost:15449/test", VALKEY_URL: "redis://localhost:16389", METRICS_TOKEN: "synthetic-test-metrics-000000000000" };
const storage = { COMMISSION_FILES_MODE: "enabled", COMMISSION_FILES_S3_ENDPOINT: "http://127.0.0.1:9090", COMMISSION_FILES_S3_REGION: "us-east-1",
  COMMISSION_FILES_S3_ACCESS_KEY_ID: "synthetic-key", COMMISSION_FILES_S3_SECRET_ACCESS_KEY: "synthetic-secret",
  COMMISSION_FILES_QUARANTINE_BUCKET: "pawket-commission-quarantine", COMMISSION_FILES_CLEAN_BUCKET: "pawket-commission-clean",
  COMMISSION_FULFILLMENT_MODE: "enabled", COMMISSION_RESOLUTION_MODE: "enabled" };
const shape = z.object(incrementNineEnvShape);

function expectSafeValidationError(input: Record<string, string>, field: string, reason: string, rejectedValue: string): void {
  let thrown: unknown;
  try { parseServerEnv(input); } catch (error) { thrown = error; }
  expect(thrown).toBeInstanceOf(Error);
  expect((thrown as Error).message).toContain(`${field} ${reason}`);
  expect((thrown as Error).message).not.toContain(rejectedValue);
}

describe("notification controls", () => {
  test("Discord mode defaults to disabled", () => {
    expect(shape.parse({})).toMatchObject({ NOTIFICATIONS_DISCORD_MODE: "disabled" });
    expect(parseServerEnv(base).NOTIFICATIONS_DISCORD_MODE).toBe("disabled");
  });
  test("Discord mode requires NOTIFICATIONS_MODE=enabled", () => {
    const resolve = () => resolveIncrementNineEnv({ ...shape.parse({ NOTIFICATIONS_DISCORD_MODE: "enabled" }),
      COMMISSION_PAYMENTS_MODE: "disabled", APP_ENV: "test" });
    expect(resolve).toThrow(IncrementNineConfigError);
    expect(resolve).toThrow(expect.objectContaining({ failures: [
      { field: "NOTIFICATIONS_DISCORD_MODE", reason: "requires NOTIFICATIONS_MODE=enabled" },
    ] }));
    expect(() => parseServerEnv({ ...base, NOTIFICATIONS_DISCORD_MODE: "enabled" }))
      .toThrow("NOTIFICATIONS_DISCORD_MODE requires NOTIFICATIONS_MODE=enabled");
    expect(parseServerEnv({ ...base, NOTIFICATIONS_MODE: "enabled", NOTIFICATIONS_DISCORD_MODE: "enabled" }))
      .toMatchObject({ NOTIFICATIONS_MODE: "enabled", NOTIFICATIONS_DISCORD_MODE: "enabled" });
  });
  test("the API origin override is refused in staging and production", () => {
    for (const APP_ENV of ["staging", "production"] as const) {
      expect(() => resolveIncrementNineEnv({ ...shape.parse({ NOTIFICATIONS_DISCORD_API_ORIGIN: "http://127.0.0.1:9091" }),
        COMMISSION_PAYMENTS_MODE: "disabled", APP_ENV })).toThrow(expect.objectContaining({ failures: [
        { field: "NOTIFICATIONS_DISCORD_API_ORIGIN", reason: "is only allowed in local and test" },
      ] }));
    }
    for (const APP_ENV of ["local", "test"] as const) {
      expect(parseServerEnv({ ...base, APP_ENV, NOTIFICATIONS_DISCORD_API_ORIGIN: "http://127.0.0.1:9091" }).NOTIFICATIONS_DISCORD_API_ORIGIN)
        .toBe("http://127.0.0.1:9091");
    }
  });
  test("empty Discord settings count as absent", () => {
    const settings = { NOTIFICATIONS_DISCORD_CLIENT_ID: "100000000000000001", NOTIFICATIONS_DISCORD_CLIENT_SECRET: "FAKE-CLIENT-SECRET-MARKER",
      NOTIFICATIONS_DISCORD_GUILD_ID: "100000000000000002", NOTIFICATIONS_DISCORD_BOT_TOKEN: "FAKE-BOT-TOKEN-MARKER.HEADER-MARKER.SIGNATURE-MARKER-ONLY",
      NOTIFICATIONS_DISCORD_API_ORIGIN: "http://127.0.0.1:9091" };
    expect(parseServerEnv({ ...base, ...settings })).toMatchObject(settings);
    for (const value of ["", " \t "]) {
      const parsed = parseServerEnv({ ...base, NOTIFICATIONS_DISCORD_CLIENT_ID: value, NOTIFICATIONS_DISCORD_CLIENT_SECRET: value,
        NOTIFICATIONS_DISCORD_GUILD_ID: value, NOTIFICATIONS_DISCORD_BOT_TOKEN: value, NOTIFICATIONS_DISCORD_API_ORIGIN: value });
      for (const field of ["NOTIFICATIONS_DISCORD_CLIENT_ID", "NOTIFICATIONS_DISCORD_CLIENT_SECRET", "NOTIFICATIONS_DISCORD_GUILD_ID",
        "NOTIFICATIONS_DISCORD_BOT_TOKEN", "NOTIFICATIONS_DISCORD_API_ORIGIN"] as const) expect(parsed[field]).toBeUndefined();
    }
  });
  test("a malformed bot token is refused without echoing it", () => {
    for (const value of ["FAKE-BOT-TOKEN-MARKER", "FAKE-BOT-TOKEN-MARKER with whitespace", `${"A".repeat(50)}.B.C\n`, "A".repeat(201)]) {
      expectSafeValidationError({ ...base, NOTIFICATIONS_DISCORD_BOT_TOKEN: value }, "NOTIFICATIONS_DISCORD_BOT_TOKEN", "has an invalid format", value);
    }
    for (const [size, reason] of [[49, "is too short or too small"], [201, "is too long or too large"]] as const) {
      const value = `${"A".repeat(size - 4)}.B.C`;
      expectSafeValidationError({ ...base, NOTIFICATIONS_DISCORD_BOT_TOKEN: value }, "NOTIFICATIONS_DISCORD_BOT_TOKEN", reason, value);
    }
    for (const size of [50, 200]) {
      const value = `${"A".repeat(size - 4)}.B.C`;
      expect(parseServerEnv({ ...base, NOTIFICATIONS_DISCORD_BOT_TOKEN: value }).NOTIFICATIONS_DISCORD_BOT_TOKEN).toBe(value);
    }
  });
  test("NOTIFICATIONS_MODE defaults to disabled", () => {
    expect(shape.parse({})).toEqual({ NOTIFICATIONS_MODE: "disabled", NOTIFICATIONS_DISCORD_MODE: "disabled" });
    expect(parseServerEnv(base).NOTIFICATIONS_MODE).toBe("disabled");
    expect(resolveIncrementNineEnv({ ...shape.parse({}), COMMISSION_PAYMENTS_MODE: "disabled", APP_ENV: "test" }))
      .toMatchObject({ NOTIFICATIONS_MODE: "disabled", NOTIFICATIONS_DISCORD_MODE: "disabled" });
  });
  test.each(["true", " enabled", "", "on", "DISABLED"])("rejects values other than disabled and enabled: %j", (value) => {
    expect(() => shape.parse({ NOTIFICATIONS_MODE: value })).toThrow();
    expect(() => parseServerEnv({ ...base, NOTIFICATIONS_MODE: value })).toThrow("NOTIFICATIONS_MODE");
  });
  test.each(["manual_only", "sepay_optional"] as const)("refuses commission payments without notifications: %s", (payments) => {
    const failure = { field: "COMMISSION_PAYMENTS_MODE", reason: "requires NOTIFICATIONS_MODE=enabled" };
    const resolve = () => resolveIncrementNineEnv({ ...shape.parse({}), COMMISSION_PAYMENTS_MODE: payments, APP_ENV: "test" });
    expect(resolve).toThrow(IncrementNineConfigError);
    expect(resolve).toThrow(expect.objectContaining({ failures: [failure] }));
    expect(() => parseServerEnv({ ...base, ...storage, COMMISSION_PAYMENTS_MODE: payments, NOTIFICATIONS_MODE: "disabled" }))
      .toThrow(`${failure.field} ${failure.reason}`);
  });
  test.each(["disabled", "manual_only", "sepay_optional"] as const)("allows commission payments with notifications enabled: %s", (payments) => {
    expect(resolveIncrementNineEnv({ ...shape.parse({ NOTIFICATIONS_MODE: "enabled" }), COMMISSION_PAYMENTS_MODE: payments, APP_ENV: "test" }))
      .toMatchObject({ NOTIFICATIONS_MODE: "enabled", NOTIFICATIONS_DISCORD_MODE: "disabled" });
    expect(parseServerEnv({ ...base, ...storage, COMMISSION_PAYMENTS_MODE: payments, NOTIFICATIONS_MODE: "enabled" }))
      .toMatchObject({ COMMISSION_PAYMENTS_MODE: payments, NOTIFICATIONS_MODE: "enabled" });
  });
  test("local and CI defaults keep notifications disabled; production enables them by owner decision 2026-10-25", () => {
    const root = new URL("../../../", import.meta.url);
    expect(readFileSync(new URL(".env.example", root), "utf8")).toContain("NOTIFICATIONS_MODE=disabled");
    expect(readFileSync(new URL(".github/workflows/verify.yml", root), "utf8")).toMatch(/^  NOTIFICATIONS_MODE: disabled$/mu);
    const compose = readFileSync(new URL("compose.prod.yaml", root), "utf8");
    for (const name of ["web", "worker"]) {
      const service = compose.split(`\n  ${name}:`)[1]!.split(/\n  [a-z][a-z-]*:/u)[0]!;
      expect(service).toMatch(/^      NOTIFICATIONS_MODE: enabled\r?$/mu);
    }
  });
});
