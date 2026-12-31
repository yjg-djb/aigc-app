import type { AgentAppTransport, ConfirmedDesign } from "./agentClient/types.ts";
import { restoreConfirmedDesign } from "./agentClient/commands.ts";
import { array, boolean, choice, hash, integer, invalid, record, text, uuid } from "./agentClient/validation.ts";
import { cachedAgentRead, rememberAgentRead } from "./agentReadCache.ts";

export type PurchaseContext = { designVersionId: string; confirmationId: string; productId: string; storeId: string;
  variants: readonly { id: string; name: string }[]; variantRequired: boolean; selectedVariantId?: string | null;
  unavailableSelectedVariantId?: string | null; unavailableSelectedVariantName?: string | null; validity: "quote_required" };
export type PurchaseSelection = { designVersionId: string; variantId: string | null; quantity: number };
export type PurchaseQuote = PurchaseSelection & { quoteVersion: string; totalMinor: number; unitPriceMinor: number;
  customizationFeeMinor: number; shippingFeeMinor: number; scope: string;
  delivery?: { minimumDays: number | null; maximumDays: number | null; shippingMethod: string } };
export type PurchaseProduct = { context: PurchaseContext; product: { name: string; description: string; storeName: string } };

function decodeContext(value: unknown, confirmed: ConfirmedDesign): PurchaseContext {
  const raw = record(value, ["designVersionId", "confirmationId", "productId", "storeId", "variants", "variantRequired", "selectedVariantId", "unavailableSelectedVariantId", "unavailableSelectedVariantName", "validity"]);
  const variants = array(raw.variants, 10000).map(value => { const row = record(value, ["id", "name"]); return { id: uuid(row.id), name: text(row.name, 500) }; });
  const variantRequired = boolean(raw.variantRequired);
  const selectedVariantId = raw.selectedVariantId === undefined || raw.selectedVariantId === null ? null : uuid(raw.selectedVariantId);
  const unavailableSelectedVariantId = raw.unavailableSelectedVariantId === undefined || raw.unavailableSelectedVariantId === null ? null : uuid(raw.unavailableSelectedVariantId);
  const unavailableSelectedVariantName = raw.unavailableSelectedVariantName === undefined || raw.unavailableSelectedVariantName === null ? null : text(raw.unavailableSelectedVariantName, 500);
  if (uuid(raw.confirmationId) !== confirmed.confirmationId || (variants.length > 0 && !variantRequired) || new Set(variants.map(row => row.id)).size !== variants.length) return invalid();
  return {
    designVersionId: uuid(raw.designVersionId), confirmationId: confirmed.confirmationId,
    productId: uuid(raw.productId), storeId: uuid(raw.storeId), variants, variantRequired,
    ...(selectedVariantId ? { selectedVariantId } : {}),
    ...(unavailableSelectedVariantId ? { unavailableSelectedVariantId } : {}),
    ...(unavailableSelectedVariantName ? { unavailableSelectedVariantName } : {}),
    validity: choice(raw.validity, ["quote_required"]),
  };
}

/** `cacheScope` (the sign-in session): the read-only product and price summary answers are reused for 30 s, so a
 * return to the studio does not re-ask for every saved work (2026-11-09). Quotes are never reused. */
