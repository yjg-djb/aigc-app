/**
 * Matches user-selected physical attributes from the APP Create screen against real
 * merchant-published `product_variants` rows and compiles hard generation constraints
 * so AI designers never override merchant-locked colors, materials, or physical specs.
 */

export interface ProductVariantSpecRow {
  readonly id: string;
  readonly name: string;
  readonly image_url: string | null;
  readonly attributes: Readonly<Record<string, string>>;
  readonly stock: number;
}

const CUSTOM_ATTRIBUTE_PREFIX = "定制·";
const PHYSICAL_FIELDS = [
  ["material", "材质", ["material", "材质", "面料", "材质成分"]],
  ["tone", "颜色", ["color", "colour", "tone", "颜色", "主色", "色系"]],
  ["size", "尺寸", ["size", "尺寸", "尺码", "规格", "戒围", "圈号"]],
  ["length", "长度", ["length", "长度", "链长"]],
  ["width", "宽度", ["width", "宽度"]],
  ["diameter", "直径", ["diameter", "直径"]],
  ["thickness", "厚度", ["thickness", "厚度"]],
  ["weight", "重量", ["weight", "重量", "克重"]],
  ["capacity", "容量", ["capacity", "volume", "容量"]],
  ["purity", "成色", ["purity", "成色", "纯度"]],
  ["finish", "表面工艺", ["finish", "表面工艺", "表面处理"]],
] as const;

const ALIAS_TO_CANONICAL = new Map<string, string>(
  PHYSICAL_FIELDS.flatMap(([key, , aliases]) => aliases.map(alias => [alias, key] as const)),
);
const CANONICAL_LABELS = new Map<string, string>(
  PHYSICAL_FIELDS.map(([key, label]) => [key, label] as const),
);
const EXCLUDED_ARTWORK_KEYS = new Set<string>([
  "刻字", "刻字内容", "图案位置", "文案", "刻字位置", "印花位置", "刺绣位置", "定制内容", "图案",
  "engraving", "position", "lettering", "text", "artwork", "pattern_position", "print_position", "design", "logo_position",
]);

function normalizePhysicalMap(raw: Readonly<Record<string, string>> | null | undefined): Record<string, string> {
  if (!raw || typeof raw !== "object") return {};
  const result: Record<string, string> = {};
  for (const [rawKey, rawValue] of Object.entries(raw)) {
    const key = String(rawKey ?? "").trim();
    const value = String(rawValue ?? "").trim();
    if (!key || !value || key.startsWith(CUSTOM_ATTRIBUTE_PREFIX)) continue;
    const lower = key.toLowerCase();
    if (EXCLUDED_ARTWORK_KEYS.has(lower)) continue;
    const canonical = ALIAS_TO_CANONICAL.get(lower) ?? key;
    if (!(canonical in result)) result[canonical] = value;
  }
  return result;
}

export function matchProductVariantByAttributes(
  variants: readonly ProductVariantSpecRow[] | null | undefined,
  attributes: Readonly<Record<string, string>> | null | undefined,
): ProductVariantSpecRow | null {
  if (!variants?.length) return null;
  const selected = normalizePhysicalMap(attributes);
  const selectedEntries = Object.entries(selected);
  if (!selectedEntries.length) return null;

  let best: { variant: ProductVariantSpecRow; matched: number; exact: boolean } | null = null;
  for (const variant of variants) {
    const normalized = normalizePhysicalMap(variant.attributes);
    if (!Object.keys(normalized).length) continue;
    let matched = 0;
    let conflict = false;
    for (const [key, expected] of selectedEntries) {
      if (!(key in normalized)) continue;
      if (normalized[key] !== expected) {
        conflict = true;
        break;
      }
      matched += 1;
    }
    if (conflict || matched === 0) continue;
    const exact = matched === selectedEntries.length && matched === Object.keys(normalized).length;
    if (
      !best
      || (exact && !best.exact)
      || (exact === best.exact && matched > best.matched)
      || (exact === best.exact && matched === best.matched && variant.stock > 0 && best.variant.stock <= 0)
    ) {
      best = { variant, matched, exact };
    }
  }
  return best?.variant ?? null;
}

/**
 * Hard constraint line compiled into the AI image command when a user locks a real
 * store SKU inside the Create attribute sheet.
 */
export function physicalVariantConstraintLines(
  variant: Pick<ProductVariantSpecRow, "name" | "attributes"> | null | undefined,
): string[] {
  if (!variant) return [];
  const normalized = normalizePhysicalMap(variant.attributes);
  const specParts = Object.entries(normalized).map(([key, value]) => `${CANONICAL_LABELS.get(key) ?? key}=${value}`);
  const summary = specParts.length ? `${variant.name}（${specParts.join("、")}）` : variant.name;
  const line = `已锁定店铺在售商品规格「${summary}」：必须保持该规格原有的本体颜色、材质与物理结构，不得擅自更改颜色或面料，仅在允许区域执行图案与创意设计`;
  return [line.length > 1000 ? line.slice(0, 1000) : line];
}
