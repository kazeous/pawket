"use client";

import { useRef, useState } from "react";
import type { DiscordCategory, DiscordLinkResult, DiscordLinkView, OptionalEmailCategory } from "@pawket/notifications";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { TipRequestError } from "../tips/tip-client";
import { sendDiscordTest, startDiscordLink, writeNotification } from "./notification-client";
import { DiscordLinkPanel } from "./discord-link-panel";

type Preferences = Readonly<{ email: Partial<Record<OptionalEmailCategory, boolean>>; owner: boolean; discord?: DiscordLinkView }>;
const categories: readonly { category: OptionalEmailCategory; title: string; label: string }[] = [
  { category: "orders", title: "Đơn commission", label: "Email về đơn commission" },
  { category: "messages", title: "Tin nhắn", label: "Email về tin nhắn" },
  { category: "deliveries", title: "Bản nháp và phản hồi", label: "Email về bản nháp và phản hồi" },
  { category: "disputes_refunds", title: "Khiếu nại và hoàn tiền", label: "Email về khiếu nại và hoàn tiền" },
  { category: "moderation", title: "Kiểm duyệt và kháng nghị", label: "Email về kiểm duyệt và kháng nghị" },
  { category: "owner_queue", title: "Hàng đợi xử lý", label: "Email về hàng đợi xử lý" },
];
const discordCategory = (category: OptionalEmailCategory): category is DiscordCategory => category !== "moderation" && category !== "owner_queue";
const statuses = { saved: "Đã lưu lựa chọn.", failed: "Chưa lưu được lựa chọn. Vui lòng thử lại.",
  test_sent: "Đã gửi tin thử.", test_failed: "Chưa gửi được tin thử. Vui lòng thử lại.", unlinked: "Đã hủy liên kết Discord.",
  link_failed: "Chưa liên kết được Discord. Vui lòng thử lại.", unlink_failed: "Chưa hủy được liên kết Discord. Vui lòng thử lại.",
  rate_limited: "Vui lòng chờ một phút trước khi gửi tin thử lại.",
  link_rate_limited: "Bạn đã bắt đầu liên kết nhiều lần. Vui lòng thử lại sau ít phút." };
