import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  incrementThreeStorageEnvironment,
  resolveIncrementThreeStorageFixture,
} from "../../../apps/web/tests/increment-three-environment";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const workflow = readFileSync(path.join(repositoryRoot, ".github/workflows/verify.yml"), "utf8");
const gitleaksIgnore = readFileSync(path.join(repositoryRoot, ".gitleaksignore"), "utf8")
  .replace(/\r\n?/gu, "\n")
  .trim();

function indexOfRequired(text: string): number {
  const index = workflow.indexOf(text);
  expect(index, `missing release-gate contract: ${text}`).toBeGreaterThanOrEqual(0);
  return index;
}

function jobBlock(name: string): string {
  // One job's lines, from its two-space-indented key up to the next job key.
  const lines = workflow.replace(/\r\n?/gu, "\n").split("\n");
  const start = lines.indexOf(`  ${name}:`);
  expect(start, `missing workflow job: ${name}`).toBeGreaterThanOrEqual(0);
  const end = lines.findIndex((line, index) => index > start && /^  [a-z0-9-]+:$/u.test(line));
  return lines.slice(start, end === -1 ? undefined : end).join("\n");
}

function releaseGateEnvironment(): Record<string, string> {
  // Workflow-level env shared by every parallel verification job.
  const block = workflow.match(/\nenv:\r?\n(?<body>(?:  [A-Z0-9_]+:.*\r?\n)+)\r?\njobs:/u)
    ?.groups?.body;
  expect(block, "release-gate environment block is missing").toBeDefined();
  return Object.fromEntries(
    block!
      .trimEnd()
      .split(/\r?\n/u)
      .map((line) => {
        const match = line.match(/^\s{2}([A-Z0-9_]+):\s*(.*)$/u);
        if (!match) throw new Error("Release-gate environment entry is malformed");
        return [match[1]!, match[2]!.replace(/^(['"])(.*)\1$/u, "$2")];
      }),
  );
}

describe("release-gate workflow contract", () => {
  it("checks out the full history before the security scan", () => {
    // Catches shallow checkout hiding historical credentials from the required Gitleaks scan.
    expect(workflow).toMatch(/uses: actions\/checkout@v4\s+with:\s+fetch-depth: 0/u);
  });

  it("runs the Docker context and installed Chromium browser checks", () => {
    // Catches releasing a context leak or skipping the existing Playwright assertions in CI.
    const dockerContext = indexOfRequired("run: corepack pnpm docker:context:validate");
    const chromiumInstall = indexOfRequired("run: corepack pnpm exec playwright install --with-deps chromium");
    const browserTests = indexOfRequired("run: corepack pnpm test:browser");

    expect(chromiumInstall).toBeLessThan(browserTests);
    expect(dockerContext).toBeLessThan(browserTests);
  });

  it("uses one synthetic S3Mock fixture and exact candidate revision for browser and ARM64 gates", () => {
    // Catches CI setup/runtime bucket divergence, skipped S3Mock, or artifact builds detached from the candidate SHA.
    const environment = releaseGateEnvironment();
    const storage = resolveIncrementThreeStorageFixture(environment);
    expect(incrementThreeStorageEnvironment(storage)).toEqual({
      PUBLIC_MEDIA_S3_ENDPOINT: "http://127.0.0.1:9090",
      PUBLIC_MEDIA_S3_REGION: "us-east-1",
      PUBLIC_MEDIA_S3_ACCESS_KEY_ID: "ci-media-access-key",
      PUBLIC_MEDIA_S3_SECRET_ACCESS_KEY: "ci-media-secret-key",
      PUBLIC_MEDIA_QUARANTINE_BUCKET: "pawket-ci-media-quarantine",
      PUBLIC_MEDIA_DERIVATIVE_BUCKET: "pawket-ci-media-derivatives",
      PUBLIC_MEDIA_S3_FORCE_PATH_STYLE: "true",
    });
    const candidateRevision = "${{ github.event.pull_request.head.sha || github.sha }}";
    expect(environment.PAWKET_BROWSER_APP_REVISION).toBe(candidateRevision);
    indexOfRequired(`ref: ${candidateRevision}`);
    indexOfRequired('test "$(git rev-parse HEAD)" = "$PAWKET_BROWSER_APP_REVISION"');
    indexOfRequired('git merge-base --is-ancestor "$PAWKET_PR_BASE_REVISION" HEAD');
    expect(environment.PAWKET_PR_BASE_REVISION).toBe("${{ github.event.pull_request.base.sha }}");
    expect(environment.CREATOR_PUBLISHING_MODE).toBe("disabled");
    expect(environment.TIP_PAYMENTS_MODE).toBe("disabled");
    expect(environment.PUBLIC_MEDIA_RETENTION_MODE).toBe("report_only");
    indexOfRequired("image: adobe/s3mock:5.2.0");
    indexOfRequired("run: corepack pnpm increment-three:validate");
    expect(workflow.match(/--build-arg SOURCE_COMMIT="\$PAWKET_BROWSER_APP_REVISION"/gu)).toHaveLength(3);
    indexOfRequired("run: corepack pnpm test:browser:increment-four");
  });

  it("gates release on the pgBackRest round trip and the arm64 pawket-postgres build", () => {
    // Catches shipping the database image without exercising backups, restore checks and point-in-time
    // restore, or without proving it builds for the production architecture.
    const roundTrip = jobBlock("backup-round-trip");
    expect(roundTrip).toContain("runs-on: ubuntu-24.04");
    expect(roundTrip).toContain("timeout-minutes: 25");
    expect(roundTrip).toContain('test "$(git rev-parse HEAD)" = "$PAWKET_BROWSER_APP_REVISION"');
    expect(roundTrip).toContain("run: corepack pnpm install --frozen-lockfile");
    expect(roundTrip).toContain("run: bash ops/postgres/tests/round-trip.sh");
    expect(jobBlock("arm64-images")).toContain(
      "run: docker buildx build --platform linux/arm64 --output type=cacheonly ops/postgres",
    );
    expect(jobBlock("arm64-images")).toContain("run: docker buildx build --platform linux/arm64 --output type=cacheonly ops/alloy");
    expect(jobBlock("release-gate")).toContain(
      "needs: [checks, integration, browser, arm64-images, backup-round-trip]",
    );
  });

  it("syncs alert rules only after a main push and keeps that job outside the release gate", () => {
    // Catches running the secret-bearing sync on pull requests, or making the gate depend on an external ruler.
    const sync = jobBlock("alerts-sync");
    expect(sync).toContain("if: github.event_name == 'push' && github.ref == 'refs/heads/main'");
    expect(sync).toContain("needs: checks");
    expect(sync).toContain("fetch-depth: 2");
    expect(sync).toContain("git diff --quiet HEAD^ HEAD -- ops/alerts");
    expect(sync).toContain("run: corepack pnpm alerts:sync");
    for (const name of ["GRAFANA_ALERTING_URL", "GRAFANA_ALERTING_TOKEN", "GRAFANA_ALERTING_DATASOURCE_UID"]) {
      expect(sync).toContain(name + ": ${{ secrets." + name + " }}");
    }
    // The data source-managed ruler is deprecated on new Grafana Cloud stacks; its settings must not linger.
    expect(sync).not.toContain("GRAFANA_RULER_");
    expect(jobBlock("release-gate")).not.toContain("alerts-sync");
  });

  it("runs the pinned advisory, license-metadata, and full-history secret gates", () => {
    // Catches silently weakening supply-chain gates or replacing the approved pinned Gitleaks image.
    indexOfRequired("run: corepack pnpm audit --prod --audit-level high");
    indexOfRequired("run: corepack pnpm licenses:validate");
    indexOfRequired(
      "ghcr.io/gitleaks/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f",
    );
    indexOfRequired("--log-opts=--all");
  });

  it("suppresses only reviewed historical image-tag, synthetic idempotency-key and Discord setting-name false positives", () => {
    // Catches broad secret-scan suppression that could conceal unrelated history findings.
    expect(gitleaksIgnore).toBe(
      [
        "c53e58de35e682c1d9b0a1576568cf11052228ea:.github/workflows/verify.yml:generic-api-key:47",
        "ff07c189689698d88c8d93640ca60c83a6ee16cd:compose.prod.yaml:generic-api-key:19",
        "94db6cb9033c9e769b119d1043208cdef00e283a:compose.dev.yaml:generic-api-key:20",
        // Both findings are the fixed HTTP unit-test request key, not credentials.
        "4004a30b48f5e06674134be40b43530172186b1e:packages/admin/tests/tip-policy-http.test.ts:generic-api-key:20",
        "4004a30b48f5e06674134be40b43530172186b1e:packages/admin/tests/tip-policy-http.test.ts:generic-api-key:31",
        // The valkey image tag ("val-key") copied into the parallel browser job's services.
        "a48241a5ae8acbf91a92918ca52fa0fc702408e9:.github/workflows/verify.yml:generic-api-key:266",
        // discord-client-secret matched the next setting's 32-character name (NOTIFICATIONS_DISCORD_BOT_TOKEN=,
        // NOTIFICATIONS_DISCORD_API_ORIGIN) after an empty value or a field list; neither line holds a credential.
        "bfea7f1f12c333f7b583a64d5f20483db7e94259:.env.example:discord-client-secret:21",
        "bfea7f1f12c333f7b583a64d5f20483db7e94259:packages/config/tests/increment-nine.test.ts:discord-client-secret:61",
      ].join("\n"),
    );
  });
});
