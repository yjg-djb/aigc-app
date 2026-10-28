import { useState, type ImgHTMLAttributes } from "react";

// Only these immutable catalog derivatives are published (the same set the APP uses): a 960 px JPEG for
// thumbnails and a full-size display JPEG, each about a tenth of the 1.5 MB original.
const CATALOG_ORIGINAL = /^\/mobile-candidate\/static\/experience-catalog-v1\/(tshirt|pants|ski|ring|necklace|bracelet)-0[1-5]\.png$/u;

/** The published derivative for a catalog image, or the URL unchanged (other hosts, uploads, signed URLs). */
export function catalogImageUrl(src: string, size: "thumbnail" | "display"): string {
  let url: URL;
  try { url = new URL(src, window.location.origin); } catch { return src; }
  if (url.origin !== window.location.origin || url.search || url.hash || !CATALOG_ORIGINAL.test(url.pathname)) return src;
  return url.pathname.replace(/\.png$/u, size === "thumbnail" ? ".mobile-v1.jpg" : ".display-v1.jpg");
}

/** A catalog image that loads the small derivative and falls back to the original if the derivative fails. */
export function CatalogImage({ src, size = "thumbnail", ...rest }: Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & { src: string; size?: "thumbnail" | "display" }) {
  const preferred = catalogImageUrl(src, size), [failed, setFailed] = useState(false);
  return <img {...rest} src={failed ? src : preferred} loading="lazy" decoding="async" onError={() => { if (!failed && preferred !== src) setFailed(true); }} />;
}
