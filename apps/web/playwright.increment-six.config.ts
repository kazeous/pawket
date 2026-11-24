import path from "node:path";
import { defineConfig } from "@playwright/test";
import base from "./playwright.config";
import { browserDatabaseConfiguration, browserDatabaseUrl } from "./tests/increment-three-database";
const fakeModule = new URL("../../scripts/testing/fake-discord-server.mjs", import.meta.url).href;
const { FAKE_DISCORD } = await import(fakeModule) as { FAKE_DISCORD: Readonly<{ clientId: string; clientSecret: string; guildId: string; botToken: string }> };
if (browserDatabaseConfiguration.targetDatabaseName !== "pawket_increment6_commissions_browser") throw new Error("Increment 6 requires its dedicated disposable browser database");
export default defineConfig({ ...base, globalSetup: "./tests/increment-six-global-setup.ts", testMatch: ["commission-journey.playwright.ts", "commission-reference-files.playwright.ts", "commission-fulfillment.playwright.ts", "commission-resolution.playwright.ts", "trust-enforcement.playwright.ts", "notifications.playwright.ts", "notifications-discord.playwright.ts", "commission-browse.playwright.ts"], testIgnore: [], timeout: 60_000,
  fullyParallel: false, workers: 1, outputDir: path.resolve(import.meta.dirname, ".playwright-artifacts", "increment-six"),
  use: { ...base.use, baseURL: "http://127.0.0.1:4181", locale: "vi-VN", colorScheme: "light", contextOptions: { reducedMotion: "reduce" }, extraHTTPHeaders: { "x-real-ip": "127.0.0.1" } },
  // Port 4190 is on the Fetch standard's blocked-port list, so the web server's fetch to the fake must use another port.
  webServer: [{ command: "node ../../scripts/testing/fake-discord-server.mjs --port 4191", url: "http://127.0.0.1:4191/__fake/health", reuseExistingServer: false }, ...([4181, 4182] as const).map((port) => ({
    command: `node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}/sign-in`, reuseExistingServer: false, timeout: 120_000,
    env: { ...(base.webServer && !Array.isArray(base.webServer) ? base.webServer.env : {}),
      DATABASE_URL: browserDatabaseUrl, APP_BASE_URL: `http://127.0.0.1:${port}`, AUTH_TRUSTED_ORIGINS: `http://127.0.0.1:${port}`,
      VALKEY_URL: process.env.TEST_VALKEY_URL ?? "redis://127.0.0.1:16379/0", CREATOR_PUBLISHING_MODE: "general_audience", PUBLIC_MEDIA_RETENTION_MODE: "report_only",
      TIP_PAYMENTS_MODE: "disabled", COMMISSION_INTAKE_MODE: port === 4181 ? "enabled" : "disabled", COMMISSION_PAYMENTS_MODE: port === 4181 ? "manual_only" : "disabled",
      NOTIFICATIONS_MODE: port === 4181 ? "enabled" : "disabled",
      NOTIFICATIONS_DISCORD_MODE: port === 4181 ? "enabled" : "disabled",
      NOTIFICATIONS_DISCORD_API_ORIGIN: "http://127.0.0.1:4191",
      NOTIFICATIONS_DISCORD_CLIENT_ID: FAKE_DISCORD.clientId, NOTIFICATIONS_DISCORD_CLIENT_SECRET: FAKE_DISCORD.clientSecret,
      NOTIFICATIONS_DISCORD_GUILD_ID: FAKE_DISCORD.guildId, NOTIFICATIONS_DISCORD_BOT_TOKEN: FAKE_DISCORD.botToken,
      COMMISSION_FILES_MODE: port === 4181 ? "enabled" : "disabled",
      COMMISSION_FULFILLMENT_MODE: port === 4181 ? "enabled" : "disabled",
      COMMISSION_RESOLUTION_MODE: port === 4181 ? "enabled" : "disabled",
      TRUST_ENFORCEMENT_MODE: "enabled",
      COMMISSION_FILES_S3_ENDPOINT: process.env.COMMISSION_FILES_S3_ENDPOINT ?? "http://127.0.0.1:9090", COMMISSION_FILES_S3_REGION: "us-east-1",
      COMMISSION_FILES_S3_ACCESS_KEY_ID: process.env.COMMISSION_FILES_S3_ACCESS_KEY_ID ?? "local-commission-files-key", COMMISSION_FILES_S3_SECRET_ACCESS_KEY: process.env.COMMISSION_FILES_S3_SECRET_ACCESS_KEY ?? "local-commission-files-secret",
      COMMISSION_FILES_QUARANTINE_BUCKET: process.env.COMMISSION_FILES_QUARANTINE_BUCKET ?? "pawket-commission-quarantine", COMMISSION_FILES_CLEAN_BUCKET: process.env.COMMISSION_FILES_CLEAN_BUCKET ?? "pawket-commission-clean", COMMISSION_FILES_S3_FORCE_PATH_STYLE: "true",
      COMMISSION_REQUEST_LIMIT: "100", COMMISSION_COMMAND_LIMIT: "1000", COMMISSION_READ_LIMIT: "2000",
    },
  }))],
});
