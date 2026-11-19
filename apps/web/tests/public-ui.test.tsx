// @vitest-environment jsdom
import { DISCIPLINES, type PublicCreatorDirectoryItem } from "@pawket/catalog";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";

import { AppShell } from "../src/ui/app-shell";
import { ArtworkTile } from "../src/ui/public/artwork-tile";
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
