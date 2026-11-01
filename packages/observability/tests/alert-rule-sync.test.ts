import { EventEmitter } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test, vi } from "vitest";

// @ts-expect-error The script is plain ESM without type declarations.
import { buildSyncInvocation, syncAlertRules } from "../../../scripts/sync-alert-rules.mjs";

const rulesText = readFileSync(new URL("../../../ops/alerts/pawket.rules.yml", import.meta.url), "utf8").replace(
  /\r\n?/gu,
  "\n",
);
const ruler = {
  GRAFANA_RULER_URL: "https://ruler.example.invalid",
  GRAFANA_RULER_USER: "123456",
  GRAFANA_RULER_TOKEN: "glc_synthetic_token_value",
};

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

describe("alert rule sync", () => {
  test("prefixes the rules with namespace pawket and passes credentials only through the environment", async () => {
    // Catches tokens in docker arguments or process listings, and a rule file the ruler would not file under pawket.
    let mounted = "";
    let written = "";
    const { spawn, calls } = fakeSpawn(0, (call) => {
      const mount = call.args[call.args.indexOf("--mount") + 1]!;
      mounted = /source=([^,]+)/u.exec(mount)![1]!;
      written = readFileSync(join(mounted, "pawket.mimir.yml"), "utf8");
    });
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const code = await syncAlertRules({ environment: { ...ruler }, spawn });
    log.mockRestore();

    expect(code).toBe(0);
    expect(calls).toHaveLength(1);
    const [{ command, args, options }] = calls as [Call];
    expect(command).toBe("docker");
    expect(options.shell).toBe(false);
    expect(written).toBe(`namespace: pawket\n${rulesText}`);
    expect(args.join(" ")).not.toContain(ruler.GRAFANA_RULER_TOKEN);
    expect(args.join(" ")).not.toContain(ruler.GRAFANA_RULER_URL);
    expect(args).toEqual(expect.arrayContaining(["-e", "MIMIR_ADDRESS", "-e", "MIMIR_TENANT_ID", "-e", "MIMIR_API_KEY"]));
    expect(args.filter((argument: string) => argument.startsWith("MIMIR_") && argument.includes("="))).toEqual([]);
    expect(options.env).toMatchObject({
      MIMIR_ADDRESS: ruler.GRAFANA_RULER_URL,
      MIMIR_TENANT_ID: ruler.GRAFANA_RULER_USER,
      MIMIR_API_KEY: ruler.GRAFANA_RULER_TOKEN,
    });
    expect(existsSync(mounted)).toBe(false);
  });

  test("skips with a warning when any ruler setting is missing", async () => {
    // Catches a failing main-branch build before the owner has added the GitHub secrets.
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    for (const missing of Object.keys(ruler)) {
      const { spawn } = fakeSpawn(0);
      const environment: Record<string, string> = { ...ruler, [missing]: "" };
      expect(await syncAlertRules({ environment, spawn })).toBe(0);
      expect(spawn).not.toHaveBeenCalled();
    }
    expect(log).toHaveBeenCalledWith("::warning::Alert rule sync is not configured");
    log.mockRestore();
  });

  test("propagates a mimirtool failure exit code", async () => {
    // Catches CI reporting success when the ruler rejected the rules.
    const { spawn } = fakeSpawn(3);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    expect(await syncAlertRules({ environment: { ...ruler }, spawn })).toBe(3);
    log.mockRestore();
  });

  test("builds a read-only mount of the namespaced rules directory with a pinned image", () => {
    const args: string[] = buildSyncInvocation({ namespacedRulesDirectory: "/tmp/rules-dir" });
    expect(args.slice(0, 2)).toEqual(["run", "--rm"]);
    expect(args).toContain("type=bind,source=/tmp/rules-dir,target=/rules,readonly");
    expect(args.some((argument) => /^grafana\/mimirtool:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/u.test(argument))).toBe(true);
    expect(args.slice(-4)).toEqual(["rules", "sync", "--namespaces=pawket", expect.stringMatching(/pawket\.mimir\.yml$/u)]);
  });
});
