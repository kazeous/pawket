import { PUBLIC_PACKAGE_BATCH_SIZE, type CommissionPackageService } from "@pawket/catalog";
import { loadServerEnv } from "@pawket/config";
import { CommissionError } from "@pawket/orders";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { getPlatformRuntime } from "../../platform/runtime";
import { AppShell } from "../../ui/app-shell";
import { toListedPackageCard } from "../../ui/commissions/commission-pages";
import { ArtworkGrid } from "../../ui/public/artwork-tile";
import { browseProps } from "../../ui/public/browse-props";
import { DisciplineChips } from "../../ui/public/discipline-chips";
import { PackageCard } from "../../ui/public/package-card";
import { parseArtworkSearch } from "../../ui/public/public-search";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  const env = loadServerEnv();
  return {
    title: "Gói commission · Pawket",
    metadataBase: new URL(env.APP_BASE_URL),
    alternates: { canonical: "/packages" },
    robots: env.CREATOR_PUBLISHING_MODE === "general_audience" && env.COMMISSION_INTAKE_MODE === "enabled"
      ? undefined : { index: false },
  };
}

type Search = Record<string, string | string[] | undefined>;

export default async function PackagesPage({ searchParams }: Readonly<{ searchParams: Promise<Search> }>) {
  const browse = browseProps();
  if (!browse.browseCommissions) notFound();
  const search = parseArtworkSearch(await searchParams);
  if (search === null) notFound();

  const { commissionCatalog, publicCatalog } = getPlatformRuntime();
  let feed: Awaited<ReturnType<CommissionPackageService["listPublicPackages"]>>;
  try {
    feed = await commissionCatalog.listPublicPackages({ ...search, limit: PUBLIC_PACKAGE_BATCH_SIZE });
  } catch (error) {
    if (error instanceof CommissionError && error.code === "invalid_request") notFound();
    throw error;
  }

  const pages = await publicCatalog.readPublicPages([...new Set(feed.items.map(({ creator }) => creator.pageId))]);
  const next = new URLSearchParams();
  if (search.discipline) next.set("discipline", search.discipline);
  if (feed.nextCursor) next.set("cursor", feed.nextCursor);

  return (
    <AppShell {...browse}>
      <div className="stack">
        <header className="public-intro stack compact reveal">
          <h1>Gói commission</h1>
          <p className="lede">Gói nhận vẽ từ các nghệ sĩ trên Pawket. Bạn chuyển khoản thẳng cho nghệ sĩ.</p>
        </header>
        <DisciplineChips basePath="/packages" selected={search.discipline} />
        {feed.items.length ? (
          <ArtworkGrid label="Gói commission">
            {feed.items.map((item) => (
              <PackageCard key={item.package.id} headingLevel={2} card={toListedPackageCard(item, pages.get(item.creator.pageId))} />
            ))}
          </ArtworkGrid>
        ) : <p>Chưa có gói commission phù hợp.</p>}
        {feed.nextCursor ? <Link className="button-link secondary" href={`/packages?${next}`}>Xem thêm gói</Link> : null}
      </div>
    </AppShell>
  );
}
