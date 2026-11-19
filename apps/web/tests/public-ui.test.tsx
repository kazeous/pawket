// @vitest-environment jsdom
import { DISCIPLINES, type CatalogWorkspace, type PublicCreatorDirectoryItem, type PublicCreatorPage } from "@pawket/catalog";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";

import { AppShell } from "../src/ui/app-shell";
import { ArtworkTile } from "../src/ui/public/artwork-tile";
import { CreatorProfile, fromPublicPage, fromWorkspace, selectArtwork } from "../src/ui/public/creator-profile";
import { CreatorRow } from "../src/ui/public/creator-row";
import { DISCIPLINE_LABELS } from "../src/ui/public/discipline-labels";
import { publicTileImage } from "../src/ui/public/public-media";
import { parseArtworkSearch, parseCreatorTab } from "../src/ui/public/public-search";

function markup(element: ReactElement): HTMLDivElement {
  const container = document.createElement("div");
  container.innerHTML = renderToStaticMarkup(element);
  return container;
}

test("labels every discipline", () => {
  for (const discipline of DISCIPLINES) expect(DISCIPLINE_LABELS[discipline]).toMatch(/\S/u);
});

test("parseArtworkSearch accepts the two keys and rejects everything else", () => {
  expect(parseArtworkSearch({})).toEqual({ discipline: null, cursor: null });
  expect(parseArtworkSearch({ discipline: "painting" })).toEqual({ discipline: "painting", cursor: null });
  expect(parseArtworkSearch({ discipline: "painting", cursor: "abc_123-xyz" })).toEqual({ discipline: "painting", cursor: "abc_123-xyz" });
  for (const bad of [{ discipline: "nope" }, { discipline: ["painting", "drawing"] }, { page: "2" }, { cursor: "a b" }]) {
    expect(parseArtworkSearch(bad)).toBeNull();
  }
});

test("parseCreatorTab falls back to works", () => {
  expect(parseCreatorTab("tip", ["works", "tip"])).toBe("tip");
  for (const value of [undefined, "bogus", ["tip", "tip"], "commissions"]) {
    expect(parseCreatorTab(value, ["works", "tip"])).toBe("works");
  }
});

test("publicTileImage uses thumb dimensions and density descriptors for both variants", () => {
  const image = {
    assetId: "sample-asset", alternativeText: "Sample artwork",
    thumb: { width: 384, height: 300 }, display: { width: 1280, height: 1000 },
  };
  expect(publicTileImage(image)).toEqual({
    src: "/media/sample-asset/thumb", srcSet: "/media/sample-asset/thumb 1x, /media/sample-asset/display 2x",
    width: 384, height: 300, alt: "Sample artwork",
  });
  expect(publicTileImage(image, true)).toEqual({
    src: "/media/sample-asset/thumb?preview=1", srcSet: "/media/sample-asset/thumb?preview=1 1x, /media/sample-asset/display?preview=1 2x",
    width: 384, height: 300, alt: "Sample artwork",
  });
});

test("an artwork tile links its image and title, and never shows a price", () => {
  const href = "/creators/sample-artist/works/sample-work";
  const tile = markup(<ArtworkTile title="Sample work" href={href} image={{
    src: "/media/sample-asset/thumb", width: 384, height: 300, alt: "Sample artwork",
  }} headingLevel={3} />);
  const link = tile.querySelector(`[data-artwork-tile] a[href="${href}"]`);

  expect(link?.querySelector("h3")?.textContent).toBe("Sample work");
  const img = link?.querySelector("img");
  expect(img?.getAttribute("alt")).toBe("Sample artwork");
  expect(img?.getAttribute("width")).toBe("384");
  expect(img?.getAttribute("height")).toBe("300");
  expect(tile.textContent).not.toContain("₫");
});

test("a media-less tile renders its title without an <img>", () => {
  const tile = markup(<ArtworkTile title="Text work" href={null} image={null} headingLevel={2} />);
  expect(tile.querySelector("[data-artwork-tile] h2")?.textContent).toBe("Text work");
  expect(tile.querySelector("img")).toBeNull();
});

test("a creator row shows at most four thumbnails with their alt text", () => {
  const item: PublicCreatorDirectoryItem = {
    pageId: "sample-page", canonicalHandle: "sample-artist", displayName: "Sample artist",
    disciplines: ["illustration"], introduction: "Sample introduction", avatarThumbDerivativeId: null, avatar: null,
    artworkThumbs: Array.from({ length: 5 }, (_, index) => ({
      assetId: `asset-${index}`, alternativeText: `Artwork ${index}`,
      thumb: { width: 384, height: 300 }, display: { width: 1280, height: 1000 },
    })),
  };
  const row = markup(<CreatorRow item={item} headingLevel={2} />);
  expect([...row.querySelectorAll("img")].map((img) => img.getAttribute("alt"))).toEqual([
    "Artwork 0", "Artwork 1", "Artwork 2", "Artwork 3",
  ]);
});

test("AppShell shows the public nav and lookup only with browse", () => {
  const browse = markup(<AppShell browse><p>Content</p></AppShell>);
  expect(browse.querySelector('header nav a[href="/artworks"]')?.textContent).toBe("Tác phẩm");
  expect(browse.querySelector('header nav a[href="/creators"]')?.textContent).toBe("Nghệ sĩ");
  const lookup = browse.querySelector('header form[role="search"]');
  expect(lookup?.getAttribute("action")).toBe("/creators");
  const pattern = lookup?.querySelector('input[name="handle"]')?.getAttribute("pattern");
  const handlePattern = new RegExp(`^(?:${pattern})$`, "v");
  expect([handlePattern.test("artist-01"), handlePattern.test("artist one")]).toEqual([true, false]);

  const compact = markup(<AppShell><p>Content</p></AppShell>);
  expect(compact.querySelector('header a[href="/artworks"], header a[href="/creators"], header form[role="search"]')).toBeNull();
});

