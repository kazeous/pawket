import { PublicCatalogQueryError, type PublicArtworkFeedPage } from "@pawket/catalog";
import { loadServerEnv } from "@pawket/config";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { getPlatformRuntime } from "../../platform/runtime";
import { AppShell } from "../../ui/app-shell";
import { ArtworkGrid, ArtworkTile } from "../../ui/public/artwork-tile";
import { browseProps } from "../../ui/public/browse-props";
import { DisciplineChips } from "../../ui/public/discipline-chips";
import { publicMediaSrc, publicTileImage } from "../../ui/public/public-media";
import { parseArtworkSearch } from "../../ui/public/public-search";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  const env = loadServerEnv();
  return {
    title: "Tác phẩm · Pawket",
    metadataBase: new URL(env.APP_BASE_URL),
    alternates: { canonical: "/artworks" },
    robots: env.CREATOR_PUBLISHING_MODE === "general_audience" ? undefined : { index: false },
  };
}

type Search = Record<string, string | string[] | undefined>;

export default async function ArtworksPage({ searchParams }: Readonly<{ searchParams: Promise<Search> }>) {
  const browse = browseProps();
  if (!browse.browse) notFound();
  const search = parseArtworkSearch(await searchParams);
  if (search === null) notFound();

  let feed: PublicArtworkFeedPage;
  try {
    feed = await getPlatformRuntime().publicCatalog.listPublicArtworks({ ...search, limit: 24 });
  } catch (error) {
    if (error instanceof PublicCatalogQueryError) notFound();
    throw error;
  }

  const next = new URLSearchParams();
  if (search.discipline) next.set("discipline", search.discipline);
  if (feed.nextCursor) next.set("cursor", feed.nextCursor);

  return (
    <AppShell {...browse}>
      <div className="stack">
        <header className="public-intro stack compact reveal">
          <h1>Tác phẩm</h1>
          <p className="lede">Tác phẩm mới đăng từ các nghệ sĩ trên Pawket.</p>
        </header>
        <DisciplineChips basePath="/artworks" selected={search.discipline} />
        {feed.items.length > 0 ? (
          <ArtworkGrid label="Tác phẩm">
            {feed.items.map(({ sourceShowcaseId, title, image, creator }) => {
              const creatorHref = `/creators/${creator.canonicalHandle}`;
              const { avatar } = creator;
              return (
                <ArtworkTile key={sourceShowcaseId} title={title} href={`${creatorHref}/works/${sourceShowcaseId}`}
                  image={publicTileImage(image)} headingLevel={2} creator={{
                    name: creator.displayName, href: creatorHref,
                    avatar: avatar ? { src: publicMediaSrc(avatar.assetId, "thumb"), width: avatar.width, height: avatar.height, alt: "" } : null,
                  }} />
              );
            })}
          </ArtworkGrid>
        ) : <p>Chưa có tác phẩm phù hợp.</p>}
        {feed.nextCursor ? <Link className="button-link secondary" href={`/artworks?${next}`}>Xem thêm tác phẩm</Link> : null}
      </div>
    </AppShell>
  );
}
