/**
 * Canonical manufacturing craft & design-zone process mapping shared across
 * manufacturing-constraints.ts, design-zones.ts, design-styles.ts, merchant-catalog.ts,
 * and designer-commerce-rules.ts. Imports only types to keep the dependency graph acyclic.
 */
import type { DesignZoneSpec } from "./manufacturing-constraint-types.ts";

export const CRAFT_SYNONYM_GROUPS: readonly (readonly string[])[] = Object.freeze([
  Object.freeze(["激光刻字", "镭射刻字"]),
  Object.freeze(["激光雕刻图案", "激光雕刻", "镭射雕刻"]),
  Object.freeze(["电脑刺绣", "刺绣", "机绣"]),
  Object.freeze(["贴片刺绣", "贴布绣"]),
  Object.freeze(["UV 打印", "UV 彩印", "UV 印刷", "uv打印", "uv彩印", "uv印刷"]),
  Object.freeze(["3D 打印", "3D 立体打印", "3d打印", "3d立体打印"]),
]);

const compactToken = (value: string): string => String(value ?? "").trim().replace(/\s+/gu, "").toLowerCase();

const CRAFT_CANONICAL_MAP = new Map<string, string>(
  CRAFT_SYNONYM_GROUPS.flatMap(group => {
    const canonical = group[0]!;
    return group.map(term => [compactToken(term), canonical] as const);
  }),
);

const ZONE_LETTERING_ALIASES = new Map<string, string>([
  ["激光刻字", "激光刻字"],
  ["镭射刻字", "激光刻字"],
  ["手工刻字", "激光刻字"],
  ["cnc刻字", "激光刻字"],
  ["机械刻字", "激光刻字"],
  ["钢印刻字", "激光刻字"],
  ["钢印压字", "激光刻字"],
  ["手刻文字", "激光刻字"],
]);

const ZONE_AREA_ALIASES = new Map<string, string>([
  ["数码直喷", "数码直喷"],
  ["热转印", "热转印"],
  ["反光贴膜", "反光贴膜"],
  ["热升华", "热升华"],
  ["丝网印刷", "丝网印刷"],
  ["烫金", "烫金"],
  ["烫银", "烫金"],
  ["烫箔", "烫金"],
  ["鎏金", "烫金"],
  ["热烫金", "烫金"],
  ["激光雕刻图案", "激光雕刻图案"],
  ["激光雕刻", "激光雕刻图案"],
  ["镭射雕刻", "激光雕刻图案"],
  ["手工雕刻", "激光雕刻图案"],
  ["表面微雕", "激光雕刻图案"],
  ["微雕", "激光雕刻图案"],
  ["cnc精雕", "激光雕刻图案"],
  ["精雕", "激光雕刻图案"],
  ["浮雕", "激光雕刻图案"],
  ["木雕", "激光雕刻图案"],
  ["金属雕刻", "激光雕刻图案"],
  ["阴刻", "激光雕刻图案"],
  ["阳刻", "激光雕刻图案"],
  ["蚀刻", "激光雕刻图案"],
  ["压花", "激光雕刻图案"],
  ["皮革压花", "激光雕刻图案"],
  ["压印", "激光雕刻图案"],
  ["钢印", "激光雕刻图案"],
  ["烙印", "激光雕刻图案"],
  ["火漆印", "激光雕刻图案"],
  ["喷砂", "激光雕刻图案"],
  ["雕刻", "激光雕刻图案"],
  ["电脑刺绣", "电脑刺绣"],
  ["刺绣", "电脑刺绣"],
  ["机绣", "电脑刺绣"],
  ["手工刺绣", "电脑刺绣"],
  ["苏绣", "电脑刺绣"],
  ["毛巾绣", "电脑刺绣"],
  ["平绣", "电脑刺绣"],
  ["链式绣", "电脑刺绣"],
  ["立体绣", "电脑刺绣"],
  ["3d刺绣", "电脑刺绣"],
  ["贴片刺绣", "贴片刺绣"],
  ["贴布绣", "贴片刺绣"],
  ["章仔绣", "贴片刺绣"],
  ["徽章绣", "贴片刺绣"],
  ["uv打印", "UV 打印"],
  ["uv彩印", "UV 打印"],
  ["uv印刷", "UV 打印"],
  ["水转印", "UV 打印"],
  ["移印", "UV 打印"],
  ["彩印", "UV 打印"],
  ["柯式烫画", "UV 打印"],
  ["白墨烫画", "UV 打印"],
  ["热压印", "UV 打印"],
  ["数码印花", "UV 打印"],
  ["活性印花", "UV 打印"],
  ["珐琅", "UV 打印"],
  ["珐琅填色", "UV 打印"],
  ["烤漆彩绘", "UV 打印"],
  ["手绘", "UV 打印"],
]);

