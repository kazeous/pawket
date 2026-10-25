"use client";

import { useEffect, useState } from "react";
import type { DiscordLinkResult, DiscordLinkView } from "@pawket/notifications";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const results: Readonly<Record<DiscordLinkResult, string>> = {
  linked: "Đã liên kết Discord. Chọn nhóm thông báo bạn muốn nhận bên dưới.",
  unreachable: "Đã liên kết Discord nhưng chưa thể gửi tin nhắn. Xem hướng dẫn bên dưới.",
  cancelled: "Bạn đã hủy thao tác liên kết Discord.",
  expired: "Yêu cầu liên kết đã hết hạn. Vui lòng liên kết lại.",
  in_use: "Tài khoản Discord này đã được liên kết với một tài khoản Pawket khác.",
  failed: "Chưa liên kết được Discord. Vui lòng thử lại.",
};
const fixes = {
  dm_closed: "Bot Pawket chưa nhắn được cho bạn. Hãy cho phép tin nhắn trực tiếp từ thành viên máy chủ Pawket rồi bấm “Gửi tin thử”; nếu bạn đã rời máy chủ, hãy bấm “Liên kết Discord” để tham gia lại.",
  server_join_failed: "Chưa thêm được bạn vào máy chủ Discord của Pawket. Vui lòng liên kết lại.",
  account_missing: "Không tìm thấy tài khoản Discord đã liên kết. Vui lòng liên kết lại.",
};
export function DiscordLinkPanel({ value, result, disabled, onLink, onTest, onUnlink }: Readonly<{
  value: DiscordLinkView; result?: DiscordLinkResult | null; disabled: boolean; onLink(): void; onTest(): void; onUnlink(): void;
}>) {
  const testAvailableAt = value.state === "unlinked" ? null : value.testAvailableAt;
  const [elapsed, setElapsed] = useState<string | null>(null);
  const waiting = testAvailableAt !== null && elapsed !== testAvailableAt;
  useEffect(() => {
    if (!testAvailableAt) return;
    const timer = setTimeout(() => setElapsed(testAvailableAt), Math.max(0, Date.parse(testAvailableAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [testAvailableAt]);
  const linked = value.state !== "unlinked";
  const relink = value.state === "unreachable" && value.reason !== "dm_closed";
  return <section aria-label="Discord"><Card>
    <CardHeader><CardTitle role="heading" aria-level={2}>Discord</CardTitle>
      <CardDescription>Pawket sẽ thêm bạn vào máy chủ Discord của Pawket để bot có thể gửi tin nhắn. Tin nhắn chỉ có nhóm thông báo và liên kết về Pawket.</CardDescription></CardHeader>
    <CardContent className="flex min-w-0 flex-col gap-4">
      {result ? <p role="status">{results[result]}</p> : null}
      {linked ? <p className="wrap-anywhere">Đã liên kết với {value.displayName}</p> : null}
      {value.state === "unreachable" && value.reason ? <p>{fixes[value.reason]}</p> : null}
      <div className="flex flex-wrap gap-3">
        {!linked || value.state === "unreachable" ? <Button disabled={disabled} onClick={onLink}>Liên kết Discord</Button> : null}
        {linked && !relink ? <Button variant="outline" disabled={disabled || waiting} onClick={onTest}>Gửi tin thử</Button> : null}
        {linked ? <Button variant="outline" disabled={disabled} onClick={onUnlink}>Hủy liên kết</Button> : null}
      </div>
      {linked ? <p className="text-sm text-muted-foreground">Hủy liên kết không đưa bạn ra khỏi máy chủ Discord. Bạn có thể tự rời máy chủ.</p> : null}
    </CardContent>
  </Card></section>;
}
