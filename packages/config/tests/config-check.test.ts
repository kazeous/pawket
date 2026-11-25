import { readFileSync } from "node:fs";

import { describe, expect, test } from "vitest";

import { runConfigCheck } from "../../../scripts/config-check.js";

const revision = "af05d661ef806fa7f2e3f63af12ad211e3d8b178";
// Distinctive synthetic values, so a leak of any of them into the output is detectable.
const secrets = {
  databasePassword: "synthetic-db-password-7319",
  metricsToken: "synthetic-metrics-token-0123456789abcdef",
  oidcClientSecret: "synthetic-oidc-client-secret-0123456789abcdef",
  piiKey: "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=",
  lookupKey: "AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI=",
  mediaAccessKey: "SYNTHETICMEDIAACCESSKEY",
  mediaSecretKey: "synthetic-media-secret-key-5521",
  smtpPassword: "synthetic-smtp-password-8842",
  discordClientSecret: "synthetic-discord-client-secret",
};

const productionEnvironment: Record<string, string> = {
  NODE_ENV: "production",
  APP_ENV: "production",
  APP_REVISION: revision,
  APP_BUILD_REVISION: revision,
  DATABASE_URL: `postgresql://pawket:${secrets.databasePassword}@postgres:5432/pawket`,
  VALKEY_URL: "redis://valkey:6379",
  METRICS_TOKEN: secrets.metricsToken,
  APP_BASE_URL: "https://pawket.example",
  AUTH_TRUSTED_ORIGINS: "https://pawket.example",
  PII_ACTIVE_KEY_ID: "pii-2026-08",
  PII_KEYRING_JSON: JSON.stringify({ "pii-2026-08": secrets.piiKey }),
  PII_LOOKUP_HMAC_KEY: secrets.lookupKey,
  SECURITY_EMAIL_ADAPTER: "smtp",
  SMTP_HOST: "smtp.pawket.example",
  SMTP_PORT: "587",
  SMTP_TLS_MODE: "starttls",
  SMTP_USERNAME: "pawket-mailer",
  SMTP_PASSWORD: secrets.smtpPassword,
  SMTP_FROM_EMAIL: "no-reply@pawket.example",
  SMTP_FROM_NAME: "Pawket",
  BOOTSTRAP_OWNER_EMAIL: "owner@pawket.example",
  VERIFICATION_DEPOSIT_AMOUNT_VND: "1000",
  OPERATING_BANK_BIN: "970436",
  OPERATING_BANK_ACCOUNT_NUMBER: "123456789",
  OPERATING_BANK_ACCOUNT_NAME: "PAWKET OPERATIONS",
  VN_BUSINESS_CALENDAR_VERSION: "vn-2026-approved-v1",
  VN_BUSINESS_HOLIDAYS: JSON.stringify(["2026-09-02"]),
  AUTH_USER_ABSOLUTE_TTL_SECONDS: "2592000",
  AUTH_USER_IDLE_TTL_SECONDS: "604800",
  AUTH_OWNER_ABSOLUTE_TTL_SECONDS: "43200",
  AUTH_OWNER_IDLE_TTL_SECONDS: "1800",
  AUTH_PRIMARY_STEP_UP_TTL_SECONDS: "900",
  AUTH_OWNER_TOTP_STEP_UP_TTL_SECONDS: "300",
  TIP_RECENT_AUTH_SECONDS: "900",
  TIP_TOTP_AUTH_SECONDS: "300",
  OIDC_ISSUER: "https://account.pawket.example/application/o/pawket/",
  OIDC_CLIENT_ID: "pawket-web",
  OIDC_CLIENT_SECRET: secrets.oidcClientSecret,
  OIDC_PROVIDER_REVISION: "authentik-2026-10",
  OIDC_ACCOUNT_PORTAL_URL: "https://account.pawket.example/if/user/",
  NOTIFICATIONS_MODE: "enabled",
  PUBLIC_MEDIA_S3_ENDPOINT: "https://s3.us-east-1.amazonaws.com",
  PUBLIC_MEDIA_S3_REGION: "us-east-1",
  PUBLIC_MEDIA_S3_ACCESS_KEY_ID: secrets.mediaAccessKey,
  PUBLIC_MEDIA_S3_SECRET_ACCESS_KEY: secrets.mediaSecretKey,
  PUBLIC_MEDIA_QUARANTINE_BUCKET: "pawket-media-quarantine",
  PUBLIC_MEDIA_DERIVATIVE_BUCKET: "pawket-media-derivatives",
  CREATOR_PUBLISHING_MODE: "disabled",
  TIP_PAYMENTS_MODE: "disabled",
  CREATOR_IDENTITY_MODE: "disabled",
  TRUST_ENFORCEMENT_MODE: "enabled",
};

