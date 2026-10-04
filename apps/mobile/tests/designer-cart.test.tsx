import { expect, it, vi } from "vitest";
import { createDesignerCartClient } from "../src/shared/commerce/designerCartClient.ts";
import { designerUuid as id } from "./designer-fixtures.ts";
const item = { id: id(1), revision: id(2), designVersionId: id(3), generationId: id(4), variantId: id(5), quantity: 2, productName: "夹克", variantName: "M" };
const quote = { designVersionId: id(3), variantId: id(5), quantity: 2, quoteVersion: "a".repeat(64), totalMinor: 2000, unitPriceMinor: 1000, customizationFeeMinor: 0, shippingFeeMinor: 0, scope: "已含" };
it("only acknowledges add after reading back the same design version, selection and revision", async () => {
  const requestWithMetadata = vi.fn().mockResolvedValueOnce({ status: 200, data: { cart: { id: item.id, revision: item.revision } } })
    .mockResolvedValueOnce({ status: 200, data: { cart: { items: [item] } } });
  const fence = vi.fn(), client = createDesignerCartClient({ requestWithMetadata }, fence);
  expect(await client.add(quote, id(9))).toEqual(item);
  expect(requestWithMetadata.mock.calls[0]![1]).toMatchObject({ auth: "required", replayPolicy: "never", assertSessionBinding: fence, body: { operation: "add", designVersionId: id(3), expectedQuoteVersion: quote.quoteVersion, idempotencyKey: id(9) } });
});
it.each([{ designVersionId: id(10) }, { revision: id(11) }, { quantity: 3 }])("rejects crossed cart readback %j", async patch => {
  const requestWithMetadata = vi.fn().mockResolvedValueOnce({ status: 200, data: { cart: { id: item.id, revision: item.revision } } })
    .mockResolvedValueOnce({ status: 200, data: { cart: { items: [{ ...item, ...patch }] } } });
  await expect(createDesignerCartClient({ requestWithMetadata }, vi.fn()).add(quote, id(9))).rejects.toThrow();
});
it("does not acknowledge removal while its exact item is still present", async () => {
  const requestWithMetadata = vi.fn().mockResolvedValueOnce({ status: 200, data: { cart: { removed: true } } })
    .mockResolvedValueOnce({ status: 200, data: { cart: { items: [item] } } });
  await expect(createDesignerCartClient({ requestWithMetadata }, vi.fn()).remove(item, id(9))).rejects.toThrow();
});