export function NotificationPreferences({ initial, discordResult }: Readonly<{ initial: Preferences; discordResult?: DiscordLinkResult }>) {
  const [email, setEmail] = useState(initial.email); const [discord, setDiscord] = useState(initial.discord);
  const [callback, setCallback] = useState(discordResult); const [busy, setBusy] = useState(false); const [status, setStatus] = useState<keyof typeof statuses | null>(null);
  const running = useRef(false);
  async function change(channel: "email" | "discord", category: OptionalEmailCategory, enabled: boolean) {
    if (running.current) return; running.current = true; setBusy(true); setStatus(null); setCallback(undefined);
    try { await writeNotification("/api/v1/notifications/preferences", "PUT", { channel, category, enabled });
      if (channel === "email") setEmail((current) => ({ ...current, [category]: enabled }));
      else setDiscord((current) => current && current.state !== "unlinked" ? { ...current, categories: { ...current.categories, [category]: enabled } } : current);
      setStatus("saved");
    } catch { setStatus("failed"); } finally { running.current = false; setBusy(false); }
  }
  async function manageDiscord(action: "link" | "test" | "unlink") {
    if (running.current) return; running.current = true; setBusy(true); setStatus(null); setCallback(undefined);
    try {
      if (action === "link") window.location.assign(await startDiscordLink());
      else if (action === "unlink") { await writeNotification("/api/v1/notifications/discord/link", "DELETE"); setDiscord({ state: "unlinked" }); setStatus("unlinked"); }
      // An unreachable result is explained by the alert in the Discord card; a banner here would only repeat it.
      else { const next = await sendDiscordTest(); setDiscord(next); setStatus(next.state === "active" ? "test_sent" : null); }
    } catch (error) {
      const limited = error instanceof TipRequestError && error.code === "rate_limited";
      setStatus(limited ? action === "link" ? "link_rate_limited" : "rate_limited"
        : action === "test" ? "test_failed" : action === "link" ? "link_failed" : "unlink_failed");
      // Failed tests are throttled by the server too; keep the button paused when its response is unavailable.
      if (action === "test") setDiscord((current) => current && current.state !== "unlinked" ? { ...current, testAvailableAt: new Date(Date.now() + 60_000).toISOString() } : current);
    } finally { running.current = false; setBusy(false); }
  }
  const failed = status !== null && ["failed", "test_failed", "link_failed", "unlink_failed", "rate_limited", "link_rate_limited"].includes(status);
  return <section className="flex min-w-0 flex-col gap-5" aria-label={discord ? "Cài đặt thông báo" : "Cài đặt email thông báo"} aria-busy={busy}>
    <p className="text-muted-foreground">{discord ? "Thông báo trong ứng dụng luôn nhận đầy đủ. Chọn email và nhóm thông báo bạn muốn nhận thêm qua Discord." : "Thông báo trong ứng dụng luôn nhận đầy đủ. Các lựa chọn dưới đây chỉ áp dụng cho email về cập nhật mới."}</p>
    {status && failed ? <Alert variant="destructive"><AlertDescription>{statuses[status]}</AlertDescription></Alert> : null}
    {status && !failed ? <p role="status">{statuses[status]}</p> : null}
    {discord ? <DiscordLinkPanel value={discord} result={callback} disabled={busy} onLink={() => void manageDiscord("link")}
      onTest={() => void manageDiscord("test")} onUnlink={() => void manageDiscord("unlink")} /> : null}
    <FieldGroup className="grid gap-4 md:grid-cols-2">{categories.filter((row) => row.category !== "owner_queue" || initial.owner).map((row) =>
      <Card key={row.category}><CardHeader><CardTitle role="heading" aria-level={2}>{row.title}</CardTitle>
        <CardDescription>Email về các cập nhật trong nhóm này.</CardDescription></CardHeader><CardContent className="flex flex-col gap-4">
        <Field orientation="horizontal" data-disabled={busy}><FieldContent><FieldLabel htmlFor={`email-${row.category}`}>{row.label}</FieldLabel>
          <FieldDescription>Thông báo cần bạn xử lý trong nhóm này luôn được gửi qua email.</FieldDescription></FieldContent>
          <Switch id={`email-${row.category}`} aria-label={row.label} checked={email[row.category] === true} disabled={busy}
            onCheckedChange={(enabled) => void change("email", row.category, enabled)} />
        </Field>
        {discord ? discordCategory(row.category) ? <Field orientation="horizontal" data-disabled={busy || discord.state === "unlinked"}>
          <FieldContent><FieldLabel htmlFor={`discord-${row.category}`}>{row.label.replace(/^Email/u, "Tin nhắn Discord")}</FieldLabel>
            <FieldDescription>{discord.state === "unlinked" ? "Liên kết Discord để chọn nhóm thông báo." : "Nhận thêm thông báo trong nhóm này qua Discord."}</FieldDescription></FieldContent>
          <Switch id={`discord-${row.category}`} aria-label={row.label.replace(/^Email/u, "Tin nhắn Discord")} checked={discord.state !== "unlinked" && discord.categories[row.category] === true}
            disabled={busy || discord.state === "unlinked"} onCheckedChange={(enabled) => void change("discord", row.category, enabled)} />
        </Field> : <p className="text-sm text-muted-foreground">Không gửi qua Discord</p> : null}
      </CardContent></Card>)}</FieldGroup>
    <div className="grid gap-4 md:grid-cols-2">{["Tip", "Tài khoản và bảo mật"].map((title) => <Card key={title}>
      <CardHeader><CardTitle role="heading" aria-level={2}>{title}</CardTitle><CardDescription>Luôn bật</CardDescription></CardHeader>
      <CardContent><p className="text-sm text-muted-foreground">Các email của nhóm này luôn được gửi và không có lựa chọn tắt.</p></CardContent>
    </Card>)}</div>
  </section>;
}
