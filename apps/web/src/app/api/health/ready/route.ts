import { loadServerEnv, parseOidcEnv, resolveRevisionAttestation } from "@pawket/config";
import { checkDatabaseReadiness } from "@pawket/database/readiness";
import { createS3ObjectStorage } from "@pawket/public-media";

import {
  createReadinessProbe,
  createReadinessResponse,
} from "../../../../http/readiness";
import {
  createObjectStorageReadinessCheck,
  createPublicMediaWorkerScanReadinessCheck,
  createValkeyReadinessCheck,
} from "../../../../http/readiness-checks";
import { withRouteContext } from "../../../../http/route-context";
import { missingDiscordWebSettings } from "../../../../platform/discord-settings";

export const runtime = "nodejs";

type PublicMediaStorageReadinessCheck = ReturnType<
  typeof createObjectStorageReadinessCheck
>;

let publicMediaStorageReadinessCheck:
  | PublicMediaStorageReadinessCheck
  | null
  | undefined;

function storageReadinessCheck(
  environment: ReturnType<typeof loadServerEnv>,
): PublicMediaStorageReadinessCheck | undefined {
  if (publicMediaStorageReadinessCheck !== undefined) {
    return publicMediaStorageReadinessCheck ?? undefined;
  }

  if (
    !environment.PUBLIC_MEDIA_S3_ENDPOINT ||
    !environment.PUBLIC_MEDIA_S3_REGION ||
    !environment.PUBLIC_MEDIA_S3_ACCESS_KEY_ID ||
    !environment.PUBLIC_MEDIA_S3_SECRET_ACCESS_KEY ||
    !environment.PUBLIC_MEDIA_QUARANTINE_BUCKET ||
    !environment.PUBLIC_MEDIA_DERIVATIVE_BUCKET
  ) {
    publicMediaStorageReadinessCheck = null;
    return undefined;
  }

  publicMediaStorageReadinessCheck = createObjectStorageReadinessCheck(
    createS3ObjectStorage({
      endpoint: environment.PUBLIC_MEDIA_S3_ENDPOINT,
      region: environment.PUBLIC_MEDIA_S3_REGION,
      accessKeyId: environment.PUBLIC_MEDIA_S3_ACCESS_KEY_ID,
      secretAccessKey: environment.PUBLIC_MEDIA_S3_SECRET_ACCESS_KEY,
      quarantineBucket: environment.PUBLIC_MEDIA_QUARANTINE_BUCKET,
      derivativeBucket: environment.PUBLIC_MEDIA_DERIVATIVE_BUCKET,
      forcePathStyle: environment.PUBLIC_MEDIA_S3_FORCE_PATH_STYLE,
    }),
  );
  return publicMediaStorageReadinessCheck;
}

export function GET(request: Request): Promise<Response> {
  return withRouteContext(request, async () => {
    const environment = loadServerEnv();
    // Validate local configuration only. An IdP outage must not remove public
    // pages from service or require a confidential runtime during health probes.
    let identityConfigurationValid = false;
    try {
      parseOidcEnv(process.env, environment.APP_BASE_URL);
      identityConfigurationValid = true;
    } catch {
      // Configuration errors and secrets never enter the public health payload.
    }
    // The same gate the platform runtime refuses to build behind; only a closed
    // label reaches the payload, never setting names or values.
    const discordConfigurationComplete = missingDiscordWebSettings(environment).length === 0;
    const checkPublicMediaStorage = storageReadinessCheck(environment);
    const checkPublicMediaWorkerScan = createPublicMediaWorkerScanReadinessCheck(
      environment.VALKEY_URL,
      {
        expectedRevision: environment.APP_REVISION,
        maximumScanAgeMs: environment.PUBLIC_MEDIA_CLEANUP_SCAN_INTERVAL_MS + 300_000,
      },
    );
    const probe = createReadinessProbe({
      identityConfigurationValid,
      discordConfigurationComplete,
      checkDatabase: (signal) => checkDatabaseReadiness(environment.DATABASE_URL, signal),
      checkValkey: createValkeyReadinessCheck(environment.VALKEY_URL),
      publishingMode: environment.CREATOR_PUBLISHING_MODE,
      ...(checkPublicMediaStorage === undefined ? {} : { checkPublicMediaStorage }),
      checkPublicMediaWorkerScan,
      revision: resolveRevisionAttestation(
        environment.APP_REVISION,
        environment.APP_BUILD_REVISION,
      ),
    });

    return createReadinessResponse(probe);
  });
}
