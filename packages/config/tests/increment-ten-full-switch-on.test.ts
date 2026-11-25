import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const compose = readFileSync(new URL("../../../compose.prod.yaml", import.meta.url), "utf8").replace(/\r\n/gu, "\n");
const service = (name: string) => { const start = compose.indexOf(`\n  ${name}:\n`); if (start < 0) throw new Error(`compose has no ${name} service`); const next = compose.slice(start + 1).search(/\n  [a-z][a-z0-9-]*:\n/u); return compose.slice(start, next < 0 ? undefined : start + 1 + next); };
const setting = (block: string, name: string) => block.match(new RegExp(`^ {6}${name}: (.+)$`, "mu"))?.[1];

// Full switch-on (owner decision 2026-11-21, docs/decisions/active-decisions.md): every product switch in one deploy.
const switchedOn = {
  CREATOR_PUBLISHING_MODE: "general_audience",
  TIP_PAYMENTS_MODE: "sepay_optional",
  COMMISSION_INTAKE_MODE: "enabled",
  COMMISSION_PAYMENTS_MODE: "sepay_optional",
  COMMISSION_FILES_MODE: "enabled",
  COMMISSION_FULFILLMENT_MODE: "enabled",
  COMMISSION_RESOLUTION_MODE: "enabled",
  TRUST_ENFORCEMENT_MODE: "enabled",
  SEPAY_INGRESS_MODE: "enabled",
} as const;

describe("production compose for the full switch-on", () => {
  test("web and worker run every product switch with the same approved value", () => {
    for (const name of ["web", "worker"]) {
      const block = service(name);
      for (const [key, value] of Object.entries(switchedOn)) expect(setting(block, key), `${name} ${key}`).toBe(value);
    }
    for (const [key, value] of Object.entries(switchedOn)) {
      expect(compose.match(new RegExp(`^ {6}${key}: ${value}$`, "gmu")), key).toHaveLength(2);
      expect(compose.match(new RegExp(`^ {6}${key}: `, "gmu")), key).toHaveLength(2);
    }
  });

  test("identity verification stays disabled, notifications stay enabled and retention stays report_only", () => {
    // Identity: owner decision 2026-11-24 (Jira PAW-150). Retention: report_only until backups and NOTIF-7 (2026-11-21).
    for (const name of ["web", "worker"]) {
      const block = service(name);
      expect(setting(block, "CREATOR_IDENTITY_MODE"), name).toBe("disabled");
      expect(setting(block, "NOTIFICATIONS_MODE"), name).toBe("enabled");
      expect(setting(block, "NOTIFICATIONS_DISCORD_MODE"), name).toBe("enabled");
      for (const key of ["COMMISSION_FILE_RETENTION_MODE", "PUBLIC_MEDIA_RETENTION_MODE"]) expect(setting(block, key), `${name} ${key}`).toBe("report_only");
    }
    expect(setting(service("worker"), "RETENTION_MODE")).toBe("${RETENTION_MODE:-report_only}");
    expect(compose.match(/^ {6}CREATOR_IDENTITY_MODE: (?!disabled$).*$/gmu)).toBeNull();
    expect(compose.match(/^ {6}(?:COMMISSION_FILE|PUBLIC_MEDIA)_RETENTION_MODE: (?!report_only$).*$/gmu)).toBeNull();
  });

  test("the commission step-up lifetimes can be set in Coolify and default to the previous 3600 seconds", () => {
    // Lets a dry-run refusal against shorter identity step-up lifetimes be fixed in Coolify without a code change.
    for (const name of ["web", "worker"]) {
      const block = service(name);
      expect(setting(block, "COMMISSION_RECENT_AUTH_SECONDS"), name).toBe("${COMMISSION_RECENT_AUTH_SECONDS:-3600}");
      expect(setting(block, "COMMISSION_TOTP_AUTH_SECONDS"), name).toBe("${COMMISSION_TOTP_AUTH_SECONDS:-3600}");
    }
  });
});
