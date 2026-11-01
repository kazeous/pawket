import { readFileSync } from "node:fs";

import { describe, expect, test } from "vitest";

const source = readFileSync(new URL("../../../ops/alerts/pawket.rules.yml", import.meta.url), "utf8").replace(/\r\n?/gu, "\n");

// Grafana Cloud's documented ruler default is 20 rules per group; Grafana-managed pending periods are whole intervals.
const MAXIMUM_RULES_PER_GROUP = 20;
const DURATION_UNIT_SECONDS: Record<string, number> = { ms: 0.001, s: 1, m: 60, h: 3_600, d: 86_400, w: 604_800, y: 31_536_000 };

function durationSeconds(duration: string): number {
  const parts = [...duration.matchAll(/(\d+)(ms|s|m|h|d|w|y)/gu)];
  expect(parts.map((part) => part[0]).join(""), `unparsed duration ${duration}`).toBe(duration);
  return parts.reduce((total, [, amount, unit]) => total + Number(amount) * DURATION_UNIT_SECONDS[unit!]!, 0);
}

function parseGroups() {
  const [preamble, ...blocks] = source.split(/^(?=  - name: )/mu);
  expect(preamble).toBe("groups:\n");
  return blocks.map((block) => ({
    name: /^  - name: (\S+)$/mu.exec(block)?.[1] ?? null,
    keys: [...block.matchAll(/^    ([a-z_]+):/gmu)].map((match) => match[1]),
    interval: /^    interval: (\S+)$/mu.exec(block)?.[1] ?? null,
    alerts: [...block.matchAll(/^      - alert: (\S+)$/gmu)].map((match) => match[1]!),
    durations: [...block.matchAll(/^        for: (\S+)$/gmu)].map((match) => match[1]!),
  }));
}

describe("Pawket alert rule groups", () => {
  test("every group is named, holds at most 20 rules and evaluates every minute without a limit", () => {
    // Catches a group the Grafana importer refuses (too many rules, or a limit field) or one that drifts off 1m.
    const groups = parseGroups();
    expect(groups.length).toBeGreaterThan(1);
    expect(new Set(groups.map((group) => group.name)).size).toBe(groups.length);
    for (const group of groups) {
      expect(group.name, "group name").toMatch(/^pawket-[a-z0-9-]+$/u);
      expect(group.keys, group.name!).toEqual(["interval", "rules"]);
      expect(group.interval, group.name!).toBe("1m");
      expect(group.alerts.length, group.name!).toBeGreaterThan(0);
      expect(group.alerts.length, group.name!).toBeLessThanOrEqual(MAXIMUM_RULES_PER_GROUP);
    }
    expect(source).not.toMatch(/^\s*limit:/mu);
    const everyAlert = [...source.matchAll(/^      - alert: (\S+)$/gmu)].map((match) => match[1]);
    expect(groups.flatMap((group) => group.alerts)).toEqual(everyAlert);
  });

  test("every pending period is absent or a whole number of minutes", () => {
    // Catches sub-minute `for` values that a 1m evaluation interval cannot honour, such as the old 3s outbox rules.
    const durations = parseGroups().flatMap((group) => group.durations);
    expect(durations.length).toBe([...source.matchAll(/^\s+for:/gmu)].length);
    for (const duration of durations) {
      const seconds = durationSeconds(duration);
      expect(seconds, duration).toBeGreaterThan(0);
      expect(seconds % 60, duration).toBe(0);
    }
  });

  test("the outbox and refund freshness rules tolerate a 60 second scrape", () => {
    // Catches thresholds that the newest scraped sample exceeds on a healthy worker.
    const rule = (name: string) => {
      const block = source.split(/^(?=      - alert: )/mu).find((candidate) => candidate.startsWith(`      - alert: ${name}\n`));
      expect(block, name).toBeDefined();
      return { expression: /^        expr: (.+)$/mu.exec(block!)?.[1], duration: /^        for: (\S+)$/mu.exec(block!)?.[1] };
    };
    expect(rule("PawketWorkerPollStale")).toEqual({ expression: 'pawket_worker_scan_healthy{scan="outbox"} == 0', duration: "2m" });
    expect(rule("PawketWorkerPollLastSuccessOverdue")).toEqual({
      expression: 'time() - pawket_worker_last_success_timestamp_seconds{scan="outbox"} > 180',
      duration: "2m",
    });
    expect(rule("PawketRefundLastSuccessOverdue")).toEqual({
      expression: 'time() - pawket_worker_last_success_timestamp_seconds{scan="refund"} > 300',
      duration: "1m",
    });
    expect(rule("PawketBackupHealthUnreadable").expression).toBe('pawket_backup_health_read_ok{job="pawket-worker"} == 0');
  });
});
