import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "drizzle-kit";

const databaseDirectory = dirname(fileURLToPath(import.meta.url));
const databaseCwd = resolve(process.cwd()) === databaseDirectory;
const schemaPath = (name: string) => databaseCwd ? `./src/schema/${name}` : `./packages/database/src/schema/${name}`;

export default defineConfig({
  dialect: "postgresql",
  out: databaseCwd ? "./migrations" : "./packages/database/migrations",
  schema: [
    schemaPath("system-outbox.ts"),
    schemaPath("shared-controls.ts"),
    schemaPath("identity-core.ts"),
    schemaPath("notifications.ts"),
    schemaPath("identity-oidc.ts"),
    schemaPath("creator-applications.ts"),
    schemaPath("creator-identity.ts"),
    schemaPath("creator-catalog.ts"),
    schemaPath("public-media.ts"),
    schemaPath("public-trust.ts"),
    schemaPath("trust-cases.ts"),
    schemaPath("trust-enforcement.ts"),
    schemaPath("payments.ts"),
    schemaPath("tips.ts"),
    schemaPath("sepay.ts"),
    schemaPath("sepay-budget.ts"),
    schemaPath("ops-backup-runs.ts"),
    schemaPath("platform-tip-policy.ts"),
    schemaPath("commissions.ts"),
    schemaPath("commission-files.ts"),
    schemaPath("commission-refunds.ts"),
    schemaPath("resolutions.ts"),
  ],
});
