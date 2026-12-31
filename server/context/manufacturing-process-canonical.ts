/**
 * Canonical manufacturing craft & design-zone process mapping shared across
 * manufacturing-constraints.ts, design-zones.ts, design-styles.ts, merchant-catalog.ts,
 * and designer-commerce-rules.ts. Imports only types to keep the dependency graph acyclic.
 */
import type { DesignZoneSpec } from "./manufacturing-constraint-types.ts";

export const CRAFT_SYNONYM_GROUPS: readonly (readonly string[])[] = Object.freeze([
  Object.freeze(["激光刻字", "镭射刻字"]),
  Object.freeze(["激光雕刻图案", "激光雕刻", "镭射雕刻", "雕刻"]),
  Object.freeze(["电脑刺绣", "刺绣", "机绣"]),
  Object.freeze(["贴片刺绣", "贴布绣"]),
  Object.freeze(["UV 打印", "UV 彩印", "UV 印刷", "uv打印", "uv彩印", "uv印刷"]),
  Object.freeze(["3d打印", "3d立体打印"]),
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
]);

const ZONE_AREA_ALIASES = new Map<string, string>([
  ["激光雕刻图案", "激光雕刻图案"],
  ["激光雕刻", "激光雕刻图案"],
  ["镭射雕刻", "激光雕刻图案"],
  ["雕刻", "激光雕刻图案"],
  ["电脑刺绣", "电脑刺绣"],
  ["刺绣", "电脑刺绣"],
  ["机绣", "电脑刺绣"],
  ["贴片刺绣", "贴片刺绣"],
  ["贴布绣", "贴片刺绣"],
  ["uv打印", "UV 打印"],
  ["uv彩印", "UV 打印"],
  ["uv印刷", "UV 打印"],
]);

const ZONE_PROMPT_ALIASES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "激光刻字": Object.freeze(["激光刻字", "镭射刻字"]),
  "激光雕刻图案": Object.freeze(["激光雕刻图案", "激光雕刻", "镭射雕刻", "雕刻"]),
  "电脑刺绣": Object.freeze(["电脑刺绣", "刺绣", "机绣"]),
  "贴片刺绣": Object.freeze(["贴片刺绣", "贴布绣"]),
  "UV 打印": Object.freeze(["UV 打印", "UV打印", "UV 彩印", "UV彩印", "UV 印刷", "UV印刷", "uv打印", "uv彩印", "uv印刷"]),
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
 * Canonical engine process name for a store design zone (and its template/brief/attribute aliases).
 * Keeps lettering ("激光刻字" / "镭射刻字") separate from surface pattern engraving
 * ("激光雕刻图案" / "激光雕刻" / "镭射雕刻" / "雕刻").
 */
export function canonicalDesignZoneProcess(process: string, kind?: DesignZoneSpec["kind"]): string {
  const trimmed = String(process ?? "").trim();
  if (!trimmed) return "";
  const compact = compactToken(trimmed);
  const lettering = ZONE_LETTERING_ALIASES.get(compact);
  if (lettering) return lettering;
  if (!kind || kind === "area") {
    const area = ZONE_AREA_ALIASES.get(compact);
    if (area) return area;
  }
  return trimmed;
}

export function designZoneProcessAliases(canonicalProcess: string): readonly string[] {
  return ZONE_PROMPT_ALIASES[canonicalProcess] ?? Object.freeze([canonicalProcess]);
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
