import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StrictMode, Suspense } from "react";
import { createMobileApiClient, type MobileApiClient } from "../src/platform/network/apiClient.ts";
import { DesignerOrderPanel } from "../src/features/commerce/DesignerOrderPanel.tsx";
import { designerOrderCopy as copy } from "../src/shared/messages/designerPurchase.ts";
import { designerUuid as id } from "./designer-fixtures.ts";
import { AppState } from "./native-test-boundary";
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus.tsx";

const boundary = vi.hoisted(() => ({ request: vi.fn<MobileApiClient["request"]>(), requestWithMetadata: vi.fn<MobileApiClient["requestWithMetadata"]>() }));
vi.mock("../src/shared/api/mobileApi.ts", () => ({ mobileApi: boundary }));
const binding = "synthetic-order-cleanup-A", root = "/api/ai/designer/order-intents", at = "2030-01-01T00:00:00.000Z";
const quote = { designVersionId: id(1), variantId: id(2), quantity: 2, quoteVersion: "a".repeat(64), totalMinor: 2900, unitPriceMinor: 1325, customizationFeeMinor: 125, shippingFeeMinor: 250, scope: "合成定制范围" };
const originalItem = { id: id(20), revision: id(21), designVersionId: quote.designVersionId, generationId: id(22), variantId: quote.variantId, quantity: quote.quantity, productName: "合成夹克", variantName: "M" };
const address = { id: id(3), recipient: "合成收件人", phone: "000", province: "省", city: "市", district: "区", detail: "合成地址", is_default: true, created_at: at, updated_at: at };
const removals: Record<string, unknown>[] = [];
const removeReceipts = new Set<string>();
let cartLists = 0, commits = 0, orderKey = "", resolved = false, exists = true, loseRead = 0, loseRemove = false, refuseRemove = false;
let inspectOrderId = id(4), inspectKey: string | null = null, activeBinding = binding;
function reply(value: unknown, status = 200) { return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "X-Request-Id": "synthetic-cleanup-response" } }); }
function intent(state: "prepared" | "resolved", key = orderKey) { return { idempotencyKey: key, state, expiresAt: at,
  order: state === "resolved" ? { orderId: inspectOrderId, orderNo: "SYNTHETIC-CLEANUP-ORDER", status: "pending_payment", paymentStatus: "unpaid" } : null }; }
async function response(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const path = new URL(String(input)).pathname, body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
  if (path === "/api/addresses") return reply({ items: [address], item_limit: 20 });
  if (path.endsWith("purchase-cart")) {
    if (body.operation === "list") { cartLists++; if (loseRead > 0) { loseRead--; throw Error("Synthetic cart authority lost"); } return reply({ cart: { items: exists ? [originalItem] : [] } }); }
    if (body.operation !== "remove") throw Error("Unexpected cart write");
    removals.push(body);
    if (refuseRemove) return reply({ code: "AI_DESIGNER_CART_SCHEMA_REQUIRED", message: "Synthetic schema refusal" }, 503);
    if (!removeReceipts.has(String(body.idempotencyKey))) { exists = false; removeReceipts.add(String(body.idempotencyKey)); }
    if (loseRemove) { loseRemove = false; throw Error("Synthetic remove acknowledgement lost"); }
    return reply({ cart: { removed: true } });
  }
  if (path === root && init?.method === "GET") return reply({ items: [], hasMore: false, nextKey: null });
  if (path === root) { orderKey = String(body.idempotencyKey); return reply({ intent: intent("prepared") }); }
  if (path.endsWith("/commit")) { commits++; resolved = true; return reply({ intent: intent("resolved") }); }
  if (path === `${root}/${orderKey}`) return reply({ intent: intent(resolved ? "resolved" : "prepared", inspectKey ?? orderKey) });
  throw Error("Unexpected synthetic route");
}
const fetcher = vi.fn<typeof response>();
beforeEach(() => {
  removals.length = 0; removeReceipts.clear(); cartLists = 0; commits = 0; orderKey = ""; resolved = false; exists = true;
  loseRead = 0; loseRemove = false; refuseRemove = false; inspectOrderId = id(4); inspectKey = null; activeBinding = binding; AppState.currentState = "active";
  fetcher.mockReset().mockImplementation(response);
  const client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 1000 },
    metadata: { platform: "ios", version: "synthetic-phase44" }, fetchImplementation: fetcher,
    sessionProvider: { readAccessSession: async () => ({ accessToken: "synthetic-token", sessionBinding: activeBinding }), recoverAccessSession: async () => null } });
  boundary.request.mockReset().mockImplementation(client.request); boundary.requestWithMetadata.mockReset().mockImplementation(client.requestWithMetadata);
});
afterEach(cleanup);
function element(cartItem = originalItem, focused = true, owner = binding) { return <ScreenFocusContext.Provider value={focused}><DesignerOrderPanel binding={owner} quote={quote} autoLoad onLock={() => {}} cartItem={cartItem} /></ScreenFocusContext.Provider>; }
async function prepared(cartItem = originalItem) {
  const view = render(element(cartItem)); await waitFor(() => expect(view.getByText(/合成收件人/)).toBeTruthy());
  fireEvent.click(view.getByText(copy.prepare)); await waitFor(() => expect(view.getByText(copy.commit)).toBeTruthy()); return view;
}
async function ordered(cartItem = originalItem) {
  const view = await prepared(cartItem); fireEvent.click(view.getByText(copy.commit));
  await waitFor(() => expect(view.getByText(/SYNTHETIC-CLEANUP-ORDER/)).toBeTruthy()); return view;
}
async function inspect(view: ReturnType<typeof render>) { fireEvent.click(view.getByText(copy.inspect)); await waitFor(() => expect(view.queryByText(copy.busy)).toBeNull()); }
function deferred<T>() { let resolve!: (value: T) => void; return { promise: new Promise<T>(yes => { resolve = yes; }), resolve: (value: T) => resolve(value) }; }
async function flush() { await act(async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); }); }
function isCart(init: RequestInit | undefined, operation: string) { return !!init?.body && (JSON.parse(String(init.body)) as { operation?: string }).operation === operation; }

