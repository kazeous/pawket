import { spawn as nodeSpawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Release 3.2.4; the digest is the multi-arch index (linux/amd64 and linux/arm64).
const MIMIRTOOL_IMAGE =
  "grafana/mimirtool:3.2.4@sha256:abc0210ebadecaf0b07ef0801b80f670ac7b050a797b987f9ad45362ca85fb4a";
const NAMESPACE = "pawket";
const DELIVERY_TEST_NAMESPACE = "pawket-delivery-test";
const RULE_FILE_NAME = "pawket.mimir.yml";
const SETTINGS = ["GRAFANA_ALERTING_URL", "GRAFANA_ALERTING_TOKEN", "GRAFANA_ALERTING_DATASOURCE_UID"];
const MIMIR_VARIABLES = ["MIMIR_ADDRESS", "MIMIR_TENANT_ID", "MIMIR_AUTH_TOKEN", "MIMIR_EXTRA_HEADERS"];
const DELIVERY_TEST_RULES = [
  "groups:",
  "  - name: pawket-delivery-test",
  "    interval: 1m",
  "    rules:",
  "      - alert: PawketDeliveryTest",
  "        expr: vector(1)",
  "        labels:",
  "          severity: warning",
  "        annotations:",
  "          summary: Pawket alert delivery test; it resolves when the delivery test is switched off",
  "",
].join("\n");

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const rulesFile = resolve(repositoryRoot, "ops", "alerts", "pawket.rules.yml");

// No argument syncs the repository rules; `--delivery-test=on|off` adds or deletes the one delivery-test rule.
export function parseSyncArguments(args) {
  if (args.length === 0) return { deliveryTest: undefined };
  if (args.length === 1 && (args[0] === "--delivery-test=on" || args[0] === "--delivery-test=off")) {
    return { deliveryTest: args[0].slice("--delivery-test=".length) };
  }
  return null;
}

// Docker arguments only name the credential variables; their values reach mimirtool through the spawn environment.
export function buildSyncInvocation({ namespacedRulesDirectory, namespace = NAMESPACE }) {
  return [
    "run",
    "--rm",
    "--mount",
    `type=bind,source=${namespacedRulesDirectory},target=/rules,readonly`,
    ...MIMIR_VARIABLES.flatMap((name) => ["-e", name]),
    MIMIRTOOL_IMAGE,
    "rules",
    "sync",
    // Grafana's conversion API refuses concurrent rule group writes.
    "--concurrency=1",
    // Never touch rule groups in other namespaces of the same stack.
    `--namespaces=${namespace}`,
    `/rules/${RULE_FILE_NAME}`,
  ];
}

// Grafana-managed alerting imports Prometheus rules through <grafana-url>/api/convert/ as tenant 1.
function mimirEnvironment(environment) {
  return {
    MIMIR_ADDRESS: `${environment.GRAFANA_ALERTING_URL.replace(/\/+$/u, "")}/api/convert/`,
    MIMIR_TENANT_ID: "1",
    MIMIR_AUTH_TOKEN: environment.GRAFANA_ALERTING_TOKEN,
    MIMIR_EXTRA_HEADERS: `X-Grafana-Alerting-Datasource-UID=${environment.GRAFANA_ALERTING_DATASOURCE_UID}`,
  };
}

async function ruleFileFor(deliveryTest) {
  if (deliveryTest === "on") return `namespace: ${DELIVERY_TEST_NAMESPACE}\n${DELIVERY_TEST_RULES}`;
  // An empty namespace makes the sync delete every group in it.
  if (deliveryTest === "off") return `namespace: ${DELIVERY_TEST_NAMESPACE}\ngroups: []\n`;
  const rules = (await readFile(rulesFile, "utf8")).replace(/\r\n?/gu, "\n");
  return `namespace: ${NAMESPACE}\n${rules}`;
}

export async function syncAlertRules({ environment, spawn = nodeSpawn, deliveryTest }) {
  if (SETTINGS.some((name) => !environment[name])) {
    console.log("::warning::Alert rule sync is not configured");
    return 0;
  }

  const namespace = deliveryTest === undefined ? NAMESPACE : DELIVERY_TEST_NAMESPACE;
  const directory = await mkdtemp(join(tmpdir(), "pawket-alert-sync-"));
  try {
    await writeFile(join(directory, RULE_FILE_NAME), await ruleFileFor(deliveryTest));
    const childEnvironment = { ...environment, ...mimirEnvironment(environment) };
    return await new Promise((complete) => {
      const child = spawn("docker", buildSyncInvocation({ namespacedRulesDirectory: directory, namespace }), {
        env: childEnvironment,
        stdio: "inherit",
        shell: false,
      });
      child.on("error", () => {
        console.error("Alert rule sync could not start Docker.");
        complete(1);
      });
      child.on("close", (code) => complete(code ?? 1));
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : undefined;
if (invokedPath === import.meta.url) {
  const parsed = parseSyncArguments(process.argv.slice(2));
  if (parsed === null) {
    console.error("usage: corepack pnpm alerts:sync [--delivery-test=on | --delivery-test=off]");
    process.exit(2);
  }
  process.exitCode = await syncAlertRules({ environment: process.env, deliveryTest: parsed.deliveryTest });
}
