import { isTipPaymentsEnabled } from "@pawket/config/increment-four";
import { loadServerEnv } from "@pawket/config";
import type { PublicTipOffering } from "@pawket/tips";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getPlatformRuntime } from "@/platform/runtime";
import { TipForm } from "./tip-form";

export async function readPublicTipOffering(handle: string): Promise<PublicTipOffering | "unavailable" | null> {
  if (!isTipPaymentsEnabled(loadServerEnv().TIP_PAYMENTS_MODE)) return null;
  try { return await getPlatformRuntime().publicTips.getPublicOffering(handle); }
  catch { return "unavailable"; }
}

export async function PublicTip({ handle, offering }: Readonly<{ handle: string; offering?: PublicTipOffering | "unavailable" | null }>) {
  const current = offering === undefined ? await readPublicTipOffering(handle) : offering;
  if (current === "unavailable") return <Alert><AlertTitle>Chưa tải được phần tip</AlertTitle><AlertDescription>Vui lòng quay lại sau để kiểm tra khả năng nhận tip của nghệ sĩ.</AlertDescription></Alert>;
  return current ? <TipForm offering={current} /> : null;
}
