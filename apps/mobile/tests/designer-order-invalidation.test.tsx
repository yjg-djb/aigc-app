import "./designer-product-ui-boundary.tsx";
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createMobileApiClient, type MobileApiClient, type MobileApiRequestOptions } from "../src/platform/network/apiClient";
import { confirmedProductCopy as productCopy } from "../src/shared/messages/confirmedProduct";
import { designerOrderCopy as copy } from "../src/shared/messages/designerPurchase";
import { AppState, nativeEvents } from "./native-test-boundary";

const boundary = vi.hoisted((): { client: MobileApiClient | null } => ({ client: null }));
vi.mock("../src/shared/api/mobileApi", () => ({ mobileApi: {
  request<T>(path: string, options?: MobileApiRequestOptions) {
    if (!boundary.client) throw Error("Missing synthetic client");
    return boundary.client.request<T>(path, options);
  },
  requestWithMetadata<T>(path: string, options?: MobileApiRequestOptions) {
    if (!boundary.client) throw Error("Missing synthetic client");
    return boundary.client.requestWithMetadata<T>(path, options);
  },
} }));
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus";
import { DesignerPurchaseScreen } from "../src/features/commerce/DesignerPurchaseScreen";
import { createDesignerOrderClient } from "../src/shared/commerce/designerOrderClient";
import type { AgentAppTransport } from "../src/shared/ai/agentClient/types";

