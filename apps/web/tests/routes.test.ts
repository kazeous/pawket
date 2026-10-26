import { afterEach, describe, expect, it, vi } from "vitest";

const routeDependencies = vi.hoisted(() => ({
  checkDatabaseReadiness: vi.fn(),
  closeReadinessConnection: vi.fn(),
  createReadinessConnection: vi.fn(),
  loadServerEnv: vi.fn(),
  parseOidcEnv: vi.fn(),
  resolveRevisionAttestation: vi.fn((revision: string | undefined, buildRevision: string | undefined) => {
    const normalizedRevision = revision?.trim() || "unknown";
    const normalizedBuildRevision = buildRevision?.trim() || "unknown";
    return {
      revision: normalizedRevision,
      buildRevision: normalizedBuildRevision,
      revisionMatch:
        normalizedRevision !== "unknown" &&
        normalizedBuildRevision !== "unknown" &&
        normalizedRevision === normalizedBuildRevision,
    };
  }),
}));

vi.mock("@pawket/config", () => ({
  loadServerEnv: routeDependencies.loadServerEnv,
  parseOidcEnv: routeDependencies.parseOidcEnv,
  resolveRevisionAttestation: routeDependencies.resolveRevisionAttestation,
}));
vi.mock("@pawket/database/readiness", () => ({
  checkDatabaseReadiness: routeDependencies.checkDatabaseReadiness,
}));
vi.mock("@pawket/queue/connection", () => ({
  closeReadinessConnection: routeDependencies.closeReadinessConnection,
  createReadinessConnection: routeDependencies.createReadinessConnection,
}));

const fakeDiscordModule = new URL("../../../scripts/testing/fake-discord-server.mjs", import.meta.url).href;
const { FAKE_DISCORD } = await import(fakeDiscordModule) as {
  FAKE_DISCORD: Readonly<{ clientId: string; clientSecret: string; guildId: string; botToken: string }>;
};
const discordWebSettings = {
  NOTIFICATIONS_DISCORD_CLIENT_ID: FAKE_DISCORD.clientId,
  NOTIFICATIONS_DISCORD_CLIENT_SECRET: FAKE_DISCORD.clientSecret,
  NOTIFICATIONS_DISCORD_GUILD_ID: FAKE_DISCORD.guildId,
  NOTIFICATIONS_DISCORD_BOT_TOKEN: FAKE_DISCORD.botToken,
} as const;
const readyRevision = "9f6ac0e1b2d34567890abcdef1234567890abcde";

function stubReadyDependencies(environment: Record<string, unknown>) {
  routeDependencies.loadServerEnv.mockReturnValue({
    APP_REVISION: readyRevision,
    APP_BUILD_REVISION: readyRevision,
    DATABASE_URL: "postgresql://localhost/pawket",
    VALKEY_URL: "redis://localhost:6379",
    CREATOR_PUBLISHING_MODE: "disabled",
    PUBLIC_MEDIA_CLEANUP_SCAN_INTERVAL_MS: 21_600_000,
    ...environment,
  });
  routeDependencies.checkDatabaseReadiness.mockResolvedValue(undefined);
  routeDependencies.createReadinessConnection.mockReturnValue({
    connect: vi.fn().mockResolvedValue(undefined),
    ping: vi.fn().mockResolvedValue("PONG"),
    get: vi.fn().mockResolvedValue(JSON.stringify({ revision: readyRevision, scanSucceededAtMs: Date.now() })),
    disconnect: vi.fn(),
  });
  routeDependencies.closeReadinessConnection.mockResolvedValue(undefined);
}

