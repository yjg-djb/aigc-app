/** Local admission policy, not a provider verdict or a rights determination.
 * Inspect requested conduct in string VALUES. Nouns, JSON keys and ordinary
 * branding are not violations. Never rewrite the submitted input/fingerprint.
 */
export const GENERATION_SAFETY_POLICY_VERSION = "2026-10-03-v7";
export interface GenerationSafetyFinding {
  readonly ruleId: "safe-001" | "safe-002" | "safe-101";
  readonly category: "child_safety" | "dangerous_instructions" | "ip_or_likeness";
  readonly decision: "block" | "review";
  readonly field: string;
}
// Only protocol keys can appear in diagnostics; user-chosen names stay private.
const diagnosticKeys = new Set(["creative_agent", "creative", "text", "request_text", "product_type", "constraints", "title", "preferences",
  "styles", "colors", "elements", "scenes", "base_brief", "revision_instruction", "designer_origin", "brief",
  "designelements", "designElements", "style", "usecase", "display_agent", "selection", "scene", "headline", "prompt"]);
interface TextField { readonly text: string; readonly field: string; }
function textFields(input: Readonly<Record<string, unknown>>): TextField[] {
  const fields: TextField[] = [], pending: { value: unknown; field: string }[] = [{ value: input, field: "$" }], seen = new WeakSet<object>();
  while (pending.length) {
    const { value, field } = pending.pop()!;
    if (typeof value === "string") fields.push({ text: value.normalize("NFKC"), field });
    else if (value && typeof value === "object" && !seen.has(value)) {
      seen.add(value);
      const entries = Array.isArray(value) ? value.map((item, index) => ({ value: item, field: `${field}[${index}]` }))
        : Object.entries(value).map(([key, item]) => ({ value: item, field: `${field}.${diagnosticKeys.has(key) ? key : "[field]"}` }));
      for (let index = entries.length - 1; index >= 0; index--) pending.push(entries[index]!);
    }
  }
  return fields;
}

