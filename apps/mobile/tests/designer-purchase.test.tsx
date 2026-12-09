import { productUiFixture } from "./designer-product-ui-boundary.tsx";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createDesignerPurchaseClient } from "../src/shared/ai/designerPurchaseClient.ts";
import { DesignerPurchaseScreen } from "../src/features/commerce/DesignerPurchaseScreen.tsx";
import { confirmedProductCopy as copy } from "../src/shared/messages/confirmedProduct.ts";
import { MobileApiError } from "../src/platform/network/apiError.ts";
import { designerUuid as id } from "./designer-fixtures.ts";

const productUi = productUiFixture();
const gate = vi.hoisted(() => ({ active: true, revision: 0, requestWithMetadata: vi.fn() }));
const client = vi.hoisted(() => ({ requestWithMetadata: gate.requestWithMetadata }));
const isActive = vi.hoisted(() => () => gate.active);
vi.mock("../src/platform/navigation/ScreenFocus.tsx", () => ({ useScreenRequestGate: () => ({ active: gate.active, revision: gate.revision,
  isActive, client }) }));
const confirmed = { source: { version: 1 as const, accountId: id(1), projectId: id(2), agent: "creative" as const, id: id(3) },
  design: { taskId: id(4), taskVersion: 1, identitySha256: "a".repeat(64) }, confirmationId: id(5), replayed: false };
const context = { designVersionId: id(6), confirmationId: id(5), productId: id(7), storeId: id(8), variants: [{ id: id(9), name: "M 蓝色" }], variantRequired: true, validity: "quote_required" };
const selection = { designVersionId: id(6), variantId: id(9), quantity: 1 };
const quote = { ...selection, quoteVersion: "b".repeat(64), currency: "CNY", amountUnit: "CNY_fen", rules: { version: 1, mode: "fixed", fee_minor: 125, scope: "商家定制范围" },
  basePriceMinor: 1200, customizationFeeMinor: 125, unitPriceMinor: 1325, subtotalMinor: 1325, shippingFeeMinor: 250, totalMinor: 1575,
  delivery: { minimumDays: null, maximumDays: null, shippingMethod: "快递" }, validity: "revalidate_on_submission" };
beforeEach(() => { productUi.original = undefined; gate.active = true; gate.revision = 0; gate.requestWithMetadata.mockReset(); });
afterEach(cleanup);

it("binds requests to the confirmed source and rejects crossed or malformed prices", async () => {
  const requestWithMetadata = vi.fn().mockResolvedValue({ status: 200, data: { context } });
  const fence = vi.fn(), client = createDesignerPurchaseClient({ requestWithMetadata }, fence);
  expect(await client.context(confirmed)).toEqual(context);
  expect(requestWithMetadata).toHaveBeenCalledWith("/api/ai/designer/purchase-context", expect.objectContaining({ auth: "required", replayPolicy: "never", assertSessionBinding: fence,
    body: { confirmationId: id(5), generationId: id(3), ...confirmed.design } }));
  for (const patch of [{ quantity: 2 }, { variantId: id(10) }, { totalMinor: 1 }, { amountUnit: "yuan" }, { source: "private" }]) {
    requestWithMetadata.mockResolvedValue({ status: 200, data: { quote: { ...quote, ...patch } } });
    await expect(client.quote(selection)).rejects.toThrow();
  }
  requestWithMetadata.mockResolvedValue({ status: 200, data: { quote } });
  expect((await client.quote(selection)).totalMinor).toBe(1575);
});

const product = { context, product: { name: "我的蓝色夹克", description: "定制面料", storeName: "原店铺" } };
function respond() {
  gate.requestWithMetadata.mockImplementation(async (path, options) => {
    if (path.endsWith("purchase-product")) return { status: 200, data: { product } };
    if (path.endsWith("purchase-quote")) {
      const quantity = options.body.quantity;
      return { status: 200, data: { quote: { ...quote, quantity, subtotalMinor: 1325 * quantity, totalMinor: 1325 * quantity + 250 } } };
    }
    throw Error("Unexpected mutation or request");
  });
}

it("automatically obtains a server price and requotes immediately on quantity changes without ordering", async () => {
  respond();
  const view = render(<DesignerPurchaseScreen binding="synthetic-account-binding" confirmed={confirmed} onBack={() => {}} />);
  await waitFor(() => expect(view.getByText("¥13.25")).toBeTruthy());
  fireEvent.click(view.getByRole("button", { name: copy.chooseVariant }));
  expect(view.getAllByText("我的蓝色夹克").length).toBeTruthy();
  expect(gate.requestWithMetadata.mock.calls[1]![1]).toMatchObject({ expectedSessionBinding: "synthetic-account-binding", body: selection });
  fireEvent.click(view.getByRole("button", { name: copy.more })); expect(view.queryByText("¥15.75")).toBeNull();
  await waitFor(() => expect(view.getByText("¥29")).toBeTruthy());
  expect(view.getByRole("button", { name: copy.buy }).hasAttribute("disabled")).toBe(false);
  expect(gate.requestWithMetadata.mock.calls.every(([path]) => /purchase-(product|quote)$/.test(path))).toBe(true);
});

