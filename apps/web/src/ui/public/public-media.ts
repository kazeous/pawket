export function publicMediaSrc(assetId: string, variant: "thumb" | "display" | "large", preview?: boolean): string {
  return `/media/${assetId}/${variant}${preview ? "?preview=1" : ""}`;
}
