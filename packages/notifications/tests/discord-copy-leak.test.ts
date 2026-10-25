import { describe, expect, test } from "vitest";
import { DISCORD_CATEGORIES, type DiscordCategory } from "../src/discord/policy.js";
import { renderDiscordMessage, renderDiscordTestMessage } from "../src/discord/copy.js";

const appBaseUrl = "https://pawket.example";
const MARKERS = ["MARKER-MESSAGE-BODY", "MARKER-FILE.png", "9704229999999999", "MARKER-REPORTER", "MARKER-OWNER-REASON", "MARKER-DISPLAY-NAME"] as const;
const privateFields = { message: MARKERS[0], fileName: MARKERS[1], bankAccount: MARKERS[2], reporter: MARKERS[3], ownerReason: MARKERS[4],
  displayName: MARKERS[5], orderId: "11111111-1111-4111-8111-111111111111", mentions: "@everyone @here <@FAKE-USER-MARKER>" };
const COPY: Record<DiscordCategory, readonly [string, string]> = {
  orders: ["Đơn đặt vẽ", "Bạn có cập nhật mới về đơn đặt vẽ."],
  messages: ["Tin nhắn", "Bạn có tin nhắn mới trong một đơn đặt vẽ."],
  deliveries: ["Bản nháp", "Bạn có cập nhật mới về bản nháp."],
  disputes_refunds: ["Khiếu nại và hoàn tiền", "Bạn có cập nhật mới về khiếu nại hoặc hoàn tiền."],
};

describe("Discord copy", () => {
  test.each(DISCORD_CATEGORIES.flatMap((category) => [[category, false] as const, [category, true] as const]))(
    "renderDiscordMessage contains no private data for %s with actionRequired=%s", (category, actionRequired) => {
      const content = renderDiscordMessage({ ...privateFields, category, actionRequired, appBaseUrl });
      expect(content).toBe(`**Pawket · ${COPY[category][0]}**\n${COPY[category][1]}${actionRequired ? " Việc này cần bạn xử lý." : ""}\n${appBaseUrl}/notifications`);
      expect(content.length).toBeLessThan(2_000); expect(content.endsWith(`${appBaseUrl}/notifications`)).toBe(true);
      expect(content).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/iu);
      for (const marker of [...MARKERS, "@everyone", "@here", "<@"]) expect(content).not.toContain(marker);
    });
  test("renderDiscordMessage refuses a non-Discord category", () => {
    for (const category of ["moderation", "owner_queue", "tips", "account", "__proto__", "constructor", "toString", ...MARKERS]) {
      expect(() => renderDiscordMessage({ category: category as DiscordCategory, actionRequired: false, appBaseUrl })).toThrow("invalid_request");
    }
  });
  test("renderDiscordTestMessage uses the planned copy and settings link", () => {
    const content = renderDiscordTestMessage(appBaseUrl);
    expect(content).toBe(`**Pawket · Tin thử**\nDiscord đã được liên kết. Bạn sẽ nhận thông báo Pawket tại đây theo nhóm bạn chọn.\n${appBaseUrl}/settings/notifications`);
    for (const marker of [...MARKERS, "@everyone", "@here", "<@"]) expect(content).not.toContain(marker);
    for (const unsafe of [`${appBaseUrl}/${privateFields.orderId}`, `${appBaseUrl}?name=${MARKERS[5]}`, `https://${MARKERS[0]}@pawket.example`]) {
      expect(() => renderDiscordMessage({ category: "orders", actionRequired: false, appBaseUrl: unsafe })).toThrow("invalid_request");
      expect(() => renderDiscordTestMessage(unsafe)).toThrow("invalid_request");
    }
  });
});
