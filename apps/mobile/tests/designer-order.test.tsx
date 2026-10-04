import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesignerOrderPanel } from "../src/features/commerce/DesignerOrderPanel.tsx";
import { createDesignerOrderClient } from "../src/shared/commerce/designerOrderClient.ts";
import { designerOrderCopy as copy } from "../src/shared/messages/designerPurchase.ts";
import { designerUuid as id } from "./designer-fixtures.ts";
const gate = vi.hoisted(() => ({ active: true, revision: 0, requestWithMetadata: vi.fn() }));
const transport = vi.hoisted(() => ({ requestWithMetadata: gate.requestWithMetadata }));
const isActive = vi.hoisted(() => () => gate.active);
vi.mock("../src/platform/navigation/ScreenFocus.tsx", () => ({ useScreenRequestGate: () => ({ active: gate.active, revision: gate.revision,
  isActive, client: transport }) }));
const at = "2026-09-20T00:00:00.000Z", root = "/api/ai/designer/order-intents";
const quote = { designVersionId: id(1), variantId: id(2), quantity: 2, quoteVersion: "a".repeat(64), totalMinor: 2900, unitPriceMinor: 1325, customizationFeeMinor: 125, shippingFeeMinor: 250, scope: "定制范围" };
const address = { id: id(3), recipient: "合成收件人", phone: "000", province: "省", city: "市", district: "区", detail: "合成地址", is_default: true, created_at: at, updated_at: at };
const prepared = (key: string) => ({ idempotencyKey: key, state: "prepared", expiresAt: at, order: null });
const resolved = (key: string) => ({ ...prepared(key), state: "resolved", order: { orderId: id(4), orderNo: "SYNTHETIC-ORDER", status: "pending_payment", paymentStatus: "unpaid" } });
const reply = (data: unknown) => ({ status: 200, data });
beforeEach(() => { gate.active = true; gate.revision = 0; gate.requestWithMetadata.mockReset(); });
afterEach(cleanup);
const review = { idempotencyKey: id(8), reviewVersion: "b".repeat(64), address: { recipient: address.recipient, phone: address.phone, province: address.province, city: address.city, district: address.district, detail: address.detail },
  lines: [{ designVersionId: id(1), variantId: id(2), productName: "原订单夹克", variantName: "M 蓝色", quantity: 2, unitPriceMinor: 1325, shippingFeeMinor: 250, totalMinor: 2900 }],
  note: "", totalMinor: 2900, currency: "CNY", amountUnit: "CNY_fen" };
