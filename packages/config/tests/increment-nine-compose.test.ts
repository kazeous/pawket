import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const compose = readFileSync(new URL("../../../compose.prod.yaml", import.meta.url), "utf8").replace(/\r\n/gu, "\n");
const service = (name: string) => { const start = compose.indexOf(`\n  ${name}:\n`); const next = compose.slice(start + 1).search(/\n  [a-z][a-z0-9-]*:\n/u); return compose.slice(start, next < 0 ? undefined : start + 1 + next); };

describe("production compose for Discord notifications", () => {
  test("web and worker enable NOTIFICATIONS_DISCORD_MODE together with NOTIFICATIONS_MODE (owner decision 2026-10-25)", () => {
    for (const name of ["web", "worker"]) {
      // Discord delivery rides on Stage A notices, so a service never enables it alone (B8).
      expect(service(name)).toMatch(/^      NOTIFICATIONS_DISCORD_MODE: enabled$/mu);
      expect(service(name)).toMatch(/^      NOTIFICATIONS_MODE: enabled$/mu);
    }
    expect(readFileSync(new URL("../../../.env.example", import.meta.url), "utf8")).toMatch(/^NOTIFICATIONS_DISCORD_MODE=disabled\r?$/mu);
  });
  test("only web receives the client id, client secret and guild id", () => {
    for (const field of ["NOTIFICATIONS_DISCORD_CLIENT_ID", "NOTIFICATIONS_DISCORD_CLIENT_SECRET", "NOTIFICATIONS_DISCORD_GUILD_ID"]) {
      expect(service("web")).toContain(`      ${field}: \${${field}:-}`);
      expect(service("worker")).not.toContain(field);
    }
    for (const name of ["web", "worker"]) expect(service(name)).toContain("      NOTIFICATIONS_DISCORD_BOT_TOKEN: ${NOTIFICATIONS_DISCORD_BOT_TOKEN:-}");
  });
  test("no Discord setting uses required interpolation", () => {
    const settings = compose.match(/^      NOTIFICATIONS_DISCORD_[A-Z_]+:.*$/gmu) ?? [];
    expect(settings.length).toBeGreaterThan(2);
    expect(settings.some((line) => line.includes(":?"))).toBe(false);
    for (const line of settings.filter((value) => !value.includes("_MODE:"))) expect(line).toMatch(/: \$\{NOTIFICATIONS_DISCORD_[A-Z_]+:-\}$/u);
  });
});
