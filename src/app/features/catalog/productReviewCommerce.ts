export type ProductReviewCommerce = {
  review_version_id: string | null; status: "configured" | "unconfigured" | "invalid" | "unavailable";
  mode: "included" | "fixed" | "disabled" | null; fee_minor: number | null; scope: string | null;
};

/** Treat older servers and mismatched/malformed evidence as unavailable, never as zero fee. */
export function readProductReviewCommerce(value: unknown, versionId: string | null): ProductReviewCommerce | null {
  if (!versionId || !value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (row.review_version_id !== versionId) return null;
  if (["unconfigured", "invalid", "unavailable"].includes(String(row.status)) && typeof row.status === "string" &&
    row.mode === null && row.fee_minor === null && row.scope === null) return row as ProductReviewCommerce;
  if (row.status !== "configured" || typeof row.mode !== "string" || !["included", "fixed", "disabled"].includes(row.mode) ||
    !Number.isSafeInteger(row.fee_minor) || Number(row.fee_minor) < 0 || Number(row.fee_minor) > 100_000_000 ||
    (row.mode !== "fixed" && row.fee_minor !== 0) || typeof row.scope !== "string" || row.scope.length > 500 ||
    (row.mode !== "disabled" && !row.scope.trim())) return null;
  return row as ProductReviewCommerce;
}