function mount() { return render(<DesignerOrderPanel binding="synthetic-account-binding" quote={quote} onLock={vi.fn()} />); }
async function choose(view: ReturnType<typeof mount>) {
  fireEvent.click(view.getByText(copy.load));
  await waitFor(() => expect(view.getByText(/合成收件人/)).toBeTruthy());
  fireEvent.click(view.getByText(/合成收件人/));
}
it("prepares once, requires explicit commit, and recovers a lost commit response with GET only", async () => {
  let key = "";
  gate.requestWithMetadata.mockImplementation(async (path, options) => {
    if (path === "/api/addresses") return reply({ items: [address], item_limit: 20 });
    if (path === root && options.method === "GET") return reply({ items: [], hasMore: false, nextKey: null });
    if (path === root) { key = options.idempotencyKey; return reply({ intent: prepared(key) }); }
    if (path.endsWith("/commit")) throw Error("response lost after committed");
    return reply({ intent: resolved(key) });
  });
  const view = mount(); expect(gate.requestWithMetadata).not.toHaveBeenCalled(); await choose(view);
  const prepare = view.getByText(copy.prepare); fireEvent.click(prepare); fireEvent.click(prepare);
  await waitFor(() => expect(view.getByText(copy.commit)).toBeTruthy());
  expect(gate.requestWithMetadata.mock.calls.filter(([, options]) => options.method === "POST")).toHaveLength(1);
  fireEvent.click(view.getByText(copy.commit)); await waitFor(() => expect(view.getByText(copy.error)).toBeTruthy());
  fireEvent.click(view.getByText(copy.inspect)); await waitFor(() => expect(view.getByText(/SYNTHETIC-ORDER/)).toBeTruthy());
  expect(view.queryByText(copy.commit)).toBeNull();
  const writes = gate.requestWithMetadata.mock.calls.filter(([, options]) => options.method === "POST");
  expect(writes).toHaveLength(2); expect(writes.map(([, options]) => options.idempotencyKey)).toEqual([key, key]);
  for (const [, options] of writes) expect(options).toMatchObject({ auth: "required", replayPolicy: "never", expectedSessionBinding: "synthetic-account-binding" });
});
it("loads addresses on direct purchase, removes only the ordered cart revision and opens the authoritative order", async () => {
  const cartItem = { id: id(20), revision: id(21), designVersionId: quote.designVersionId, generationId: id(22), variantId: quote.variantId, quantity: quote.quantity, productName: "夹克", variantName: "M" };
  const onOpenOrder = vi.fn(); let key = "";
  gate.requestWithMetadata.mockImplementation(async (path, options) => {
    if (path === "/api/addresses") return reply({ items: [address], item_limit: 20 });
    if (path.endsWith("purchase-cart")) return reply({ cart: options.body.operation === "remove" ? { removed: true } : { items: [] } });
    if (path === root && options.method === "GET") return reply({ items: [], hasMore: false, nextKey: null });
    if (path === root) { key = options.idempotencyKey; return reply({ intent: prepared(key) }); }
    return reply({ intent: resolved(key) });
  });
  const view = render(<DesignerOrderPanel autoLoad binding="synthetic-account-binding" quote={quote} onLock={vi.fn()} onOpenOrder={onOpenOrder} cartItem={cartItem} />);
  await waitFor(() => expect(view.getByText(/合成收件人/)).toBeTruthy());
  fireEvent.click(view.getByText(copy.prepare)); await waitFor(() => expect(view.getByText(copy.commit)).toBeTruthy());
  expect(gate.requestWithMetadata.mock.calls.filter(([path]) => path.endsWith("purchase-cart"))).toHaveLength(0);
  fireEvent.click(view.getByText(copy.commit)); await waitFor(() => expect(view.getByText("查看订单并支付")).toBeTruthy());
  await waitFor(() => expect(gate.requestWithMetadata.mock.calls.filter(([path]) => path.endsWith("purchase-cart"))).toHaveLength(2));
  expect(gate.requestWithMetadata.mock.calls.find(([path]) => path.endsWith("purchase-cart"))![1].body).toMatchObject({ operation: "remove", id: cartItem.id, revision: cartItem.revision });
  fireEvent.click(view.getByText("查看订单并支付")); expect(onOpenOrder).toHaveBeenCalledWith(id(4));
});
it("retries an unacknowledged prepare with the identical payload and key after querying absence", async () => {
  gate.requestWithMetadata.mockResolvedValueOnce(reply({ items: [], hasMore: false, nextKey: null })).mockResolvedValueOnce(reply({ items: [address], item_limit: 20 }))
    .mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce(reply({ intent: null }));
  const view = mount(); await choose(view); fireEvent.click(view.getByText(copy.prepare));
  await waitFor(() => expect(view.getByText(copy.error)).toBeTruthy());
  fireEvent.click(view.getByText(copy.inspect)); await waitFor(() => expect(view.getByText(copy.retryPrepare)).toBeTruthy());
  const original = gate.requestWithMetadata.mock.calls[2]![1];
  gate.requestWithMetadata.mockResolvedValueOnce(reply({ intent: prepared(original.idempotencyKey) }));
  fireEvent.click(view.getByText(copy.retryPrepare)); await waitFor(() => expect(view.getByText(copy.commit)).toBeTruthy());
  expect(gate.requestWithMetadata.mock.calls[4]![1].body).toEqual(original.body);
  expect(gate.requestWithMetadata.mock.calls[4]![1].idempotencyKey).toBe(original.idempotencyKey);
});
it("blocks a fresh order when server history contains an unfinished request and never auto-commits it", async () => {
  const item = { idempotencyKey: id(8), state: "prepared", expiresAt: at, createdAt: at, orderId: null };
  gate.requestWithMetadata.mockResolvedValueOnce(reply({ items: [item], hasMore: false, nextKey: null })).mockResolvedValueOnce(reply({ items: [address], item_limit: 20 }));
  const view = mount(); await choose(view); fireEvent.click(view.getByText(copy.prepare));
  expect(view.getByText(copy.historicPending)).toBeTruthy(); expect(gate.requestWithMetadata).toHaveBeenCalledTimes(2);
});
it("discards late prepared receipts after losing focus, leaving only explicit recovery", async () => {
  let release!: (value: unknown) => void;
  gate.requestWithMetadata.mockResolvedValueOnce(reply({ items: [], hasMore: false, nextKey: null })).mockResolvedValueOnce(reply({ items: [address], item_limit: 20 }))
    .mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const view = mount(); await choose(view); fireEvent.click(view.getByText(copy.prepare));
  const key = gate.requestWithMetadata.mock.calls[2]![1].idempotencyKey;
  gate.active = false; gate.revision++; view.rerender(<DesignerOrderPanel binding="synthetic-account-binding" quote={quote} onLock={vi.fn()} />);
  await act(async () => { release(reply({ intent: prepared(key) })); });
  gate.active = true; gate.revision++; view.rerender(<DesignerOrderPanel binding="synthetic-account-binding" quote={quote} onLock={vi.fn()} />);
  expect(view.queryByText(copy.commit)).toBeNull(); expect(view.getByText(copy.uncertain)).toBeTruthy();
});
it("rejects mismatched keys, malformed state/order relationships and late account receipts", async () => {
  const requestWithMetadata = vi.fn(), client = createDesignerOrderClient({ requestWithMetadata }, () => {});
  for (const intent of [prepared(id(9)), { ...prepared(id(8)), state: "resolved" }, { ...resolved(id(8)), state: "prepared" }]) {
    requestWithMetadata.mockResolvedValue(reply({ intent })); await expect(client.inspect(id(8))).rejects.toThrow();
  }
  let release!: (value: unknown) => void, active = true;
  requestWithMetadata.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const bound = createDesignerOrderClient({ requestWithMetadata }, () => { if (!active) throw Error("session changed"); });
  const pending = bound.inspect(id(8)); active = false; release(reply({ intent: prepared(id(8)) }));
  await expect(pending).rejects.toThrow("session changed");
});
it("restores server review after remount and commits only the reviewed original key on explicit confirmation", async () => {
  const item = { idempotencyKey: id(8), state: "prepared", expiresAt: at, createdAt: at, orderId: null };
  gate.requestWithMetadata.mockResolvedValueOnce(reply({ items: [item], hasMore: false, nextKey: null }))
    .mockResolvedValueOnce(reply({ items: [address], item_limit: 20 }))
    .mockResolvedValueOnce(reply({ intent: prepared(id(8)), review }))
    .mockResolvedValueOnce(reply({ intent: resolved(id(8)) }));
  const view = mount(); await choose(view);
  fireEvent.click(view.getByText(`${copy.review} ${id(8)}`));
  await waitFor(() => expect(view.getByText(/原订单夹克/)).toBeTruthy());
  expect(view.getByText(/确认金额 ¥29.00/)).toBeTruthy();
  expect(gate.requestWithMetadata.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  fireEvent.click(view.getByText(copy.commit)); await waitFor(() => expect(view.getByText(/SYNTHETIC-ORDER/)).toBeTruthy());
  expect(gate.requestWithMetadata.mock.calls[3]).toEqual([`${root}/${id(8)}/commit`, expect.objectContaining({ method: "POST", idempotencyKey: id(8), body: { reviewVersion: review.reviewVersion }, replayPolicy: "never" })]);
  expect(view.queryByText(copy.commit)).toBeNull();
});
it("requires a new review after a recovered commit is rejected, without replacing the original key", async () => {
  const item = { idempotencyKey: id(8), state: "prepared", expiresAt: at, createdAt: at, orderId: null };
  gate.requestWithMetadata.mockResolvedValueOnce(reply({ items: [item], hasMore: false, nextKey: null }))
    .mockResolvedValueOnce(reply({ items: [address], item_limit: 20 })).mockResolvedValueOnce(reply({ intent: prepared(id(8)), review }))
    .mockRejectedValueOnce(Error("review changed"));
  const view = mount(); await choose(view); fireEvent.click(view.getByText(`${copy.review} ${id(8)}`));
  await waitFor(() => expect(view.getByText(copy.commit)).toBeTruthy()); fireEvent.click(view.getByText(copy.commit));
  await waitFor(() => expect(view.getByText(copy.error)).toBeTruthy()); expect(view.queryByText(copy.commit)).toBeNull();
  const changed = { ...review, reviewVersion: "c".repeat(64), address: { ...review.address, detail: "新地址" } };
  gate.requestWithMetadata.mockResolvedValueOnce(reply({ intent: prepared(id(8)), review: changed }));
  fireEvent.click(view.getByText(copy.review)); await waitFor(() => expect(view.getByText(/新地址/)).toBeTruthy());
  expect(view.getByText(copy.commit)).toBeTruthy();
  expect(gate.requestWithMetadata.mock.calls.filter(([, options]) => options.method === "POST")).toHaveLength(1);
});
it("rejects crossed review identities and inconsistent line totals", async () => {
  const requestWithMetadata = vi.fn(), client = createDesignerOrderClient({ requestWithMetadata }, () => {});
  for (const changed of [{ ...review, idempotencyKey: id(9) }, { ...review, totalMinor: 1 }, { ...review, lines: [{ ...review.lines[0], totalMinor: 1 }] }]) {
    requestWithMetadata.mockResolvedValue(reply({ intent: prepared(id(8)), review: changed }));
    await expect(client.review(id(8))).rejects.toThrow();
  }
});
