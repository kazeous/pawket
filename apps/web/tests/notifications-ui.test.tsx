// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { DiscordLinkView } from "@pawket/notifications";

const { push, platform } = vi.hoisted(() => ({ push: vi.fn(), platform: {
  notifications: { mode: "enabled", list: vi.fn(), readPreferences: vi.fn() }, notificationDiscord: { mode: "disabled", read: vi.fn() }, authenticate: vi.fn(),
} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), notFound: () => { throw new Error("NOT_FOUND"); }, redirect: (path: string) => { throw new Error(`REDIRECT:${path}`); } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("../src/platform/runtime", () => ({ getPlatformRuntime: () => platform }));
vi.mock("../src/ui/app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => children }));
import { NotificationBell } from "../src/ui/notifications/notification-bell";
import { NotificationInbox } from "../src/ui/notifications/notification-inbox";
import NotificationsPage from "../src/app/notifications/page";
import { NotificationPreferences } from "../src/ui/notifications/notification-preferences";
import NotificationSettingsPage from "../src/app/settings/notifications/page";
import { sendDiscordTest, startDiscordLink } from "../src/ui/notifications/notification-client";

const id = "10000000-0000-4000-8000-000000000001";
const item = { id, kind: "order_completed" as const, variant: null, title: "Đơn đã hoàn tất", body: "Bạn có thể xem lại lịch sử đơn.", actionLabel: "Xem đơn",
  actionRequired: true, linkPath: `/commissions/${id}`, count: 1, createdAt: "2026-10-12T00:00:00.000Z", read: false };
let container: HTMLDivElement; let root: Root; let fetch: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); push.mockReset();
  platform.notifications.mode = "enabled"; platform.authenticate.mockReset().mockResolvedValue({ userId: "viewer" });
  platform.notificationDiscord.mode = "disabled"; platform.notificationDiscord.read.mockReset().mockResolvedValue({ state: "unlinked" });
  platform.notifications.list.mockReset().mockResolvedValue({ items: [item], nextCursor: null });
  fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
async function mount(node: ReactNode) { await act(async () => root.render(node)); }

test("bell fetches once on mount, uses the unread label and shows 99+ at the cap", async () => {
  fetch.mockResolvedValue(Response.json({ unread: 99 }));
  await mount(<NotificationBell />);
  expect(container.querySelector('a[href="/notifications"]')?.getAttribute("aria-label")).toBe("Thông báo, 99 chưa đọc");
  expect(container.textContent).toContain("99+");
  await mount(<NotificationBell />); expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0]![0]).toBe("/api/v1/notifications/summary");
});
test.each([404, 503, 200])("bell is hidden on errors or invalid data (%s)", async (status) => {
  fetch.mockResolvedValue(Response.json({ unread: "unsafe" }, { status }));
  await mount(<NotificationBell />); expect(container.innerHTML).toBe("");
});
test("inbox marks one item before navigating and can mark all read", async () => {
  fetch.mockImplementation(async () => new Response(null, { status: 204 }));
  await mount(<NotificationInbox initial={{ items: [item], nextCursor: null }} />);
  expect(container.textContent).toContain("Cần bạn xử lý");
  expect(container.querySelector('a[href="/settings/notifications"]')).not.toBeNull();
  await act(async () => container.querySelector<HTMLAnchorElement>(`a[href="${item.linkPath}"]`)!.click());
  expect(JSON.parse(fetch.mock.calls[0]![1].body)).toEqual({ ids: [id] }); expect(push).toHaveBeenCalledWith(item.linkPath);
  await act(async () => Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Đánh dấu tất cả là đã đọc")!.click());
  expect(JSON.parse(fetch.mock.calls[1]![1].body)).toEqual({ all: true });
  expect(container.querySelector('[data-unread="true"]')).toBeNull();
});
test("inbox loads the next page and preserves existing items on a read failure", async () => {
  fetch.mockResolvedValueOnce(Response.json({ items: [{ ...item, id: id.slice(0, -1) + "2", read: true }], nextCursor: null }));
  await mount(<NotificationInbox initial={{ items: [item], nextCursor: "abc_-" }} />);
  await act(async () => Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Xem thêm")!.click());
  expect(fetch.mock.calls[0]![0]).toBe("/api/v1/notifications?cursor=abc_-"); expect(container.querySelectorAll("li")).toHaveLength(2);
  fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await act(async () => Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Đánh dấu tất cả là đã đọc")!.click());
  expect(container.querySelector('[data-unread="true"]')).not.toBeNull(); expect(container.querySelector('[role="alert"]')).not.toBeNull();
});
test("notification page is unavailable while disabled, redirects anonymous users and loads only the viewer's inbox", async () => {
  platform.notifications.mode = "disabled";
  await expect(NotificationsPage()).rejects.toThrow("NOT_FOUND"); expect(platform.authenticate).not.toHaveBeenCalled();
  platform.notifications.mode = "enabled"; platform.authenticate.mockResolvedValue(null);
  await expect(NotificationsPage()).rejects.toThrow("REDIRECT:/sign-in?returnTo=/notifications");
  platform.authenticate.mockResolvedValue({ userId: "viewer" });
  await mount(await NotificationsPage()); expect(platform.notifications.list).toHaveBeenCalledWith("viewer", null); expect(container.textContent).toContain(item.title);
});
test("preferences show informational switches, always-on rows and save one category at a time", async () => {
  fetch.mockResolvedValue(new Response(null, { status: 204 }));
  await mount(<NotificationPreferences initial={{ owner: false, email: { orders: true, messages: true, deliveries: true, disputes_refunds: true, moderation: true } }} />);
  expect(container.querySelectorAll('[role="switch"]')).toHaveLength(5);
  expect(container.textContent).not.toContain("Hàng đợi xử lý");
  expect(container.textContent).toContain("Luôn bật"); expect(container.textContent).toContain("Thông báo trong ứng dụng luôn nhận đầy đủ");
  const orders = container.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Email về đơn commission"]')!;
  await act(async () => orders.click());
  expect(JSON.parse(fetch.mock.calls[0]![1].body)).toEqual({ channel: "email", category: "orders", enabled: false });
  expect(orders.getAttribute("aria-checked")).toBe("false");
  fetch.mockResolvedValueOnce(new Response(null, { status: 503 })); await act(async () => orders.click());
  expect(orders.getAttribute("aria-checked")).toBe("false"); expect(container.querySelector('[role="alert"]')).not.toBeNull();
});
test("settings page is gated and shows the owner queue only with an active owner grant", async () => {
  platform.notifications.mode = "disabled";
  await expect(NotificationSettingsPage({})).rejects.toThrow("NOT_FOUND"); expect(platform.authenticate).not.toHaveBeenCalled();
  platform.notifications.mode = "enabled"; platform.authenticate.mockResolvedValue(null);
  await expect(NotificationSettingsPage({})).rejects.toThrow("REDIRECT:/sign-in?returnTo=/settings/notifications");
  platform.authenticate.mockResolvedValue({ userId: "viewer" });
  platform.notifications.readPreferences.mockResolvedValue({ owner: true, email: { orders: true, messages: true, deliveries: true, disputes_refunds: true, moderation: true, owner_queue: true } });
  await mount(await NotificationSettingsPage({})); expect(container.querySelectorAll('[role="switch"]')).toHaveLength(6);
  expect(platform.notifications.readPreferences).toHaveBeenCalledWith("viewer"); expect(container.textContent).toContain("Hàng đợi xử lý");
});

const discord: DiscordLinkView = { state: "active", displayName: "FAKE-DISPLAY-NAME-MARKER", reason: null,
  categories: { orders: false, messages: false, deliveries: false, disputes_refunds: false }, testAvailableAt: null };
const preferences = { owner: true, email: { orders: true, messages: true, deliveries: true, disputes_refunds: true, moderation: true, owner_queue: true } };
const button = (text: string) => Array.from(container.querySelectorAll("button")).find((b) => b.textContent === text)!;
test("Discord settings are absent while disabled and unlinked category switches cannot send", async () => {
  await mount(<NotificationPreferences initial={preferences} />);
  expect(container.textContent).not.toContain("Discord");
  await mount(<NotificationPreferences initial={{ ...preferences, discord: { state: "unlinked" } }} key="unlinked" />);
  expect(button("Liên kết Discord")).toBeDefined();
  const switches = container.querySelectorAll<HTMLButtonElement>('[role="switch"][aria-label^="Tin nhắn Discord"]');
  expect(switches).toHaveLength(4); for (const control of switches) expect(control.getAttribute("aria-disabled")).toBe("true");
  expect(container.textContent?.match(/Không gửi qua Discord/gu)).toHaveLength(2); expect(fetch).not.toHaveBeenCalled();
});
test("a rate-limited Discord link start shows the link message, not the test-message one", async () => {
  await mount(<NotificationPreferences initial={{ ...preferences, discord: { state: "unlinked" } }} />);
  fetch.mockResolvedValueOnce(Response.json({ code: "rate_limited" }, { status: 429 }));
  await act(async () => button("Liên kết Discord").click());
  expect(container.textContent).toContain("Bạn đã bắt đầu liên kết nhiều lần. Vui lòng thử lại sau ít phút.");
  expect(container.textContent).not.toContain("gửi tin thử lại");
});
test("Discord preferences save only the selected category and preserve its state on failure", async () => {
  fetch.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await mount(<NotificationPreferences initial={{ ...preferences, discord }} />);
  const orders = container.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Tin nhắn Discord về đơn commission"]')!;
  await act(async () => orders.click()); expect(JSON.parse(fetch.mock.calls[0]![1].body)).toEqual({ channel: "discord", category: "orders", enabled: true });
  expect(orders.getAttribute("aria-checked")).toBe("true"); expect(container.textContent).toContain("Đã lưu lựa chọn.");
  fetch.mockResolvedValueOnce(new Response(null, { status: 503 })); await act(async () => orders.click());
  expect(orders.getAttribute("aria-checked")).toBe("true"); expect(container.querySelector('[role="alert"]')).not.toBeNull();
});
test("a Discord test updates the link state and cooldown and unlink sends no body", async () => {
  fetch.mockResolvedValueOnce(Response.json({ discord: { ...discord, state: "unreachable", reason: "dm_closed", testAvailableAt: new Date(Date.now() + 60_000).toISOString() } }));
  await mount(<NotificationPreferences initial={{ ...preferences, discord }} />);
  const cardAlert = () => container.querySelector('section[aria-label="Discord"] [role="alert"]');
  expect(cardAlert()).toBeNull();
  await act(async () => button("Gửi tin thử").click());
  expect(JSON.parse(fetch.mock.calls[0]![1].body)).toEqual({});
  // The problem is stated once, as an alert inside the Discord card; the generic test-failed banner would only repeat it.
  expect(cardAlert()!.textContent).toContain("Bot Pawket chưa nhắn được cho bạn");
  expect(cardAlert()!.textContent).toContain("Hãy cho phép tin nhắn trực tiếp từ thành viên máy chủ Pawket");
  // Discord answers 50278 both when DMs are off for the server and when the user left it, so rejoining is offered too.
  expect(cardAlert()!.textContent).toContain("Nếu bạn đã rời máy chủ");
  expect(container.textContent).not.toContain("Chưa gửi được tin thử");
  expect(button("Gửi tin thử").disabled).toBe(true); expect(button("Liên kết Discord")).toBeDefined();
  fetch.mockResolvedValueOnce(new Response(null, { status: 204 })); await act(async () => button("Hủy liên kết").click());
  expect(fetch.mock.calls[1]![1]).toMatchObject({ method: "DELETE", body: undefined }); expect(button("Liên kết Discord")).toBeDefined();
  expect(container.querySelector('[role="switch"][aria-label="Tin nhắn Discord về đơn commission"]')!.getAttribute("aria-disabled")).toBe("true");
});
test("Discord test cooldown expires and failed requests never expose provider errors", async () => {
  vi.useFakeTimers();
  try {
    await mount(<NotificationPreferences initial={{ ...preferences, discord: { ...discord, testAvailableAt: new Date(Date.now() + 60_000).toISOString() } }} />);
    expect(button("Gửi tin thử").disabled).toBe(true); await act(async () => vi.advanceTimersByTime(60_000)); expect(button("Gửi tin thử").disabled).toBe(false);
    fetch.mockRejectedValueOnce(new Error("FAKE-PRIVATE-PROVIDER-MARKER")); await act(async () => button("Gửi tin thử").click());
    expect(button("Gửi tin thử").disabled).toBe(true); expect(container.textContent).not.toContain("FAKE-PRIVATE-PROVIDER-MARKER");
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
  } finally { vi.useRealTimers(); }
});
test.each([["server_join_failed", "Chưa thêm được bạn vào máy chủ Pawket"], ["account_missing", "Không tìm thấy tài khoản Discord đã liên kết"]] as const)(
  "Discord reason %s shows an alert asking the user to link again", async (reason, title) => {
    await mount(<NotificationPreferences initial={{ ...preferences, discord: { ...discord, state: "unreachable", reason } }} />);
    const alert = container.querySelector('section[aria-label="Discord"] [role="alert"]')!;
    expect(alert.textContent).toContain(title); expect(alert.textContent).toContain("Liên kết Discord");
    expect(button("Liên kết Discord")).toBeDefined(); expect(button("Gửi tin thử")).toBeUndefined();
  });
test.each(["linked", "unreachable", "cancelled", "expired", "in_use", "failed"] as const)("settings renders the fixed Discord callback status %s", async (result) => {
  platform.notificationDiscord.mode = "enabled"; platform.notifications.readPreferences.mockResolvedValue(preferences);
  await mount(await NotificationSettingsPage({ searchParams: Promise.resolve({ discord: result }) }));
  expect(platform.notificationDiscord.read).toHaveBeenCalledExactlyOnceWith("viewer");
  expect(container.querySelector('[role="status"]')?.textContent).toBeTruthy();
});
test.each(["FAKE-PRIVATE-QUERY-MARKER", "__proto__", ["linked", "failed"]])("settings ignores an invalid Discord callback value %s", async (value) => {
  platform.notificationDiscord.mode = "enabled"; platform.notifications.readPreferences.mockResolvedValue(preferences);
  await mount(await NotificationSettingsPage({ searchParams: Promise.resolve({ discord: value }) }));
  expect(container.querySelector('[role="status"]')).toBeNull(); expect(container.textContent).not.toContain("FAKE-PRIVATE-QUERY-MARKER");
});
test("Discord link navigation accepts the provider and loopback fake and rejects other targets", async () => {
  for (const authorizationUrl of ["https://discord.com/oauth2/authorize?state=FAKE-STATE-MARKER", "http://127.0.0.1:4190/oauth2/authorize?state=FAKE-STATE-MARKER"]) {
    fetch.mockResolvedValueOnce(Response.json({ authorizationUrl })); expect(await startDiscordLink()).toBe(authorizationUrl);
  }
  for (const authorizationUrl of ["javascript:alert(1)", "https://example.invalid/oauth2/authorize", "https://discord.com/api/v10/users/@me"]) {
    fetch.mockResolvedValueOnce(Response.json({ authorizationUrl })); await expect(startDiscordLink()).rejects.toThrow();
  }
});
test("Discord test responses preserve Unicode display names and reject malformed link views", async () => {
  const view = { ...discord, displayName: "🎨".repeat(100) };
  fetch.mockResolvedValueOnce(Response.json({ discord: view })); expect(await sendDiscordTest()).toEqual(view);
  fetch.mockResolvedValueOnce(Response.json({ discord: { ...discord, categories: { orders: true } } })); await expect(sendDiscordTest()).rejects.toThrow();
});
