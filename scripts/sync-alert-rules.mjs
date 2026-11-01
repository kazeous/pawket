import { spawn as nodeSpawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Release 3.2.4; the digest is the multi-arch index (linux/amd64 and linux/arm64).
const MIMIRTOOL_IMAGE =
  "grafana/mimirtool:3.2.4@sha256:abc0210ebadecaf0b07ef0801b80f670ac7b050a797b987f9ad45362ca85fb4a";
const NAMESPACE = "pawket";
const RULE_FILE_NAME = "pawket.mimir.yml";
const SETTINGS = [
  ["GRAFANA_RULER_URL", "MIMIR_ADDRESS"],
  ["GRAFANA_RULER_USER", "MIMIR_TENANT_ID"],
  ["GRAFANA_RULER_TOKEN", "MIMIR_API_KEY"],
];

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const rulesFile = resolve(repositoryRoot, "ops", "alerts", "pawket.rules.yml");

// Docker arguments only name the credential variables; their values reach mimirtool through the spawn environment.
export function buildSyncInvocation({ namespacedRulesDirectory }) {
  return [
    "run",
    "--rm",
    "--mount",
    `type=bind,source=${namespacedRulesDirectory},target=/rules,readonly`,
    ...SETTINGS.flatMap(([, name]) => ["-e", name]),
    MIMIRTOOL_IMAGE,
    "rules",
    "sync",
    // Never touch rule groups in other namespaces of the same tenant.
    `--namespaces=${NAMESPACE}`,
    `/rules/${RULE_FILE_NAME}`,
  ];
}

export async function syncAlertRules({ environment, spawn = nodeSpawn }) {
  if (SETTINGS.some(([source]) => !environment[source])) {
    console.log("::warning::Alert rule sync is not configured");
    return 0;
  }

  const directory = await mkdtemp(join(tmpdir(), "pawket-alert-sync-"));
  try {
    const rules = (await readFile(rulesFile, "utf8")).replace(/\r\n?/gu, "\n");
    await writeFile(join(directory, RULE_FILE_NAME), `namespace: ${NAMESPACE}\n${rules}`);
    const childEnvironment = {
      ...environment,
      ...Object.fromEntries(SETTINGS.map(([source, name]) => [name, environment[source]])),
    };
    return await new Promise((complete) => {
      const child = spawn("docker", buildSyncInvocation({ namespacedRulesDirectory: directory }), {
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
  if (process.argv.length !== 2) {
    console.error("Alert rule sync does not accept caller-provided paths.");
    process.exit(2);
  }
  process.exitCode = await syncAlertRules({ environment: process.env });
}