it("does not silently quote another SKU on cold start when the confirmed locked SKU is paused", async () => {
  const pausedProduct = {
    context: {
      ...context,
      unavailableSelectedVariantId: id(11),
      unavailableSelectedVariantName: "极夜黑 / M",
    },
    product: product.product,
  };
  gate.requestWithMetadata.mockImplementation(async (path, options) => {
    if (path.endsWith("purchase-product")) return { status: 200, data: { product: pausedProduct } };
    if (path.endsWith("purchase-quote")) {
      return { status: 200, data: { quote: { ...quote, variantId: options.body.variantId } } };
    }
    throw Error("Unexpected mutation or request");
  });
  const view = render(<DesignerPurchaseScreen binding="cold-start-binding" confirmed={confirmed} onBack={() => {}} />);
  await waitFor(() => expect(view.getByText(/原确认规格（极夜黑 \/ M）已停售或无货/)).toBeTruthy());
  expect(view.getByText("请选择可用规格")).toBeTruthy();
  // Must NOT have auto-requested a quote for the fallback variant id(9)!
  expect(gate.requestWithMetadata.mock.calls.filter(([path]) => path.endsWith("purchase-quote"))).toHaveLength(0);
  // Only after the buyer explicitly chooses another available SKU should a quote run
  fireEvent.click(view.getByRole("button", { name: "M 蓝色" }));
  await waitFor(() => expect(view.getByText("¥13.25")).toBeTruthy());
  expect(gate.requestWithMetadata.mock.calls.filter(([path]) => path.endsWith("purchase-quote"))).toHaveLength(1);
});

it("decodes real server all-paused response (variants:[], variantRequired:true) with zero quotes and clear paused notice", async () => {
  const allPausedProduct = {
    context: {
      ...context,
      variants: [],
      variantRequired: true,
      unavailableSelectedVariantId: id(12),
      unavailableSelectedVariantName: "极夜黑 / L",
    },
    product: product.product,
  };
  gate.requestWithMetadata.mockImplementation(async path => {
    if (path.endsWith("purchase-product")) return { status: 200, data: { product: allPausedProduct } };
    throw Error("Must not request purchase-quote when all SKUs are unavailable");
  });
  const view = render(<DesignerPurchaseScreen binding="all-paused-binding" confirmed={confirmed} onBack={() => {}} />);
  await waitFor(() => expect(view.getByText(/原确认规格（极夜黑 \/ L）已停售或无货，且当前暂无其他可用规格/)).toBeTruthy());
  expect(view.getByText("当前规格已停售")).toBeTruthy();
  expect(view.queryByText(copy.failure)).toBeNull();
  expect(gate.requestWithMetadata.mock.calls.filter(([path]) => path.endsWith("purchase-quote"))).toHaveLength(0);
  expect(view.getByRole("button", { name: copy.buy }).hasAttribute("disabled")).toBe(true);
});

it("discards a late quote after focus loss and requotes on return", async () => {
  let release!: (value: unknown) => void;
  gate.requestWithMetadata.mockResolvedValueOnce({ status: 200, data: { product } }).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const props = { binding: "synthetic-account-binding", confirmed, onBack: () => {} };
  const view = render(<DesignerPurchaseScreen {...props} />);
  await waitFor(() => expect(release).toBeTypeOf("function"));
  gate.active = false; gate.revision++; view.rerender(<DesignerPurchaseScreen {...props} />);
  await act(async () => { release({ status: 200, data: { quote } }); });
  expect(view.queryByText("¥15.75")).toBeNull();
  respond();
  gate.active = true; gate.revision++; view.rerender(<DesignerPurchaseScreen {...props} />);
  await waitFor(() => expect(view.getByText("¥13.25")).toBeTruthy());
  fireEvent.click(view.getByRole("button", { name: copy.chooseVariant }));
});

it("never substitutes another SKU for an unavailable saved cart selection", async () => {
  respond();
  const item = { id: id(20), revision: id(21), designVersionId: id(6), generationId: id(3), variantId: id(99), quantity: 2, productName: "夹克", variantName: "已失效规格" };
  const view = render(<DesignerPurchaseScreen binding="synthetic-account-binding" confirmed={confirmed} cartItem={item} onBack={() => {}} />);
  await waitFor(() => expect(view.getByText(copy.failure)).toBeTruthy());
  expect(gate.requestWithMetadata.mock.calls.some(([path]) => path.endsWith("purchase-quote"))).toBe(false);
  expect(view.getByRole("button", { name: copy.buy }).hasAttribute("disabled")).toBe(true);
});

