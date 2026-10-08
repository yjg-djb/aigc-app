import { studioProductCopy as copy } from "../../shared/messages/studioProducts";
export function studioPriceIssue(error: unknown): string {
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  if (code === "AI_DESIGNER_PURCHASE_RULES_REQUIRED" || code === "AI_DESIGNER_PURCHASE_RULES_INVALID") return copy.rulesPending;
  if (code === "AI_DESIGNER_PURCHASE_STOCK_SHORTAGE") return copy.soldOut;
  if (["AI_DESIGNER_PURCHASE_PRODUCT_UNAVAILABLE", "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE", "AI_DESIGNER_PURCHASE_VERSION_UNAVAILABLE"].includes(String(code))) return copy.unavailable;
  return copy.priceFailed;
}
