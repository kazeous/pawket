/* eslint-disable @next/next/no-img-element -- Pawket serves pre-generated art variants with explicit dimensions. */
import type { PublicCreatorPage } from "@pawket/catalog";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { formatVnd } from "../tips/tip-client";
import type { TileImage } from "./artwork-tile";
import { publicMediaSrc, publicTileImage } from "./public-media";

export type PackageSummary = Readonly<{
  id: string;
  title: string;
  route: "fixed_immediate" | "fixed_approval" | "custom_quote";
  terms: Readonly<{ amountVnd: number; turnaroundDays: number; revisionAllowance: number }> | null;
  showcaseId: string | null;
  accepting: boolean;
  capacityAvailable: boolean;
}>;

export type PackageCardView = Readonly<{
  href: string;
  title: string;
  status: string;
  accepting: boolean;
  price: string;
  termsLine: string | null;
  image: TileImage | null;
  avatar: TileImage | null;
  creator?: Readonly<{ name: string; href: string }>;
}>;

export function packageStatusLabel(p: Pick<PackageSummary, "accepting" | "capacityAvailable" | "route">): string {
  if (!p.accepting) return "Tạm ngưng nhận đơn";
  if (p.capacityAvailable) return "Đang nhận yêu cầu";
  return p.route === "fixed_immediate" ? "Đã hết suất" : "Nhận yêu cầu · chưa giữ suất";
}

export function packagePriceLabel({ terms }: Pick<PackageSummary, "terms">): string {
  return terms ? formatVnd(terms.amountVnd) : "Giá theo brief";
}

export function packageTermsLine({ terms }: Pick<PackageSummary, "terms">): string | null {
  return terms ? `${terms.turnaroundDays} ngày · ${terms.revisionAllowance} vòng sửa` : null;
}

export function packageArt(page: PublicCreatorPage | undefined, showcaseId: string | null):
  Readonly<{ image: TileImage | null; avatar: TileImage | null }> {
  const media = page?.showcases.find(({ sourceShowcaseId }) => sourceShowcaseId === showcaseId)?.media[0];
  const avatar = page?.avatar;
  return {
    image: media ? publicTileImage({ assetId: media.assetId, alternativeText: media.alternativeText, ...media.dimensions }) : null,
    avatar: avatar ? { src: publicMediaSrc(avatar.assetId, "thumb"), width: avatar.thumb.width, height: avatar.thumb.height, alt: "" } : null,
  };
}

export function toPackageCard({ handle, displayName, pkg, page, withCreator }: {
  handle: string;
  displayName: string;
  pkg: PackageSummary;
  page: PublicCreatorPage | undefined;
  withCreator: boolean;
}): PackageCardView {
  const creatorHref = `/creators/${handle}`;
  return {
    href: `${creatorHref}/commissions/${pkg.id}`,
    title: pkg.title,
    status: packageStatusLabel(pkg),
    accepting: pkg.accepting,
    price: packagePriceLabel(pkg),
    termsLine: packageTermsLine(pkg),
    ...packageArt(page, pkg.showcaseId),
    ...(withCreator ? { creator: { name: displayName, href: creatorHref } } : {}),
  };
}

export function PackageCard({ card, headingLevel }: { card: PackageCardView; headingLevel: 2 | 3 }) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const art = card.image ?? card.avatar;
  return (
    <article className="package-card" data-package-card>
      <Link className="package-card__link" href={card.href} aria-label={card.title}>
        <span className="package-card__art" data-art={card.image ? "image" : card.avatar ? "avatar" : "none"}>
          {art ? <img src={art.src} srcSet={art.srcSet} width={art.width} height={art.height} alt={art.alt} loading="lazy" /> : null}
        </span>
        <Heading className="package-card__title">{card.title}</Heading>
      </Link>
      <Badge variant="outline" className="package-card__status" data-accepting={card.accepting}>{card.status}</Badge>
      {card.creator ? <Link className="package-card__creator" href={card.creator.href}>{card.creator.name}</Link> : null}
      <p className="package-card__price">{card.price}</p>
      {card.termsLine ? <p className="package-card__terms">{card.termsLine}</p> : null}
    </article>
  );
}
