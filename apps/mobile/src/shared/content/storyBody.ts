const LEGACY_STAGING_HINT_LINES = [
  /^\s*点击关联商品(?:查看配色、规格和测试价格|，查看商品详情或定制同款)[。！!]?\s*$/u,
  /^\s*【店铺体验分享】[^\n]*$/u,
];

const INLINE_STAGING_HINT = /\s*点击关联商品(?:查看配色、规格和测试价格|，查看商品详情或定制同款)[。！!]?\s*/gu;

/** Strips legacy staging fixture helper lines above the Home related-products bar while leaving user copy untouched. */
export function cleanPublicContentBody(body: string | null | undefined): string {
  if (!body) return "";
  return body
    .split(/\r?\n/u)
    .map(line => line.replace(INLINE_STAGING_HINT, "").trim())
    .filter(line => line.length > 0 && !LEGACY_STAGING_HINT_LINES.some(pattern => pattern.test(line)))
    .join("\n");
}
