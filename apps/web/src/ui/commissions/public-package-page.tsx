/* eslint-disable @next/next/no-img-element -- Pawket serves pre-generated art variants with explicit dimensions. */
import type { PublicCreatorShowcase } from "@pawket/catalog";
import { loadServerEnv } from "@pawket/config";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getPlatformRuntime } from "@/platform/runtime";
import { AppShell } from "@/ui/app-shell";
import type { TileImage } from "@/ui/public/artwork-tile";
import { browseProps } from "@/ui/public/browse-props";
import { packageArt, packagePriceLabel, packageStatusLabel } from "@/ui/public/package-card";
import { publicMediaSrc } from "@/ui/public/public-media";
import { ReportDialog } from "@/ui/trust/report-dialog";
import { publicPackagesSchema, routeLabels, type PublicPackage } from "./commission-client";
import { PageFailure, pageContext, read } from "./commission-pages";
import { CommissionRequest } from "./commission-request";
import { CommissionSession } from "./commission-session";
import { CommissionTerms } from "./commission-terms";

function PackageGallery({ showcase, avatar, artworkHref }: Readonly<{
  showcase: PublicCreatorShowcase | undefined;
  avatar: TileImage | null;
  artworkHref: string | null;
}>) {
  const [featured, ...thumbnails] = showcase?.media ?? [];
  return (
    <div className="package-gallery stack compact">
      <div className="package-gallery__main" data-art={featured ? "image" : avatar ? "avatar" : "none"}>
        {featured ? (
          <img src={publicMediaSrc(featured.assetId, "display")}
            srcSet={`${publicMediaSrc(featured.assetId, "display")} 1x, ${publicMediaSrc(featured.assetId, "large")} 2x`}
            width={featured.dimensions.display.width} height={featured.dimensions.display.height} alt={featured.alternativeText} />
        ) : avatar ? <img src={avatar.src} width={avatar.width} height={avatar.height} alt="" /> : null}
      </div>
      {artworkHref && thumbnails.length > 0 ? (
        <ul className="package-gallery__thumbs">
          {thumbnails.map(({ assetId, dimensions, alternativeText }) => (
            <li key={assetId}>
              <Link href={artworkHref} aria-label={alternativeText || showcase?.title}>
                <img src={publicMediaSrc(assetId, "thumb")} width={dimensions.thumb.width}
                  height={dimensions.thumb.height} alt={alternativeText} loading="lazy" />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function PackagePricePanel({ offering, artistName, artistHref, avatar }: Readonly<{
  offering: PublicPackage;
  artistName: string;
  artistHref: string;
  avatar: TileImage | null;
}>) {
  const { terms } = offering;
  return (
    <header className="package-panel stack compact">
      <p className="eyebrow">{routeLabels[offering.route]}</p>
      <h1>{offering.title}</h1>
      <p className="package-panel__price">{packagePriceLabel(offering)}</p>
      {terms ? (
        <div className="package-panel__facts">
          <div><strong>{terms.turnaroundDays} ngày</strong><span>thực hiện</span></div>
          <div><strong>{terms.revisionAllowance} vòng</strong><span>sửa</span></div>
          <div><strong>{terms.reviewWindowDays} ngày</strong><span>duyệt bản giao</span></div>
          <a className="text-link" href="#package-terms"><strong>Quyền sử dụng</strong><span>Xem chi tiết</span></a>
        </div>
      ) : null}
      {offering.accepting ? (
        <a className="button-link" href="#commission-request">Gửi yêu cầu</a>
      ) : (
        // Owner decision 2026-11-21: a package that is not accepting shows its status instead of inviting a request.
        <Badge variant="outline" className="package-card__status" data-accepting={false}>{packageStatusLabel(offering)}</Badge>
      )}
      <p className="package-panel__note">Bạn chuyển khoản thẳng cho nghệ sĩ khi đơn được xác nhận. Pawket không giữ tiền.</p>
      <div className="package-panel__artist">
        {avatar ? <img src={avatar.src} width={avatar.width} height={avatar.height} alt="" /> : null}
        <span>{artistName}</span>
        <Link className="text-link" href={artistHref}>Xem trang</Link>
      </div>
    </header>
  );
}

export async function PublicCommissionPackagePage({ handle, packageId }: Readonly<{ handle: string; packageId: string }>) {
  const ctx = await pageContext();
  const browse = browseProps();
  let result;
  try {
    const response = await ctx.platform.commissionHandlers.publicPackages(
      ctx.request(`/api/v1/public/creators/${encodeURIComponent(handle)}/commissions`), handle,
    );
    result = await read(response, publicPackagesSchema);
  } catch {
    return (
      <AppShell {...browse} context="Commission">
        <h1>Gói commission</h1>
        <PageFailure code="dependency_unavailable" href={`/creators/${encodeURIComponent(handle)}/commissions/${encodeURIComponent(packageId)}`} />
      </AppShell>
    );
  }
  const offering = result.packages.find((entry) => entry.id === packageId);
  if (!offering) notFound();
  const actor = await ctx.platform.authenticate(ctx.incoming);

  const creator = await ctx.platform.publicCatalog.resolvePublicCreator(handle).catch(() => null);
  const page = creator?.kind === "visible" ? creator.page : undefined;
  const showcase = page?.showcases.find(({ sourceShowcaseId }) => sourceShowcaseId === offering.showcaseId);
  const { avatar } = packageArt(page, null);
  const artistName = page?.displayName ?? `@${handle}`;
  const artistHref = `/creators/${handle}`;
  const artworkHref = offering.showcaseId ? `${artistHref}/works/${offering.showcaseId}` : null;

  return (
    <AppShell {...browse} context={`@${handle}`} action={{ href: artistHref, label: "Trang nghệ sĩ" }}>
      <article className="stack package-page" data-commission-surface>
        <p className="eyebrow package-page__trail">{artistName} · Commission</p>
        <div className="package-layout">
          <PackageGallery showcase={showcase} avatar={avatar} artworkHref={artworkHref} />
          <PackagePricePanel offering={offering} artistName={artistName} artistHref={artistHref} avatar={avatar} />
          <div className="package-page__content stack">
            <p className="lede whitespace-pre-wrap wrap-anywhere">{offering.description}</p>
            {offering.briefInstructions ? <p className="whitespace-pre-wrap wrap-anywhere">{offering.briefInstructions}</p> : null}
            <Card id="package-terms">
              <CardHeader>
                <CardTitle role="heading" aria-level={2}>Nội dung và điều khoản</CardTitle>
                <CardDescription>Đọc kỹ nội dung trước khi gửi brief.</CardDescription>
              </CardHeader>
              <CardContent><CommissionTerms terms={offering.terms} policy={offering.policy?.document} /></CardContent>
            </Card>
            {artworkHref ? <a href={artworkHref} className="underline">Xem tác phẩm tham khảo</a> : null}
            <PublicPackageReport packageId={offering.id} revisionId={offering.revisionId} actorUserId={actor?.userId ?? null} />
            {!offering.accepting ? (
              <Alert><AlertTitle>{packageStatusLabel(offering)}</AlertTitle><AlertDescription>Gói này hiện chưa nhận yêu cầu mới.</AlertDescription></Alert>
            ) : null}
            <div id="commission-request">
              {actor ? (
                <CommissionSession key={`${actor.userId}:${offering.revisionId}`} actorUserId={actor.userId}>
                  <CommissionRequest offering={offering} />
                </CommissionSession>
              ) : (
                <Alert>
                  <AlertTitle>Đăng nhập để đặt commission</AlertTitle>
                  <AlertDescription>
                    <p>Dùng tài khoản đã xác minh email để gửi brief và theo dõi đơn riêng tư.</p>
                    <a href="/sign-in" className={buttonVariants({ variant: "outline" })}>Đăng nhập</a>
                  </AlertDescription>
                </Alert>
              )}
            </div>
            <Link prefetch={false} href="/commissions" className="text-sm underline">Xem commission của bạn</Link>
          </div>
        </div>
      </article>
    </AppShell>
  );
}

export async function PublicPackageReport({ packageId, revisionId, actorUserId }: Readonly<{
  packageId: string;
  revisionId: string;
  actorUserId: string | null;
}>) {
  if (loadServerEnv().TRUST_ENFORCEMENT_MODE !== "enabled") return null;
  try {
    if (actorUserId && await getPlatformRuntime().isOwnCommissionPackage(actorUserId, packageId)) return null;
  } catch { return null; }
  return <ReportDialog mode="enabled" guest={!actorUserId} {...(actorUserId ? { actorUserId } : {})} target={{ kind: "commission_package", packageId, revisionId }} />;
}
