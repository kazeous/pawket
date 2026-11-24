/* eslint-disable @next/next/no-img-element -- Pawket serves pre-generated display and large variants. */
import { loadServerEnv } from "@pawket/config";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";

import { resolvePublicCreatorWithMetric } from "@/platform/public-creator-resolution";
import { getPlatformRuntime } from "@/platform/runtime";
import { AppShell } from "@/ui/app-shell";
import { ArtworkGrid, ArtworkTile } from "@/ui/public/artwork-tile";
import { browseProps } from "@/ui/public/browse-props";
import { fromPublicPage, selectArtwork } from "@/ui/public/creator-profile";
import { DISCIPLINE_LABELS } from "@/ui/public/discipline-labels";
import { publicMediaSrc } from "@/ui/public/public-media";
import { ReportForm } from "../../report-form";

export const dynamic = "force-dynamic";

type ArtworkPageProps = Readonly<{ params: Promise<{ handle: string; showcaseId: string }> }>;

export async function generateMetadata({ params }: ArtworkPageProps): Promise<Metadata> {
  const env = loadServerEnv();
  if (env.CREATOR_PUBLISHING_MODE !== "general_audience") return { robots: { index: false, follow: false } };
  const { handle, showcaseId } = await params;
  const result = await resolvePublicCreatorWithMetric(getPlatformRuntime().publicCatalog, handle);
  if (result.kind !== "visible") return { robots: { index: false, follow: false } };
  const { page } = result;
  const artwork = selectArtwork(page, showcaseId);
  if (!artwork) return { robots: { index: false, follow: false } };
  return {
    title: `${artwork.title} · ${page.displayName} · Pawket`,
    description: artwork.description || page.introduction,
    metadataBase: new URL(env.APP_BASE_URL),
    alternates: { canonical: `/creators/${page.canonicalHandle}/works/${artwork.sourceShowcaseId}` },
  };
}

export default async function PublicArtworkPage({ params }: ArtworkPageProps) {
  const browse = browseProps();
  if (!browse.browse) notFound();
  const { handle, showcaseId } = await params;
  const result = await resolvePublicCreatorWithMetric(getPlatformRuntime().publicCatalog, handle);
  if (result.kind === "redirect") permanentRedirect(`/creators/${result.canonicalHandle}/works/${encodeURIComponent(showcaseId)}`);
  if (result.kind !== "visible") notFound();
  const { page } = result;
  const artwork = selectArtwork(page, showcaseId);
  if (!artwork) notFound();
  const related = fromPublicPage(page).artworks.filter(({ id }) => id !== artwork.sourceShowcaseId).slice(0, 6);
  const relatedHeading = `Thêm từ ${page.displayName}`;

  return (
    <AppShell {...browse} context={`@${page.canonicalHandle}`}>
      <article className="stack">
        <header className="public-intro stack compact">
          <Link className="text-link" href={`/creators/${page.canonicalHandle}`}>Trang của {page.displayName}</Link>
          <h1>{artwork.title}</h1>
          <p className="eyebrow">{DISCIPLINE_LABELS[artwork.discipline]}</p>
          {artwork.description ? <p className="lede">{artwork.description}</p> : null}
        </header>
        {artwork.media.length > 0 ? (
          <div className="creator-showcase__media artwork-media">
            {artwork.media.map(({ assetId, dimensions, alternativeText }, position) => {
              const src = publicMediaSrc(assetId, "display");
              return (
                <img key={assetId} src={src} srcSet={`${src} 1x, ${publicMediaSrc(assetId, "large")} 2x`}
                  width={dimensions.display.width} height={dimensions.display.height} alt={alternativeText}
                  loading={position === 0 ? "eager" : "lazy"} />
              );
            })}
          </div>
        ) : null}
        {artwork.externalUrl ? (
          <a className="text-link" href={artwork.externalUrl} target="_blank" rel="noopener noreferrer external" referrerPolicy="no-referrer">
            Mở tác phẩm ngoài Pawket
          </a>
        ) : null}
        <ReportForm label="Báo cáo tác phẩm này" target={{
          targetType: "showcase", targetId: artwork.sourceShowcaseId, publicationRevisionId: page.revisionId,
        }} />
        {related.length > 0 ? (
          <section className="stack" aria-labelledby="related-artworks-heading">
            <h2 id="related-artworks-heading">{relatedHeading}</h2>
            <ArtworkGrid label={relatedHeading}>
              {related.map(({ id, title, href, image }) => <ArtworkTile key={id} title={title} href={href} image={image} headingLevel={3} />)}
            </ArtworkGrid>
          </section>
        ) : null}
      </article>
    </AppShell>
  );
}