// Full switch-on (owner decision 2026-11-21): every product switch in one deploy, identity and retention unchanged.
const fullSwitchOnValues = {
  CREATOR_PUBLISHING_MODE: "general_audience",
  TIP_PAYMENTS_MODE: "sepay_optional",
  COMMISSION_INTAKE_MODE: "enabled",
  COMMISSION_PAYMENTS_MODE: "sepay_optional",
  COMMISSION_FILES_MODE: "enabled",
  COMMISSION_FULFILLMENT_MODE: "enabled",
  COMMISSION_RESOLUTION_MODE: "enabled",
  TRUST_ENFORCEMENT_MODE: "enabled",
  SEPAY_INGRESS_MODE: "enabled",
};
const fullSwitchOnModes = Object.keys(fullSwitchOnValues);
const fullSwitchOnSettings: Record<string, string> = {
  SEPAY_ENVIRONMENT: "live",
  COMMISSION_RECENT_AUTH_SECONDS: "900",
  COMMISSION_TOTP_AUTH_SECONDS: "300",
  COMMISSION_FILES_S3_ENDPOINT: "https://files.storage.example",
  COMMISSION_FILES_S3_REGION: "ap-singapore-1",
  COMMISSION_FILES_S3_ACCESS_KEY_ID: "SYNTHETICFILESACCESSKEY",
  COMMISSION_FILES_S3_SECRET_ACCESS_KEY: "synthetic-files-secret-key-6613",
  COMMISSION_FILES_QUARANTINE_BUCKET: "pawket-files-quarantine",
  COMMISSION_FILES_CLEAN_BUCKET: "pawket-files-clean",
  COMMISSION_FILES_CLAMD_HOST: "clamd",
};

function check(args: string[], environment: Record<string, string | undefined>) {
  const out: string[] = [];
  const err: string[] = [];
  const code = runConfigCheck(args, environment, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out, err, printed: [...out, ...err].join("\n") };
}

function expectNoValues(printed: string, environment: Record<string, string | undefined>) {
  // Catches a value, or an error message that embeds one, reaching the container log or the operator's terminal.
  for (const value of [...Object.values(secrets), ...Object.values(environment)]) {
    if (value === undefined || value.length < 6 || /^[A-Z][A-Z0-9_]*$/u.test(value)) continue;
    if (["production", "enabled", "disabled", "general_audience", "manual_only", "starttls"].includes(value)) continue;
    expect(printed, value).not.toContain(value);
  }
}

