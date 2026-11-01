import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8").replace(/\r\n/gu, "\n");
const compose = read("compose.prod.yaml");
const service = (name: string) => { const start = compose.indexOf(`\n  ${name}:\n`); const next = compose.slice(start + 1).search(/\n  [a-z][a-z0-9-]*:\n/u); return compose.slice(start, next < 0 ? undefined : start + 1 + next); };
const settingLines = (block: string) => block.split("\n").filter((line) => /^ {6}(PGBACKREST_|PAWKET_BACKUP_)/u.test(line));
// The one backup setting that may be required: it reuses POSTGRES_USER, which Coolify already provides at build time.
const REQUIRED_SETTING = "      PGBACKREST_PG1_USER: ${POSTGRES_USER:?Set POSTGRES_USER in Coolify}";

describe("production compose for pgBackRest backups", () => {
  test("postgres runs the baked pawket-postgres image with every backup setting optional", () => {
    const block = service("postgres");
    expect(block).toContain("    image: pawket-postgres:${SOURCE_COMMIT:?Enable SOURCE_COMMIT in Coolify}");
    expect(block).toMatch(/^    build:\n      context: \.\/ops\/postgres$/mu);
    expect(block).not.toContain("image: postgres:18-bookworm");
    expect(block).toContain("      - postgres_data:/var/lib/postgresql");
    expect(block).toContain("      - postgres_socket:/var/run/postgresql");
    expect(block).toContain("      - pgbackrest_spool:/var/spool/pgbackrest");
    expect(block).toContain("    healthcheck:");
    for (const name of ["postgres", "backup"]) {
      const lines = settingLines(service(name));
      expect(lines).toContain(REQUIRED_SETTING);
      for (const line of lines.filter((value) => value !== REQUIRED_SETTING)) {
        expect(line).not.toContain(":?");
        expect(line).toMatch(/\$\{[A-Z0-9_]+:-[a-z]*\}$/u);
      }
    }
  });
  test("postgres keeps the image entrypoint and command so tini and the archive settings apply", () => {
    // The image's CMD carries archive_mode, archive_command and archive_timeout; overriding either drops WAL archiving or the zombie reaper.
    const block = service("postgres");
    expect(block).not.toMatch(/^    entrypoint:/mu);
    expect(block).not.toMatch(/^    command:/mu);
  });
  test("pgBackRest settings map from the PAWKET_BACKUP names on postgres and backup", () => {
    for (const name of ["postgres", "backup"]) {
      const block = service(name);
      expect(block).toContain("      PGBACKREST_REPO1_S3_BUCKET: ${PAWKET_BACKUP_S3_BUCKET:-}");
      expect(block).toContain("      PGBACKREST_REPO1_S3_KEY: ${PAWKET_BACKUP_S3_ACCESS_KEY_ID:-}");
      expect(block).toContain("      PGBACKREST_REPO1_S3_KEY_SECRET: ${PAWKET_BACKUP_S3_SECRET_ACCESS_KEY:-}");
      expect(block).toContain("      PGBACKREST_REPO1_CIPHER_PASS: ${PAWKET_BACKUP_CIPHER_PASS:-}");
      expect(block).toContain("      PAWKET_BACKUP_MODE: ${PAWKET_BACKUP_MODE:-disabled}");
    }
  });
  test("backup shares data, socket and spool, runs as postgres, is excluded from the health check, and nothing depends on it", () => {
    const block = service("backup");
    expect(block).toContain("    image: pawket-postgres:${SOURCE_COMMIT:?Enable SOURCE_COMMIT in Coolify}");
    expect(block).toMatch(/^    build:\n      context: \.\/ops\/postgres$/mu);
    expect(block).toContain("    user: postgres");
    expect(block).toContain('    entrypoint: ["/usr/local/bin/pawket-backup-scheduler"]');
    expect(block).toContain("    restart: unless-stopped");
    expect(block).toMatch(/^    exclude_from_hc: true$/mu);
    expect(block).toContain("      POSTGRES_DB: ${POSTGRES_DB:?Set POSTGRES_DB in Coolify}");
    expect(block).toContain("      POSTGRES_USER: ${POSTGRES_USER:?Set POSTGRES_USER in Coolify}");
    expect(block).toContain("      APP_REVISION: ${SOURCE_COMMIT:?Enable SOURCE_COMMIT in Coolify}");
    for (const volume of ["postgres_data:/var/lib/postgresql", "postgres_socket:/var/run/postgresql", "pgbackrest_spool:/var/spool/pgbackrest", "restore_scratch:/var/lib/pawket-restore"]) expect(block).toContain(`      - ${volume}`);
    expect(block).toMatch(/^    depends_on:\n      postgres:\n        condition: service_healthy$/mu);
    expect(block).not.toContain("POSTGRES_PASSWORD");
    for (const other of ["postgres", "valkey", "clamd", "migrate", "web", "worker"]) expect(service(other)).not.toMatch(/^ {6}backup:$/mu);
    for (const volume of ["postgres_socket", "pgbackrest_spool", "restore_scratch"]) expect(compose).toMatch(new RegExp(`^  ${volume}:$`, "mu"));
  });
  test(".env.example keeps PAWKET_BACKUP_MODE=disabled and no real backup values", () => {
    const env = read(".env.example");
    expect(env).toMatch(/^PAWKET_BACKUP_MODE=disabled$/mu);
    for (const name of ["S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY", "CIPHER_PASS"]) expect(env).toMatch(new RegExp(`^PAWKET_BACKUP_${name}=$`, "mu"));
  });
  test("the backup runbook has setup, rehearsal and evidence sections above detection and response", () => {
    const runbook = read("ops/runbooks/database-backup-restore.md");
    const headings = [...runbook.matchAll(/^## (.+)$/gmu)].map((match) => match[1]);
    expect(headings.at(-1)).toBe("Detection and response");
    for (const heading of ["Pre-deploy volume backup", "Bucket and IAM", "Enable backups", "Off-VM restore rehearsal", "Evidence template"]) expect(headings).toContain(heading);
    expect(runbook).toContain("pawket-backup stanza-create");
    expect(runbook).toContain("pawket-restore-check");
  });
  test("alloy mounts only /proc, /sys and / read-only, is excluded from the health check, and nothing depends on it", () => {
    const block = service("alloy");
    expect(block).toContain("    image: pawket-alloy:${SOURCE_COMMIT:?Enable SOURCE_COMMIT in Coolify}");
    expect(block).toMatch(/^    build:\n      context: \.\/ops\/alloy$/mu);
    expect(block).toContain("    restart: unless-stopped");
    expect(block).toMatch(/^    exclude_from_hc: true$/mu);
    expect(block).toContain("      METRICS_TOKEN: ${METRICS_TOKEN:?Set METRICS_TOKEN in Coolify}");
    expect(block).not.toMatch(/^    depends_on:/mu);
    expect(block.split("\n").filter((line) => /^ {6}- /u.test(line))).toEqual([
      "      - /proc:/host/proc:ro",
      "      - /sys:/host/sys:ro",
      "      - /:/host/root:ro",
      "      - alloy_data:/var/lib/alloy/data",
    ]);
    expect(block).not.toContain("rslave");
    for (const other of ["postgres", "backup", "valkey", "clamd", "migrate", "web", "worker"]) expect(service(other)).not.toMatch(/^ {6}alloy:$/mu);
    expect(compose).toMatch(/^  alloy_data:$/mu);
  });
  test("no Grafana setting uses required interpolation", () => {
    expect(service("alloy").split("\n").filter((line) => line.includes("GRAFANA_CLOUD_"))).toEqual([
      "      GRAFANA_CLOUD_PROM_URL: ${GRAFANA_CLOUD_PROM_URL:-}",
      "      GRAFANA_CLOUD_PROM_USER: ${GRAFANA_CLOUD_PROM_USER:-}",
      "      GRAFANA_CLOUD_PROM_TOKEN: ${GRAFANA_CLOUD_PROM_TOKEN:-}",
    ]);
    expect(compose.split("\n").filter((line) => line.includes("GRAFANA_CLOUD_") && line.includes(":?"))).toEqual([]);
  });
  test("the validator redacts the Grafana token and user", () => {
    const validator = read("scripts/validate-coolify-compose.mjs");
    expect(validator).toContain('"GRAFANA_CLOUD_PROM_TOKEN"');
    expect(validator).toContain('"GRAFANA_CLOUD_PROM_USER"');
  });
  test("the arm64 job builds the alloy image", () => {
    expect(read(".github/workflows/verify.yml")).toContain("run: docker buildx build --platform linux/arm64 --output type=cacheonly ops/alloy");
  });
});
