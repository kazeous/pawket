/* eslint-disable @next/next/no-img-element -- Pawket serves pre-generated image variants with explicit srcsets. */
import Link from "next/link";
import { Children, type ReactNode } from "react";

export type TileImage = Readonly<{ src: string; srcSet?: string; width: number; height: number; alt: string }>;

function ArtworkTileImage({ image: { alt, ...image }, eager }: { image: TileImage; eager?: boolean }) {
  return <img {...image} alt={alt} loading={eager ? "eager" : "lazy"} />;
}

export function ArtworkTile({
  title, href, image, creator, headingLevel, eager,
}: {
  title: string;
  href: string | null;
  image: TileImage | null;
  creator?: { name: string; href: string; avatar: TileImage | null };
  headingLevel: 2 | 3;
  eager?: boolean;
}) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const workClass = image ? "artwork-tile__work" : "artwork-tile__work artwork-tile__work--text";
  const work = <>
    {image ? <ArtworkTileImage image={image} eager={eager} /> : null}
    <Heading className="artwork-tile__title">{title}</Heading>
  </>;

  return (
    <article className="artwork-tile" data-artwork-tile>
      {href ? <Link className={workClass} href={href} aria-label={title}>{work}</Link> : <div className={workClass}>{work}</div>}
      {creator ? (
        <Link className="artwork-tile__creator" href={creator.href}>
          {creator.avatar ? <ArtworkTileImage image={creator.avatar} eager={eager} /> : null}
          <span>{creator.name}</span>
        </Link>
      ) : null}
    </article>
  );
}

export function ArtworkGrid({ children, label }: { children: ReactNode; label: string }) {
  return (
    <ul className="artwork-grid" aria-label={label}>
      {Children.map(children, (child) => child === null ? null : <li>{child}</li>)}
    </ul>
  );
}
