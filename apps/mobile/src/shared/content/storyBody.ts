const LEGACY_STAGING_HINT_LINES = [
  /^\s*点击关联商品(?:查看配色、规格和测试价格|，查看商品详情或定制同款)[。！!]?\s*$/u,
  /^\s*【店铺体验分享】\s*AI\s*生成(?:图片|视频|素材|内容)?，仅用于体验流程，不实际发货[。！!]?\s*$/u,
];

const INLINE_STAGING_HINT = /\s*点击关联商品(?:查看配色、规格和测试价格|，查看商品详情或定制同款)[。！!]?\s*$/u;

/** Strips exact legacy staging fixture helper lines while preserving genuine user copy, blank lines, and indentation. */
export function cleanPublicContentBody(body: string | null | undefined): string {
  if (!body) return "";
  const lines = body.split(/\r?\n/u);
  const kept: string[] = [];
  let strippedAny = false;
  for (const line of lines) {
    if (LEGACY_STAGING_HINT_LINES.some(pattern => pattern.test(line))) {
      strippedAny = true;
      continue;
    }
    if (INLINE_STAGING_HINT.test(line)) {
      strippedAny = true;
      const cleaned = line.replace(INLINE_STAGING_HINT, "");
      if (cleaned.trim().length > 0) kept.push(cleaned);
      continue;
    }
    kept.push(line);
  }
  if (strippedAny) {
    while (kept.length > 0 && kept[kept.length - 1]!.trim().length === 0) kept.pop();
  }
  return kept.join("\n");
}
