import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, test, vi } from "vitest";

// @ts-expect-error The script is plain ESM without type declarations.
import { buildSyncInvocation, parseSyncArguments, syncAlertRules } from "../../../scripts/sync-alert-rules.mjs";

const rulesText = readFileSync(new URL("../../../ops/alerts/pawket.rules.yml", import.meta.url), "utf8").replace(
  /\r\n?/gu,
  "\n",
);
const scriptPath = fileURLToPath(new URL("../../../scripts/sync-alert-rules.mjs", import.meta.url));
const alerting = {
  GRAFANA_ALERTING_URL: "https://pawket-synthetic.grafana.example.invalid/",
  GRAFANA_ALERTING_TOKEN: "glsa_synthetic_service_account_token",
  GRAFANA_ALERTING_DATASOURCE_UID: "synthetic-prometheus-uid",
};
const secretValues = Object.values(alerting);

type Call = { command: string; args: string[]; options: { env: Record<string, string>; shell: boolean } };

function fakeSpawn(exitCode: number, inspect?: (call: Call) => void) {
  const calls: Call[] = [];
  const spawn = vi.fn((command: string, args: string[], options: Call["options"]) => {
    const call = { command, args, options };
    calls.push(call);
    inspect?.(call);
    const child = new EventEmitter();
    queueMicrotask(() => child.emit("close", exitCode));
    return child;
  });
  return { spawn, calls };
}

async function syncAndCapture(deliveryTest?: "on" | "off") {
  let mounted = "";
  let written = "";
  const { spawn, calls } = fakeSpawn(0, (call) => {
    const mount = call.args[call.args.indexOf("--mount") + 1]!;
    mounted = /source=([^,]+)/u.exec(mount)![1]!;
    written = readFileSync(join(mounted, "pawket.mimir.yml"), "utf8");
  });
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  const code = await syncAlertRules({ environment: { ...alerting }, spawn, ...(deliveryTest ? { deliveryTest } : {}) });
  log.mockRestore();
  return { code, calls, mounted, written };
}

function expectCredentialsOnlyInEnvironment(call: Call) {
  // Catches tokens, the stack URL or the data source uid in docker arguments or process listings.
  for (const value of [...secretValues, alerting.GRAFANA_ALERTING_URL.replace(/\/$/u, "")]) {
    expect(call.args.join(" ")).not.toContain(value);
  }
  expect(call.args).toEqual(
    expect.arrayContaining(["-e", "MIMIR_ADDRESS", "-e", "MIMIR_TENANT_ID", "-e", "MIMIR_AUTH_TOKEN", "-e", "MIMIR_EXTRA_HEADERS"]),
  );
  expect(call.args).not.toContain("MIMIR_API_KEY");
  expect(call.args.filter((argument) => argument.startsWith("MIMIR_") && argument.includes("="))).toEqual([]);
  expect(call.args.join(" ")).not.toMatch(/X-Disable-Provenance/iu);
  expect(call.options.shell).toBe(false);
  expect(call.options.env).toMatchObject({
    MIMIR_ADDRESS: "https://pawket-synthetic.grafana.example.invalid/api/convert/",
    MIMIR_TENANT_ID: "1",
    MIMIR_AUTH_TOKEN: alerting.GRAFANA_ALERTING_TOKEN,
    MIMIR_EXTRA_HEADERS: `X-Grafana-Alerting-Datasource-UID=${alerting.GRAFANA_ALERTING_DATASOURCE_UID}`,
  });
  expect(call.options.env.MIMIR_EXTRA_HEADERS).not.toMatch(/X-Disable-Provenance/iu);
}

