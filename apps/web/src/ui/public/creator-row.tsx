/* eslint-disable @next/next/no-img-element -- Pawket serves pre-generated image variants with explicit srcsets. */
import { DIRECTORY_ARTWORK_THUMBS, type PublicCreatorDirectoryItem } from "@pawket/catalog";
import Link from "next/link";

import { DISCIPLINE_LABELS } from "./discipline-labels";
import { publicMediaSrc } from "./public-media";

export function CreatorRow({ item, headingLevel }: { item: PublicCreatorDirectoryItem; headingLevel: 2 | 3 }) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const href = `/creators/${item.canonicalHandle}`;
  const { avatar } = item;
  const thumbs = item.artworkThumbs.slice(0, DIRECTORY_ARTWORK_THUMBS);

  return (
    <article className="creator-row">
      <div className="creator-row__summary">
        {avatar ? (
          <img className="creator-row__avatar" src={publicMediaSrc(avatar.assetId, "thumb")}
            width={avatar.width} height={avatar.height} alt="" loading="lazy" />
        ) : null}
        <div className="creator-row__profile">
          <Heading className="creator-row__name"><Link href={href}>{item.displayName}</Link></Heading>
          <p className="creator-row__handle">@{item.canonicalHandle}</p>
          <ul className="tag-list">
            {item.disciplines.map((discipline) => <li key={discipline}>{DISCIPLINE_LABELS[discipline]}</li>)}
          </ul>
          <p className="creator-row__intro">{item.introduction}</p>
        </div>
      </div>
      {thumbs.length > 0 ? (
        <ul className="creator-row__thumbs">
          {thumbs.map(({ assetId, thumb, display, alternativeText }, position) => {
            const src = publicMediaSrc(assetId, "thumb");
            const displaySrc = publicMediaSrc(assetId, "display");
            const usesWidthDescriptors = thumb.width < display.width;
            const srcSet = usesWidthDescriptors
              ? `${src} ${thumb.width}w, ${displaySrc} ${display.width}w`
              : `${src} 1x, ${displaySrc} 2x`;
            return (
              <li key={`${assetId}-${position}`}>
                <img src={src} srcSet={srcSet} sizes={usesWidthDescriptors ? "6rem" : undefined}
                  width={thumb.width} height={thumb.height} alt={alternativeText} loading="lazy" />
              </li>
            );
          })}
        </ul>
      ) : null}
      <Link className="creator-row__link text-link" href={href}>Xem trang</Link>
    </article>
  );
}
