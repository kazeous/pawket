import Link from "next/link";
import { headers } from "next/headers";

import { getIdentityRuntime } from "../auth/runtime";
import { homeAccountAction, resolvePublicSession } from "../auth/public-session";
import { getPlatformRuntime } from "../platform/runtime";
import { AppShell } from "../ui/app-shell";
import { toListedPackageCard } from "../ui/commissions/commission-pages";
import { ArtworkGrid, ArtworkTile } from "../ui/public/artwork-tile";
import { browseProps } from "../ui/public/browse-props";
import { CreatorRow } from "../ui/public/creator-row";
import { DisciplineChips } from "../ui/public/discipline-chips";
import { PackageCard } from "../ui/public/package-card";
import { publicMediaSrc, publicTileImage } from "../ui/public/public-media";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const runtime = getIdentityRuntime();
  const sessionState = await resolvePublicSession(runtime.authenticate, await headers());
  const action = homeAccountAction(sessionState);
  const browse = browseProps();

  if (!browse.browse) {
    return (
      <AppShell action={action}>
        <section className="home-intro reveal">
          <div>
            <h1>Một góc làm việc cho nghệ sĩ.</h1>
            <p>Pawket đang mở từng phần một. Hiện tại bạn có thể quản lý tài khoản bảo mật và chuẩn bị hồ sơ nhà sáng tạo riêng tư.</p>
          </div>
          <div className="home-actions">
            <Link className="button-link" href="/creator/apply">Mở hồ sơ creator</Link>
            <Link className="text-link" href="/settings/security">Cài đặt bảo mật <span aria-hidden="true">→</span></Link>
          </div>
        </section>
      </AppShell>
    );
  }

  const [artworks, creators, packages] = await Promise.all([
    Promise.resolve().then(() => getPlatformRuntime().publicCatalog.listLatestArtworks()).catch(() => null),
    Promise.resolve().then(() => getPlatformRuntime().publicCatalog.listNewestCreators()).catch(() => null),
    browse.browseCommissions ? Promise.resolve().then(async () => {
      const { commissionCatalog, publicCatalog } = getPlatformRuntime();
      const items = await commissionCatalog.listAcceptingPackages();
      if (!items.length) return [];
      const pages = await publicCatalog.readPublicPages([...new Set(items.map(({ creator }) => creator.pageId))]);
      return items.map((item) => toListedPackageCard(item, pages.get(item.creator.pageId)));
    }).catch(() => null) : null,
  ]);

  return (
    <AppShell action={action} {...browse}>
      <div className="stack">
        <header className="public-intro stack compact reveal">
          <h1>Tìm nghệ sĩ cho ý tưởng của bạn.</h1>
          <p className="lede">Chuyển khoản thẳng cho nghệ sĩ. Pawket không giữ tiền.</p>
        </header>
        <DisciplineChips basePath="/artworks" selected={null} />
        {!packages?.length && artworks?.length === 0 && creators?.length === 0 ? (
          <div className="work-surface">
            <p>Chưa có trang nghệ sĩ nào được xuất bản.</p>
            <Link className="text-link" href="/creator/apply">Mở trang nghệ sĩ của bạn</Link>
          </div>
        ) : null}
        {packages?.length ? (
          <section className="stack" aria-labelledby="home-packages-heading">
            <div className="public-section__header">
              <h2 id="home-packages-heading">Gói commission đang nhận</h2>
              <Link className="text-link" href="/packages">Xem tất cả</Link>
            </div>
            <ArtworkGrid label="Gói commission đang nhận">
              {packages.map((card) => <PackageCard key={card.href} card={card} headingLevel={3} />)}
            </ArtworkGrid>
          </section>
        ) : null}
        {artworks?.length ? (
          <section className="stack" aria-labelledby="home-artworks-heading">
            <div className="public-section__header">
              <h2 id="home-artworks-heading">Tác phẩm mới</h2>
              <Link className="text-link" href="/artworks">Xem tất cả</Link>
            </div>
            <ArtworkGrid label="Tác phẩm mới">
              {artworks.map(({ sourceShowcaseId, title, image, creator }, index) => {
                const creatorHref = `/creators/${creator.canonicalHandle}`;
                const { avatar } = creator;
                return (
                  <ArtworkTile key={sourceShowcaseId} title={title} href={`${creatorHref}/works/${sourceShowcaseId}`}
                    image={publicTileImage(image)} headingLevel={3} eager={index < 4} creator={{
                      name: creator.displayName, href: creatorHref,
                      avatar: avatar ? { src: publicMediaSrc(avatar.assetId, "thumb"), width: avatar.width, height: avatar.height, alt: "" } : null,
                    }} />
                );
              })}
            </ArtworkGrid>
          </section>
        ) : null}
        {creators?.length ? (
          <section className="stack" aria-labelledby="home-creators-heading">
            <div className="public-section__header">
              <h2 id="home-creators-heading">Nghệ sĩ mới</h2>
              <Link className="text-link" href="/creators">Xem tất cả</Link>
            </div>
            <ul className="creator-directory home-creators">
              {creators.map((item) => <li key={item.pageId}><CreatorRow item={item} headingLevel={3} /></li>)}
            </ul>
          </section>
        ) : null}
      </div>
    </AppShell>
  );
}
