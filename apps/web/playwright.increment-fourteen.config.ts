import path from "node:path";
import { defineConfig } from "@playwright/test";

import base from "./playwright.config";
import { browserDatabaseConfiguration } from "./tests/increment-three-database";

if (browserDatabaseConfiguration.targetDatabaseName !== "pawket_increment14_identity_browser") {
  throw new Error("Increment 14 requires its dedicated disposable browser database");
}

const origin = "http://127.0.0.1:4184";
const webServer = base.webServer;
if (!webServer || Array.isArray(webServer)) throw new Error("Missing base browser web server configuration");

export default defineConfig({
  ...base,
  testMatch: "**/creator-identity.playwright.ts",
  testIgnore: [],
  timeout: 120_000,
  expect: { timeout: 30_000 },
  outputDir: path.resolve(import.meta.dirname, ".playwright-artifacts", "increment-fourteen"),
  use: { ...base.use, baseURL: origin, locale: "vi-VN", actionTimeout: 20_000 },
  webServer: {
    ...webServer,
    command: "node node_modules/next/dist/bin/next dev --webpack --hostname 127.0.0.1 --port 4184",
    url: `${origin}/creator/apply`,
    env: {
      ...webServer.env,
      APP_BASE_URL: origin,
      AUTH_TRUSTED_ORIGINS: origin,
      CREATOR_IDENTITY_MODE: "enabled",
      CREATOR_IDENTITY_PROVIDER: "fake",
      CREATOR_IDENTITY_WEBHOOK_SECRET: "ci-only-fake-identity-webhook-secret-0000",
    },
  },
});
