import { loadServerEnv } from "@pawket/config";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";

import { Badge } from "../../../components/ui/badge";
import { getPlatformRuntime } from "../../../platform/runtime";
import { resolvePublicCreatorWithMetric } from "../../../platform/public-creator-resolution";
import { AppShell } from "../../../ui/app-shell";
import { PublicCommissionPackages, readPublicCommissionPackages } from "../../../ui/commissions/commission-pages";
import { browseProps } from "../../../ui/public/browse-props";
import { CreatorProfile, fromPublicPage } from "../../../ui/public/creator-profile";
import { packagePriceLabel, packageStatusLabel } from "../../../ui/public/package-card";
import { parseCreatorTab, type CreatorTab } from "../../../ui/public/public-search";
import { PublicTip, readPublicTipOffering } from "../../../ui/tips/public-tip";
import { ReportForm } from "./report-form";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Readonly<{ params: Promise<{ handle: string }> }>): Promise<Metadata> {
  if (loadServerEnv().CREATOR_PUBLISHING_MODE !== "general_audience") return { robots: { index: false, follow: false } };
  const { handle } = await params;
  const result = await resolvePublicCreatorWithMetric(
    getPlatformRuntime().publicCatalog,
    handle,
  );
  if (result.kind !== "visible") return { robots: { index: false, follow: false } };
  return { title: `${result.page.displayName} · Pawket`, description: result.page.introduction, alternates: { canonical: `/creators/${result.page.canonicalHandle}` } };
}

export default async function PublicCreatorPage({ params, searchParams }: Readonly<{
  params: Promise<{ handle: string }>;
  searchParams: Promise<{ tab?: string | string[] }>;
}>) {
  const browse = browseProps();
  if (!browse.browse) notFound();
  const { handle } = await params;
  const result = await resolvePublicCreatorWithMetric(
    getPlatformRuntime().publicCatalog,
    handle,
  );
  if (result.kind === "redirect") permanentRedirect(`/creators/${result.canonicalHandle}`);
  if (result.kind !== "visible") notFound();
  const page = result.page;
  const [commissions, tip, { tab }] = await Promise.all([
    browse.browseCommissions ? readPublicCommissionPackages(page.canonicalHandle) : null,
    readPublicTipOffering(page.canonicalHandle),
    searchParams,
  ]);
  const packages = commissions && commissions !== "unavailable" ? commissions.packages : [];
  const available: CreatorTab[] = ["works"];
  if (commissions === "unavailable" || packages.length) available.push("commissions");
  if (tip !== null) available.push("tip");
  const activeTab = parseCreatorTab(tab, available);
  const view = fromPublicPage(page);
  const tabLabels = {
    works: `Tác phẩm · ${view.artworks.length}`,
    commissions: packages.length ? `Commission · ${packages.length}` : "Commission",
    tip: "Tip",
  };

  return (
    <AppShell {...browse} context={`@${page.canonicalHandle}`} action={{ href: "/creators", label: "Khám phá" }}>
      <CreatorProfile view={view} tabs={(
        <nav className="creator-profile__tabs" aria-label="Nội dung trang nghệ sĩ">
          {available.map((id) => (
            <Link key={id} href={`?tab=${id}#creator-content`} aria-current={id === activeTab ? "page" : undefined}>
              {tabLabels[id]}
            </Link>
          ))}
        </nav>
      )} aside={(
        <div className="stack compact creator-profile__actions">
          {tip !== null ? <Link className="button-link" href="?tab=tip#creator-content">Gửi tip</Link> : null}
          {packages.length ? (
            <section className="stack compact creator-profile__commissions">
              <div className="public-section__header">
                <h2>Commission</h2>
                {packages.some((pkg) => pkg.accepting) ? <Badge>Đang nhận</Badge> : null}
              </div>
              <ul>
                {packages.slice(0, 3).map((pkg) => (
                  <li key={pkg.id}>
                    <Link className="text-link" href={`/creators/${page.canonicalHandle}/commissions/${pkg.id}`}>{pkg.title}</Link>
                    <span>{packagePriceLabel(pkg)}</span>
                    {!pkg.accepting ? <span className="creator-profile__commission-status">{packageStatusLabel(pkg)}</span> : null}
                  </li>
                ))}
              </ul>
              <Link className="text-link" href="?tab=commissions#creator-content">Xem tất cả</Link>
            </section>
          ) : null}
          <ReportForm label="Báo cáo trang này" target={{ targetType: "page", targetId: page.pageId, publicationRevisionId: page.revisionId }} />
        </div>
      )}>
        {activeTab === "commissions" ? <PublicCommissionPackages handle={page.canonicalHandle} result={commissions} page={page} />
          : activeTab === "tip" ? <PublicTip handle={page.canonicalHandle} offering={tip} />
          : null}
      </CreatorProfile>
    </AppShell>
  );
}