describe("alert rule sync", () => {
  test("syncs namespace pawket through the Grafana conversion API with credentials only in the environment", async () => {
    // Catches a rule file the importer would not file under pawket, or a sync that touches other namespaces.
    const { code, calls, mounted, written } = await syncAndCapture();

    expect(code).toBe(0);
    expect(calls).toHaveLength(1);
    const [call] = calls as [Call];
    expect(call.command).toBe("docker");
    expect(written).toBe(`namespace: pawket\n${rulesText}`);
    expect(call.args.slice(-5)).toEqual([
      "rules",
      "sync",
      "--concurrency=1",
      "--namespaces=pawket",
      expect.stringMatching(/pawket\.mimir\.yml$/u),
    ]);
    expectCredentialsOnlyInEnvironment(call);
    expect(existsSync(mounted)).toBe(false);
  });

  test("delivery test on syncs only the delivery-test namespace with one always-firing warning rule", async () => {
    // Catches a delivery test that proves a different notification path than the repository rules use.
    const { code, calls, mounted, written } = await syncAndCapture("on");

    expect(code).toBe(0);
    const [call] = calls as [Call];
    expect(call.args.slice(-5)).toEqual([
      "rules",
      "sync",
      "--concurrency=1",
      "--namespaces=pawket-delivery-test",
      expect.stringMatching(/pawket\.mimir\.yml$/u),
    ]);
    expect(call.args).not.toContain("--namespaces=pawket");
    expect(written.startsWith("namespace: pawket-delivery-test\ngroups:\n")).toBe(true);
    expect([...written.matchAll(/^  - name: /gmu)]).toHaveLength(1);
    expect(written).toMatch(/^    interval: 1m$/mu);
    expect([...written.matchAll(/^      - alert: (\S+)$/gmu)].map((match) => match[1])).toEqual(["PawketDeliveryTest"]);
    expect(written).toMatch(/^        expr: vector\(1\)$/mu);
    expect(written).toMatch(/^          severity: warning$/mu);
    expect(written).toMatch(/^          summary: \S.+$/mu);
    expect(written).not.toMatch(/^\s+for:/mu);
    expect(written).not.toMatch(/^\s+limit:/mu);
    expectCredentialsOnlyInEnvironment(call);
    expect(existsSync(mounted)).toBe(false);
  });

  test("delivery test off syncs the delivery-test namespace with no groups so the rule is deleted", async () => {
    // Catches a leftover always-firing rule after the test, or an off switch that empties namespace pawket.
    const { code, calls, written } = await syncAndCapture("off");

    expect(code).toBe(0);
    const [call] = calls as [Call];
    expect(call.args.slice(-3, -1)).toEqual(["--concurrency=1", "--namespaces=pawket-delivery-test"]);
    expect(written).toBe("namespace: pawket-delivery-test\ngroups: []\n");
    expectCredentialsOnlyInEnvironment(call);
  });

  test("skips with a warning when any alerting setting is missing, in every mode", async () => {
    // Catches a failing main-branch build before the owner has added the GitHub secrets.
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    for (const deliveryTest of [undefined, "on", "off"] as const) {
      for (const missing of Object.keys(alerting)) {
        const { spawn } = fakeSpawn(0);
        const environment: Record<string, string> = { ...alerting, [missing]: "" };
        expect(await syncAlertRules({ environment, spawn, ...(deliveryTest ? { deliveryTest } : {}) })).toBe(0);
        expect(spawn).not.toHaveBeenCalled();
      }
    }
    expect(log).toHaveBeenCalledWith("::warning::Alert rule sync is not configured");
    log.mockRestore();
  });

  test("ignores the retired ruler settings", async () => {
    // Catches a sync that still runs against the deprecated data source-managed ruler.
    const { spawn } = fakeSpawn(0);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const retired = { GRAFANA_RULER_URL: "https://ruler.example.invalid", GRAFANA_RULER_USER: "123", GRAFANA_RULER_TOKEN: "glc_x" };
    expect(await syncAlertRules({ environment: retired, spawn })).toBe(0);
    expect(spawn).not.toHaveBeenCalled();
    log.mockRestore();
  });

  test("propagates a mimirtool failure exit code", async () => {
    // Catches CI reporting success when Grafana rejected the rules.
    const { spawn } = fakeSpawn(3);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    expect(await syncAlertRules({ environment: { ...alerting }, spawn })).toBe(3);
    log.mockRestore();
  });

  test("builds a read-only mount of the namespaced rules directory with a pinned image", () => {
    const args: string[] = buildSyncInvocation({ namespacedRulesDirectory: "/tmp/rules-dir" });
    expect(args.slice(0, 2)).toEqual(["run", "--rm"]);
    expect(args).toContain("type=bind,source=/tmp/rules-dir,target=/rules,readonly");
    expect(args.some((argument) => /^grafana\/mimirtool:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/u.test(argument))).toBe(true);
    expect(args.slice(-5)).toEqual(["rules", "sync", "--concurrency=1", "--namespaces=pawket", expect.stringMatching(/pawket\.mimir\.yml$/u)]);
  });

  test("accepts no argument or exactly one delivery-test switch", () => {
    // Catches caller-provided paths or namespaces reaching mimirtool.
    expect(parseSyncArguments([])).toEqual({ deliveryTest: undefined });
    expect(parseSyncArguments(["--delivery-test=on"])).toEqual({ deliveryTest: "on" });
    expect(parseSyncArguments(["--delivery-test=off"])).toEqual({ deliveryTest: "off" });
    for (const rejected of [
      ["--"],
      ["--", "--delivery-test=on"],
      ["--delivery-test"],
      ["--delivery-test=yes"],
      ["--delivery-test=on", "--delivery-test=off"],
      ["C:\\untrusted-rules"],
      ["--namespaces=other"],
    ]) {
      expect(parseSyncArguments(rejected), rejected.join(" ")).toBeNull();
    }
  });

  test("the command line exits 2 on any other argument and skips without settings", () => {
    // Catches the entry point ignoring a mistyped switch and syncing the repository rules instead.
    const environment = { ...process.env };
    for (const name of Object.keys(alerting)) delete environment[name];
    const rejected = spawnSync(process.execPath, [scriptPath, "--delivery-test=maybe"], { env: environment, encoding: "utf8" });
    expect(rejected.status).toBe(2);
    const skipped = spawnSync(process.execPath, [scriptPath, "--delivery-test=on"], { env: environment, encoding: "utf8" });
    expect(skipped.status).toBe(0);
    expect(skipped.stdout).toContain("::warning::Alert rule sync is not configured");
  });
});
