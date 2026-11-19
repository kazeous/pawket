import { randomUUID } from "node:crypto";

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { feedArtistHandle, feedArtistName, feedArtworks } from "./increment-three-fixture";
import { resetIncrementThreeState } from "./increment-three-global-setup";

const creatorPath = `/creators/${feedArtistHandle}`;
const [firstWork, secondWork] = feedArtworks;
const firstWorkPath = `${creatorPath}/works/${firstWork.id}`;
const secondWorkPath = `${creatorPath}/works/${secondWork.id}`;
const feedWorkNames = /^Feed work (?:one|two)$/u;
const overflowSelector = [
  ".site-header > *", ".creator-profile__banner", ".creator-profile__column", ".creator-profile__main",
  ".discipline-chips", "[data-artwork-tile]",
].join(", ");

async function expectAccessibleLayout(page: Page) {
  await expect(page.locator(".account-session-loading")).toBeHidden();
  const bounds = await page.evaluate((selector) => {
    const { clientWidth, scrollWidth } = document.documentElement;
    const clipped = [...document.querySelectorAll(selector)].flatMap((element) => {
      const right = element.getBoundingClientRect().right;
      return right > clientWidth + 1 ? [{ element: element.getAttribute("class") ?? element.tagName, right }] : [];
    });
    return { clientWidth, scrollWidth, clipped };
  }, overflowSelector);
  expect(bounds.scrollWidth, "document horizontal overflow").toBeLessThanOrEqual(bounds.clientWidth);
  expect(bounds.clipped, `elements beyond the ${bounds.clientWidth}px viewport`).toEqual([]);
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.filter(({ impact }) => impact === "serious" || impact === "critical")).toEqual([]);
}

test.beforeEach(async () => resetIncrementThreeState());

for (const width of [375, 1440]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 900 }, contextOptions: { reducedMotion: "reduce" } });

    test("home lists new artworks and new artists", async ({ page }) => {
      await page.goto("/");
      await expect(page.getByRole("heading", { name: "Tìm nghệ sĩ cho ý tưởng của bạn." })).toBeVisible();
      const latest = page.getByRole("region", { name: "Tác phẩm mới" });
      await expect(latest.getByRole("link", { name: secondWork.title, exact: true })).toHaveAttribute("href", secondWorkPath);
      await expect(latest.getByRole("link", { name: feedWorkNames })).toHaveText([secondWork.title, firstWork.title]);
      const artists = page.getByRole("region", { name: "Nghệ sĩ mới" });
      await expect(artists.getByRole("link", { name: feedArtistName, exact: true })).toBeVisible();
      await expectAccessibleLayout(page);
    });

    test("the artwork feed filters by discipline and rejects bad parameters", async ({ page, request }) => {
      await page.goto("/artworks");
      await expect(page.getByRole("link", { name: feedWorkNames })).toHaveText([secondWork.title, firstWork.title]);
      await expectAccessibleLayout(page);

      await page.getByRole("link", { name: "Hội hoạ", exact: true }).click();
      await expect(page.getByRole("link", { name: secondWork.title, exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: firstWork.title, exact: true })).toHaveCount(0);
      await expectAccessibleLayout(page);

      for (const query of ["page=2", "discipline=nope", "cursor=x"]) {
        expect((await request.get(`/artworks?${query}`)).status(), query).toBe(404);
      }
    });

    test("a tile opens its artwork page with report and back link", async ({ page }) => {
      await page.goto("/artworks");
      await page.getByRole("link", { name: firstWork.title, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${firstWorkPath}$`, "u"));
      await expect(page.getByRole("heading", { name: firstWork.title, level: 1 })).toBeVisible();
      await expect(page.getByRole("img", { name: firstWork.alt, exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Báo cáo tác phẩm này", exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: `Trang của ${feedArtistName}`, exact: true })).toHaveAttribute("href", creatorPath);
      const related = page.getByRole("region", { name: `Thêm từ ${feedArtistName}` });
      await expect(related.getByRole("link", { name: secondWork.title, exact: true })).toBeVisible();
      await expectAccessibleLayout(page);
    });

    test("artwork URLs 404 for unknown ids and redirect from a former handle", async ({ page, request }) => {
      const unknown = await page.goto(`${creatorPath}/works/${randomUUID()}`);
      expect(unknown?.status()).toBe(404);
      await expectAccessibleLayout(page);

      // Inspect the alias response without following it, since Artist One's seed has no showcases.
      const alias = await request.get(`/creators/former-name/works/${firstWork.id}`, { maxRedirects: 0 });
      expect(alias.status()).toBe(308);
      expect(alias.headers().location).toBe(`/creators/artist-one/works/${firstWork.id}`);
    });

    test("the creator page defaults to works and ignores an unknown tab", async ({ page }) => {
      for (const path of [creatorPath, `${creatorPath}?tab=bogus`]) {
        await page.goto(path);
        const tabs = page.getByRole("navigation", { name: "Nội dung trang nghệ sĩ" });
        await expect(tabs.getByRole("link", { name: "Tác phẩm · 2", exact: true })).toHaveAttribute("aria-current", "page");
        await expect(page.locator("[data-artwork-tile] h2")).toHaveText([firstWork.title, secondWork.title]);
        await expect(page.getByRole("link", { name: "Gửi tip", exact: true })).toHaveCount(0);
        await expect(tabs.getByRole("link", { name: "Commission", exact: true })).toHaveCount(0);
        await expectAccessibleLayout(page);
      }
    });
  });
}
