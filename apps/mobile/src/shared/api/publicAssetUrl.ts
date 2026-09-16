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

/** Rendering choice only: never replace the canonical URL in catalog/AI data. */
export function publicImageForDisplay(uri: string, origin: string | null, usage: "original" | "thumbnail", pixelWidth: number, pixelHeight: number): string {
  if (usage !== "thumbnail" || !origin || pixelWidth <= 0 || pixelHeight <= 0 || pixelWidth > 960 || pixelHeight > 960) return uri;
  const url = new URL(uri);
  // Only these immutable derivatives have been published and verified. Do not
  // rewrite signed URLs, unrelated hosts, or invent variants for other assets.
  if (url.origin === origin && !url.search && !url.hash && /^\/mobile-candidate\/static\/experience-catalog-v1\/(tshirt|pants|ski|ring|necklace|bracelet)-0[1-5]\.png$/u.test(url.pathname)) {
    url.pathname = url.pathname.replace(/\.png$/u, ".mobile-v1.jpg");
    return url.toString();
  }
  return uri;
}
