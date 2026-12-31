import { parseDesignerCommerceRules } from "./designer-commerce-rules.ts";

export type ProductReviewRealtimePricingSummary = {
  enabled: true;
  customer_visible: boolean;
  fallback_mode: "included" | "fixed";
  fallback_fee_minor: number;
  craft_fees_minor: Readonly<Record<string, number>>;
  area_tiers_minor?: { readonly small: number; readonly medium: number; readonly large: number };
  lettering?: { readonly included_chars: number; readonly extra_char_minor: number };
};

export type ProductReviewCommerce = {
  review_version_id: string | null;
  status: "configured" | "unconfigured" | "invalid" | "unavailable";
  mode: "included" | "fixed" | "realtime" | "disabled" | null;
  fee_minor: number | null;
  scope: string | null;
  realtime_pricing?: ProductReviewRealtimePricingSummary;
};
type Product = { id: string; store_id: string; status: string; current_review_version_id: string | null };
export type ReviewCommerceSource = { id: unknown; product_id: unknown; store_id: unknown; status: unknown;
  snapshot_product_id: unknown; snapshot_store_id: unknown; schema_type: unknown; rules_present: unknown; rules: unknown };

export function buildProductReviewCommerce(product: Product, source: ReviewCommerceSource): ProductReviewCommerce {
  const empty: ProductReviewCommerce = { review_version_id: product.current_review_version_id, status: "unavailable", mode: null, fee_minor: null, scope: null };
  const expectedStatus = product.status === "pending_review" ? "pending" : product.status === "rejected" ? "rejected" : "approved";
  if (!product.current_review_version_id || source.id !== product.current_review_version_id || source.product_id !== product.id ||
    source.store_id !== product.store_id || source.status !== expectedStatus || source.snapshot_product_id !== product.id || source.snapshot_store_id !== product.store_id) return empty;
  if (source.schema_type == null || (source.schema_type === "object" && source.rules_present === false)) return { ...empty, status: "unconfigured" };
  if (source.schema_type !== "object" || source.rules_present !== true) return { ...empty, status: "invalid" };
  try {
    const rules = parseDesignerCommerceRules(source.rules);
    const realtimeSummary: ProductReviewRealtimePricingSummary | undefined = rules.realtime_pricing
      ? {
          enabled: true,
          customer_visible: rules.realtime_pricing.customer_visible,
          fallback_mode: rules.realtime_pricing.fallback_mode,
          fallback_fee_minor: rules.realtime_pricing.fallback_fee_minor,
          craft_fees_minor: { ...rules.realtime_pricing.craft_fees_minor },
          ...(rules.realtime_pricing.area_tiers_minor
            ? {
                area_tiers_minor: {
                  small: rules.realtime_pricing.area_tiers_minor.small,
                  medium: rules.realtime_pricing.area_tiers_minor.medium,
                  large: rules.realtime_pricing.area_tiers_minor.large,
                },
              }
            : {}),
          ...(rules.realtime_pricing.lettering
            ? {
                lettering: {
                  included_chars: rules.realtime_pricing.lettering.included_chars,
                  extra_char_minor: rules.realtime_pricing.lettering.extra_char_minor,
                },
              }
            : {}),
        }
      : undefined;
    return {
      review_version_id: product.current_review_version_id,
      status: "configured",
      mode: rules.mode,
      fee_minor: rules.fee_minor,
      scope: rules.scope,
      ...(realtimeSummary ? { realtime_pricing: realtimeSummary } : {}),
    };
  } catch (error) {
    if (!(error instanceof Error) || !["AI_DESIGNER_PURCHASE_RULES_INVALID", "AI_DESIGNER_PURCHASE_RULES_REQUIRED"].includes(String((error as Error & { code?: string }).code))) throw error;
    return { ...empty, status: "invalid" };
  }
}

function record(value: unknown): Record<string, unknown> { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
export function reviewCommerceSnapshotSource(version: unknown): ReviewCommerceSource {
  const row = record(version), product = record(record(row.snapshot).product), schema = product.customization_schema;
  return { id: row.id, product_id: row.product_id, store_id: row.store_id, status: row.status,
    snapshot_product_id: product.id, snapshot_store_id: product.store_id,
    schema_type: schema === undefined ? null : schema === null ? "null" : Array.isArray(schema) ? "array" : typeof schema,
    rules_present: Object.hasOwn(record(schema), "commerce_rules"), rules: record(schema).commerce_rules };
}
