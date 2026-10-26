import type { RevisionAttestation } from "@pawket/config";

const READINESS_TIMEOUT_MS = 2_000;

export type DependencyStatus = "up" | "down";
export type OptionalDependencyStatus = DependencyStatus | "not_configured";

export type ReadinessResult = RevisionAttestation & {
  status: "ready" | "not_ready";
  database: DependencyStatus;
  valkey: DependencyStatus;
  publicMediaStorage: OptionalDependencyStatus;
  publicMediaWorkerScan: OptionalDependencyStatus;
  identityConfiguration: "valid" | "invalid";
  // Present only when failing, so a correctly configured deploy keeps its exact payload.
  discordConfiguration?: "incomplete";
};

export type ReadinessCheck = (signal: AbortSignal) => Promise<void>;

export type ReadinessDependencies = {
  checkDatabase: ReadinessCheck;
  checkValkey: ReadinessCheck;
  identityConfigurationValid: boolean;
  discordConfigurationComplete?: boolean;
  publishingMode?: "disabled" | "general_audience";
  checkPublicMediaStorage?: ReadinessCheck;
  checkPublicMediaWorkerScan?: ReadinessCheck;
  revision: RevisionAttestation;
};

async function dependencyStatus(check: ReadinessCheck): Promise<DependencyStatus> {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let checkPromise: Promise<void>;

  try {
    checkPromise = Promise.resolve(check(controller.signal));
  } catch {
    return "down";
  }

  // A dependency adapter may still reject after the probe has timed out. Keep
  // that rejection observed while the hard-deadline race returns the result.
  checkPromise.catch(() => undefined);

  const timeoutPromise = new Promise<DependencyStatus>((resolve) => {
    timeout = setTimeout(() => {
      controller.abort();
      resolve("down");
    }, READINESS_TIMEOUT_MS);
  });

  try {
    return await Promise.race([
      checkPromise.then(
        () => "up" as const,
        () => "down" as const,
      ),
      timeoutPromise,
    ]);
  } finally {
    if (timeout !== undefined) {
      clearTimeout(timeout);
    }
  }
}

export function createReadinessProbe(
  dependencies: ReadinessDependencies,
): () => Promise<ReadinessResult> {
  return async () => {
    const [database, valkey, publicMediaStorage, publicMediaWorkerScan] = await Promise.all([
      dependencyStatus(dependencies.checkDatabase),
      dependencyStatus(dependencies.checkValkey),
      dependencies.checkPublicMediaStorage === undefined
        ? Promise.resolve("not_configured" as const)
        : dependencyStatus(dependencies.checkPublicMediaStorage),
      dependencies.checkPublicMediaWorkerScan === undefined
        ? Promise.resolve("not_configured" as const)
        : dependencyStatus(dependencies.checkPublicMediaWorkerScan),
    ]);

    const incrementThreeReady =
      dependencies.publishingMode !== "general_audience" ||
      (publicMediaStorage === "up" && publicMediaWorkerScan === "up");
    const discordConfigurationComplete = dependencies.discordConfigurationComplete !== false;

    return {
      status:
        database === "up" &&
        valkey === "up" &&
        dependencies.identityConfigurationValid &&
        discordConfigurationComplete &&
        incrementThreeReady &&
        dependencies.revision.revisionMatch
          ? "ready"
          : "not_ready",
      database,
      valkey,
      publicMediaStorage,
      publicMediaWorkerScan,
      identityConfiguration: dependencies.identityConfigurationValid ? "valid" : "invalid",
      ...(discordConfigurationComplete ? {} : { discordConfiguration: "incomplete" as const }),
      ...dependencies.revision,
    };
  };
}

function jsonResponse(body: object, status: number): Response {
  return Response.json(body, { status });
}

export function createLivenessResponse(revision: RevisionAttestation): Response {
  return jsonResponse({ status: "ok", service: "web", ...revision }, 200);
}

export async function createReadinessResponse(
  probe: () => Promise<ReadinessResult>,
): Promise<Response> {
  const result = await probe();
  return jsonResponse(result, result.status === "ready" ? 200 : 503);
}
