import type { PublicImage } from "@pawket/catalog";

import type { TileImage } from "./artwork-tile";

export function publicMediaSrc(assetId: string, variant: "thumb" | "display" | "large", preview?: boolean): string {
  return `/media/${assetId}/${variant}${preview ? "?preview=1" : ""}`;
}

export function publicTileImage(image: PublicImage, preview?: boolean): TileImage {
  const src = publicMediaSrc(image.assetId, "thumb", preview);
  const display = publicMediaSrc(image.assetId, "display", preview);
  return { src, srcSet: `${src} 1x, ${display} 2x`, ...image.thumb, alt: image.alternativeText };
}
