import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { eq } from "drizzle-orm";
import { createDatabase, notificationDiscordLinks } from "@pawket/database";
import { browserDatabaseUrl } from "./increment-three-database";
import { tipBrowserSessionToken, tipBrowserUserId } from "./increment-four-global-setup";
import { refreshBrowserSession } from "./oidc-browser-fixture";

const fakeModule = new URL("../../../scripts/testing/fake-discord-server.mjs", import.meta.url).href;
const { FAKE_DISCORD } = await import(fakeModule) as { FAKE_DISCORD: Readonly<{ channelId: string; displayName: string }> };
const origin = "http://127.0.0.1:4181"; const fakeOrigin = "http://127.0.0.1:4191";
type FakeRequest = { method: string; path: string; body: { content?: string; allowed_mentions?: { parse: string[] }; flags?: number } | null };
async function signIn(page: Page) {
  await refreshBrowserSession(tipBrowserSessionToken);
  await page.context().addCookies([{ name: "pawket.session", value: tipBrowserSessionToken, domain: "127.0.0.1", path: "/", httpOnly: true, sameSite: "Lax" }]);
}
async function accessible(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
}
async function link(page: Page) {
  await page.goto(`${origin}/settings/notifications`);
  await page.getByRole("button", { name: "Liên kết Discord", exact: true }).click();
  await expect(page).toHaveURL(`${origin}/settings/notifications?discord=linked`);
  await expect(page.getByText(`Đã liên kết với ${FAKE_DISCORD.displayName}`, { exact: true })).toBeVisible();
}
test.beforeEach(async ({ page }) => {
  const db = createDatabase(browserDatabaseUrl);
  try { await db.db.delete(notificationDiscordLinks).where(eq(notificationDiscordLinks.userId, tipBrowserUserId)); }
  finally { await db.close(); }
  await signIn(page);
});

test("link, choose orders, send a test message, unlink", async ({ page, request }) => {
  const before: FakeRequest[] = await (await request.get(`${fakeOrigin}/__fake/requests`)).json();
  await link(page);
  const orders = page.getByRole("switch", { name: "Tin nhắn Discord về đơn commission", exact: true });
  await expect(orders).toHaveAttribute("aria-checked", "false");
  for (const label of ["Tin nhắn Discord về tin nhắn", "Tin nhắn Discord về bản nháp và phản hồi", "Tin nhắn Discord về khiếu nại và hoàn tiền"]) {
    await expect(page.getByRole("switch", { name: label, exact: true })).toHaveAttribute("aria-checked", "false");
  }
  await orders.click(); await expect(orders).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("status")).toHaveText("Đã lưu lựa chọn.");
  await page.reload(); await expect(orders).toHaveAttribute("aria-checked", "true");
  await page.getByRole("button", { name: "Gửi tin thử", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText("Đã gửi tin thử.");
  await expect(page.getByRole("button", { name: "Gửi tin thử", exact: true })).toBeDisabled();
  const recorded: FakeRequest[] = await (await request.get(`${fakeOrigin}/__fake/requests`)).json();
  const sent = recorded.slice(before.length).filter((r) => /\/channels\/\d+\/messages$/u.test(r.path));
  expect(sent).toHaveLength(1);
  expect(sent[0]!.body).toEqual({ content: `**Pawket · Tin thử**\nDiscord đã được liên kết. Bạn sẽ nhận thông báo Pawket tại đây theo nhóm bạn chọn.\n${origin}/settings/notifications`, allowed_mentions: { parse: [] }, flags: 4 });
  expect(sent[0]!.body!.content).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/iu);
  await accessible(page);
  await page.getByRole("button", { name: "Hủy liên kết", exact: true }).click();
  await expect(page.getByRole("button", { name: "Liên kết Discord", exact: true })).toBeVisible();
  await expect(orders).toBeDisabled();
  const preferences = await (await page.request.get(`${origin}/api/v1/notifications/preferences`)).json();
  expect(preferences.discord).toEqual({ state: "unlinked" });
});
test("a test message refused with 50278 shows the direct-message fix", async ({ page, request }) => {
  await link(page);
  // 50278 is what Discord answered in the 2026-10-25 production test run with DMs off for the Pawket server.
  expect((await request.post(`${fakeOrigin}/__fake/fail-next`, { data: { route: `/api/v10/channels/${FAKE_DISCORD.channelId}/messages`, response: { status: 403, body: { code: 50278 } } } })).status()).toBe(204);
  await page.getByRole("button", { name: "Gửi tin thử", exact: true }).click();
  // The fix is an alert inside the Discord card, not plain text, and the generic banner does not repeat it.
  const alert = page.getByRole("region", { name: "Discord", exact: true }).getByRole("alert");
  await expect(alert).toContainText("Bot Pawket chưa nhắn được cho bạn");
  await expect(alert).toContainText("Hãy cho phép tin nhắn trực tiếp từ thành viên máy chủ Pawket rồi bấm “Gửi tin thử”. Nếu bạn đã rời máy chủ, hãy bấm “Liên kết Discord” để tham gia lại.");
  await expect(page.getByText("Chưa gửi được tin thử. Vui lòng thử lại.")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Gửi tin thử", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Liên kết Discord", exact: true })).toBeVisible();
  const preferences = await (await page.request.get(`${origin}/api/v1/notifications/preferences`)).json();
  expect(preferences.discord).toMatchObject({ state: "unreachable", reason: "dm_closed" }); await accessible(page);
});
test("the Discord panel is absent when Discord is disabled", async ({ page }) => {
  const response = await page.goto("http://127.0.0.1:4182/settings/notifications"); expect(response?.status()).toBe(404);
  await expect(page.getByRole("region", { name: "Discord", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Liên kết Discord", exact: true })).toHaveCount(0);
  expect((await page.request.post("http://127.0.0.1:4182/api/v1/notifications/discord/link", { headers: { origin: "http://127.0.0.1:4182" }, data: {} })).status()).toBe(404);
});
