/* eslint-disable @next/next/no-img-element -- Pawket serves pre-generated image variants with explicit dimensions. */
import { DISCIPLINES, type CatalogWorkspace, type Discipline, type PublicCreatorPage, type PublicCreatorShowcase } from "@pawket/catalog";
import type { ReactNode } from "react";

import { ArtworkGrid, ArtworkTile, type TileImage } from "./artwork-tile";
import { DISCIPLINE_LABELS } from "./discipline-labels";
import { publicMediaSrc, publicTileImage } from "./public-media";

export type CreatorProfileView = Readonly<{
  displayName: string;
  handle: string | null;
  introduction: string;
  disciplines: readonly Discipline[];
  avatar: TileImage | null;
  cover: TileImage | null;
  artworks: readonly Readonly<{ id: string; title: string; href: string | null; image: TileImage | null }>[];
}>;

function profileImage(assetId: string, variant: "thumb" | "display", { width, height }: Pick<TileImage, "width" | "height">,
  alt: string, preview?: boolean): TileImage {
  return { src: publicMediaSrc(assetId, variant, preview), width, height, alt };
}

export function fromPublicPage(page: PublicCreatorPage): CreatorProfileView {
  const { canonicalHandle, displayName, introduction, avatar, cover } = page;
  return {
    displayName, handle: canonicalHandle, introduction, disciplines: [page.primaryDiscipline, ...page.secondaryDisciplines],
    avatar: avatar ? profileImage(avatar.assetId, "thumb", avatar.thumb, `Ảnh đại diện của ${displayName}`) : null,
    cover: cover ? profileImage(cover.assetId, "display", cover.display, "") : null,
    artworks: page.showcases.toSorted((left, right) => left.position - right.position).map((showcase) => {
      const { sourceShowcaseId: id, title } = showcase;
      const media = showcase.media[0];
      return {
        id, title, href: `/creators/${canonicalHandle}/works/${id}`,
        image: media ? publicTileImage({ assetId: media.assetId, alternativeText: media.alternativeText, ...media.dimensions }) : null,
      };
    }),
  };
}

export function fromWorkspace(workspace: CatalogWorkspace): CreatorProfileView {
  const { draft } = workspace;
  const { avatarAssetId, coverAssetId, displayName, introduction } = draft;
  const media = new Map(workspace.media.map(({ assetId, derivatives }) => [assetId, derivatives]));
  const avatar = avatarAssetId ? media.get(avatarAssetId)?.thumb : undefined;
  const cover = coverAssetId ? media.get(coverAssetId)?.display : undefined;
  const disciplines = [draft.primaryDiscipline, ...draft.secondaryDisciplines]
    .filter((value): value is Discipline => (DISCIPLINES as readonly string[]).includes(value));
  return {
    displayName, handle: workspace.canonicalHandle, introduction, disciplines,
    avatar: avatarAssetId && avatar ? profileImage(avatarAssetId, "thumb", avatar, `Ảnh đại diện của ${displayName}`, true) : null,
    cover: coverAssetId && cover ? profileImage(coverAssetId, "display", cover, "", true) : null,
    artworks: workspace.showcases.toSorted((left, right) => left.position - right.position).map(({ id, title, media: attachments }) => {
      const first = attachments[0];
      const variants = first ? media.get(first.assetId) : undefined;
      return {
        id, title, href: null,
        image: first && variants?.thumb && variants.display ? publicTileImage({
          assetId: first.assetId, alternativeText: first.alternativeText,
          thumb: { width: variants.thumb.width, height: variants.thumb.height }, display: variants.display,
        }, true) : null,
      };
    }),
  };
}

export function selectArtwork(page: PublicCreatorPage, sourceShowcaseId: string): PublicCreatorShowcase | null {
  return page.showcases.find((showcase) => showcase.sourceShowcaseId === sourceShowcaseId) ?? null;
}

export function CreatorProfile({ view, tabs, aside, children }: {
  view: CreatorProfileView;
  tabs?: ReactNode;
  aside?: ReactNode;
  children?: ReactNode;
}) {
  const { avatar, cover } = view;
  const panel = children ?? (view.artworks.length > 0 ? (
    <ArtworkGrid label="Tác phẩm">
      {view.artworks.map(({ id, title, href, image }) => (
        <ArtworkTile key={id} title={title} href={href} image={image} headingLevel={2} />
      ))}
    </ArtworkGrid>
  ) : <p>Nghệ sĩ chưa đăng tác phẩm nào.</p>);
  return (
    <article className="creator-profile">
      <div className="creator-profile__banner">
        {cover ? <img className="creator-cover" src={cover.src} width={cover.width} height={cover.height} alt={cover.alt} /> : null}
      </div>
      <div className="creator-profile__column stack compact">
        {avatar ? <img className="creator-avatar" src={avatar.src} width={avatar.width} height={avatar.height} alt={avatar.alt} /> : null}
        <div className="creator-profile__bio stack compact">
          <h1>{view.displayName}</h1>
          {view.handle ? <p className="muted">@{view.handle}</p> : null}
          <ul className="tag-list">
            {view.disciplines.map((discipline) => <li key={discipline}>{DISCIPLINE_LABELS[discipline]}</li>)}
          </ul>
          <p>{view.introduction}</p>
        </div>
        {aside}
      </div>
      <div className="creator-profile__main stack">
        {tabs}
        {tabs ? <section id="creator-content">{panel}</section> : panel}
      </div>
    </article>
  );
}
