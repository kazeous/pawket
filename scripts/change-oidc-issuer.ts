import { parseArgs } from "node:util";

import { resolveRevisionAttestation } from "../packages/config/src/index.js";
import { parseOidcSessionEnv } from "../packages/config/src/oidc.js";
import { createDatabase } from "../packages/database/src/client.js";
import { OidcIssuerChangeError, performOidcIssuerChange } from "../packages/identity/src/oidc-issuer-change.js";

const usage = "change-oidc-issuer --to-issuer URL --operation REF --operator REF --evidence REF --revision SHA\n" +
  "  [--apply --runtime-stopped --confirm OIDC_ISSUER_CHANGE:TARGET_HOST:REF:SHA]\n" +
  "  [--finalize --old-route-retired --confirm OIDC_ISSUER_FINALIZE:TARGET_HOST:REF:SHA]";

async function main() {
  const { values } = parseArgs({ strict: true, options: {
    "to-issuer": { type: "string" }, operation: { type: "string" }, operator: { type: "string" },
    evidence: { type: "string" }, revision: { type: "string" }, apply: { type: "boolean" },
    "runtime-stopped": { type: "boolean" }, finalize: { type: "boolean" }, "old-route-retired": { type: "boolean" },
    confirm: { type: "string" }, help: { type: "boolean" },
  } });
  if (values.help) {
    process.stdout.write(`${usage}\nReads source issuer, client and revision from the environment. Dry run is read-only.\n`);
    return;
  }

  const { APP_REVISION: applicationRevision, APP_BUILD_REVISION: buildRevision, DATABASE_URL: databaseUrl } = process.env;
  if (!databaseUrl || !applicationRevision || !values.revision || !values["to-issuer"] ||
    !values.operation || !values.operator || !values.evidence) throw new OidcIssuerChangeError("INVALID_INPUT");
  if (!/^[0-9a-f]{40}$/u.test(applicationRevision) || buildRevision !== applicationRevision ||
    !resolveRevisionAttestation(applicationRevision, buildRevision).revisionMatch || values.revision !== applicationRevision) {
    throw new OidcIssuerChangeError("REVISION_MISMATCH");
  }
  if ((values.apply && values.finalize) || Boolean(values.apply) !== Boolean(values["runtime-stopped"]) ||
    Boolean(values.finalize) !== Boolean(values["old-route-retired"]) ||
    Boolean(values.apply || values.finalize) !== Boolean(values.confirm)) {
    throw new OidcIssuerChangeError("CONFIRMATION_REQUIRED");
  }

  const source = parseOidcSessionEnv(process.env);
  const input = { source, targetIssuer: values["to-issuer"], operationReference: values.operation, operatorReference: values.operator,
    evidenceReference: values.evidence, applicationRevision, confirmedRevision: values.revision, now: new Date() };
  const database = createDatabase(databaseUrl);
  try {
    const action = values.apply ? { mode: "apply", runtimeStopped: true, confirmation: values.confirm! } as const
      : values.finalize ? { mode: "finalize", oldRouteRetired: true, confirmation: values.confirm! } as const
        : { mode: "dry_run" } as const;
    const result = await performOidcIssuerChange(database.db, { ...input, ...action });
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } finally {
    await database.close();
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(`OIDC issuer change refused: ${error instanceof OidcIssuerChangeError ? error.code : "OPERATION_FAILED"}\n${usage}\n`);
  process.exitCode = 1;
});