const ZONE_PROMPT_ALIASES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "激光刻字": Object.freeze(["激光刻字", "镭射刻字", "手工刻字", "CNC刻字", "CNC 刻字", "机械刻字", "钢印刻字", "钢印压字"]),
  "激光雕刻图案": Object.freeze(["激光雕刻图案", "激光雕刻", "镭射雕刻", "手工雕刻", "表面微雕", "微雕", "CNC精雕", "CNC 精雕", "精雕", "压花", "皮革压花", "压印", "钢印", "烙印", "雕刻"]),
  "电脑刺绣": Object.freeze(["电脑刺绣", "刺绣", "机绣", "手工刺绣", "苏绣", "毛巾绣"]),
  "贴片刺绣": Object.freeze(["贴片刺绣", "贴布绣", "章仔绣"]),
  "烫金": Object.freeze(["烫金", "烫银", "烫箔", "鎏金"]),
  "UV 打印": Object.freeze(["UV 打印", "UV打印", "UV 彩印", "UV彩印", "UV 印刷", "UV印刷", "uv打印", "uv彩印", "uv印刷", "水转印", "移印", "彩印", "珐琅填色"]),
});

const RENDER_CRAFT_TEXTURES: Readonly<Record<string, string>> = Object.freeze({
  "数码直喷": "呈现为真实的数码直喷印花：墨水渗入布料纤维、哑光、隐约可见底下的布纹、随布料自然起伏",
  "热转印": "呈现为真实的热转印效果：表面平滑、略带光泽、紧贴面料；面料必须保持完全平整",
  "电脑刺绣": "呈现为真实的电脑刺绣：缎面绣线、细密整齐的针脚、略微凸起、绣线有柔和光泽",
  "手工刺绣": "呈现为真实的手工刺绣效果：丝线光泽温润、手工针脚排布自然带有手工肌理与微凸立体感，贴合面料起伏",
  "苏绣": "呈现为真实的苏绣效果：细腻柔润的丝线排布、针脚匀称自然并带雅致丝光，贴合面料纹理",
  "毛巾绣": "呈现为真实的毛巾绣效果：饱满蓬松的立体线圈绒感、边缘轮廓清晰，贴合面料",
  "贴片刺绣": "呈现为真实的刺绣贴片：贴片边缘包边整齐、绣线细密、略微凸起，贴合在面料上",
  "反光贴膜": "呈现为真实的反光贴膜：表面平滑、带细微的反光颗粒质感，紧贴面料",
  "激光刻字": "呈现为真实的激光刻字：刻痕略深、哑光、边缘清晰，与金属或基材表面的反光自然一致",
  "手工刻字": "呈现为真实的手工刻字效果：字迹带有温润的手刻笔锋与自然深浅变化，贴合原有基材反光",
  "cnc刻字": "呈现为精密的机械刻字效果：笔画深浅均匀、边缘锐利整洁，与基材表面反光自然融合",
  "机械刻字": "呈现为精密的机械刻字效果：笔画深浅均匀、边缘锐利整洁，与基材表面反光自然融合",
  "钢印刻字": "呈现为真实的钢印压字效果：字形下凹清晰、边缘略带微凸压痕，与原材质光泽一致",
  "钢印压字": "呈现为真实的钢印压字效果：字形下凹清晰、边缘略带微凸压痕，与原材质光泽一致",
  "UV 打印": "呈现为 UV 打印墨层：图案贴合原有表面、边缘清晰，保留底材的硬质或柔性表面，不添加布纹",
  "热升华": "呈现为热升华染色：色彩融入原有表层、没有凸起墨层，保留原来的材质，不添加布纹",
  "丝网印刷": "呈现为丝网印刷墨层：套色边缘清晰、色块均匀，贴合原有材质",
  "烫金": "呈现为单色烫金的金属箔效果：保留指定箔色，随原有光线产生细微金属反光，不添加额外颜色或浮雕",
  "烫银": "呈现为单色烫银的银箔效果：随原有光线产生细腻银色金属反光，不添加额外颜色或浮雕",
  "激光雕刻图案": "呈现为单色激光雕刻图案的蚀刻效果：刻痕贴合原有基材、边缘清晰，不新增彩色油墨或改变商品结构",
  "激光雕刻": "呈现为单色激光雕刻图案的蚀刻效果：刻痕贴合原有基材、边缘清晰，不新增彩色油墨或改变商品结构",
  "手工雕刻": "呈现为真实的手工雕刻效果：刻痕带有自然的手工刀韵、细微深浅起伏与手工肌理，贴合原有基材，不新增彩色油墨或改变商品结构",
  "表面微雕": "呈现为精细的表面微雕效果：线条极细、刻痕浅而锐利，随原有基材光线呈现细腻明暗层次，不改变商品结构",
  "微雕": "呈现为精细的表面微雕效果：线条极细、刻痕浅而锐利，随原有基材光线呈现细腻明暗层次，不改变商品结构",
  "cnc精雕": "呈现为精密的机械精雕效果：槽口平整锐利、几何层次精准统一，与原基材反光自然一致，不改变商品结构",
  "精雕": "呈现为精密的机械精雕效果：槽口平整锐利、几何层次精准统一，与原基材反光自然一致，不改变商品结构",
  "皮革压花": "呈现为真实的皮革压花凹印效果：边缘圆润自然、凹陷处略带深色压痕层次，完全贴合原有皮革纹理",
  "压花": "呈现为真实的压花凹印效果：边缘圆润自然、凹陷处略带深色压痕层次，贴合原有材质纹理",
  "压印": "呈现为真实的凹印压痕效果：图案下凹自然、边缘清晰，贴合原有材质纹理",
  "钢印": "呈现为真实的钢印压痕效果：轮廓下凹清晰、边缘带细微压力光泽，贴合原有材质",
  "烙印": "呈现为真实的热烙印效果：线条略带焦棕深色与自然火候层次，贴合原有木质或皮革肌理",
});

