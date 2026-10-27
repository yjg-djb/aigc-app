import { MobileApiError } from "../../platform/network/apiError.ts";

function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

export function normalizePublicAssetOrigin(value: string | undefined): string | null {
  if (value === undefined) return null;
  try {
    const url = new URL(value);
    const protocolAllowed = url.protocol === "https:" || (url.protocol === "http:" && isLoopback(url.hostname));
    if (!protocolAllowed || url.username || url.password || url.search || url.hash) throw new Error("unsafe asset origin");
    return url.origin;
  } catch (cause) {
    throw new MobileApiError({
      kind: "configuration",
      code: "PUBLIC_ASSET_ORIGIN_INVALID",
      message: "公共图片来源地址无效。",
      cause,
    });
  }
}

export function normalizePublicAssetUrl(value: string | null, origin: string | null): string | null {
  if (value === null) return null;
  const candidate = value.trim();
  try {
    if (!candidate || candidate.startsWith("//") || candidate.startsWith("\\\\")) {
      throw new Error("unsafe asset URL");
    }
    const url = candidate.startsWith("/")
      ? origin === null ? null : new URL(candidate, origin)
      : new URL(candidate);
    if (url === null) throw new Error("asset origin missing");
    const protocolAllowed = url.protocol === "https:" || (url.protocol === "http:" && isLoopback(url.hostname));
    if (!protocolAllowed || url.username || url.password) throw new Error("unsafe asset URL");
    return url.toString();
  } catch (cause) {
    throw new MobileApiError({
      kind: "protocol",
      code: "INVALID_PUBLIC_ASSET_URL",
      message: "服务返回了无效的公共图片地址。",
      details: { value: candidate },
      cause,
    });
  }
}

/**
 * "original" always loads the canonical file (canvas editing, private media).
 * "thumbnail" and "display" may use a published derivative: the 960 px mobile JPEG when the
 * measured native box fits it, otherwise the full-resolution display JPEG (same pixels as the
 * original, ~10% of the bytes). RemoteImage falls back to the original if a derivative fails.
 */
export type PublicImageUsage = "original" | "display" | "thumbnail";
const MOBILE_DERIVATIVE_EDGE = 960;

/** Rendering choice only: never replace the canonical URL in catalog/AI data. */
export function publicImageForDisplay(uri: string, origin: string | null, usage: PublicImageUsage, pixelWidth: number, pixelHeight: number): string {
  if (usage === "original" || !origin || pixelWidth <= 0 || pixelHeight <= 0) return uri;
  let url: URL;
  try { url = new URL(uri); } catch { return uri; }  // Not absolute: show it unchanged rather than fail the render.
  // Only these immutable derivatives have been published and verified. Do not
  // rewrite signed URLs, unrelated hosts, or invent variants for other assets.
  if (url.origin === origin && !url.search && !url.hash && /^\/mobile-candidate\/static\/experience-catalog-v1\/(tshirt|pants|ski|ring|necklace|bracelet)-0[1-5]\.png$/u.test(url.pathname)) {
    const fitsMobile = pixelWidth <= MOBILE_DERIVATIVE_EDGE && pixelHeight <= MOBILE_DERIVATIVE_EDGE;
    url.pathname = url.pathname.replace(/\.png$/u, fitsMobile ? ".mobile-v1.jpg" : ".display-v1.jpg");
    return url.toString();
  }
  return uri;
}
