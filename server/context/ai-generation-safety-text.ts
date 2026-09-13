/** Only complete, explicit exclusion clauses are removed from the IP keyword view.
 * Ambiguous negation, positive clauses, field names and all block-rule text remain.
 */
const excludedDecoration = String.raw`(?:文字|商标|印花|图案|额外装饰|装饰|水印|logos?\b|trademarks?\b|text\b|watermarks?\b|prints?\b|patterns?\b|branding\b|extra\s+decorations?\b)`;
const exclusion = new RegExp(String.raw`(^|[。.!?！？;；,，\n]\s*)(?:(?:请)?(?:不要|不添加|不使用|不包含|不含|禁止添加|避免添加|无)(?:任何)?\s*|(?:no|without|do\s+not\s+(?:add|include|use))\s+(?:any\s+)?)${excludedDecoration}(?:(?:\s*[、,，]\s*|\s*(?:或|和|及|以及)\s*|\s+(?:or|and)\s+)${excludedDecoration})*\s*(?=$|[。.!?！？;；,，\n])`, "giu");

export function generationIpReviewText(input: Readonly<Record<string, unknown>>): string {
  return JSON.stringify(input, (_key, value: unknown) => typeof value === "string"
    ? value.replace(exclusion, (_clause, boundary: string) => boundary) : value).toLowerCase();
}