// Real purchase screen, order panel, focus gate and typed HTTP clients; synthetic
// fetch responses only. No commerce/media service or native SDK is contacted.
const id = (n: number) => `96000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const root = "/api/ai/designer/order-intents", at = "2026-10-04T08:00:00.000Z", binding = "synthetic-invalidation-A";
const confirmed = { source: { version: 1 as const, accountId: id(1), projectId: id(2), agent: "creative" as const, id: id(3) },
  design: { taskId: id(4), taskVersion: 1, identitySha256: "a".repeat(64) }, confirmationId: id(5), replayed: false };
const product = { context: { designVersionId: id(6), confirmationId: id(5), productId: id(7), storeId: id(8),
  variants: [{ id: id(9), name: "M 蓝色" }], variantRequired: true, validity: "quote_required" },
  product: { name: "合成定制夹克", description: "测试面料", storeName: "测试店铺" } };
const address = { id: id(10), recipient: "测试收件人", phone: "000", province: "省", city: "市", district: "区", detail: "原测试地址",
  is_default: true, created_at: at, updated_at: at };
const replacement = { ...address, id: id(11), detail: "新测试地址" };
type WireIntent = { idempotencyKey: string; state: "prepared" | "expired" | "invalidated" | "resolved"; expiresAt: string;
  order: { orderId: string; orderNo: string; status: string; paymentStatus: string } | null };
const prepared = (key: string): WireIntent => ({ idempotencyKey: key, state: "prepared", expiresAt: at, order: null });
const invalidated = (key: string): WireIntent => ({ ...prepared(key), state: "invalidated" });
const resolved = (key: string): WireIntent => ({ ...prepared(key), state: "resolved", order: { orderId: id(12), orderNo: "SYNTHETIC-ORDER", status: "pending_payment", paymentStatus: "unpaid" } });
const fetcher = vi.fn<typeof fetch>(), intents = new Map<string, WireIntent>();
let focused = true, changed = false, sessionBinding = binding;
let commit: (key: string) => Response | Promise<Response>;
let review: (key: string) => Response | Promise<Response>;
let invalidate: (key: string) => Response | Promise<Response>;
let inspect: (key: string) => Response | Promise<Response>;
function requireValue<T>(value: T | undefined): T { if (value === undefined) throw Error("Missing synthetic fixture"); return value; }
function json(value: unknown, status = 200) { return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } }); }
function rejected(code = "AI_DESIGNER_PURCHASE_QUOTE_CHANGED", status = 409) { return json({ code, message: "Synthetic rejection", retryable: false }, status); }
function urlOf(input: string | URL | Request) { return new URL(input instanceof Request ? input.url : input.toString()); }
function body(options: RequestInit | undefined): Record<string, unknown> {
  if (typeof options?.body !== "string") throw Error("Missing JSON body");
  const value: unknown = JSON.parse(options.body);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Expected object body");
  return value as Record<string, unknown>;
}
function keyOf(options: RequestInit | undefined) { return requireValue(new Headers(options?.headers).get("Idempotency-Key") ?? undefined); }
function reviewData(key: string) { return { idempotencyKey: key, reviewVersion: "d".repeat(64),
  address: { recipient: address.recipient, phone: address.phone, province: address.province, city: address.city, district: address.district, detail: address.detail },
  lines: [{ designVersionId: id(6), variantId: id(9), productName: "原订单夹克", variantName: "M 蓝色", quantity: 1, unitPriceMinor: 1325, shippingFeeMinor: 250, totalMinor: 1575 }],
  totalMinor: 1575, note: "", currency: "CNY", amountUnit: "CNY_fen" }; }
async function server(input: string | URL | Request, options?: RequestInit): Promise<Response> {
  const url = urlOf(input), path = url.pathname;
  if (path.endsWith("purchase-product")) return json({ product });
  if (path.endsWith("purchase-quote")) {
    const quantity = body(options).quantity; if (typeof quantity !== "number") throw Error("Missing quantity");
    const unit = changed ? 1525 : 1325;
    return json({ quote: { designVersionId: id(6), variantId: id(9), quantity, quoteVersion: (changed ? "c" : "b").repeat(64),
      currency: "CNY", amountUnit: "CNY_fen", rules: { version: 1, mode: "fixed", fee_minor: 125, scope: "测试定制范围" },
      basePriceMinor: unit - 125, customizationFeeMinor: 125, unitPriceMinor: unit, subtotalMinor: unit * quantity, shippingFeeMinor: 250,
      totalMinor: unit * quantity + 250, delivery: { minimumDays: null, maximumDays: null, shippingMethod: "快递" }, validity: "revalidate_on_submission" } });
  }
  if (path === "/api/addresses") return json({ items: [changed ? replacement : address], item_limit: 20 });
  if (path === root && options?.method === "GET") return json({ items: [...intents.values()].map(item => ({ idempotencyKey: item.idempotencyKey,
    state: item.state, expiresAt: item.expiresAt, createdAt: at, orderId: item.order?.orderId ?? null })), hasMore: false, nextKey: null });
  if (path === root && options?.method === "POST") { const key = keyOf(options), item = intents.get(key) ?? prepared(key); intents.set(key, item); return json({ intent: item }); }
  if (!path.startsWith(`${root}/`)) throw Error(`Unexpected synthetic path ${path}`);
  const key = requireValue(path.slice(root.length + 1).split("/")[0]);
  if (path.endsWith("/commit")) return commit(key);
  if (path.endsWith("/review")) return review(key);
  if (path.endsWith("/invalidate")) return invalidate(key);
  return inspect(key);
}
function calls(suffix?: string, method?: string) { return fetcher.mock.calls.filter(([input, options]) =>
  (!suffix || urlOf(input).pathname.endsWith(suffix)) && (!method || options?.method === method)); }
function writes() { return calls(undefined, "POST").filter(([input]) => urlOf(input).pathname.startsWith(root)); }
function firstKey() { return keyOf(requireValue(writes()[0])[1]); }
function invalidations() { return calls("/invalidate", "POST"); }
const flush = async () => { await act(async () => { for (let i = 0; i < 140; i++) await Promise.resolve(); }); };
function wrapper({ children }: { children: ReactNode }) { return <ScreenFocusContext.Provider value={focused}>{children}</ScreenFocusContext.Provider>; }
function props() { return { binding: sessionBinding, confirmed, onBack: vi.fn(), onAddresses: vi.fn(), onOrder: vi.fn() }; }
async function open() {
  const input = props(), view = render(<DesignerPurchaseScreen {...input} />, { wrapper }); await flush();
  expect(view.getByText("¥13.25")).toBeTruthy();
  fireEvent.click(view.getByRole("button", { name: productCopy.buy }));
  fireEvent.click(view.getByRole("button", { name: productCopy.confirmPurchase })); await flush();
  expect(view.getByText(/原测试地址/)).toBeTruthy(); return { view, input };
}
async function prepare(view: Awaited<ReturnType<typeof open>>["view"]) {
  fireEvent.click(view.getByRole("button", { name: copy.prepare })); await flush();
  expect(view.getByRole("button", { name: copy.commit })).toBeTruthy();
}
async function submit(view: Awaited<ReturnType<typeof open>>["view"]) { fireEvent.click(view.getByRole("button", { name: copy.commit })); await flush(); }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
beforeEach(() => {
  vi.useFakeTimers(); focused = true; changed = false; sessionBinding = binding; AppState.currentState = "active"; intents.clear();
  commit = () => rejected();
  review = key => { const item = intents.get(key) ?? null; return json({ intent: item, review: item?.state === "prepared" ? reviewData(key) : null }); };
  invalidate = key => { const item = invalidated(key); intents.set(key, item); return json({ intent: item }); };
  inspect = key => json({ intent: intents.get(key) ?? null });
  fetcher.mockReset().mockImplementation(server);
  boundary.client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 12_000 },
    metadata: { platform: "ios", version: "synthetic" }, sessionProvider: {
      readAccessSession: async () => ({ accessToken: "synthetic-token", sessionBinding }), recoverAccessSession: async () => null,
    }, fetchImplementation: fetcher });
});
afterEach(async () => { cleanup(); await flush(); expect(nativeEvents.activity.size).toBe(0); expect(vi.getTimerCount()).toBe(0); vi.useRealTimers(); });

it.each(["AI_DESIGNER_PURCHASE_QUOTE_CHANGED", "AI_DESIGNER_ORDER_INTENT_ADDRESS_UNAVAILABLE"])("requires an exact terminal receipt after prepared commit rejection %s", async code => {
  commit = () => rejected(code);
  const { view } = await open(); await prepare(view); await submit(view);
  expect(view.getByRole("button", { name: productCopy.buy }).hasAttribute("disabled")).toBe(false);
  expect(invalidations()).toHaveLength(1); const call = requireValue(invalidations()[0]);
  expect(urlOf(call[0]).pathname).toBe(`${root}/${firstKey()}/invalidate`); expect(keyOf(call[1])).toBe(firstKey()); expect(body(call[1])).toEqual({});
  expect(writes()).toHaveLength(3); expect(calls("/commit")).toHaveLength(1);
});

it("closes an invalid historical prepared intent only after the user explicitly reviews it", async () => {
  intents.set(id(20), prepared(id(20))); review = () => rejected("AI_DESIGNER_ORDER_INTENT_ADDRESS_UNAVAILABLE");
  const { view } = await open(); expect(writes()).toHaveLength(0);
  fireEvent.click(view.getByRole("button", { name: `${copy.review} ${id(20)}` })); await flush();
  expect(view.getByRole("button", { name: productCopy.buy })).toBeTruthy();
  expect(writes()).toHaveLength(1); expect(keyOf(requireValue(invalidations()[0])[1])).toBe(id(20));
  expect(calls("/commit")).toHaveLength(0);
});

it("keeps a lost invalidation receipt locked and recovers its terminal state with the original-key GET", async () => {
  invalidate = key => { intents.set(key, invalidated(key)); throw Error("Synthetic lost terminal receipt"); };
  const { view } = await open(); await prepare(view); await submit(view);
  expect(invalidations()).toHaveLength(1); expect(view.queryByText(productCopy.buy)).toBeNull(); expect(view.getByText(copy.uncertain)).toBeTruthy();
  const key = firstKey(); fireEvent.click(view.getByRole("button", { name: copy.inspect })); await flush();
  expect(view.getByRole("button", { name: productCopy.buy })).toBeTruthy(); expect(writes()).toHaveLength(3);
  expect(calls(`/${key}`, "GET")).toHaveLength(1);
});

it("shows the original order when the server finds it during invalidation instead of opening a replacement", async () => {
  invalidate = key => { const item = resolved(key); intents.set(key, item); return json({ intent: item }); };
  const { view, input } = await open(); await prepare(view); await submit(view);
  expect(view.getByText(/SYNTHETIC-ORDER/)).toBeTruthy(); expect(view.queryByText(productCopy.buy)).toBeNull();
  expect(writes()).toHaveLength(3); expect(new Set(writes().map(([, options]) => keyOf(options))).size).toBe(1);
  fireEvent.click(view.getByRole("button", { name: productCopy.order })); expect(input.onOrder).toHaveBeenCalledWith(id(12));
});

it("decodes invalidated history and recovers an already-closed key without any invalidation or order POST", async () => {
  intents.set(id(20), invalidated(id(20))); const { view } = await open();
  expect(view.queryByText(copy.historicPending)).toBeNull();
  fireEvent.click(view.getByRole("button", { name: `${copy.inspect} ${id(20)}` })); await flush();
  expect(view.getByRole("button", { name: productCopy.buy })).toBeTruthy(); expect(writes()).toHaveLength(0);
});

it("preserves a still-valid prepared intent and keeps subsequent inspection read-only", async () => {
  invalidate = key => json({ intent: prepared(key) });
  const { view } = await open(); await prepare(view); await submit(view);
  expect(invalidations()).toHaveLength(1); expect(view.queryByText(productCopy.buy)).toBeNull();
  expect(view.getByRole("button", { name: copy.commit })).toBeTruthy();
  fireEvent.click(view.getByRole("button", { name: copy.inspect })); await flush();
  expect(writes()).toHaveLength(3); expect(invalidations()).toHaveLength(1);
  expect(view.getByText(new RegExp(firstKey()))).toBeTruthy();
});

it("retains the original key when the server refuses invalidation", async () => {
  invalidate = () => rejected("AI_DESIGNER_ORDER_INVALIDATION_SCHEMA_REQUIRED", 503);
  const { view } = await open(); await prepare(view); await submit(view);
  expect(view.getByText(copy.uncertain)).toBeTruthy(); expect(view.queryByText(productCopy.buy)).toBeNull();
  fireEvent.click(view.getByRole("button", { name: copy.inspect })); await flush();
  expect(view.getByRole("button", { name: copy.commit })).toBeTruthy(); expect(writes()).toHaveLength(3);
  expect(new Set(writes().map(([, options]) => keyOf(options))).size).toBe(1);
});

it.each([
  ["AI_DESIGNER_ORDER_INTENT_REVIEW_CHANGED", 409], ["UNRECOGNIZED_REJECTION", 409],
  ["AI_DESIGNER_ORDER_INTENT_KEY_CONFLICT", 409], ["AI_DESIGNER_PURCHASE_QUOTE_CHANGED", 503],
  ["ADDRESS_INPUT_INVALID", 409], ["AI_DESIGNER_PURCHASE_QUOTE_CHANGED", 401],
])("does not invalidate or reset on a non-authorizing commit error %s (%i)", async (code, status) => {
  commit = () => rejected(code, status);
  const { view } = await open(); await prepare(view); await submit(view);
  expect(invalidations()).toHaveLength(0); expect(writes()).toHaveLength(2);
  expect(view.queryByText(productCopy.buy)).toBeNull(); expect(view.getByText(copy.uncertain)).toBeTruthy();
});

it("does not treat a lost commit response as authorization to invalidate or create another order", async () => {
  commit = () => { throw Error("Synthetic lost commit response"); };
  const { view } = await open(); await prepare(view); await submit(view);
  expect(invalidations()).toHaveLength(0); expect(view.getByText(copy.uncertain)).toBeTruthy();
  fireEvent.click(view.getByRole("button", { name: copy.inspect })); await flush();
  expect(writes()).toHaveLength(2); expect(view.getByRole("button", { name: copy.commit })).toBeTruthy();
});

it("does not promote a failed result-inspection GET into an invalidation POST", async () => {
  commit = () => { throw Error("Synthetic unknown commit"); }; inspect = () => rejected();
  const { view } = await open(); await prepare(view); await submit(view);
  fireEvent.click(view.getByRole("button", { name: copy.inspect })); await flush();
  expect(invalidations()).toHaveLength(0); expect(writes()).toHaveLength(2);
  expect(view.queryByText(productCopy.buy)).toBeNull(); expect(view.getByText(copy.uncertain)).toBeTruthy();
});

it.each(["AI_DESIGNER_ORDER_ADDRESS_UNAVAILABLE", "AI_DESIGNER_ORDER_STOCK_SHORTAGE"])("asks the server to revalidate an assembly rejection %s without trusting the error as closure", async code => {
  commit = () => rejected(code); invalidate = key => json({ intent: prepared(key) });
  const { view } = await open(); await prepare(view); await submit(view);
  expect(invalidations()).toHaveLength(1); expect(view.queryByText(productCopy.buy)).toBeNull();
  expect(view.getByRole("button", { name: copy.commit })).toBeTruthy();
});

it("rejects a crossed-key terminal receipt and waits for an exact original-key GET", async () => {
  invalidate = () => json({ intent: invalidated(id(99)) });
  const { view } = await open(); await prepare(view); await submit(view);
  expect(view.queryByText(productCopy.buy)).toBeNull(); expect(view.getByText(copy.uncertain)).toBeTruthy();
  const key = firstKey(); intents.set(key, invalidated(key));
  fireEvent.click(view.getByRole("button", { name: copy.inspect })); await flush();
  expect(view.getByRole("button", { name: productCopy.buy })).toBeTruthy(); expect(writes()).toHaveLength(3);
});

it("does not infer closure from a missing GET after a lost invalidation receipt", async () => {
  invalidate = () => { throw Error("Synthetic outcome unknown"); }; inspect = () => json({ intent: null });
  const { view } = await open(); await prepare(view); await submit(view); const key = firstKey();
  fireEvent.click(view.getByRole("button", { name: copy.inspect })); await flush();
  expect(view.queryByText(productCopy.buy)).toBeNull(); expect(writes()).toHaveLength(3);
  expect(view.getByRole("button", { name: copy.retryPrepare })).toBeTruthy();
  fireEvent.click(view.getByRole("button", { name: copy.retryPrepare })); await flush();
  expect(writes()).toHaveLength(4); expect(keyOf(requireValue(writes().at(-1))[1])).toBe(key);
  expect(body(requireValue(writes().at(-1))[1])).toEqual(body(requireValue(writes()[0])[1]));
});

it("does not let a delayed invalidation receipt reset the screen after focus loss", async () => {
  const response = deferred<Response>(); invalidate = key => { intents.set(key, invalidated(key)); return response.promise; };
  const { view, input } = await open(); await prepare(view); await submit(view); const key = firstKey();
  expect(invalidations()).toHaveLength(1);
  focused = false; view.rerender(<DesignerPurchaseScreen {...input} />); await flush();
  await act(async () => { response.resolve(json({ intent: invalidated(key) })); }); await flush();
  expect(view.queryByText(productCopy.buy)).toBeNull();
  focused = true; view.rerender(<DesignerPurchaseScreen {...input} />); await flush();
  expect(view.queryByText(productCopy.buy)).toBeNull(); expect(invalidations()).toHaveLength(1);
  fireEvent.click(view.getByRole("button", { name: copy.inspect })); await flush();
  expect(view.getByRole("button", { name: productCopy.buy })).toBeTruthy(); expect(writes()).toHaveLength(3);
});

it("does not send invalidation when a late commit rejection arrives after focus loss", async () => {
  const response = deferred<Response>(); commit = () => response.promise;
  const { view, input } = await open(); await prepare(view); await submit(view);
  focused = false; view.rerender(<DesignerPurchaseScreen {...input} />); await flush();
  await act(async () => { response.resolve(rejected()); }); await flush();
  focused = true; view.rerender(<DesignerPurchaseScreen {...input} />); await flush();
  expect(invalidations()).toHaveLength(0); expect(writes()).toHaveLength(2); expect(view.queryByText(productCopy.buy)).toBeNull();
});

it("keeps the old terminal response inert across an account remount", async () => {
  const response = deferred<Response>(); invalidate = () => response.promise;
  const { view } = await open(); await prepare(view); await submit(view); const key = firstKey(); view.unmount();
  sessionBinding = "synthetic-invalidation-B"; intents.clear();
  const next = await open(); await prepare(next.view);
  await act(async () => { response.resolve(json({ intent: invalidated(key) })); }); await flush();
  expect(next.view.queryByText(productCopy.buy)).toBeNull(); expect(next.view.getByRole("button", { name: copy.commit })).toBeTruthy();
  expect(invalidations()).toHaveLength(1); expect(writes()).toHaveLength(4);
});

it("locks same-frame double commit while invalidation is outstanding", async () => {
  const response = deferred<Response>(); invalidate = () => response.promise;
  const { view } = await open(); await prepare(view); const button = view.getByRole("button", { name: copy.commit });
  act(() => { fireEvent.click(button); fireEvent.click(button); }); await flush();
  expect(calls("/commit")).toHaveLength(1); expect(invalidations()).toHaveLength(1);
  await act(async () => { response.resolve(json({ intent: invalidated(firstKey()) })); }); await flush();
  expect(writes()).toHaveLength(3); expect(view.getByRole("button", { name: productCopy.buy })).toBeTruthy();
});

it("requires new explicit selection and submission after refreshing price and address", async () => {
  invalidate = key => { changed = true; intents.set(key, invalidated(key)); return json({ intent: invalidated(key) }); };
  const { view } = await open(); await prepare(view); await submit(view); const original = firstKey();
  expect(view.getByText("¥15.25")).toBeTruthy(); expect(writes()).toHaveLength(3);
  fireEvent.click(view.getByRole("button", { name: productCopy.buy }));
  fireEvent.click(view.getByRole("button", { name: productCopy.confirmPurchase })); await flush();
  expect(view.getByText(/新测试地址/)).toBeTruthy(); expect(writes()).toHaveLength(3);
  await prepare(view); const next = requireValue(writes().at(-1));
  expect(keyOf(next[1])).not.toBe(original); expect(body(next[1])).toMatchObject({ addressId: replacement.id,
    lines: [{ designVersionId: id(6), variantId: id(9), quantity: 1, expectedQuoteVersion: "c".repeat(64) }] });
  commit = key => { const item = resolved(key); intents.set(key, item); return json({ intent: item }); };
  expect(calls("/commit")).toHaveLength(1); await submit(view);
  expect(view.getByText(/SYNTHETIC-ORDER/)).toBeTruthy(); expect(calls("/commit")).toHaveLength(2);
  expect(keyOf(requireValue(writes().at(-1))[1])).toBe(keyOf(next[1]));
});

it("recovers a historical invalidation lost receipt through review GET without a repeated POST", async () => {
  intents.set(id(20), prepared(id(20))); let reads = 0;
  review = key => ++reads === 1 ? rejected() : json({ intent: intents.get(key), review: null });
  invalidate = key => { intents.set(key, invalidated(key)); throw Error("Synthetic lost receipt"); };
  const { view } = await open(); fireEvent.click(view.getByRole("button", { name: `${copy.review} ${id(20)}` })); await flush();
  expect(view.getByText(copy.uncertain)).toBeTruthy(); expect(view.queryByText(productCopy.buy)).toBeNull();
  fireEvent.click(view.getByRole("button", { name: copy.review })); await flush();
  expect(view.getByRole("button", { name: productCopy.buy })).toBeTruthy(); expect(writes()).toHaveLength(1);
  expect(calls("/review", "GET")).toHaveLength(2);
});

it("validates invalidation protocol, original key, never-replay policy and session fence", async () => {
  const observe = vi.fn<(path: string, options: Parameters<AgentAppTransport["requestWithMetadata"]>[1]) => void>(); let active = true;
  const transport: AgentAppTransport = { requestWithMetadata<T>(path: string, options: Parameters<AgentAppTransport["requestWithMetadata"]>[1]) {
    observe(path, options); if (!boundary.client) throw Error("Missing synthetic client");
    return boundary.client.requestWithMetadata<T>(path, options);
  } };
  const client = createDesignerOrderClient(transport, () => { if (!active) throw Error("Synthetic session changed"); });
  fetcher.mockResolvedValue(json({ intent: invalidated(id(20)) }));
  await expect(client.invalidate(id(20))).resolves.toMatchObject({ state: "invalidated", idempotencyKey: id(20), order: null });
  expect(observe).toHaveBeenLastCalledWith(`${root}/${id(20)}/invalidate`, expect.objectContaining({ method: "POST", body: {},
    auth: "required", idempotencyKey: id(20), replayPolicy: "never", assertSessionBinding: expect.any(Function) }));
  for (const intent of [null, invalidated(id(21)), { ...invalidated(id(20)), order: resolved(id(20)).order }, { ...invalidated(id(20)), state: "closed" }]) {
    fetcher.mockResolvedValue(json({ intent })); await expect(client.invalidate(id(20))).rejects.toThrow();
  }
  const response = deferred<Response>(); fetcher.mockImplementationOnce(() => response.promise);
  const pending = client.invalidate(id(20));
  const rejectedAfterFence = expect(pending).rejects.toThrow("Synthetic session changed");
  await flush(); active = false; response.resolve(json({ intent: invalidated(id(20)) }));
  await rejectedAfterFence;
});
