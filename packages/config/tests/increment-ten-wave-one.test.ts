import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const compose = readFileSync(new URL("../../../compose.prod.yaml", import.meta.url), "utf8").replace(/\r\n/gu, "\n");
const service = (name: string) => { const start = compose.indexOf(`\n  ${name}:\n`); const next = compose.slice(start + 1).search(/\n  [a-z][a-z0-9-]*:\n/u); return compose.slice(start, next < 0 ? undefined : start + 1 + next); };
const setting = (block: string, name: string) => block.match(new RegExp(`^ {6}${name}: (.+)$`, "mu"))?.[1];

describe("production compose for wave 1 switches", () => {
  test("web and worker run CREATOR_PUBLISHING_MODE=general_audience, TIP_PAYMENTS_MODE=manual_only and TRUST_ENFORCEMENT_MODE=enabled together", () => {
    for (const name of ["web", "worker"]) {
      const block = service(name);
      expect(setting(block, "CREATOR_PUBLISHING_MODE")).toBe("general_audience");
      expect(setting(block, "TIP_PAYMENTS_MODE")).toBe("manual_only");
      expect(setting(block, "TRUST_ENFORCEMENT_MODE")).toBe("enabled");
    }
    expect(compose.match(/^ {6}CREATOR_PUBLISHING_MODE: general_audience$/gmu)).toHaveLength(2);
    expect(compose.match(/^ {6}TIP_PAYMENTS_MODE: manual_only$/gmu)).toHaveLength(2);
    expect(compose.match(/^ {6}TRUST_ENFORCEMENT_MODE: enabled$/gmu)).toHaveLength(2);
  });
  test("every commission switch and SEPAY_INGRESS_MODE stay disabled and retention modes stay report_only", () => {
    const disabled = ["COMMISSION_INTAKE_MODE", "COMMISSION_PAYMENTS_MODE", "COMMISSION_FILES_MODE", "COMMISSION_FULFILLMENT_MODE", "COMMISSION_RESOLUTION_MODE", "SEPAY_INGRESS_MODE"];
    for (const name of ["web", "worker"]) {
      const block = service(name);
      for (const key of disabled) expect(setting(block, key), `${name} ${key}`).toBe("disabled");
      expect(setting(block, "COMMISSION_FILE_RETENTION_MODE") ?? "report_only").toBe("report_only");
      expect(setting(block, "PUBLIC_MEDIA_RETENTION_MODE") ?? "report_only").toBe("report_only");
    }
    expect(setting(service("worker"), "RETENTION_MODE") ?? "${RETENTION_MODE:-report_only}").toBe("${RETENTION_MODE:-report_only}");
    for (const key of [...disabled, "COMMISSION_FILE_RETENTION_MODE", "PUBLIC_MEDIA_RETENTION_MODE"]) {
      expect(compose.match(new RegExp(`^ {6}${key}: (?!disabled$|report_only$).*$`, "gmu")), key).toBeNull();
    }
  });
});
