/** A wallet URL belongs to the native subscriber, never the consumer router or payment authority. */
export function isAlipayCandidateReturn(rawUrl: string): boolean {
  if (typeof rawUrl !== "string" || rawUrl.length > 32768 || !rawUrl.startsWith("fcztcx-alipay-pay://")) return false;
  try {
    const url = new URL(rawUrl);
    return url.protocol === "fcztcx-alipay-pay:" && url.hostname === "safepay" && !url.username && !url.password
      && !url.port && !url.hash && (url.pathname === "" || url.pathname === "/");
  } catch { return false; }
}
