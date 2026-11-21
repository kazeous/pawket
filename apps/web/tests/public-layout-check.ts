import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

const overflowSelector = [
  ".site-header > *", ".creator-profile__banner", ".creator-profile__column", ".creator-profile__main",
  ".discipline-chips", "[data-artwork-tile]", "[data-package-card]", ".package-panel",
].join(", ");

export async function expectAccessibleLayout(page: Page) {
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
