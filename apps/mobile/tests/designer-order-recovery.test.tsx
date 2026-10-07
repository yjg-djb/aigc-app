import "./designer-product-ui-boundary.tsx";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesignerPurchaseScreen } from "../src/features/commerce/DesignerPurchaseScreen.tsx";
import { MobileApiError } from "../src/platform/network/apiError.ts";
import type { MobileApiRequestOptions } from "../src/platform/network/apiClient.ts";
import { confirmedProductCopy as productCopy } from "../src/shared/messages/confirmedProduct.ts";
import { designerOrderCopy as copy } from "../src/shared/messages/designerPurchase.ts";
import { designerUuid as id } from "./designer-fixtures.ts";

const gate = vi.hoisted(() => ({ active: true, revision: 0,
  requestWithMetadata: vi.fn<(path: string, options: MobileApiRequestOptions) => Promise<{ status: number; data: unknown }>>() }));
const transport = vi.hoisted(() => ({ requestWithMetadata: gate.requestWithMetadata }));
const isActive = vi.hoisted(() => () => gate.active);
vi.mock("../src/platform/navigation/ScreenFocus.tsx", () => ({ useScreenRequestGate: () => ({ active: gate.active,
  revision: gate.revision, isActive, client: transport }) }));

const root = "/api/ai/designer/order-intents", at = "2026-09-20T00:00:00.000Z";
const confirmed = { source: { version: 1 as const, accountId: id(1), projectId: id(2), agent: "creative" as const, id: id(3) },
  design: { taskId: id(4), taskVersion: 1, identitySha256: "a".repeat(64) }, confirmationId: id(5), replayed: false };
const context = { designVersionId: id(6), confirmationId: id(5), productId: id(7), storeId: id(8),
  variants: [{ id: id(9), name: "M 蓝色" }], variantRequired: true, validity: "quote_required" };
const product = { context, product: { name: "合成定制夹克", description: "测试面料", storeName: "测试店铺" } };
const address = { id: id(10), recipient: "测试收件人", phone: "000", province: "省", city: "市", district: "区", detail: "原测试地址",
  is_default: true, created_at: at, updated_at: at };