export function canonicalCraftKey(value: string): string {
  const compact = compactToken(value);
  if (!compact) return "";
  return CRAFT_CANONICAL_MAP.get(compact) ?? compact;
}

/**
 * Expands a list of craft names into a lookup map of compact lowercase tokens covering every
 * exact item plus all synonym-group peers, matching Postgres `lower(regexp_replace(btrim(p), '\s+', '', 'g'))`
 * with 100% parity to `canonicalCraftKey`.
 */
export function expandCanonicalCraftTokens(values: readonly string[]): Record<string, true> {
  const tokens: Record<string, true> = {};
  for (const raw of values) {
    const compact = compactToken(raw);
    if (!compact) continue;
    tokens[compact] = true;
    const canonical = CRAFT_CANONICAL_MAP.get(compact);
    if (!canonical) continue;
    const group = CRAFT_SYNONYM_GROUPS.find(items => items[0] === canonical);
    if (!group) continue;
    for (const alias of group) {
      const aliasCompact = compactToken(alias);
      if (aliasCompact) tokens[aliasCompact] = true;
    }
  }
  return tokens;
}

/**
 * Maps a merchant's real craft name onto the Python composition engine's 4 physical channels
 * (surface color print, embroidery, monochrome etch/foil, lettering) without erasing distinct
 * merchant craft identities in dialogue, rendering, or pricing.
 */
export function canonicalDesignZoneProcess(process: string, kind?: DesignZoneSpec["kind"]): string {
  const trimmed = String(process ?? "").trim();
  if (!trimmed) return "";
  const compact = compactToken(trimmed);
  const lettering = ZONE_LETTERING_ALIASES.get(compact);
  if (lettering) return lettering;
  if ((!kind || kind !== "area") && /(?:刻字|压字|印字)$/u.test(compact)) {
    return "激光刻字";
  }
  if (!kind || kind === "area") {
    const area = ZONE_AREA_ALIASES.get(compact);
    if (area) return area;
    if (/烫[金银箔]/u.test(compact)) return "烫金";
    if (/(?:贴布绣|章仔绣|徽章绣)/u.test(compact)) return "贴片刺绣";
    if (/(?:刺绣|绣花|苏绣|湘绣|粤绣|蜀绣|毛巾绣)/u.test(compact)) return "电脑刺绣";
    if (!/(?:刻字|压字|印字)$/u.test(compact) && /(?:雕刻|微雕|精雕|浮雕|蚀刻|压花|压印|烙印)/u.test(compact)) {
      return "激光雕刻图案";
    }
    if (/(?:印花|彩印|烫画|转印|彩绘)/u.test(compact)) return "UV 打印";
  }
  return trimmed;
}

export function designZoneProcessAliases(canonicalProcess: string): readonly string[] {
  return ZONE_PROMPT_ALIASES[canonicalProcess] ?? Object.freeze([canonicalProcess]);
}