export function createDesignerPurchaseClient(transport: AgentAppTransport, fence: () => void, cacheScope?: string) {
  async function request(path: string, body: unknown) {
    fence();
    const cacheKey = cacheScope && (path === "product" || path === "summary") ? `purchase:${cacheScope}:${path}:${JSON.stringify(body)}` : null;
    const cached = cacheKey ? cachedAgentRead(cacheKey) : null;
    if (cached) return cached.data;
    try {
      const response = await transport.requestWithMetadata<unknown>(`/api/ai/designer/purchase-${path}`, {
        method: "POST", auth: "required", replayPolicy: "never", assertSessionBinding: fence, body });
      fence(); if (response.status !== 200) return invalid();
      if (cacheKey) rememberAgentRead(cacheKey, response.data);
      return response.data;
    } catch (error) { fence(); throw error; }
  }
  return {
    async product(value: ConfirmedDesign): Promise<PurchaseProduct> {
      const confirmed = restoreConfirmedDesign(value);
      const data = record(await request("product", { confirmationId: confirmed.confirmationId, generationId: confirmed.source.id, ...confirmed.design }), ["product"]);
      const raw = record(data.product, ["context", "product"]), product = record(raw.product, ["name", "description", "storeName"]);
      if (typeof product.description !== "string" || product.description.length > 20000) return invalid();
      return { context: decodeContext(raw.context, confirmed), product: { name: text(product.name, 1000), description: product.description, storeName: text(product.storeName, 1000) } };
    },
    async context(value: ConfirmedDesign): Promise<PurchaseContext> {
      const confirmed = restoreConfirmedDesign(value);
      const data = record(await request("context", { confirmationId: confirmed.confirmationId, generationId: confirmed.source.id,
        ...confirmed.design }), ["context"]);
      return decodeContext(data.context, confirmed);
    },
    async summary(designVersionId: string): Promise<{ unitPriceMinor: number; customizationFeeMinor: number; priceKind: "from" | "exact" }> {
      const id = uuid(designVersionId), data = record(await request("summary", { designVersionId: id }), ["summary"]);
      const raw = record(data.summary, ["designVersionId", "currency", "amountUnit", "unitPriceMinor", "customizationFeeMinor", "priceKind", "validity"]);
      if (raw.designVersionId !== id || raw.currency !== "CNY" || raw.amountUnit !== "CNY_fen" || raw.validity !== "quote_required") return invalid();
      const unitPriceMinor = integer(raw.unitPriceMinor, 0, 999_999_999_999);
      return { unitPriceMinor, customizationFeeMinor: integer(raw.customizationFeeMinor, 0, Math.min(unitPriceMinor, 100_000_000)), priceKind: choice(raw.priceKind, ["from", "exact"]) };
    },
    async quote(input: PurchaseSelection): Promise<PurchaseQuote> {
      const selection = { designVersionId: uuid(input.designVersionId), variantId: input.variantId === null ? null : uuid(input.variantId), quantity: integer(input.quantity, 1, 99) };
      const data = record(await request("quote", selection), ["quote"]);
      const raw = record(data.quote, ["designVersionId", "variantId", "quantity", "quoteVersion", "currency", "amountUnit", "rules", "basePriceMinor",
        "customizationFeeMinor", "unitPriceMinor", "subtotalMinor", "shippingFeeMinor", "totalMinor", "delivery", "validity"]);
      if (raw.designVersionId !== selection.designVersionId || raw.variantId !== selection.variantId || raw.quantity !== selection.quantity ||
        raw.currency !== "CNY" || raw.amountUnit !== "CNY_fen" || raw.validity !== "revalidate_on_submission") return invalid();
      const money = (value: unknown) => integer(value, 0, 999_999_999_999);
      const base = money(raw.basePriceMinor), fee = money(raw.customizationFeeMinor), unit = money(raw.unitPriceMinor), subtotal = money(raw.subtotalMinor), shipping = money(raw.shippingFeeMinor), total = money(raw.totalMinor);
      const rules = record(raw.rules, ["version", "mode", "fee_minor", "scope"]);
      const ruleMode = String(rules.mode);
      const ruleFeeMinor = integer(rules.fee_minor, 0, 100_000_000);
      if (rules.version !== 1 || !["included", "fixed", "realtime"].includes(ruleMode) || (ruleMode !== "realtime" && ruleFeeMinor !== fee) || (ruleMode === "included" && fee !== 0) || unit !== base + fee || subtotal !== unit * selection.quantity || total !== subtotal + shipping) return invalid();
      const delivery = record(raw.delivery, ["minimumDays", "maximumDays", "shippingMethod"]);
      if (delivery.minimumDays === null) { if (delivery.maximumDays !== null) return invalid(); }
      else integer(delivery.maximumDays, integer(delivery.minimumDays, 0, 365), 365);
      text(delivery.shippingMethod, 500);
      return { ...selection, quoteVersion: hash(raw.quoteVersion), totalMinor: total, unitPriceMinor: unit, customizationFeeMinor: fee, shippingFeeMinor: shipping, scope: text(rules.scope, 500),
        delivery: { minimumDays: delivery.minimumDays as number | null, maximumDays: delivery.maximumDays as number | null, shippingMethod: text(delivery.shippingMethod, 500) } };
    },
  };
}
