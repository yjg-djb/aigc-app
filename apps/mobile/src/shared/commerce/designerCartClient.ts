import type { AgentAppTransport } from "../ai/agentClient/types.ts";
import { array, hash, integer, invalid, record, text, uuid } from "../ai/agentClient/validation.ts";
import type { PurchaseQuote } from "../ai/designerPurchaseClient.ts";

export type DesignerCartItem = { id: string; revision: string; designVersionId: string; generationId: string; variantId: string | null; quantity: number; productName: string; variantName: string | null };
export type DesignerCartAddReceipt = Readonly<{ id: string; revision: string }>;
/** Original request identity, captured only after the server confirms removed:true. */
export type DesignerCartRemoveReceipt = Readonly<{ id: string; revision: string; key: string }>;
export function createDesignerCartClient(transport: AgentAppTransport, fence: () => void) {
  async function request(body: unknown) {
    fence();
    try {
      const response = await transport.requestWithMetadata<unknown>("/api/ai/designer/purchase-cart", { method: "POST", auth: "required", replayPolicy: "never", assertSessionBinding: fence, body });
      fence(); if (response.status !== 200) return invalid();
      return record(response.data, ["cart"]).cart;
    } catch (error) { fence(); throw error; }
  }
  async function list(): Promise<readonly DesignerCartItem[]> {
    const raw = record(await request({ operation: "list" }), ["items"]);
    const items = array(raw.items, 50).map(value => {
      const row = record(value, ["id", "revision", "designVersionId", "generationId", "variantId", "quantity", "productName", "variantName"]);
      return { id: uuid(row.id), revision: uuid(row.revision), designVersionId: uuid(row.designVersionId), generationId: uuid(row.generationId), variantId: row.variantId === null ? null : uuid(row.variantId), quantity: integer(row.quantity, 1, 99), productName: text(row.productName, 1000), variantName: row.variantName === null ? null : text(row.variantName, 1000) };
    });
    if (new Set(items.map(item => item.id)).size !== items.length) return invalid();
    return items;
  }
  async function addReceipt(quote: PurchaseQuote, key: string): Promise<DesignerCartAddReceipt> {
    const input = { operation: "add", designVersionId: uuid(quote.designVersionId), variantId: quote.variantId === null ? null : uuid(quote.variantId), quantity: integer(quote.quantity, 1, 99), expectedQuoteVersion: hash(quote.quoteVersion), idempotencyKey: uuid(key) };
    const receipt = record(await request(input), ["id", "revision"]);
    return Object.freeze({ id: uuid(receipt.id), revision: uuid(receipt.revision) });
  }
  async function confirmAdd(quote: PurchaseQuote, receipt: DesignerCartAddReceipt): Promise<DesignerCartItem> {
    const expected = { id: uuid(receipt.id), revision: uuid(receipt.revision), designVersionId: uuid(quote.designVersionId),
      variantId: quote.variantId === null ? null : uuid(quote.variantId), quantity: integer(quote.quantity, 1, 99) };
    const item = (await list()).find(row => row.id === expected.id);
    if (!item || item.revision !== expected.revision || item.designVersionId !== expected.designVersionId || item.variantId !== expected.variantId || item.quantity !== expected.quantity) return invalid("DESIGNER_CART_READBACK_MISMATCH");
    return item;
  }
  async function removeReceipt(item: Pick<DesignerCartItem, "id" | "revision">, key: string): Promise<DesignerCartRemoveReceipt> {
    const original = { id: uuid(item.id), revision: uuid(item.revision), key: uuid(key) };
    const result = record(await request({ operation: "remove", id: original.id, revision: original.revision, idempotencyKey: original.key }), ["removed"]);
    if (result.removed !== true) return invalid("DESIGNER_CART_READBACK_MISMATCH");
    return Object.freeze(original);
  }
  async function confirmRemove(item: Pick<DesignerCartItem, "id" | "revision">, key: string, receipt: DesignerCartRemoveReceipt): Promise<readonly DesignerCartItem[]> {
    const original = { id: uuid(item.id), revision: uuid(item.revision), key: uuid(key) };
    if (uuid(receipt.id) !== original.id || uuid(receipt.revision) !== original.revision || uuid(receipt.key) !== original.key) return invalid("DESIGNER_CART_READBACK_MISMATCH");
    const items = await list();
    if (items.some(row => row.id === original.id)) return invalid("DESIGNER_CART_READBACK_MISMATCH");
    return items;
  }
  return { list, addReceipt, confirmAdd, removeReceipt, confirmRemove,
    async add(quote: PurchaseQuote, key: string) { return confirmAdd(quote, await addReceipt(quote, key)); },
    async remove(item: Pick<DesignerCartItem, "id" | "revision">, key: string) {
      await confirmRemove(item, key, await removeReceipt(item, key));
    },
  };
}