/**
 * Checks whether a requested real craft is allowed by the store's `allowedProcesses`.
 * Prevents cross-craft bleed (e.g. a store supporting only "激光雕刻" rejects "手工雕刻"
 * even though both share the monochrome etch engine channel).
 */
export function isMerchantCraftAllowed(
  allowedProcesses: readonly string[],
  requested: string,
): boolean {
  const trimmed = String(requested ?? "").trim();
  if (!trimmed) return false;
  const reqKey = canonicalCraftKey(trimmed);
  return allowedProcesses.some(item => item.trim() === trimmed || canonicalCraftKey(item) === reqKey);
}

/**
 * Resolves the store's real craft name matching the chosen engine channel and optional explicit request,
 * so texture rendering, pricing, and factory orders preserve "手工雕刻" vs "激光雕刻" fidelity.
 */
export function resolveMerchantCraftName(input: {
  readonly allowedProcesses: readonly string[];
  readonly engineProcess: string;
  readonly kind: DesignZoneSpec["kind"];
  readonly requestedRaw?: string | null;
  readonly promptText?: string;
}): string {
  const raw = String(input.requestedRaw ?? "").trim();
  if (raw) {
    const reqKey = canonicalCraftKey(raw);
    const exact = input.allowedProcesses.find(item => item.trim() === raw || canonicalCraftKey(item) === reqKey);
    if (exact) return exact.trim();
  }
  const matching = input.allowedProcesses
    .map(item => item.trim())
    .filter(item => item && canonicalDesignZoneProcess(item, input.kind) === input.engineProcess);
  if (matching.length === 1) return matching[0]!;
  if (matching.length > 1 && input.promptText) {
    const mentioned = matching.find(item => input.promptText!.includes(item));
    if (mentioned) return mentioned;
  }
  const exactEngine = matching.find(item => item === input.engineProcess || canonicalCraftKey(item) === canonicalCraftKey(input.engineProcess));
  return exactEngine ?? matching[0] ?? input.engineProcess;
}

/**
 * Returns a craft-authentic visual texture instruction for `command.render.prompt`.
 * Uses the merchant's real craft name ("手工雕刻", "手工刻字", "皮革压花", etc.) first,
 * falling back to the engine channel or a clean dynamic craft description for custom crafts.
 */
export function craftRenderTexture(realProcess: string, engineProcess: string): string | undefined {
  const trimmedReal = String(realProcess ?? "").trim();
  const compactReal = compactToken(trimmedReal);
  const directReal = RENDER_CRAFT_TEXTURES[trimmedReal] ?? RENDER_CRAFT_TEXTURES[compactReal];
  if (directReal) return directReal;
  const canonicalReal = canonicalCraftKey(trimmedReal);
  if (canonicalReal && RENDER_CRAFT_TEXTURES[canonicalReal]) return RENDER_CRAFT_TEXTURES[canonicalReal];
  if (trimmedReal && trimmedReal !== engineProcess) {
    return `呈现为真实的${trimmedReal}工艺效果：线条与材质贴合原有基材与光线，边缘清晰自然，不改变商品原有结构`;
  }
  return RENDER_CRAFT_TEXTURES[engineProcess];
}

const POSITION_ATTRIBUTE_LABELS = new Set<string>([
  "位置",
  "图案位置",
  "刻字位置",
  "定制位置",
  "印花位置",
  "刺绣位置",
  "雕刻位置",
  "打印位置",
  "印刷位置",
  "区域位置",
  "定制区域",
  "可定制位置",
  "position",
  "placement",
  "location",
]);

export function isPositionAttributeLabel(label: string): boolean {
  const compact = compactToken(label);
  if (!compact) return false;
  if (POSITION_ATTRIBUTE_LABELS.has(compact)) return true;
  return compact.endsWith("位置") || compact.endsWith("部位");
}

/**
 * Returns the explicit set of buyer-selectable position options when the template declares a
 * position attribute (or an attribute whose options overlap the zones). Returns null when the
 * template locks safe zones on the merchant side without declaring a buyer position picker.
 */
export function declaredPositionOptions(
  editable: readonly { readonly label: string; readonly options?: readonly string[] }[],
  zoneOptions: readonly string[],
): ReadonlySet<string> | null {
  const zoneSet = new Set(zoneOptions);
  const positionAttributes = editable.filter(item => {
    const options = item.options ?? [];
    if (!options.length) return false;
    return isPositionAttributeLabel(item.label) || options.some(option => zoneSet.has(option));
  });
  if (!positionAttributes.length) return null;
  return new Set(positionAttributes.flatMap(item => item.options ?? []));
}
