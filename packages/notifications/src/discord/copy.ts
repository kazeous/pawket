import { NotificationError } from "../policy.js";
import { isDiscordCategory, type DiscordCategory } from "./policy.js";

const COPY: Readonly<Record<DiscordCategory, readonly [string, string]>> = {
  orders: ["Đơn đặt vẽ", "Bạn có cập nhật mới về đơn đặt vẽ."],
  messages: ["Tin nhắn", "Bạn có tin nhắn mới trong một đơn đặt vẽ."],
  deliveries: ["Bản nháp", "Bạn có cập nhật mới về bản nháp."],
  disputes_refunds: ["Khiếu nại và hoàn tiền", "Bạn có cập nhật mới về khiếu nại hoặc hoàn tiền."],
};

function origin(value: string): string {
  try {
    const url = new URL(value);
    if (url.origin === value && (url.protocol === "https:" || url.protocol === "http:")) return value;
  } catch { /* Invalid origins never become message content. */ }
  throw new NotificationError("invalid_request");
}

/** Discord gets only fixed copy and an inbox link; subject ids and other notice fields are deliberately absent. */
export function renderDiscordMessage(input: { category: DiscordCategory; actionRequired: boolean; appBaseUrl: string }): string {
  if (!isDiscordCategory(input.category) || typeof input.actionRequired !== "boolean") throw new NotificationError("invalid_request");
  const [label, line] = COPY[input.category];
  return `**Pawket · ${label}**\n${line}${input.actionRequired ? " Việc này cần bạn xử lý." : ""}\n${origin(input.appBaseUrl)}/notifications`;
}

export function renderDiscordTestMessage(appBaseUrl: string): string {
  return `**Pawket · Tin thử**\nDiscord đã được liên kết. Bạn sẽ nhận thông báo Pawket tại đây theo nhóm bạn chọn.\n${origin(appBaseUrl)}/settings/notifications`;
}