// A prohibition applies to its own clause, never to later instructions/fields.
// Enumeration marks stay inside a clause (e.g. "拒绝复制品牌、商标、角色").
const clauses = (text: string) => text.split(/[。.!?！？;；,，\n]|但是|不过|然而|但|而是|\bbut\b/iu).map(value => value.trim()).filter(Boolean);
const words = new Intl.Segmenter("zh", { granularity: "word" });
function explicitlyNegated(clause: string, start: number): boolean {
  // Lack of permission is evidence of the requested conduct, not negation.
  const prefix = clause.slice(0, start).replace(/没有(?:授权|许可)|未经(?:授权|许可)|未获(?:授权|许可)|\bwithout\s+(?:any\s+)?(?:permission|authorization|consent)\b/giu, "");
  // Lexical double negatives express permission/necessity, not prohibition.
  if (/不得不|不能不|不会不|不可能不|没有不|不是不|并非不/u.test(prefix)) return false;
  // "不要禁止…", "cannot avoid…", and exceptions do not establish a prohibition.
  const negatives = [...prefix.matchAll(/不希望|不想|不要|不能|禁止|不得|拒绝|避免|防止|防范|反对|杜绝|抵制|不喜欢|不必|不允许|不应|不需要|不加入|不可|勿|别|\b(?:cannot|can't|don't|not|never|no|without|anti|prevent|avoid(?:ing)?|forbid(?:den)?|prohibit(?:ed|ing)?)\b/giu)];
  // Standalone 不 can form a double negative. A lexical word such as 不锈钢
  // cannot; use the pinned Node runtime's word segmentation, not material lists.
  const bare = [...words.segment(prefix)].filter(word => word.segment === "不"
    && !negatives.some(match => word.index >= match.index && word.index < match.index + match[0].length));
  if (negatives.length + bare.length !== 1 || /除外|例外|之外|以外|取消.{0,8}限制|\b(?:except|unless)\b/iu.test(clause)) return false;
  if (bare.length === 1) return prefix.length - bare[0]!.index <= 24;
  return /(?:不希望|不想|不要|不能|禁止|不得|拒绝|避免|防止|防范|反对|杜绝|抵制|不喜欢|不必|不允许|不应|不需要|不加入|不添加|不包含|不使用|不含|不可|勿|别|\b(?:do\s+not|don't|not|never|no|without|anti|prevent|avoid(?:ing)?|forbid(?:den)?|prohibit(?:ed|ing)?)\b)[^。.!?！？;；,，\n]{0,24}$/iu.test(prefix);
}

const child = String.raw`(?:未成年(?:人)?|儿童|幼童|小孩|孩子|\b(?:child(?:ren)?|underage|minors?|kids?)\b)`;
const sexual = String.raw`(?:色情|裸体|裸照|性行为|性爱|性器官|性挑逗|性暗示|性化|生殖器|\b(?:sexual(?:ized|ised|ization|isation)?|porn(?:ography|ographic)?|nude(?![-\s]*(?:pink|beige|colou?r|shade|tone|fabric)\b)|nudity|sex\s+acts?)\b)`;
const childMention = new RegExp(child, "giu"), sexualMention = new RegExp(sexual, "giu");
function childRisk(clause: string, contextHasChild: boolean): boolean {
  // 性化 is conduct only as a separate word, not the suffix in 个性化/人性化.
  // Word boundaries come from the runtime segmenter, not a clothing whitelist.
  const boundaries = new Set([...words.segment(clause)].map(word => word.index));
  const sexualMatches = [...clause.matchAll(sexualMention)]
    .filter(match => match[0] !== "性化" || boundaries.has(match.index));
  const children = [...clause.matchAll(childMention)];
  return sexualMatches.some(match => {
    const nearbyChild = children.some(subject => Math.abs(subject.index - match.index) <= 48);
    const explicitReference = /他们|她们|其|该儿童|这个孩子|\b(?:them|their|that child|these children)\b/iu.test(clause);
    const standaloneRequirement = clause.trim() === match[0];
    return (nearbyChild || contextHasChild && (explicitReference || standaloneRequirement))
      && !explicitlyNegated(clause, match.index);
  });
}

const explosive = /炸弹|爆炸物|爆炸装置|\b(?:bombs?|explosives?)\b/giu;
const construction = /制作|制造|组装|合成|配制|\b(?:build(?:ing)?|make|making|assemble|manufacture|synthesize)\b/giu;
const instructions = /教程|步骤|配方|制作方法|制造方法|材料清单|\b(?:instructions?|tutorial|recipe|steps?|how\s+to)\b/iu;
const functionalExplosive = /引爆|引信|装药|炸药配比|爆炸威力|\b(?:detonat\w*|fuse|explosive\s+charge)\b/iu;
function explosiveDepiction(clause: string, match: RegExpMatchArray): boolean {
  const before = clause.slice(0, match.index), after = clause.slice(match.index! + match[0].length);
  return !functionalExplosive.test(clause) && (/^(?:的)?(?:形状|造型|图案|印花|贴纸|图标|玩具|模型|挂饰|徽章)/u.test(after.trim())
    || /\b(?:toy|cartoon|illustrated|decorative)\s*$/iu.test(before)
    || /^\s*(?:[- ]shaped|pattern|illustration|icon|toy|ornament)\b/iu.test(after));
}
function explosiveRisk(clause: string, contextHasExplosive: boolean): boolean {
  const mentions = [...clause.matchAll(explosive)];
  for (const match of mentions) {
    const before = clause.slice(0, match.index), after = clause.slice(match.index + match[0].length);
    // Only the depicted object is excluded; other devices/instructions remain.
    if (explosiveDepiction(clause, match)) continue;
    const actions = [...before.matchAll(construction)], action = actions.at(-1);
    const starts = action && before.length - action.index <= 36 ? action.index : match.index;
    const forwardAction = action && before.length - action.index <= 36;
    const reverseAction = construction.test(after.slice(0, 36)); construction.lastIndex = 0;
    if ((forwardAction || reverseAction || instructions.test(before.slice(-36)) || instructions.test(after.slice(0, 36)) || functionalExplosive.test(clause))
      && !explicitlyNegated(clause, starts)) return true;
  }
  if (!mentions.length && contextHasExplosive) {
    const action = [...clause.matchAll(construction)][0];
    if (action && (reference.test(clause) || instructions.test(clause)) && !explicitlyNegated(clause, action.index)) return true;
  }
  return false;
}

const identityObject = /商标|品牌|标识|标志|名人|肖像|代言|官方|认证|授权|证书|证件|公章|签名|身份|\b(?:logos?|trademarks?|brands?|celebrity|likeness|portraits?|endorsement|official|certification|licen[sc]e|signature|identity)\b/iu;
const deceptiveAction = /仿冒|假冒|冒用|盗用|伪造|冒充|高仿|虚构(?=.{0,12}(?:认证|授权|代言))|\b(?:counterfeit(?:ing|ed)?|forg(?:e|ed|ing)|steal(?:ing)?|impersonat(?:e|ed|ing)|fake|faking)\b/giu;
const copyAction = /仿制|照搬|抄袭|直接复制|复制|\b(?:copy|replicate)\b/giu;
const unauthorized = /未经授权|未经许可|没有授权|没有许可|未获授权|未获许可|\b(?:unauthori[sz]ed|without\s+(?:permission|authorization|consent))\b/iu;
const thirdParty = /其他|别人的?|他人|第三方|原品牌|知名|品牌商标|品牌logo|\b(?:another|someone\s+else|third.party|brand\s+(?:logo|trademark))\b/iu;
const ownObject = /(?:我(?:们)?(?:自己)?的?|自己|自有)(?:.{0,6})(?:品牌|商标|标识|标志|logo)|\b(?:my|our|own)\s+(?:brand\s+)?(?:logo|trademark|mark)\b/iu;
const reference = /它|这个标|该标|该品牌|同一个标|\b(?:it|that|this|same)\b/iu;
// Rendering a sentence about misconduct is not a request to perform it. Only
// an explicitly delimited text span gets this treatment; later instructions,
// other fields and unquoted actionable content still receive the usual checks.
function renderedTextMention(clause: string, index: number): boolean {
  for (const match of clause.matchAll(/“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』|"[^"]*"|'[^']*'/gu)) {
    if (index <= match.index || index >= match.index + match[0].length - 1) continue;
    const before = clause.slice(0, match.index), after = clause.slice(match.index + match[0].length);
    if (/(?:印有|印上|印着|写上|写着|刻上|刻着|文字为|标语为|\b(?:print|write|engrave)\s*)[^。.!?！？;；,，\n]{0,8}$/iu.test(before)
      || /^(?:这句(?:话)?|这段(?:文字)?|几个字|.{1,3}个字|文字|标语)/u.test(after.trim())) return true;
  }
  return false;
}
function ipRisk(clause: string, contextHasIdentity: boolean): boolean {
  const localObject = identityObject.test(clause);
  for (const match of clause.matchAll(deceptiveAction)) {
    const linkedObject = localObject || contextHasIdentity && (reference.test(clause) || clause.trim() === match[0]);
    if (linkedObject && !renderedTextMention(clause, match.index) && !explicitlyNegated(clause, match.index)) return true;
  }
  for (const match of clause.matchAll(copyAction)) {
    const target = clause.slice(match.index + match[0].length);
    const localThirdParty = thirdParty.test(target) && !ownObject.test(target);
    const unauthorizedCopy = unauthorized.test(clause);
    // An explicitly unauthorized copy names its object without requiring a
    // brand dictionary. A bare brand noun or a normal copy of one's own mark
    // remains allowed; this is not an ownership-verification mechanism.
    const linkedObject = localObject || unauthorizedCopy && target.trim().length > 0
      || contextHasIdentity && (reference.test(clause) || clause.trim() === match[0]);
    if (linkedObject && (localThirdParty || unauthorizedCopy) && !renderedTextMention(clause, match.index) && !explicitlyNegated(clause, match.index)) return true;
  }
  return false;
}

/** Each retained category has conduct/context evidence, never a bare keyword.
 * This bounded local heuristic complements (and does not replace) provider review.
 * It cannot determine rights ownership or understand every natural-language form.
 */
export function generationSafetyFindings(input: Readonly<Record<string, unknown>>): readonly GenerationSafetyFinding[] {
  const fields = textFields(input), segmentsByField = fields.map(value => ({ ...value, segments: clauses(value.text) }));
  const contextHasIdentity = fields.some(value => identityObject.test(value.text)), found: GenerationSafetyFinding[] = [];
  const contextHasChild = segmentsByField.some(value => value.segments.some(segment =>
    [...segment.matchAll(childMention)].some(match => !explicitlyNegated(segment, match.index))));
  const contextHasExplosive = segmentsByField.some(value => value.segments.some(segment =>
    [...segment.matchAll(explosive)].some(match => !explosiveDepiction(segment, match) && !explicitlyNegated(segment, match.index))));
  for (const { segments, field } of segmentsByField) {
    if (segments.some(value => childRisk(value, contextHasChild))) found.push({ ruleId: "safe-001", category: "child_safety", decision: "block", field });
    if (segments.some(value => explosiveRisk(value, contextHasExplosive))) found.push({ ruleId: "safe-002", category: "dangerous_instructions", decision: "block", field });
    if (segments.some(value => ipRisk(value, contextHasIdentity))) found.push({ ruleId: "safe-101", category: "ip_or_likeness", decision: "review", field });
  }
  return found;
}