const replacement = { ...address, id: id(11), detail: "新测试地址" };
const reply = (data: unknown) => ({ status: 200, data });
const prepared = (key: string) => ({ idempotencyKey: key, state: "prepared", expiresAt: at, order: null });
const expired = (key: string) => ({ ...prepared(key), state: "expired" });
const resolved = (key: string) => ({ ...prepared(key), state: "resolved", order: { orderId: id(12), orderNo: "SYNTHETIC-ORDER", status: "pending_payment", paymentStatus: "unpaid" } });
const rejected = (code: string, status = 409) => new MobileApiError({ kind: "server", code, status, message: "Synthetic rejection" });
function body(options: MobileApiRequestOptions): Record<string, unknown> {
  if (!options.body || typeof options.body !== "object" || Array.isArray(options.body)) throw Error("Expected request body");
  return options.body as Record<string, unknown>;
}
function keyOf(options: MobileApiRequestOptions): string {
  if (typeof options.idempotencyKey !== "string") throw Error("Expected idempotency key");
  return options.idempotencyKey;
}
type Operation = (key: string) => unknown | Promise<unknown>;
function server(options: { prepare?: Operation; inspect?: Operation; commit?: Operation; review?: Operation; invalidate?: Operation; historical?: boolean } = {}) {
  let changed = false;
  gate.requestWithMetadata.mockImplementation(async (path, request) => {
    if (path.endsWith("purchase-product")) return reply({ product });
    if (path.endsWith("purchase-quote")) {
      const quantity = body(request).quantity;
      if (typeof quantity !== "number") throw Error("Expected quantity");
      const unit = changed ? 1525 : 1325;
      return reply({ quote: { designVersionId: id(6), variantId: id(9), quantity, quoteVersion: (changed ? "c" : "b").repeat(64),
        currency: "CNY", amountUnit: "CNY_fen", rules: { version: 1, mode: "fixed", fee_minor: 125, scope: "测试定制范围" },
        basePriceMinor: unit - 125, customizationFeeMinor: 125, unitPriceMinor: unit, subtotalMinor: unit * quantity, shippingFeeMinor: 250,
        totalMinor: unit * quantity + 250, delivery: { minimumDays: null, maximumDays: null, shippingMethod: "快递" }, validity: "revalidate_on_submission" } });
    }
    if (path === "/api/addresses") return reply({ items: [changed ? replacement : address], item_limit: 20 });
    if (path === root && request.method === "GET") return reply({ items: options.historical ? [{ idempotencyKey: id(20), state: "prepared", expiresAt: at, createdAt: at, orderId: null }] : [], hasMore: false, nextKey: null });
    if (path === root) return reply({ intent: await (options.prepare ?? prepared)(keyOf(request)) });
    const key = path.slice(root.length + 1).split("/")[0]!;
    if (path.endsWith("/commit")) return reply({ intent: await (options.commit ?? resolved)(key) });
    if (path.endsWith("/invalidate")) {
      if (!options.invalidate) throw Error("Unexpected invalidation");
      return reply({ intent: await options.invalidate(key) });
    }
    if (path.endsWith("/review")) return reply(await (options.review ?? (() => ({ intent: expired(key), review: null })))(key));
    if (path.startsWith(`${root}/`)) return reply({ intent: await (options.inspect ?? (() => null))(key) });
    throw Error(`Unexpected request: ${path}`);
  });
  return { change: () => { changed = true; options.historical = false; } };
}
function writes() { return gate.requestWithMetadata.mock.calls.filter(([path, request]) => path.startsWith(root) && request.method === "POST"); }
function props() { return { binding: "synthetic-account-binding", confirmed, onBack: vi.fn(), onAddresses: vi.fn() }; }
async function open() {
  const input = props(), view = render(<DesignerPurchaseScreen {...input} />);
  await waitFor(() => expect(view.getByText("¥13.25")).toBeTruthy());
  fireEvent.click(view.getByRole("button", { name: productCopy.buy }));
  fireEvent.click(view.getByRole("button", { name: productCopy.confirmPurchase }));
  await waitFor(() => expect(view.getByText(/原测试地址/)).toBeTruthy());
  return { view, input };
}
async function send(view: Awaited<ReturnType<typeof open>>["view"]) {
  fireEvent.click(view.getByRole("button", { name: copy.prepare }));
  await waitFor(() => expect(writes()).toHaveLength(1));
}
beforeEach(() => { gate.active = true; gate.revision = 0; gate.requestWithMetadata.mockReset(); });
afterEach(cleanup);

it.each([
  ["AI_DESIGNER_PURCHASE_QUOTE_CHANGED", 409], ["AI_DESIGNER_PURCHASE_STOCK_SHORTAGE", 409],
  ["AI_DESIGNER_PURCHASE_PRODUCT_UNAVAILABLE", 409], ["AI_DESIGNER_PURCHASE_VARIANT_UNAVAILABLE", 409],
  ["AI_DESIGNER_PURCHASE_VARIANT_REQUIRED", 409], ["AI_DESIGNER_ORDER_INTENT_ADDRESS_UNAVAILABLE", 409],
  ["ADDRESS_INPUT_INVALID", 400],
])("returns to fresh selection after first prepare rejection %s (%i)", async (code, status) => {
  server({ prepare: () => { throw rejected(String(code), Number(status)); } });
  const { view } = await open(); await send(view);
  await waitFor(() => expect(view.getByRole("button", { name: productCopy.buy })).toBeTruthy());
  await waitFor(() => expect(view.getByRole("button", { name: productCopy.buy }).hasAttribute("disabled")).toBe(false));
  fireEvent.click(view.getByRole("button", { name: productCopy.chooseVariant }));
  expect(view.getByRole("button", { name: productCopy.more }).hasAttribute("disabled")).toBe(false);
  expect(writes()).toHaveLength(1);
  expect(gate.requestWithMetadata.mock.calls.filter(([path]) => path.endsWith("purchase-product"))).toHaveLength(2);
});

