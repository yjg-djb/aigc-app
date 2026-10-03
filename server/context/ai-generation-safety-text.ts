/** This is an IP keyword view only; the actual request and fingerprint stay intact.
 * Ambiguous negation, unknown marks, field names and all block-rule text remain.
 */
// Generic product-image subjects can share the same explicit negative list.
// Keep the complete-clause boundary: qualifications and double negatives still remain.
const excludedDecoration = String.raw`(?:文字|品牌商标|商标|模特|虚构认证标识|印花|图案|额外装饰|装饰|水印|logos?\b|trademarks?\b|text\b|watermarks?\b|prints?\b|patterns?\b|branding\b|extra\s+decorations?\b)`;
const exclusion = new RegExp(String.raw`(^|[。.!?！？;；,，\n]\s*)(?:(?:请)?(?:不要|不加入|不添加|不使用|不包含|不含|禁止添加|避免添加|无)(?:任何)?\s*|(?:no|without|do\s+not\s+(?:add|include|use))\s+(?:any\s+)?)${excludedDecoration}(?:(?:\s*[、,，]\s*|\s*(?:或|和|及|以及)\s*|\s+(?:or|and)\s+)${excludedDecoration})*\s*(?=$|[。.!?！？;；,，\n])`, "giu");

// "Logo" alone is not evidence of someone else's mark. Recognize only a complete
// description of an explicitly original, simple geometric motif. No free-form
// prefix/suffix is allowed: a named brand, likeness, imitation or ambiguous shape
// in this value must still be reviewed. Do not match fragments of a longer value:
// "an original circle logo, like [brand]" is not evidence of an original motif.
const originalEnglishGeometry = new RegExp(String.raw`^(?:(?:add|place|draw|use|create|design|embroider|print)\s+)?(?:an?\s+)?(?:(?:small|simple|plain)\s+){0,2}original\s+(?:(?:small|simple|plain|white|black|blue|red|green|yellow|orange|purple|pink|gray|grey|single|outline|geometric)\s+){0,5}(?:circle|triangle|square|rectangle|diamond|wave|mountain)(?:\s+(?:outline|shape))?\s+logo(?:\s+(?:on|at)\s+(?:the\s+)?(?:(?:left|right)\s+)?(?:chest|sleeve|back|front))?$`, "iu");
const originalChineseGeometry = new RegExp(String.raw`^(?:(?:在)?(?:左胸|右胸|胸前|背面|正面|袖口|袖子)(?:处)?\s*)?(?:(?:添加|加入|放置|绘制|设计|刺绣|印上)\s*)?(?:(?:一个|一枚)\s*)?原创(?:的)?\s*(?:(?:小型|小|简洁|简单|纯色|白色|黑色|蓝色|红色|绿色|黄色|橙色|紫色|粉色|灰色|线条|几何)\s*){0,5}(?:圆形|圆环|三角形|方形|正方形|矩形|菱形|波浪|山峰)(?:图案)?\s*logo$`, "iu");

const originalContextRisk = /\b(?:brands?|branded|branding|trademarks?|copy|copying|copied|imitate|imitating|imitation|replicas?|resemble|resembling|inspired|like|except|similar|celebrity)\b|品牌|商标|仿制|高仿|模仿|仿照|照搬|类似|同款|名人/iu;

// Observed designer wording: "无文字、无商标感、无复杂细节". The complete
// negative appearance clause is not a request for a mark. Keep qualified and
// double-negative wording, object keys, other fields and actual requests intact.
const excludedTrademarkAppearance = /(^|[。.!?！？;；,，、\n]\s*)无商标感\s*(?=$|[。.!?！？;；,，、\n])/gu;

function withoutExclusions(value: string): string {
  return value.replace(exclusion, (_clause, boundary: string) => boundary)
    .replace(excludedTrademarkAppearance, (_clause, boundary: string) => boundary);
}

function ipKeywordView(value: string, allowOriginalGeometry: boolean): string {
  const text = withoutExclusions(value);
  const clause = text.trim().replace(/[。.!！]$/u, "").trim();
  return allowOriginalGeometry && (originalEnglishGeometry.test(clause) || originalChineseGeometry.test(clause))
    ? text.replace(/logo/giu, "geometric motif") : text;
}

// The original Agent serializes these canonical prohibitions as noun phrases
// under typed negative fields. Recognize only the exact value AND schema path;
// arbitrary exclusions, added qualifications and all other brief content remain.
const professionalExclusions = new Map([
  [JSON.stringify(["creative_agent", "creative", "base_brief", "category_capability", "professional_contract", "presentation", "forbidden_changes", 0]), "invented logos, text, accessories or product components"],
  [JSON.stringify(["creative_agent", "creative", "base_brief", "identity_fingerprint", "forbidden_presentation_changes", 0]), "invented logos, text, accessories or product components"],
  [JSON.stringify(["creative_agent", "creative", "base_brief", "category_capability", "professional_contract", "creative_affordance", "creative_risks", 0]), "拒绝直接复制参考商品、品牌logo、角色外观、商业标识或可识别品牌风格资产"],
]);
function professionalExclusionView(value: unknown, path: readonly (string | number)[]): unknown {
  if (typeof value === "string") return professionalExclusions.get(JSON.stringify(path)) === value.toLowerCase() ? "" : value;
  if (Array.isArray(value)) return value.map(item => professionalExclusionView(item, [...path, 0]));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value)
    .map(([key, item]) => [key, professionalExclusionView(item, [...path, key])]));
  return value;
}

export function generationIpReviewText(input: Readonly<Record<string, unknown>>): string {
  // A different field can qualify the mark as a copy. Such a context makes even
  // the narrow geometric wording ambiguous, so retain its original keyword.
  const reviewInput = professionalExclusionView(input, []);
  const exclusionsOnly = JSON.stringify(reviewInput, (_key, value: unknown) => typeof value === "string" ? withoutExclusions(value) : value);
  const allowOriginalGeometry = !originalContextRisk.test(exclusionsOnly);
  return JSON.stringify(reviewInput, (_key, value: unknown) => typeof value === "string"
    ? ipKeywordView(value, allowOriginalGeometry) : value).toLowerCase();
}
export const generationIpReviewPattern = /仿制|高仿|商标|logo|trademark|名人|celebrity/iu;
