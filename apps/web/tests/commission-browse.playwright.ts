import { expect, test, type APIRequestContext } from "@playwright/test";

import { publicPackagesSchema, type PublicPackage } from "../src/ui/commissions/commission-client";
import { tipBrowserHandle } from "./increment-four-global-setup";
import { expectAccessibleLayout } from "./public-layout-check";

const intakeOffOrigin = "http://127.0.0.1:4182";
const creatorPath = `/creators/${tipBrowserHandle}`;
const fixtureRoutes = ["fixed_immediate", "fixed_approval", "custom_quote"] as const;

async function readPublicPackages(request: APIRequestContext) {
  const response = await request.get(`/api/v1/public${creatorPath}/commissions`);
  expect(response.status()).toBe(200);
  return publicPackagesSchema.parse(await response.json()).packages;
}

function fixturePackage(packages: readonly PublicPackage[], route: PublicPackage["route"]) {
  const title = `Gói kiểm thử ${route}`;
  const offering = packages.find((pkg) => pkg.title === title && pkg.route === route);
  if (!offering) throw new Error(`Missing fixture package: ${title}`);
  return offering;
}

for (const width of [375, 1440]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("the packages page lists the fixture's packages with status and price", async ({ page, request }) => {
      const packages = await readPublicPackages(request);
      const fixtures = fixtureRoutes.map((route) => fixturePackage(packages, route));
      await page.goto("/packages");
      await expect(page.getByRole("heading", { name: "Gói commission", level: 1 })).toBeVisible();

      for (const offering of fixtures) {
        const title = page.getByRole("link", { name: offering.title, exact: true });
        const card = page.locator("[data-package-card]").filter({ has: title });
        await expect(card.getByRole("link", { name: offering.title, exact: true }))
          .toHaveAttribute("href", `${creatorPath}/commissions/${offering.id}`);
        await expect(card.locator(".package-card__price")).toHaveText(offering.terms ? "500.000 ₫" : "Giá theo brief");
        const status = card.locator(".package-card__status");
        await expect(status).toHaveText(offering.accepting
          ? /^(Đang nhận yêu cầu|Đã hết suất|Nhận yêu cầu · chưa giữ suất)$/u
          : "Tạm ngưng nhận đơn");
      }
      await expectAccessibleLayout(page);

      const chip = page.getByRole("link", { name: "Minh hoạ", exact: true });
      await chip.click();
      await expect(page).toHaveURL(/\/packages\?discipline=illustration$/u);
      await expect(chip).toHaveAttribute("aria-current", "page");
      for (const { title } of fixtures) {
        await expect(page.locator("[data-package-card]").getByRole("link", { name: title, exact: true })).toBeVisible();
      }
      await expectAccessibleLayout(page);

      for (const query of ["discipline=nope", "cursor=x", "page=2"]) {
        expect((await request.get(`/packages?${query}`)).status(), query).toBe(404);
      }
    });

    test("home shows accepting packages and the header links to /packages", async ({ page }) => {
      await page.goto("/");
      const header = page.locator(".site-header");
      await expect(header.getByRole("link", { name: "Commission", exact: true })).toHaveAttribute("href", "/packages");
      const packages = page.getByRole("region", { name: "Gói commission đang nhận" });
      await expect(packages.getByRole("link", { name: "Xem tất cả", exact: true })).toHaveAttribute("href", "/packages");
      const cards = packages.locator("[data-package-card]");
      await expect(cards.locator('[data-accepting="true"]').first()).toBeVisible();
      await expect(cards.locator('[data-accepting="false"]').first()).toBeHidden();
      await expectAccessibleLayout(page);
    });

    test("the creator page shows the commission tab and the profile list", async ({ page, request }) => {
      const packages = await readPublicPackages(request);
      await page.goto(creatorPath);

      const tabs = page.getByRole("navigation", { name: "Nội dung trang nghệ sĩ" });
      const commissionTab = tabs.getByRole("link", { name: `Commission · ${packages.length}`, exact: true });
      await expect(commissionTab).toBeVisible();
      const profile = page.locator(".creator-profile__commissions");
      await expect(profile.getByRole("heading", { name: "Commission", exact: true })).toBeVisible();
      const rows = profile.getByRole("listitem");
      await expect(rows.first()).toBeVisible();
      expect(await rows.count()).toBeLessThanOrEqual(3);
      await expect(profile.getByRole("link", { name: "Xem tất cả", exact: true }))
        .toHaveAttribute("href", "?tab=commissions#creator-content");

      await commissionTab.click();
      await expect(commissionTab).toHaveAttribute("aria-current", "page");
      const cards = page.getByRole("region", { name: "Gói commission", exact: true }).locator("[data-package-card]");
      for (const route of fixtureRoutes) {
        const offering = fixturePackage(packages, route);
        await expect(cards.getByRole("link", { name: offering.title, exact: true }))
          .toHaveAttribute("href", `${creatorPath}/commissions/${offering.id}`);
      }
      await expectAccessibleLayout(page);
    });

    test("the package page keeps terms before the request and one report button", async ({ page, request }) => {
      const offering = fixturePackage(await readPublicPackages(request), "fixed_immediate");
      await page.goto(`${creatorPath}/commissions/${offering.id}`);
      await expect(page.getByRole("heading", { name: offering.title, exact: true, level: 1 })).toBeVisible();
      const report = page.getByRole("button", { name: "Báo cáo", exact: true });
      await expect(report).toHaveCount(1);
      await expect(report).toBeVisible();

      const terms = page.getByRole("heading", { name: "Nội dung và điều khoản", exact: true });
      await expect(terms).toBeVisible();
      await expect(page.locator("#commission-request")).toBeVisible();
      expect(await terms.evaluate((heading) => {
        const requestAnchor = document.getElementById("commission-request");
        return requestAnchor !== null && Boolean(heading.compareDocumentPosition(requestAnchor) & Node.DOCUMENT_POSITION_FOLLOWING);
      })).toBe(true);
      await expect(page.getByRole("link", { name: "Gửi yêu cầu", exact: true })).toHaveAttribute("href", "#commission-request");
      await expectAccessibleLayout(page);
    });

    test("with intake off there is no commission UI and /packages is a 404", async ({ page, request }) => {
      expect((await request.get(`${intakeOffOrigin}/packages`)).status()).toBe(404);

      expect((await page.goto(`${intakeOffOrigin}/`))?.status()).toBe(200);
      const header = page.locator(".site-header");
      await expect(header.getByRole("link", { name: "Commission", exact: true })).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Gói commission đang nhận", exact: true })).toHaveCount(0);
      await expectAccessibleLayout(page);

      expect((await page.goto(`${intakeOffOrigin}${creatorPath}?tab=commissions`))?.status()).toBe(200);
      await expect(header.getByRole("link", { name: "Commission", exact: true })).toHaveCount(0);
      const tabs = page.getByRole("navigation", { name: "Nội dung trang nghệ sĩ" });
      await expect(tabs).toBeVisible();
      await expect(tabs.getByRole("link", { name: /^Commission(?: · \d+)?$/u })).toHaveCount(0);
      await expectAccessibleLayout(page);
    });
  });
}