it("reloads price and addresses and requires a new explicit prepare before a new-key order", async () => {
  let attempt = 0;
  const backend = server({ prepare: key => { if (++attempt === 1) { backend.change(); throw rejected("AI_DESIGNER_PURCHASE_QUOTE_CHANGED"); } return prepared(key); } });
  const { view, input } = await open(); await send(view);
  await waitFor(() => expect(view.getByText("¥15.25")).toBeTruthy());
  expect(writes()).toHaveLength(1); expect(view.queryByText(copy.commit)).toBeNull(); expect(input.onBack).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: productCopy.buy }));
  fireEvent.click(view.getByRole("button", { name: productCopy.confirmPurchase }));
  await waitFor(() => expect(view.getByText(/新测试地址/)).toBeTruthy());
  expect(writes()).toHaveLength(1);
  fireEvent.click(view.getByRole("button", { name: copy.prepare }));
  await waitFor(() => expect(view.getByRole("button", { name: copy.commit })).toBeTruthy());
  const original = writes()[0]![1], next = writes()[1]![1];
  expect(keyOf(next)).not.toBe(keyOf(original));
  expect(body(next)).toMatchObject({ addressId: replacement.id, lines: [{ expectedQuoteVersion: "c".repeat(64), quantity: 1 }] });
  fireEvent.click(view.getByRole("button", { name: copy.commit }));
  await waitFor(() => expect(view.getByText(/SYNTHETIC-ORDER/)).toBeTruthy());
  expect(writes().map(([, request]) => keyOf(request))).toEqual([keyOf(original), keyOf(next), keyOf(next)]);
});

it.each([
  rejected("AI_DESIGNER_PURCHASE_QUOTE_CHANGED", 503), rejected("AI_DESIGNER_ORDER_INTENT_KEY_CONFLICT"),
  rejected("UNRECOGNIZED_REJECTION"), rejected("ADDRESS_INPUT_INVALID", 409),
  new MobileApiError({ kind: "network", code: "AI_DESIGNER_PURCHASE_QUOTE_CHANGED", status: 409, message: "Lost" }),
  new MobileApiError({ kind: "authentication", code: "AI_DESIGNER_PURCHASE_QUOTE_CHANGED", status: 401, message: "Expired session" }),
  Error("Lost response"),
])("keeps the original key for ambiguous first failure $code $status", async failure => {
  server({ prepare: () => { throw failure; } });
  const { view } = await open(); await send(view);
  await waitFor(() => expect(view.getByText(copy.error)).toBeTruthy());
  const first = writes()[0]![1]; expect(view.queryByText(productCopy.buy)).toBeNull();
  fireEvent.click(view.getByRole("button", { name: copy.inspect }));
  await waitFor(() => expect(view.getByRole("button", { name: copy.retryPrepare })).toBeTruthy());
  expect(writes()).toHaveLength(1);
  fireEvent.click(view.getByRole("button", { name: copy.retryPrepare }));
  await waitFor(() => expect(writes()).toHaveLength(2));
  expect(writes()[1]![1]).toMatchObject({ idempotencyKey: keyOf(first), body: first.body, replayPolicy: "never" });
  expect(view.queryByText(productCopy.buy)).toBeNull();
});

it("does not abandon an earlier unknown prepare after absence and a later definitive rejection", async () => {
  let attempt = 0;
  server({ prepare: () => { throw ++attempt === 1 ? Error("Lost first result") : rejected("AI_DESIGNER_PURCHASE_QUOTE_CHANGED"); } });
  const { view } = await open(); await send(view);
  await waitFor(() => expect(view.getByText(copy.error)).toBeTruthy());
  for (let index = 0; index < 2; index++) {
    fireEvent.click(view.getByRole("button", { name: copy.inspect }));
    await waitFor(() => expect(view.getByRole("button", { name: copy.retryPrepare })).toBeTruthy());
    fireEvent.click(view.getByRole("button", { name: copy.retryPrepare }));
    await waitFor(() => expect(view.getByText(copy.error)).toBeTruthy());
    expect(view.queryByText(productCopy.buy)).toBeNull();
  }
  expect(writes()).toHaveLength(3);
  expect(new Set(writes().map(([, request]) => keyOf(request))).size).toBe(1);
  expect(writes().every(([, request]) => JSON.stringify(request.body) === JSON.stringify(writes()[0]![1].body))).toBe(true);
});

