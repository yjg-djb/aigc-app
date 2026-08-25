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
