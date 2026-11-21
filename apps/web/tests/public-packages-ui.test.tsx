import type { PublicCreatorPage, PublicCreatorResolution } from "@pawket/catalog";
import type { ServerEnv } from "@pawket/config";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

import { AppShell } from "../src/ui/app-shell";
import type { PublicPackage, WorkspaceView } from "../src/ui/commissions/commission-client";
import { PublicCommissionPackages } from "../src/ui/commissions/commission-pages";
import { CommissionSession } from "../src/ui/commissions/commission-session";
import { PackageWorkbench } from "../src/ui/commissions/package-workbench";
import { PublicCommissionPackagePage } from "../src/ui/commissions/public-package-page";
import {
  PackageCard, packageArt, packagePriceLabel, packageStatusLabel, packageTermsLine, toPackageCard, type PackageSummary,
} from "../src/ui/public/package-card";

type TestEnvironment = Pick<ServerEnv, "CREATOR_PUBLISHING_MODE" | "COMMISSION_INTAKE_MODE"> &
  Partial<Pick<ServerEnv, "APP_BASE_URL" | "TRUST_ENFORCEMENT_MODE">>;

const { loadServerEnv, getPlatformRuntime } = vi.hoisted(() => ({
  loadServerEnv: vi.fn<() => TestEnvironment>(),
  getPlatformRuntime: vi.fn(),
}));
vi.mock("@pawket/config", () => ({ loadServerEnv }));
vi.mock("../src/platform/runtime", () => ({ getPlatformRuntime }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-test-request": "package-page" }) }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...await importOriginal<typeof import("next/navigation")>(),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("server-only", () => ({}));

function renderedLinks(html: string) {
  return [...html.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>(.*?)<\/a>/gsu)]
    .map(([, href, content]) => ({ href, content }));
}

const pkg = {
  id: "sample-package", title: "Portrait", route: "fixed_immediate",
  terms: { amountVnd: 350_000, turnaroundDays: 7, revisionAllowance: 2 },
  showcaseId: "sample-work", accepting: true, capacityAvailable: true,
} satisfies PackageSummary;
const thumb = { derivativeId: "sample-thumb", width: 384, height: 300 };
const display = { derivativeId: "sample-display", width: 1280, height: 1000 };
const artwork = {
  assetId: "sample-media", alternativeText: "Sample artwork", thumbDerivativeId: thumb.derivativeId,
  displayDerivativeId: display.derivativeId, largeDerivativeId: "sample-large",
  dimensions: { thumb: { width: 384, height: 300 }, display: { width: 1280, height: 1000 }, large: { width: 2400, height: 1800 } },
};
const page: PublicCreatorPage = {
  pageId: "sample-page", revisionId: "sample-revision", revisionNumber: 1, canonicalHandle: "sample-artist",
  displayName: "Sample artist", introduction: "Sample introduction", primaryDiscipline: "illustration", secondaryDisciplines: [],
  avatar: { assetId: "sample-avatar", thumb, display }, cover: null, publishedAt: new Date("2026-08-30T00:00:00Z"),
  showcases: [
    { sourceShowcaseId: pkg.showcaseId, position: 0, title: "Sample work", description: "", discipline: "illustration",
      contentLabel: "general_audience", externalUrl: null, media: [artwork, { ...artwork, assetId: "second-media" }] },
    { sourceShowcaseId: "text-only", position: 1, title: "Text work", description: "", discipline: "illustration",
      contentLabel: "general_audience", externalUrl: null, media: [] },
  ],
};
const input = { handle: page.canonicalHandle, displayName: page.displayName, pkg, page };
const packageHref = "/creators/sample-artist/commissions/sample-package";

test("status wording matches today's four labels", () => {
  expect(packageStatusLabel({ ...pkg, accepting: false })).toBe("Tạm ngưng nhận đơn");
  expect(packageStatusLabel(pkg)).toBe("Đang nhận yêu cầu");
  expect(packageStatusLabel({ ...pkg, capacityAvailable: false })).toBe("Đã hết suất");
  for (const route of ["fixed_approval", "custom_quote"] as const) {
    expect(packageStatusLabel({ ...pkg, capacityAvailable: false, route })).toBe("Nhận yêu cầu · chưa giữ suất");
  }
});

test("price and terms line for fixed and custom-quote packages", () => {
  expect(packagePriceLabel(pkg)).toBe("350.000 ₫");
  expect(packageTermsLine(pkg)).toBe("7 ngày · 2 vòng sửa");
  const custom = { terms: null };
  expect(packagePriceLabel(custom)).toBe("Giá theo brief");
  expect(packageTermsLine(custom)).toBeNull();
});

test("packageArt uses the linked visible showcase and falls back to the avatar", () => {
  const avatar = { src: "/media/sample-avatar/thumb", width: 384, height: 300, alt: "" };
  expect(packageArt(page, pkg.showcaseId)).toEqual({
    image: { src: "/media/sample-media/thumb", srcSet: "/media/sample-media/thumb 1x, /media/sample-media/display 2x",
      width: 384, height: 300, alt: "Sample artwork" },
    avatar,
  });
  for (const showcaseId of [null, "held-work", "text-only"]) {
    expect(packageArt(page, showcaseId)).toEqual({ image: null, avatar });
  }
  expect(packageArt(undefined, pkg.showcaseId)).toEqual({ image: null, avatar: null });
});

test("a package card links to the package page and has no report button", () => {
  const card = toPackageCard({ ...input, withCreator: false });
  const article = renderToStaticMarkup(<PackageCard card={card} headingLevel={3} />);
  const links = renderedLinks(article);
  expect(article).toMatch(/<article\b[^>]*\bdata-package-card="true"/u);
  expect(links.map(({ href }) => href)).toEqual([packageHref]);
  expect(article).toContain('aria-label="Portrait"');
  expect(links[0]?.content).toMatch(/<h3\b[^>]*>Portrait<\/h3>/u);
  expect(links[0]?.content).toMatch(/<img\b[^>]*\balt="Sample artwork"/u);
  expect(article).not.toMatch(/<button\b|role="button"/u);
  expect(article).toContain('data-accepting="true"');
  expect(article).toContain("Đang nhận yêu cầu");
  expect(article).toContain("350.000 ₫");
  expect(article).toContain("7 ngày · 2 vòng sửa");
  expect(article).toMatch(/class="package-card__art"\s+data-art="image"/u);

  const fallback = toPackageCard({ ...input, pkg: { ...pkg, accepting: false, showcaseId: "held-work" }, withCreator: false });
  const fallbackMarkup = renderToStaticMarkup(<PackageCard card={fallback} headingLevel={2} />);
  const fallbackLink = renderedLinks(fallbackMarkup)[0];
  const avatar = fallbackLink?.content?.match(/<img\b[^>]*>/u)?.[0];
  expect(avatar).toContain('src="/media/sample-avatar/thumb"');
  expect(avatar).toContain('alt=""');
  expect(fallbackMarkup).toContain('data-accepting="false"');
  expect(fallbackMarkup).toContain("Tạm ngưng nhận đơn");
  expect(fallbackMarkup).toMatch(/class="package-card__art"\s+data-art="avatar"/u);
  const emptyMarkup = renderToStaticMarkup(<PackageCard card={{ ...fallback, avatar: null }} headingLevel={2} />);
  expect(emptyMarkup).not.toContain("<img");
  expect(emptyMarkup).toMatch(/class="package-card__art"\s+data-art="none"/u);
});

test("the creator line appears only when requested", () => {
  const without = renderToStaticMarkup(<PackageCard card={toPackageCard({ ...input, withCreator: false })} headingLevel={3} />);
  expect(renderedLinks(without).map(({ href }) => href)).toEqual([packageHref]);

  const withCreator = renderToStaticMarkup(<PackageCard card={toPackageCard({ ...input, withCreator: true })} headingLevel={2} />);
  const links = renderedLinks(withCreator);
  expect(links.map(({ href }) => href)).toEqual([packageHref, "/creators/sample-artist"]);
  expect(links[1]?.content).toBe("Sample artist");
  for (const { content } of links) expect(content).not.toMatch(/<a\b|<button\b|role="button"/u);
});

test("AppShell shows the Commission link only with browse and browseCommissions", () => {
  const enabled = renderToStaticMarkup(<AppShell browse browseCommissions><p>Content</p></AppShell>);
  const nav = enabled.match(/<header\b[^>]*>.*?<nav\b[^>]*>(.*?)<\/nav>/su)?.[1] ?? "";
  expect(renderedLinks(nav)).toEqual([
    { href: "/artworks", content: "Tác phẩm" }, { href: "/packages", content: "Commission" }, { href: "/creators", content: "Nghệ sĩ" },
  ]);

  for (const flags of [{ browse: true }, { browseCommissions: true }, { browse: false, browseCommissions: false }]) {
    const disabled = renderToStaticMarkup(<AppShell {...flags}><p>Content</p></AppShell>);
    const header = disabled.match(/<header\b[^>]*>(.*?)<\/header>/su)?.[1] ?? "";
    expect(renderedLinks(header).map(({ href }) => href)).not.toContain("/packages");
  }
  expect(loadServerEnv).not.toHaveBeenCalled();
});

test("browseProps reads the current environment when called", async () => {
  const { browseProps } = await import("../src/ui/public/browse-props");
  expect(loadServerEnv).not.toHaveBeenCalled();
  loadServerEnv.mockReturnValueOnce({ CREATOR_PUBLISHING_MODE: "disabled", COMMISSION_INTAKE_MODE: "enabled" });
  loadServerEnv.mockReturnValueOnce({ CREATOR_PUBLISHING_MODE: "general_audience", COMMISSION_INTAKE_MODE: "disabled" });
  loadServerEnv.mockReturnValueOnce({ CREATOR_PUBLISHING_MODE: "general_audience", COMMISSION_INTAKE_MODE: "enabled" });

  expect(browseProps()).toEqual({ browse: false, browseCommissions: false });
  expect(browseProps()).toEqual({ browse: true, browseCommissions: false });
  expect(browseProps()).toEqual({ browse: true, browseCommissions: true });
  expect(loadServerEnv).toHaveBeenCalledTimes(3);
});

test("the creator commission panel renders cards without report buttons and keeps the unavailable alert", async () => {
  const offering: PublicPackage = {
    ...pkg, route: "custom_quote", terms: null, revisionId: "sample-revision",
    description: "Sample description", briefInstructions: "Sample brief", discipline: "illustration", policy: null,
  };
  loadServerEnv.mockReturnValue({ CREATOR_PUBLISHING_MODE: "general_audience", COMMISSION_INTAKE_MODE: "enabled" });
  let panel: string;
  try {
    panel = await new Response(await renderToReadableStream(
      await PublicCommissionPackages({ handle: page.canonicalHandle, page, result: { packages: [offering] } }),
    )).text();
  } finally {
    loadServerEnv.mockReset();
  }
  const unavailable = renderToStaticMarkup(await PublicCommissionPackages({ handle: page.canonicalHandle, page, result: "unavailable" }));

  expect(panel).toMatch(/<section\b[^>]*data-commission-surface="true"[^>]*aria-label="Gói commission"/u);
  expect(panel).toContain("<h2>Commission</h2>");
  expect(panel).toContain('data-package-card="true"');
  expect(panel).toContain('src="/media/sample-media/thumb"');
  expect(renderedLinks(panel).map(({ href }) => href)).toEqual([packageHref]);
  expect(panel).not.toMatch(/<button\b|role="button"/u);
  expect(unavailable).toContain("Chưa tải được gói commission");
  expect(unavailable).toContain("Vui lòng quay lại sau để xem các gói nhận việc.");
  expect(unavailable).not.toContain("data-package-card");
});

test("the workbench shows the artwork hint under the artwork field", () => {
  const initial: WorkspaceView = {
    controls: { intakeMode: "enabled", paymentsMode: "manual_only" },
    workspace: {
      pageId: "sample-page", packages: [], policy: null,
      settings: { version: 1, enabled: true, capacityLimit: 3, used: 0 },
      showcases: [{ id: "sample-work", title: "Sample work" }],
    },
  };
  const workbench = renderToStaticMarkup(
    <CommissionSession actorUserId="sample-artist"><PackageWorkbench initial={initial} disciplines={["illustration"]} /></CommissionSession>,
  );
  const artworkField = workbench.match(/Tác phẩm tham khảo trên trang của bạn<\/label>(.*?)<\/select>.*?<\/div>(<p\b[^>]*data-slot="field-description"[^>]*>.*?<\/p>)?/su);
  expect(artworkField?.[1]).toContain('name="showcaseId"');
  expect(artworkField?.[2] ?? "").toContain("Gói có tác phẩm gắn kèm sẽ dùng ảnh của tác phẩm đó trên thẻ gói và trang gói.");
});

const packageId = "10000000-0000-4000-8000-000000000001";
const linkedShowcaseId = "10000000-0000-4000-8000-000000000002";
const usageRights = "Personal use on a profile, with credit.";
const fixedPackage: PublicPackage = {
  ...pkg, id: packageId, revisionId: packageId, showcaseId: linkedShowcaseId, discipline: "illustration",
  description: "A finished portrait.", briefInstructions: "Describe the mood and palette.",
  terms: { ...pkg.terms, reviewWindowDays: 7, scope: "One portrait", deliverables: "PNG", usageRights,
    artistTerms: "Changes within the agreed scope.", policyRevisionId: packageId },
  policy: { revisionId: packageId, document: "Example commission policy.", checksum: "example" },
};
const packageCreator: PublicCreatorPage = {
  ...page, showcases: page.showcases.map((work) => work.sourceShowcaseId === pkg.showcaseId
    ? { ...work, sourceShowcaseId: linkedShowcaseId } : work),
};

async function renderPackagePage({ offering = fixedPackage, creator = { kind: "visible", page: packageCreator }, signedIn = false }: {
  offering?: PublicPackage;
  creator?: PublicCreatorResolution;
  signedIn?: boolean;
} = {}) {
  const resolvePublicCreator = vi.fn().mockResolvedValue(creator);
  getPlatformRuntime.mockReturnValue({
    commissionHandlers: { publicPackages: async () => Response.json({ packages: [offering] }) },
    authenticate: async () => signedIn ? { userId: "sample-buyer" } : null,
    isOwnCommissionPackage: async () => false,
    publicCatalog: { resolvePublicCreator },
  });
  loadServerEnv.mockReturnValue({
    CREATOR_PUBLISHING_MODE: "general_audience", COMMISSION_INTAKE_MODE: "enabled",
    APP_BASE_URL: "https://pawket.invalid", TRUST_ENFORCEMENT_MODE: "enabled",
  });
  try {
    const element = await PublicCommissionPackagePage({ handle: page.canonicalHandle, packageId });
    return await new Response(await renderToReadableStream(element)).text();
  } finally {
    loadServerEnv.mockReset();
    getPlatformRuntime.mockReset();
  }
}

test("terms, policy and brief instructions render before the request anchor", async () => {
  const html = await renderPackagePage({ signedIn: true });
  const requestIndex = html.indexOf('id="commission-request"');
  expect(requestIndex).toBeGreaterThan(0);
  const termsBeforeRequest = html.slice(0, requestIndex);
  expect(termsBeforeRequest).toContain("Nội dung và điều khoản");
  expect(termsBeforeRequest).toContain(usageRights);
  expect(termsBeforeRequest).toContain(fixedPackage.policy?.document);
  expect(termsBeforeRequest).toContain(fixedPackage.briefInstructions);
  expect(html.slice(requestIndex)).toContain('name="brief"');
  expect(renderedLinks(html).some(({ href, content }) => href === "#commission-request" && content === "Gửi yêu cầu")).toBe(true);
  expect(html).toContain('src="/media/sample-media/display"');
  expect(html).toContain('srcSet="/media/sample-media/display 1x, /media/sample-media/large 2x"');
  expect(renderedLinks(html).some(({ href, content }) => href === `/creators/${page.canonicalHandle}/works/${linkedShowcaseId}`
    && content?.includes('/media/second-media/thumb'))).toBe(true);
});

test("a package that is not accepting shows its status in the panel instead of the request link", async () => {
  // Owner decision 2026-11-21: a paused package must not invite a request from the price panel.
  const html = await renderPackagePage({ signedIn: true, offering: { ...fixedPackage, accepting: false } });
  const panel = html.match(/<header\b[^>]*class="package-panel[^>]*>(.*?)<\/header>/su)?.[1] ?? "";
  expect(panel).toContain("Tạm ngưng nhận đơn");
  expect(panel).not.toContain("Gửi yêu cầu");
  expect(panel).not.toContain('href="#commission-request"');
  expect(html).toContain('id="commission-request"');
});

test("a custom-quote package shows Giá theo brief and no tiles", async () => {
  const html = await renderPackagePage({ offering: { ...fixedPackage, route: "custom_quote", terms: null }, creator: { kind: "not_found" } });
  const panel = html.match(/<header\b[^>]*class="package-panel[^>]*>(.*?)<\/header>/su)?.[1] ?? "";
  expect(panel).toContain("Giá theo brief");
  expect(panel).not.toContain("package-panel__facts");
  expect(html).toMatch(/class="package-gallery__main"\s+data-art="none"/u);
  expect(html).not.toContain("<img");
  expect(html.indexOf("Đăng nhập để đặt commission")).toBeGreaterThan(html.indexOf('id="commission-request"'));
});

test("the page has exactly one report trigger", async () => {
  const html = await renderPackagePage();
  expect([...html.matchAll(/<button\b[^>]*>Báo cáo<\/button>/gu)]).toHaveLength(1);
});

test("the usage-rights tile links to the terms card containing the usage-rights text", async () => {
  const html = await renderPackagePage({ offering: { ...fixedPackage, showcaseId: null } });
  expect(renderedLinks(html).some(({ href, content }) => href === "#package-terms" && content?.includes("Quyền sử dụng"))).toBe(true);

  const cardStart = html.search(/<div\b[^>]*\bid="package-terms"[^>]*>/u);
  expect(cardStart).toBeGreaterThan(0);
  const fromCard = html.slice(cardStart);
  let depth = 0;
  let cardEnd = 0;
  for (const tag of fromCard.matchAll(/<\/?div\b[^>]*>/gu)) {
    depth += tag[0].startsWith("</") ? -1 : 1;
    if (depth === 0) { cardEnd = tag.index; break; }
  }
  const termsCard = fromCard.slice(0, cardEnd);
  expect(termsCard).toContain("Nội dung và điều khoản");
  expect(termsCard).toContain(usageRights);
  expect(html).toMatch(/class="package-gallery__main"\s+data-art="avatar"/u);
  expect(html).toContain('src="/media/sample-avatar/thumb"');
});
