import "server-only";

import { loadServerEnv } from "@pawket/config";

export function browseProps(): Readonly<{ browse: boolean; browseCommissions: boolean }> {
  const env = loadServerEnv();
  const browse = env.CREATOR_PUBLISHING_MODE === "general_audience";
  return { browse, browseCommissions: browse && env.COMMISSION_INTAKE_MODE === "enabled" };
}