describe("config check", () => {
  test("prints only ok and exits 0 for a valid deployed environment on web and on worker", () => {
    for (const service of ["web", "worker"]) {
      const result = check([`--service=${service}`], productionEnvironment);
      expect(result, service).toMatchObject({ code: 0, out: ["ok"], err: [] });
    }
  });

  test("prints ok for production commerce on web and worker while identity verification is disabled", () => {
    const environment = {
      ...productionEnvironment,
      CREATOR_PUBLISHING_MODE: "general_audience",
      TIP_PAYMENTS_MODE: "manual_only",
      COMMISSION_INTAKE_MODE: "enabled",
    };
    for (const service of ["web", "worker"]) {
      expect(check([`--service=${service}`], environment), service).toMatchObject({ code: 0, out: ["ok"], err: [] });
    }
  });

  test("prints ok on web and worker for the full switch-on modes read from compose", () => {
    // Catches a switch PR whose combined mode values the services would refuse at start (an outage, not a failed deploy).
    const compose = readFileSync(new URL("../../../compose.prod.yaml", import.meta.url), "utf8").replace(/\r\n/gu, "\n");
    for (const service of ["web", "worker"]) {
      const block = compose.split(/^  (?=[a-z][a-z0-9-]*:$)/mu).find((candidate) => candidate.startsWith(`${service}:\n`))!;
      const modes = Object.fromEntries(fullSwitchOnModes.map((key) => [key, block.match(new RegExp(`^      ${key}: ([a-z_]+)$`, "mu"))?.[1]]));
      expect(modes, service).toEqual(fullSwitchOnValues);
      const environment = { ...productionEnvironment, ...fullSwitchOnSettings, ...modes, CREATOR_IDENTITY_MODE: "disabled" };
      const result = check([`--service=${service}`], environment);
      expect(result, service).toMatchObject({ code: 0, out: ["ok"], err: [] });
      expectNoValues(result.printed, environment);
    }
  });

  test("walks the full switch-on dry run: each refusal names a setting, and fixing them in turn ends in ok", () => {
    // Catches the dry run passing on the presence check alone: the 3600-second commission step-up defaults exceed shorter
    // identity step-up lifetimes, files mode needs the whole storage set, SePay ingress an explicit environment. Refusals come
    // one settings area at a time, as the go-live runbook says, so this fixes what each round names and runs again.
    const filesSettings = Object.keys(fullSwitchOnSettings).filter((key) => key.startsWith("COMMISSION_FILES_"));
    const fixes: Record<string, string[]> = {
      SEPAY_INGRESS_MODE: ["SEPAY_ENVIRONMENT"],
      COMMISSION_RECENT_AUTH_SECONDS: ["COMMISSION_RECENT_AUTH_SECONDS"],
      COMMISSION_TOTP_AUTH_SECONDS: ["COMMISSION_TOTP_AUTH_SECONDS"],
    };
    for (const service of ["web", "worker"]) {
      const environment: Record<string, string | undefined> = { ...productionEnvironment, ...fullSwitchOnValues, CREATOR_IDENTITY_MODE: "disabled" };
      const refused = new Set<string>();
      for (let round = 0; round < 6; round += 1) {
        const result = check([`--service=${service}`], environment);
        if (result.code === 0) break;
        expect(result, `${service} round ${round}`).toMatchObject({ code: 1, out: [] });
        expectNoValues(result.printed, environment);
        for (const line of result.err) {
          const field = line.split(" ")[0]!;
          const keys = field.startsWith("COMMISSION_FILES_") ? filesSettings : fixes[field] ?? [];
          expect(keys, `${service}: no known fix for "${line}"`).not.toEqual([]);
          refused.add(field);
          for (const key of keys) environment[key] = fullSwitchOnSettings[key];
        }
      }
      expect(check([`--service=${service}`], environment), service).toMatchObject({ code: 0, out: ["ok"], err: [] });
      expect([...refused], service).toEqual(expect.arrayContaining([
        "SEPAY_INGRESS_MODE", "COMMISSION_RECENT_AUTH_SECONDS", "COMMISSION_TOTP_AUTH_SECONDS", "COMMISSION_FILES_S3_ENDPOINT",
      ]));
    }
  });

  test("refuses worker startup when identity verification is enabled without a provider", () => {
    const environment = { ...productionEnvironment, CREATOR_IDENTITY_MODE: "enabled" };
    expect(check(["--service=worker"], environment)).toMatchObject({
      code: 1,
      err: ["CREATOR_IDENTITY_MODE requires CREATOR_IDENTITY_PROVIDER and CREATOR_IDENTITY_WEBHOOK_SECRET"],
    });
  });

  test("the worker receives the optional creator identity settings from Compose", () => {
    const compose = readFileSync(new URL("../../../compose.prod.yaml", import.meta.url), "utf8").replace(/\r\n/gu, "\n");
    const worker = compose.split(/^  (?=[a-z][a-z0-9-]*:$)/mu).find((block) => block.startsWith("worker:\n"));
    expect(worker).toContain([
      "      CREATOR_IDENTITY_MODE: disabled",
      "      CREATOR_IDENTITY_PROVIDER: ${CREATOR_IDENTITY_PROVIDER:-}",
      "      CREATOR_IDENTITY_WEBHOOK_SECRET: ${CREATOR_IDENTITY_WEBHOOK_SECRET:-}",
    ].join("\n"));
  });

  test("lists each wave 1 storage refusal by field name and reason without any value", () => {
    // Catches OS-9 passing on presence alone while general_audience would refuse the values at switch-on.
    const environment = {
      ...productionEnvironment,
      CREATOR_PUBLISHING_MODE: "general_audience",
      PUBLIC_MEDIA_S3_ENDPOINT: "http://media-storage.internal.example:9000",
      PUBLIC_MEDIA_S3_REGION: "",
      PUBLIC_MEDIA_QUARANTINE_BUCKET: "pawket-media-shared",
      PUBLIC_MEDIA_DERIVATIVE_BUCKET: "pawket-media-shared",
    };
    for (const service of ["web", "worker"]) {
      const result = check([`--service=${service}`], environment);
      expect(result.code, service).toBe(1);
      expect(result.out, service).toEqual([]);
      expect(result.err, service).toEqual([
        "PUBLIC_MEDIA_S3_REGION is required when publishing is enabled",
        "PUBLIC_MEDIA_DERIVATIVE_BUCKET must differ from PUBLIC_MEDIA_QUARANTINE_BUCKET",
        "PUBLIC_MEDIA_S3_ENDPOINT must use HTTPS when deployed",
      ]);
      expectNoValues(result.printed, environment);
    }
    // The same values pass while publishing stays disabled, which is why production today proves nothing about them.
    expect(check(["--service=worker"], { ...environment, CREATOR_PUBLISHING_MODE: "disabled" })).toMatchObject({ code: 0, out: ["ok"] });
  });

  test("reports the tip step-up refusal that only manual_only raises", () => {
    // Catches a switch-on that would refuse the default 3600-second tip re-authentication window.
    const environment = { ...productionEnvironment, TIP_PAYMENTS_MODE: "manual_only", TIP_RECENT_AUTH_SECONDS: undefined };
    const result = check(["--service=worker"], environment);
    expect(result).toMatchObject({ code: 1, err: ["TIP_RECENT_AUTH_SECONDS requires and cannot exceed the primary identity step-up lifetime"] });
  });

  test("reports schema failures by setting name only", () => {
    const environment = {
      ...productionEnvironment,
      DATABASE_URL: `mysql://pawket:${secrets.databasePassword}@postgres:3306/pawket`,
      METRICS_TOKEN: "short-token-value",
      PUBLIC_MEDIA_QUARANTINE_BUCKET: "Pawket_Media_Quarantine",
    };
    const result = check(["--service=web"], environment);
    expect(result.code).toBe(1);
    expect(result.err).toEqual(
      expect.arrayContaining([
        "DATABASE_URL has an unsupported protocol",
        "METRICS_TOKEN is too short or too small",
        "PUBLIC_MEDIA_QUARANTINE_BUCKET has an invalid format",
      ]),
    );
    for (const line of result.err) expect(line).toMatch(/^[A-Z][A-Z0-9_]* [a-z]/u);
    expectNoValues(result.printed, environment);
  });

  test("checks each service the way it starts: web needs the full OIDC client and the Discord settings", () => {
    // Catches a dry run that passes for web while the web runtime would refuse to build.
    const withoutClientSecret = { ...productionEnvironment, OIDC_CLIENT_SECRET: "" };
    expect(check(["--service=web"], withoutClientSecret)).toMatchObject({ code: 1, err: ["OIDC_CLIENT_SECRET is missing or invalid"] });
    expect(check(["--service=worker"], withoutClientSecret)).toMatchObject({ code: 0, out: ["ok"] });

    const discordEnabled = { ...productionEnvironment, NOTIFICATIONS_DISCORD_MODE: "enabled", NOTIFICATIONS_DISCORD_CLIENT_SECRET: secrets.discordClientSecret };
    const web = check(["--service=web"], discordEnabled);
    expect(web.code).toBe(1);
    expect(web.err).toEqual([
      "NOTIFICATIONS_DISCORD_CLIENT_ID is required when Discord is enabled",
      "NOTIFICATIONS_DISCORD_GUILD_ID is required when Discord is enabled",
      "NOTIFICATIONS_DISCORD_BOT_TOKEN is required when Discord is enabled",
    ]);
    expect(check(["--service=worker"], discordEnabled)).toMatchObject({
      code: 1,
      err: ["NOTIFICATIONS_DISCORD_BOT_TOKEN is required when Discord is enabled"],
    });
    expectNoValues(web.printed, discordEnabled);
  });

  test("checks the worker's own start-time refusals: SMTP completeness and an insecure issuer", () => {
    const incompleteSmtp = { ...productionEnvironment, SMTP_PASSWORD: "" };
    expect(check(["--service=worker"], incompleteSmtp)).toMatchObject({
      code: 1,
      err: ["SECURITY_EMAIL_ADAPTER smtp requires the complete SMTP settings"],
    });
    expect(check(["--service=web"], incompleteSmtp)).toMatchObject({ code: 0, out: ["ok"] });

    const plainIssuer = { ...productionEnvironment, OIDC_ISSUER: "http://account.pawket.example/application/o/pawket/" };
    const worker = check(["--service=worker"], plainIssuer);
    expect(worker).toMatchObject({ code: 1, err: ["OIDC_ISSUER must be a plain https URL"] });
    expectNoValues(worker.printed, plainIssuer);
  });

  test("refuses anything but exactly one --service=web or --service=worker", () => {
    for (const args of [[], ["--service=migrate"], ["--service"], ["web"], ["--service=web", "--service=worker"]]) {
      const result = check(args, productionEnvironment);
      expect(result.code, args.join(" ")).toBe(2);
      expect(result.out).toEqual([]);
      expect(result.err).toEqual(["usage: node /app/dist/ops/config-check.mjs --service=web|worker"]);
    }
  });

  test("both the web and the worker image carry the bundled entry point", () => {
    // Catches OS-9 telling the owner to run a script that one of the running images does not contain.
    const dockerfile = readFileSync(new URL("../../../Dockerfile", import.meta.url), "utf8").replace(/\r\n?/gu, "\n");
    const stage = (name: string) => dockerfile.split(/^(?=FROM )/mu).find((block) => block.includes(` AS ${name}\n`)) ?? "";
    const copy = "COPY --from=build --chown=node:node /app/dist/ops/config-check.mjs ./dist/ops/config-check.mjs";
    expect(stage("web")).toMatch(/^WORKDIR \/app$/mu);
    expect(stage("worker")).toMatch(/^WORKDIR \/app$/mu);
    expect(stage("web")).toContain(copy);
    expect(stage("worker")).toContain(copy);
    expect(stage("migrate")).not.toContain("config-check");
    const tsup = readFileSync(new URL("../../../scripts/tsup.config.ts", import.meta.url), "utf8");
    expect(tsup).toContain('"config-check": "scripts/config-check.ts"');
  });
});
