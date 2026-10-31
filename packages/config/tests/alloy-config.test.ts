import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8").replace(/\r\n/gu, "\n");
const config = read("ops/alloy/config.alloy");
const dockerfile = read("ops/alloy/Dockerfile");
const entrypoint = read("ops/alloy/pawket-alloy");
const KEEP = "pawket_.+|up|node_(cpu_seconds_total|memory_MemAvailable_bytes|memory_MemTotal_bytes|load1|load5|load15|filesystem_avail_bytes|filesystem_size_bytes)";

describe("Alloy agent configuration", () => {
  test("alloy scrapes web and worker every 60 s with the metrics token and forwards only the allowed families", () => {
    expect(config).toContain('"__address__" = "web:3000"');
    expect(config).toContain('"__address__" = "worker:9464"');
    expect(config).toContain('metrics_path    = "/api/metrics"');
    expect(config).toContain('metrics_path    = "/metrics"');
    for (const job of ["pawket-web", "pawket-worker", "pawket-host"]) expect(config).toContain(`"${job}"`);
    // The exporter's own targets carry job="integrations/unix"; without this override the host disk alerts never match.
    const hostRelabel = config.match(/discovery\.relabel "host" \{[\s\S]*?\n\}/u)?.[0] ?? "";
    expect(hostRelabel).toContain("targets = prometheus.exporter.unix.host.targets");
    expect(hostRelabel).toContain('target_label = "job"');
    expect(hostRelabel).toContain('replacement  = "pawket-host"');
    expect(config).toContain("targets         = discovery.relabel.host.output");
    expect(config.match(/scrape_interval = "60s"/gu)).toHaveLength(3);
    expect(config.match(/credentials = sys\.env\("METRICS_TOKEN"\)/gu)).toHaveLength(2);
    expect(config).toContain(`regex         = "${KEEP}"`);
    expect(config).toContain('action        = "keep"');
    expect(config).toContain('url = sys.env("GRAFANA_CLOUD_PROM_URL")');
    expect(config).toContain('username = sys.env("GRAFANA_CLOUD_PROM_USER")');
    expect(config).toContain('password = sys.env("GRAFANA_CLOUD_PROM_TOKEN")');
    expect(config).not.toMatch(/https?:\/\/[^"]*@/u);
  });
  test("the host exporter is limited to four collectors and skips pseudo and container filesystems", () => {
    expect(config).toContain('procfs_path    = "/host/proc"');
    expect(config).toContain('sysfs_path     = "/host/sys"');
    expect(config).toContain('rootfs_path    = "/host/root"');
    expect(config).toContain('set_collectors = ["cpu", "meminfo", "loadavg", "filesystem"]');
    expect(config).toContain('fs_types_exclude     = "^(tmpfs|overlay|squashfs|nsfs|proc|sysfs|cgroup2|devtmpfs)$"');
    expect(config).toContain('mount_points_exclude = "^/(dev|proc|run|sys|var/lib/docker/.+)($|/)"');
  });
  test("the entrypoint idles without Grafana settings and otherwise runs Alloy on loopback", () => {
    for (const name of ["GRAFANA_CLOUD_PROM_URL", "GRAFANA_CLOUD_PROM_USER", "GRAFANA_CLOUD_PROM_TOKEN"]) expect(entrypoint).toContain(name);
    expect(entrypoint).toContain("metrics forwarding not configured");
    expect(entrypoint).toContain("trap 'exit 0' TERM INT");
    expect(entrypoint).toContain("sleep infinity &");
    expect(entrypoint).toContain("exec alloy run --server.http.listen-addr=127.0.0.1:12345 --storage.path=/var/lib/alloy/data /etc/alloy/config.alloy");
    expect(entrypoint).not.toMatch(/echo[^\n]*\$\{?GRAFANA_CLOUD_PROM_(TOKEN|USER|URL)/u);
  });
  test("the image pins a concrete tag and digest, strips CRLF and parses the config at build time", () => {
    expect(dockerfile).toMatch(/^FROM grafana\/alloy:v1\.21\.3@sha256:[a-f0-9]{64}$/mu);
    expect(dockerfile).toContain("sed -i 's/\\r$//'");
    expect(dockerfile).toContain("alloy validate /etc/alloy/config.alloy");
    expect(dockerfile).toContain('ENTRYPOINT ["/usr/local/bin/pawket-alloy"]');
  });
  test("the alerting runbook documents setup above detection and response", () => {
    const runbook = read("ops/runbooks/alerting.md");
    const headings = [...runbook.matchAll(/^## (.+)$/gmu)].map((match) => match[1]);
    expect(headings.slice(-2)).toEqual(["Known gap", "Detection and response"]);
    for (const heading of ["Grafana Cloud stack", "Enable the agent", "Synthetic check", "Contact points and policy", "Rule sync token", "Production series check", "Test notification", "Evidence template", "Fallback"]) expect(headings).toContain(heading);
    expect(runbook).toContain("runtime-only");
    expect(runbook).not.toMatch(/glc_|https?:\/\/[^\s/]*:[^\s/]*@/u);
  });
});