it("recovers an acknowledged cleanup by the existing inspect action using only another cart list", async () => {
  loseRead = 1; const view = await ordered(); await waitFor(() => expect(view.getByText(copy.cartCleanupFailed)).toBeTruthy());
  expect(removals).toHaveLength(1); expect(cartLists).toBe(1);
  await inspect(view); await waitFor(() => expect(cartLists).toBe(2));
  expect(removals).toHaveLength(1); expect(commits).toBe(1); expect(view.queryByText(copy.cartCleanupFailed)).toBeNull();
});
it("recovers an unknown cleanup with the same exact remove key before accepting absence", async () => {
  loseRemove = true; const view = await ordered(); await waitFor(() => expect(view.getByText(copy.cartCleanupFailed)).toBeTruthy());
  expect(cartLists).toBe(0); const original = removals[0];
  await inspect(view); await waitFor(() => expect(removals).toHaveLength(2));
  expect(removals[1]).toEqual(original); expect(cartLists).toBe(1); expect(commits).toBe(1); expect(view.queryByText(copy.cartCleanupFailed)).toBeNull();
});
it("does not repeat a completed automatic cleanup on subsequent inspections", async () => {
  const view = await ordered(); await waitFor(() => expect(cartLists).toBe(1)); await inspect(view); await inspect(view);
  expect(removals).toHaveLength(1); expect(cartLists).toBe(1); expect(commits).toBe(1);
});
it("does not clean up before the order is authoritatively resolved", async () => {
  const view = await prepared(); await inspect(view); expect(removals).toHaveLength(0); expect(cartLists).toBe(0);
});
it("does not automatically remove a cart choice that was not the prepared quote", async () => {
  const view = await ordered({ ...originalItem, quantity: 3 }); await inspect(view); expect(removals).toHaveLength(0); expect(cartLists).toBe(0);
});
it("retains an unknown cleanup across a later schema refusal and repeats only the original command", async () => {
  loseRemove = true; const view = await ordered(); await waitFor(() => expect(view.getByText(copy.cartCleanupFailed)).toBeTruthy());
  const original = removals[0]; refuseRemove = true; await inspect(view); await waitFor(() => expect(removals).toHaveLength(2));
  expect(view.getByText(copy.cartCleanupFailed)).toBeTruthy(); expect(cartLists).toBe(0);
  refuseRemove = false; await inspect(view); await waitFor(() => expect(removals).toHaveLength(3));
  expect(removals[1]).toEqual(original); expect(removals[2]).toEqual(original); expect(view.queryByText(copy.cartCleanupFailed)).toBeNull();
});
it("does not recover cleanup after a crossed order-key response", async () => {
  loseRead = 1; const view = await ordered(); await waitFor(() => expect(view.getByText(copy.cartCleanupFailed)).toBeTruthy());
  inspectKey = id(99); await inspect(view); expect(removals).toHaveLength(1); expect(cartLists).toBe(1); expect(view.getByText(copy.cartCleanupFailed)).toBeTruthy();
});
it("does not retarget cleanup when the same-key inspection returns a different order id", async () => {
  loseRead = 1; const view = await ordered(); await waitFor(() => expect(view.getByText(copy.cartCleanupFailed)).toBeTruthy());
  inspectOrderId = id(99); await inspect(view); expect(removals).toHaveLength(1); expect(cartLists).toBe(1); expect(view.getByText(copy.cartCleanupFailed)).toBeTruthy();
});
it("does not automatically repeat remove when equivalent cart props are recreated", async () => {
  const view = await ordered(); await waitFor(() => expect(cartLists).toBe(1)); view.rerender(element({ ...originalItem }));
  await act(async () => { await Promise.resolve(); }); expect(removals).toHaveLength(1); expect(cartLists).toBe(1);
});
it("retains the originally ordered cart id and revision if later props change while cleanup is uncertain", async () => {
  loseRemove = true; const view = await ordered(); await waitFor(() => expect(view.getByText(copy.cartCleanupFailed)).toBeTruthy());
  const original = removals[0]; view.rerender(element({ ...originalItem, id: id(90), revision: id(91) }));
  await act(async () => { await Promise.resolve(); }); expect(removals).toHaveLength(1);
  await inspect(view); await waitFor(() => expect(removals).toHaveLength(2)); expect(removals[1]).toEqual(original);
});
it("keeps the originally captured cart primitives if the caller mutates them before commit", async () => {
  const item = { ...originalItem }, view = await prepared(item); item.id = id(91); item.revision = id(92); item.quantity = 3;
  fireEvent.click(view.getByText(copy.commit)); await waitFor(() => expect(cartLists).toBe(1));
  expect(removals[0]).toMatchObject({ id: originalItem.id, revision: originalItem.revision });
});
it("keeps an acknowledged cleanup pending while authority still contains its item", async () => {
  fetcher.mockImplementation(async (input, init) => {
    const result = await response(input, init); return isCart(init, "list") ? reply({ cart: { items: [originalItem] } }) : result;
  });
  const view = await ordered(); await waitFor(() => expect(view.getByText(copy.cartCleanupFailed)).toBeTruthy());
  fetcher.mockImplementation(response); await inspect(view); await waitFor(() => expect(view.queryByText(copy.cartCleanupFailed)).toBeNull());
  expect(removals).toHaveLength(1); expect(cartLists).toBe(2);
});
it.each([false, "true"])('does not treat malformed removed %s as a receipt', async removed => {
  fetcher.mockImplementation(async (input, init) => {
    const result = await response(input, init); return isCart(init, "remove") ? reply({ cart: { removed } }) : result;
  });
  const view = await ordered(); await waitFor(() => expect(view.getByText(copy.cartCleanupFailed)).toBeTruthy());
  expect(cartLists).toBe(0); const original = removals[0]; fetcher.mockImplementation(response); await inspect(view);
  await waitFor(() => expect(view.queryByText(copy.cartCleanupFailed)).toBeNull()); expect(removals[1]).toEqual(original); expect(cartLists).toBe(1);
});
it.each([403, 503])("retains a valid receipt when its authority read returns %s", async status => {
  fetcher.mockImplementation(async (input, init) => {
    const result = await response(input, init); return isCart(init, "list") ? reply({ code: "SYNTHETIC_READ_REJECTED", message: "Synthetic refusal" }, status) : result;
  });
  const view = await ordered(); await waitFor(() => expect(view.getByText(copy.cartCleanupFailed)).toBeTruthy());
  fetcher.mockImplementation(response); await inspect(view); await waitFor(() => expect(view.queryByText(copy.cartCleanupFailed)).toBeNull());
  expect(removals).toHaveLength(1); expect(cartLists).toBe(2);
});
it("does not use missing order authority as permission to retry cleanup", async () => {
  loseRemove = true; const view = await ordered(); await waitFor(() => expect(view.getByText(copy.cartCleanupFailed)).toBeTruthy());
  fetcher.mockImplementation((input, init) => new URL(String(input)).pathname === `${root}/${orderKey}` ? Promise.resolve(reply({ intent: null })) : response(input, init));
  await inspect(view); expect(removals).toHaveLength(1); expect(cartLists).toBe(0); expect(view.getByText(copy.cartCleanupFailed)).toBeTruthy();
  fetcher.mockImplementation(response); await inspect(view); await waitFor(() => expect(view.queryByText(copy.cartCleanupFailed)).toBeNull()); expect(removals).toHaveLength(2);
});
it.each(["receipt", "unknown"] as const)("same-mounted focus recovery retains %s and waits for explicit order inspection", async kind => {
  if (kind === "receipt") loseRead = 1; else loseRemove = true;
  const view = await ordered(); await waitFor(() => expect(view.getByText(copy.cartCleanupFailed)).toBeTruthy()); const original = removals[0];
  view.rerender(element(originalItem, false)); view.rerender(element()); await flush();
  expect(removals).toHaveLength(1); expect(cartLists).toBe(kind === "receipt" ? 1 : 0);
  await inspect(view); await waitFor(() => expect(view.queryByText(copy.cartCleanupFailed)).toBeNull());
  expect(removals).toHaveLength(kind === "receipt" ? 1 : 2); if (kind === "unknown") expect(removals[1]).toEqual(original);
  expect(cartLists).toBe(kind === "receipt" ? 2 : 1); expect(commits).toBe(1);
});
it("does not allow an old authority finally to finish a newer visible recovery", async () => {
  const old = deferred<Response>(), fresh = deferred<Response>(); let reads = 0;
  fetcher.mockImplementation((input, init) => {
    if (isCart(init, "list")) { cartLists++; return ++reads === 1 ? old.promise : fresh.promise; }
    return response(input, init);
  });
  const view = await ordered(); await waitFor(() => expect(cartLists).toBe(1));
  view.rerender(element(originalItem, false)); view.rerender(element()); await flush(); await inspect(view); await waitFor(() => expect(cartLists).toBe(2));
  old.resolve(reply({ cart: { items: [] } })); await flush(); expect(view.getByText(copy.cartCleanupFailed)).toBeTruthy();
  await inspect(view); expect(cartLists).toBe(2); expect(removals).toHaveLength(1);
  fresh.resolve(reply({ cart: { items: [] } })); await waitFor(() => expect(view.queryByText(copy.cartCleanupFailed)).toBeNull());
});
it("does not adopt a removal response that arrives after the visible visit closes", async () => {
  const held = deferred<Response>(); let first = true;
  fetcher.mockImplementation(async (input, init) => {
    const result = await response(input, init); if (isCart(init, "remove") && first) { first = false; return held.promise; } return result;
  });
  const view = await ordered(); await waitFor(() => expect(removals).toHaveLength(1)); const original = removals[0];
  view.rerender(element(originalItem, false)); held.resolve(reply({ cart: { removed: true } })); await flush(); expect(cartLists).toBe(0);
  view.rerender(element()); await flush(); expect(removals).toHaveLength(1); await inspect(view);
  await waitFor(() => expect(view.queryByText(copy.cartCleanupFailed)).toBeNull()); expect(removals[1]).toEqual(original); expect(cartLists).toBe(1);
});
it("StrictMode does not duplicate automatic cleanup and a real unmount cannot finish its read", async () => {
  const held = deferred<Response>(); fetcher.mockImplementation((input, init) => { if (isCart(init, "list")) { cartLists++; return held.promise; } return response(input, init); });
  const view = render(<StrictMode>{element()}</StrictMode>); await waitFor(() => expect(view.getByText(/合成收件人/)).toBeTruthy());
  fireEvent.click(view.getByText(copy.prepare)); await waitFor(() => expect(view.getByText(copy.commit)).toBeTruthy()); fireEvent.click(view.getByText(copy.commit));
  await waitFor(() => expect(cartLists).toBe(1)); expect(removals).toHaveLength(1); view.unmount(); held.resolve(reply({ cart: { items: [] } })); await flush();
  expect(removals).toHaveLength(1); expect(cartLists).toBe(1);
});
it("same-mounted Suspense retains a receipt for explicit recovery without repeating remove", async () => {
  const waiting = new Promise<void>(() => {});
  function Suspend({ active }: { active: boolean }) { if (active) throw waiting; return null; }
  const tree = (hidden: boolean) => <Suspense fallback={<span>Waiting</span>}>{element()}<Suspend active={hidden} /></Suspense>;
  loseRead = 1; const view = render(tree(false)); await waitFor(() => expect(view.getByText(/合成收件人/)).toBeTruthy());
  fireEvent.click(view.getByText(copy.prepare)); await waitFor(() => expect(view.getByText(copy.commit)).toBeTruthy()); fireEvent.click(view.getByText(copy.commit));
  await waitFor(() => expect(view.getByText(copy.cartCleanupFailed)).toBeTruthy()); view.rerender(tree(true)); view.rerender(tree(false)); await flush();
  expect(removals).toHaveLength(1); expect(cartLists).toBe(1); await inspect(view); await waitFor(() => expect(view.queryByText(copy.cartCleanupFailed)).toBeNull());
  expect(removals).toHaveLength(1); expect(cartLists).toBe(2);
});
it("does not reuse another account's credential to inspect or recover the original cleanup", async () => {
  loseRead = 1; const view = await ordered(); await waitFor(() => expect(view.getByText(copy.cartCleanupFailed)).toBeTruthy());
  activeBinding = "synthetic-cleanup-B"; const calls = fetcher.mock.calls.length; await inspect(view);
  expect(fetcher).toHaveBeenCalledTimes(calls); expect(removals).toHaveLength(1); expect(cartLists).toBe(1);
  activeBinding = binding; await inspect(view); await waitFor(() => expect(view.queryByText(copy.cartCleanupFailed)).toBeNull()); expect(removals).toHaveLength(1);
});