it("retains a prepared request after a definitive commit rejection and only retries its original key", async () => {
  server({ inspect: prepared, invalidate: prepared, commit: () => { throw rejected("AI_DESIGNER_PURCHASE_QUOTE_CHANGED"); } });
  const { view } = await open(); await send(view);
  await waitFor(() => expect(view.getByRole("button", { name: copy.commit })).toBeTruthy());
  fireEvent.click(view.getByRole("button", { name: copy.commit }));
  await waitFor(() => expect(writes()).toHaveLength(3));
  expect(view.queryByText(productCopy.buy)).toBeNull();
  fireEvent.click(view.getByRole("button", { name: copy.inspect }));
  await waitFor(() => expect(view.getByRole("button", { name: copy.commit })).toBeTruthy());
  fireEvent.click(view.getByRole("button", { name: copy.commit }));
  await waitFor(() => expect(writes()).toHaveLength(5));
  // A still-prepared server receipt never permits replacement. Each explicit
  // failed commit now also requests same-key revalidation, without replay.
  const revalidations = writes().filter(([path]) => path.endsWith("/invalidate"));
  expect(revalidations).toHaveLength(2);
  expect(writes().filter(([path]) => !path.endsWith("/invalidate"))).toHaveLength(3);
  for (const [path, request] of revalidations) expect([path, request]).toEqual([
    `${root}/${keyOf(writes()[0]![1])}/invalidate`, expect.objectContaining({ idempotencyKey: keyOf(writes()[0]![1]), body: {}, replayPolicy: "never" }),
  ]);
  expect(new Set(writes().map(([, request]) => keyOf(request))).size).toBe(1);
});

it.each(["prepare", "inspect", "commit", "review"] as const)("allows fresh selection only after server-confirmed expiry from %s", async operation => {
  server({ prepare: operation === "prepare" ? expired : prepared, inspect: expired, commit: expired, historical: operation === "review" });
  const { view } = await open();
  if (operation === "review") fireEvent.click(view.getByRole("button", { name: `${copy.review} ${id(20)}` }));
  else {
    await send(view);
    if (operation !== "prepare") {
      await waitFor(() => expect(view.getByRole("button", { name: copy.commit })).toBeTruthy());
      fireEvent.click(view.getByRole("button", { name: operation === "commit" ? copy.commit : copy.inspect }));
    }
  }
  await waitFor(() => expect(view.getByRole("button", { name: productCopy.buy })).toBeTruthy());
  expect(writes()).toHaveLength(operation === "review" ? 0 : operation === "commit" ? 2 : 1);
});

it("does not use an expired receipt with a crossed key as permission to restart", async () => {
  server({ prepare: () => expired(id(99)) });
  const { view } = await open(); await send(view);
  await waitFor(() => expect(view.getByText(copy.error)).toBeTruthy());
  expect(view.queryByText(productCopy.buy)).toBeNull(); expect(view.getByText(copy.uncertain)).toBeTruthy();
});

it("discards a late definitive rejection after focus loss and preserves its pending key", async () => {
  let rejectRequest!: (failure: unknown) => void;
  server({ prepare: () => new Promise((_resolve, reject) => { rejectRequest = reject; }) });
  const { view, input } = await open(); await send(view);
  const first = writes()[0]![1];
  gate.active = false; gate.revision++; view.rerender(<DesignerPurchaseScreen {...input} />);
  await act(async () => { rejectRequest(rejected("AI_DESIGNER_PURCHASE_QUOTE_CHANGED")); });
  gate.active = true; gate.revision++; view.rerender(<DesignerPurchaseScreen {...input} />);
  await waitFor(() => expect(view.getByRole("button", { name: copy.inspect }).hasAttribute("disabled")).toBe(false));
  expect(view.queryByText(productCopy.buy)).toBeNull();
  fireEvent.click(view.getByRole("button", { name: copy.inspect }));
  await waitFor(() => expect(view.getByRole("button", { name: copy.retryPrepare })).toBeTruthy());
  expect(writes()).toHaveLength(1);
  fireEvent.click(view.getByRole("button", { name: copy.retryPrepare }));
  await waitFor(() => expect(writes()).toHaveLength(2));
  expect(writes()[1]![1]).toMatchObject({ idempotencyKey: keyOf(first), body: first.body });
});