const thumb = { derivativeId: "sample-thumb", width: 384, height: 300 };
const display = { derivativeId: "sample-display", width: 1280, height: 1000 };
const large = { derivativeId: "sample-large", width: 2400, height: 1800 };
const profilePage: PublicCreatorPage = {
  pageId: "sample-page", revisionId: "sample-revision", revisionNumber: 1, canonicalHandle: "sample-artist",
  displayName: "Sample artist", introduction: "Sample introduction", primaryDiscipline: "illustration", secondaryDisciplines: ["drawing"],
  avatar: { assetId: "sample-avatar", thumb, display }, cover: { assetId: "sample-cover", display },
  publishedAt: new Date("2026-08-30T00:00:00Z"),
  showcases: [
    { sourceShowcaseId: "text-work", position: 1, title: "Text work", description: "", discipline: "drawing", contentLabel: "general_audience", externalUrl: null, media: [] },
    {
      sourceShowcaseId: "sample-work", position: 0, title: "Sample work", description: "", discipline: "painting", contentLabel: "general_audience", externalUrl: null,
      media: [{ assetId: "sample-media", alternativeText: "Sample artwork", thumbDerivativeId: thumb.derivativeId,
        displayDerivativeId: display.derivativeId, largeDerivativeId: large.derivativeId, dimensions: {
          thumb: { width: 384, height: 300 }, display: { width: 1280, height: 1000 }, large: { width: 2400, height: 1800 },
        } }],
    },
  ],
};

test("fromPublicPage keeps position order and links each artwork", () => {
  const view = fromPublicPage(profilePage);
  expect(view.artworks.map(({ id, href }) => [id, href])).toEqual([
    ["sample-work", "/creators/sample-artist/works/sample-work"],
    ["text-work", "/creators/sample-artist/works/text-work"],
  ]);
  expect(view.artworks[0]?.image?.src).toBe("/media/sample-media/thumb");
  expect(view.artworks[1]?.image).toBeNull();
});

test("fromWorkspace uses preview media URLs and no links", () => {
  const workspace: CatalogWorkspace = {
    pageId: "sample-page", draftVersion: 4, publishedRevisionId: null, canonicalHandle: "sample-artist", aliases: [], renameAvailableAt: null,
    draft: {
      displayName: "Draft artist", introduction: "Draft introduction", primaryDiscipline: "illustration", secondaryDisciplines: [],
      avatarAssetId: "draft-avatar", coverAssetId: "draft-cover",
    },
    showcases: [{ id: "draft-work", position: 0, title: "Draft work", description: "", discipline: "illustration",
      contentLabel: "general_audience", externalUrl: null, media: [{ assetId: "draft-media", position: 0, alternativeText: "Draft artwork" }] }],
    media: (["avatar", "cover", "showcase"] as const).map((purpose) => ({
      assetId: purpose === "showcase" ? "draft-media" : `draft-${purpose}`, ownerUserId: "sample-owner", purpose,
      state: "ready", derivatives: { thumb, display, large },
    })),
    capabilityState: "active", enforcement: { pageHeld: false, heldShowcaseIds: [] },
  };
  const view = fromWorkspace(workspace);
  expect(view.artworks.map(({ href }) => href)).toEqual([null]);
  expect([view.avatar?.src, view.cover?.src, view.artworks[0]?.image?.src]).toEqual([
    "/media/draft-avatar/thumb?preview=1", "/media/draft-cover/display?preview=1", "/media/draft-media/thumb?preview=1",
  ]);
  expect(view.artworks[0]?.image?.srcSet).toBe("/media/draft-media/thumb?preview=1 1x, /media/draft-media/display?preview=1 2x");
});

test("selectArtwork returns null for an id that is not on the page", () => {
  expect(selectArtwork(profilePage, "sample-work")).toBe(profilePage.showcases[1]);
  expect(selectArtwork(profilePage, "held-work")).toBeNull(); // Effective visibility removed this showcase.
  expect(selectArtwork(profilePage, "unknown-work")).toBeNull();
});

test("the creator profile renders tabs only when given and the works grid otherwise", () => {
  const view = fromPublicPage(profilePage);
  const works = markup(<CreatorProfile view={view} />);
  expect(works.querySelector("nav")).toBeNull();
  expect([...works.querySelectorAll("[data-artwork-tile] h2")].map((title) => title.textContent)).toEqual(["Sample work", "Text work"]);
  expect([...works.querySelectorAll("img")].map((img) => img.getAttribute("alt"))).toEqual([
    "", "Ảnh đại diện của Sample artist", "Sample artwork",
  ]);

  const tabs = <nav aria-label="Nội dung trang nghệ sĩ"><a href="?tab=tip#creator-content">Tip</a></nav>;
  const tip = markup(<CreatorProfile view={view} tabs={tabs}><p>Tip panel</p></CreatorProfile>);
  expect(tip.querySelector('nav[aria-label="Nội dung trang nghệ sĩ"]')?.textContent).toBe("Tip");
  expect(tip.querySelector("#creator-content")?.textContent).toBe("Tip panel");
  expect(tip.querySelector("[data-artwork-tile]")).toBeNull();
});
