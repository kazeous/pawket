"use client";

import { TransferQr } from "@/ui/payments/transfer-qr";

export default function TipQr({ payload }: Readonly<{ payload: string }>) {
  return <TransferQr payload={payload} title="VietQR chuyển khoản trực tiếp cho nghệ sĩ" size={240} className="h-auto max-w-full" />;
}
