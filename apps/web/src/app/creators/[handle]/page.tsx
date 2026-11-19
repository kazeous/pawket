import { loadServerEnv } from "@pawket/config";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";

import { getPlatformRuntime } from "../../../platform/runtime";
import { resolvePublicCreatorWithMetric } from "../../../platform/public-creator-resolution";
import { AppShell } from "../../../ui/app-shell";
import { PublicCommissionPackages, readPublicCommissionPackages } from "../../../ui/commissions/commission-pages";
import { CreatorProfile, fromPublicPage } from "../../../ui/public/creator-profile";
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
  if (loadServerEnv().CREATOR_PUBLISHING_MODE !== "general_audience") notFound();
  const { handle } = await params;
  const result = await resolvePublicCreatorWithMetric(
    getPlatformRuntime().publicCatalog,
    handle,
  );
  if (result.kind === "redirect") permanentRedirect(`/creators/${result.canonicalHandle}`);
  if (result.kind !== "visible") notFound();
  const page = result.page;
  const [commissions, tip, { tab }] = await Promise.all([
    readPublicCommissionPackages(page.canonicalHandle),
    readPublicTipOffering(page.canonicalHandle),
    searchParams,
  ]);
  const available: CreatorTab[] = ["works"];
  if (commissions === "unavailable" || commissions?.packages.length) available.push("commissions");
  if (tip !== null) available.push("tip");
  const activeTab = parseCreatorTab(tab, available);
  const view = fromPublicPage(page);
  const tabLabels = { works: `Tác phẩm · ${view.artworks.length}`, commissions: "Commission", tip: "Tip" };

  return (
    <AppShell browse context={`@${page.canonicalHandle}`} action={{ href: "/creators", label: "Khám phá" }}>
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
          <ReportForm label="Báo cáo trang này" target={{ targetType: "page", targetId: page.pageId, publicationRevisionId: page.revisionId }} />
        </div>
      )}>
        {activeTab === "commissions" ? <PublicCommissionPackages handle={page.canonicalHandle} result={commissions} />
          : activeTab === "tip" ? <PublicTip handle={page.canonicalHandle} offering={tip} />
          : null}
      </CreatorProfile>
    </AppShell>
  );
}