it("unlocks price refresh after a definitive price rejection but preserves the key for an uncertain add", async () => {
  respond();
  const view = render(<DesignerPurchaseScreen binding="synthetic-account-binding" confirmed={confirmed} onBack={() => {}} />);
  await waitFor(() => expect(view.getByText("¥13.25")).toBeTruthy());
  fireEvent.click(view.getByRole("button", { name: copy.chooseVariant }));
  gate.requestWithMetadata.mockRejectedValueOnce(new MobileApiError({ kind: "server", code: "AI_DESIGNER_CART_QUOTE_CHANGED", status: 409, message: "Changed" }));
  fireEvent.click(view.getByText(copy.add)); await waitFor(() => expect(view.getByText(copy.cartRejected)).toBeTruthy());
  expect(view.queryByText("¥15.75")).toBeNull();
  fireEvent.click(view.getAllByText(copy.refresh).at(-1)!); await waitFor(() => expect(view.getByText("¥15.75")).toBeTruthy());
  gate.requestWithMetadata.mockRejectedValueOnce(Error("lost receipt"));
  fireEvent.click(view.getByText(copy.add)); await waitFor(() => expect(view.getByText(copy.addFailed)).toBeTruthy());
  const pendingKey = gate.requestWithMetadata.mock.calls.at(-1)![1].body.idempotencyKey;
  gate.requestWithMetadata.mockRejectedValueOnce(Error("still offline")); fireEvent.click(view.getByText(copy.add));
  await waitFor(() => expect(view.getByText(copy.addFailed)).toBeTruthy());
  expect(gate.requestWithMetadata.mock.calls.at(-1)![1].body.idempotencyKey).toBe(pendingKey);
  expect(view.getByRole("button", { name: copy.more }).hasAttribute("disabled")).toBe(true);
});


it("uses the original catalog capability while retaining a disabled customization slot for standard or unverified stock", async () => {
  respond();
  productUi.original = { id: id(7), storeId: id(8), name: "原款夹克", category: "服装", resourceType: "product",
    coverUrl: "https://catalog.example/original.png", gallery: [], basePrice: 12, currency: "CNY", description: "原款",
    deliveryDays: { minimum: 3, maximum: 5 }, shipping: { method: "快递", fee: 2.5 }, afterSalesSummary: "",
    priceVersion: "v1", priceUpdatedAt: "2026-10-07", customizable: true, metadata: {}, variants: [], store: null };
  const onCustomize = vi.fn(), preview = "data:image/png;base64,created-work";
  const view = render(<DesignerPurchaseScreen binding="synthetic-account-binding" confirmed={confirmed} preview={preview} onBack={vi.fn()} onCustomize={onCustomize} />);
  await waitFor(() => expect(view.getByText("¥13.25")).toBeTruthy());
  expect(view.getByRole("img", { name: copy.workTitle }).getAttribute("src")).toBe(preview);
  fireEvent.click(view.getByRole("button", { name: "定制同款" }));
  expect(onCustomize).toHaveBeenCalledWith(productUi.original);
  expect(onCustomize.mock.calls[0]![0].coverUrl).toBe("https://catalog.example/original.png");
  const original = productUi.original;
  const props = { binding: "synthetic-account-binding", confirmed, preview, onBack: vi.fn(), onCustomize };
  productUi.original = { ...original, customizable: false }; view.rerender(<DesignerPurchaseScreen {...props} />);
  expect(view.getByText("标准商品")).toBeDefined();
  expect(view.queryByText("支持个性定制")).toBeNull();
  expect(view.getByRole("button", { name: "定制同款" }).hasAttribute("disabled")).toBe(true);
  fireEvent.click(view.getByRole("button", { name: "定制同款" })); expect(onCustomize).toHaveBeenCalledOnce();
  productUi.original = undefined; view.rerender(<DesignerPurchaseScreen {...props} />);
  expect(view.getByText("待核实")).toBeDefined();
  expect(view.getByRole("button", { name: "定制同款" }).hasAttribute("disabled")).toBe(true);
  fireEvent.click(view.getByRole("button", { name: "定制同款" })); expect(onCustomize).toHaveBeenCalledOnce();
  productUi.original = original; view.rerender(<DesignerPurchaseScreen {...props} />);
  expect(view.getByRole("button", { name: "定制同款" }).hasAttribute("disabled")).toBe(false);
  expect(gate.requestWithMetadata.mock.calls.every(([path]) => /purchase-(product|quote)$/.test(path))).toBe(true);
});