describe("operational route wiring", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("returns liveness even when unrelated server configuration is invalid", async () => {
    vi.stubEnv("APP_REVISION", "live-revision");
    vi.stubEnv("APP_BUILD_REVISION", "live-revision");
    vi.stubEnv("DATABASE_URL", "not-a-postgres-url");
    vi.stubEnv("VALKEY_URL", "not-a-redis-url");
    vi.stubEnv("METRICS_TOKEN", "too-short");
    const { GET } = await import("../src/app/api/health/live/route.js");

    const response = await GET(new Request("http://localhost/api/health/live"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "ok",
      service: "web",
      revision: "live-revision",
      buildRevision: "live-revision",
      revisionMatch: true,
    });
  });

  it("uses unknown when the liveness revision is absent", async () => {
    vi.stubEnv("APP_REVISION", "");
    vi.stubEnv("APP_BUILD_REVISION", "");
    const { GET } = await import("../src/app/api/health/live/route.js");

    const response = await GET(new Request("http://localhost/api/health/live"));

    expect(await response.json()).toEqual({
      status: "ok",
      service: "web",
      revision: "unknown",
      buildRevision: "unknown",
      revisionMatch: false,
    });
  });

  it("wires the ready route through both dependency checks", async () => {
    const revision = "9f6ac0e1b2d34567890abcdef1234567890abcde";
    routeDependencies.loadServerEnv.mockReturnValue({
      APP_REVISION: revision,
      APP_BUILD_REVISION: revision,
      DATABASE_URL: "postgresql://localhost/pawket",
      VALKEY_URL: "redis://localhost:6379",
      CREATOR_PUBLISHING_MODE: "disabled",
      PUBLIC_MEDIA_CLEANUP_SCAN_INTERVAL_MS: 21_600_000,
    });
    routeDependencies.checkDatabaseReadiness.mockResolvedValue(undefined);
    routeDependencies.createReadinessConnection.mockReturnValue({
      connect: vi.fn().mockResolvedValue(undefined),
      ping: vi.fn().mockResolvedValue("PONG"),
      get: vi.fn().mockResolvedValue(JSON.stringify({
        revision,
        scanSucceededAtMs: Date.now(),
      })),
      disconnect: vi.fn(),
    });
    routeDependencies.closeReadinessConnection.mockResolvedValue(undefined);
    const { GET } = await import("../src/app/api/health/ready/route.js");

    const response = await GET(new Request("http://localhost/api/health/ready"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "ready",
      database: "up",
      valkey: "up",
      publicMediaStorage: "not_configured",
      publicMediaWorkerScan: "up",
      identityConfiguration: "valid",
      revision,
      buildRevision: revision,
      revisionMatch: true,
    });
    expect(routeDependencies.checkDatabaseReadiness).toHaveBeenCalledWith(
      "postgresql://localhost/pawket",
      expect.any(AbortSignal),
    );
    expect(routeDependencies.createReadinessConnection).toHaveBeenCalledTimes(2);
    expect(routeDependencies.createReadinessConnection).toHaveBeenCalledWith("redis://localhost:6379");
    routeDependencies.parseOidcEnv.mockImplementationOnce(() => { throw new Error("private client secret must not leak"); });
    const invalid = await GET(new Request("http://localhost/api/health/ready"));
    expect(invalid.status).toBe(503);
    const invalidBody = await invalid.text();
    expect(JSON.parse(invalidBody)).toMatchObject({ status: "not_ready", identityConfiguration: "invalid" });
    expect(invalidBody).not.toContain("private client secret");
  }, 15_000);

  it.each(Object.keys(discordWebSettings))(
    "fails readiness without naming settings or values when Discord is enabled and %s is missing",
    async (missing) => {
      // Catches the 2026-10-25 outage: runtime refused to build while readiness kept answering ready.
      stubReadyDependencies({
        NOTIFICATIONS_MODE: "enabled",
        NOTIFICATIONS_DISCORD_MODE: "enabled",
        ...discordWebSettings,
        [missing]: undefined,
      });
      const { GET } = await import("../src/app/api/health/ready/route.js");

      const response = await GET(new Request("http://localhost/api/health/ready"));
      const body = await response.text();

      expect(response.status).toBe(503);
      expect(JSON.parse(body)).toEqual({
        status: "not_ready",
        database: "up",
        valkey: "up",
        publicMediaStorage: "not_configured",
        publicMediaWorkerScan: "up",
        identityConfiguration: "valid",
        discordConfiguration: "incomplete",
        revision: readyRevision,
        buildRevision: readyRevision,
        revisionMatch: true,
      });
      expect(body).not.toContain("NOTIFICATIONS_DISCORD");
      for (const value of Object.values(discordWebSettings)) expect(body).not.toContain(value);
    },
    15_000,
  );

  it.each([
    ["disabled without settings", { NOTIFICATIONS_DISCORD_MODE: "disabled" }],
    ["enabled with every web setting", { NOTIFICATIONS_MODE: "enabled", NOTIFICATIONS_DISCORD_MODE: "enabled", ...discordWebSettings }],
  ])("keeps the exact ready payload when Discord is %s", async (_case, environment) => {
    // Catches the Discord gate changing readiness for deploys that can build their runtime.
    stubReadyDependencies(environment);
    const { GET } = await import("../src/app/api/health/ready/route.js");

    const response = await GET(new Request("http://localhost/api/health/ready"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "ready",
      database: "up",
      valkey: "up",
      publicMediaStorage: "not_configured",
      publicMediaWorkerScan: "up",
      identityConfiguration: "valid",
      revision: readyRevision,
      buildRevision: readyRevision,
      revisionMatch: true,
    });
  }, 15_000);

  it("uses the metrics route handler for bearer authorization", async () => {
    routeDependencies.loadServerEnv.mockReturnValue({
      METRICS_TOKEN: "correct-metrics-token-12345678901234567890",
    });
    const { GET } = await import("../src/app/api/metrics/route.js");

    const denied = await GET(new Request("http://localhost/api/metrics"));
    const allowed = await GET(
      new Request("http://localhost/api/metrics", {
        headers: { authorization: "Bearer correct-metrics-token-12345678901234567890" },
      }),
    );

    expect(denied.status).toBe(401);
    expect(allowed.status).toBe(200);
    expect(await allowed.text()).toContain("pawket_http_requests_total");
  });
});
