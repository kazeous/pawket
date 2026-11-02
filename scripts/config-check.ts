import { missingDiscordWebSettings } from "../apps/web/src/platform/discord-settings.js";
import { createWorkerCommissionFilesConfiguration } from "../apps/worker/src/commission-files-config.js";
import { createWorkerDiscordConfiguration } from "../apps/worker/src/notification-wiring.js";
import { createWorkerPublicMediaConfiguration } from "../apps/worker/src/public-media-cleanup-config.js";
import { createSecurityEmailSenderFromEnv } from "../apps/worker/src/security-email.js";
import {
  parseOidcEnv,
  parseOidcSessionEnv,
  parseServerEnv,
  ServerEnvConfigError,
  type ServerEnv,
} from "../packages/config/src/index.js";

// Read-only dry run of the configuration a service checks at start, before it connects to anything. Prints `ok`, or one
// line per refusal naming the setting and a fixed reason; never a value and never an error message.
type Environment = NodeJS.ProcessEnv | Record<string, string | undefined>;
type Service = "web" | "worker";
type Output = Readonly<{ out: (line: string) => void; err: (line: string) => void }>;

const usage = "usage: node /app/dist/ops/config-check.mjs --service=web|worker";
const settingNamePattern = /^[A-Z][A-Z0-9_]*$/u;

function settingName(field: string): string {
  const name = field.split(".")[0] ?? "";
  return settingNamePattern.test(name) ? name : "environment";
}

function oidcFailures(error: unknown): string[] {
  const message = error instanceof Error ? error.message : "";
  const fields = /^Invalid OIDC configuration: (.+)$/u.exec(message)?.[1];
  if (fields) return fields.split(", ").map((field) => `${settingName(field)} is missing or invalid`);
  if (message === "Invalid OIDC issuer configuration") return ["OIDC_ISSUER must be a plain https URL"];
  if (message === "Invalid OIDC endpoint configuration") {
    return ["OIDC_ISSUER must be a plain https URL on the origin of OIDC_ACCOUNT_PORTAL_URL, and APP_BASE_URL a plain https origin"];
  }
  return ["OIDC settings could not be checked"];
}

// The worker's own start-time refusals in apps/worker/src/index.ts; none of them opens a connection.
function workerRefusals(env: ServerEnv): Array<readonly [string, () => unknown]> {
  return [
    ["PUBLIC_MEDIA_RETENTION_MODE must be report_only in the worker", () => createWorkerPublicMediaConfiguration(env)],
    ["NOTIFICATIONS_DISCORD_BOT_TOKEN is required when Discord is enabled", () => createWorkerDiscordConfiguration(env)],
    [
      "COMMISSION_FILES_MODE enabled requires the worker COMMISSION_FILES_S3_* settings and COMMISSION_FILES_CLAMD_HOST",
      () => createWorkerCommissionFilesConfiguration(env),
    ],
    [
      "SECURITY_EMAIL_ADAPTER smtp requires the complete SMTP settings",
      // The real factory only builds a transport object; this one never sends.
      () => createSecurityEmailSenderFromEnv({ env, createTransport: () => ({ sendMail: async () => undefined }) }),
    ],
  ];
}

export function checkConfiguration(service: Service, input: Environment): string[] {
  let env: ServerEnv;
  try {
    env = parseServerEnv(input);
  } catch (error) {
    if (error instanceof ServerEnvConfigError) {
      return error.failures.map(({ field, reason }) => `${settingName(field)} ${reason}`);
    }
    return ["environment could not be checked"];
  }

  const failures: string[] = [];
  try {
    if (service === "web") parseOidcEnv(input, env.APP_BASE_URL);
    else parseOidcSessionEnv(input);
  } catch (error) {
    failures.push(...oidcFailures(error));
  }
  if (service === "web") {
    failures.push(...missingDiscordWebSettings(env).map((field) => `${field} is required when Discord is enabled`));
  } else {
    for (const [line, refusal] of workerRefusals(env)) {
      try {
        refusal();
      } catch {
        failures.push(line);
      }
    }
  }
  return failures;
}

export function runConfigCheck(args: readonly string[], input: Environment, output: Output): number {
  const service = args.length === 1 ? /^--service=(web|worker)$/u.exec(args[0] ?? "")?.[1] : undefined;
  if (service !== "web" && service !== "worker") {
    output.err(usage);
    return 2;
  }
  const failures = checkConfiguration(service, input);
  if (failures.length === 0) {
    output.out("ok");
    return 0;
  }
  for (const line of failures) output.err(line);
  return 1;
}

// Runs only as the bundled dist/ops/config-check.mjs; importing the module (the tests do) runs nothing.
if (/(?:^|[\\/])config-check\.mjs$/u.test(process.argv[1] ?? "")) {
  process.exitCode = runConfigCheck(process.argv.slice(2), process.env, {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  });
}
