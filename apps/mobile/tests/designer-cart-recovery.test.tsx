import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { StrictMode, Suspense, startTransition, useLayoutEffect } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createMobileApiClient, type MobileApiClient } from "../src/platform/network/apiClient.ts";
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus.tsx";
import { useDesignerProduct } from "../src/features/commerce/useDesignerProduct.ts";
import { AppState, nativeEvents } from "./native-test-boundary";
import { designerUuid as id } from "./designer-fixtures.ts";
import type { PropsWithChildren } from "react";

const boundary = vi.hoisted(() => ({ request: vi.fn<MobileApiClient["request"]>(), requestWithMetadata: vi.fn<MobileApiClient["requestWithMetadata"]>() }));
vi.mock("../src/shared/api/mobileApi.ts", () => ({ mobileApi: boundary }));
const binding = "synthetic-designer-cart-binding-A";
const confirmed = { source: { version: 1 as const, accountId: id(1), projectId: id(2), agent: "creative" as const, id: id(3) },
  design: { taskId: id(4), taskVersion: 1, identitySha256: "a".repeat(64) }, confirmationId: id(5), replayed: false };
const context = { designVersionId: id(6), confirmationId: id(5), productId: id(7), storeId: id(8), variants: [{ id: id(9), name: "合成规格" }], variantRequired: true, validity: "quote_required" };
const product = { context, product: { name: "合成定制商品", description: "合成说明", storeName: "合成店铺" } };
const item = { id: id(10), revision: id(11), designVersionId: id(6), generationId: id(3), variantId: id(9), quantity: 1, productName: "合成商品", variantName: "合成规格" };
type Command = { operation: string; idempotencyKey?: string; designVersionId?: string; confirmationId?: string; variantId?: string | null; quantity?: number; expectedQuoteVersion?: string };
const writes: Command[] = [];
let saved = false, loseRead = false, loseWrite = false, rejection = "", readMismatch = false;
let visible = true;
let activeBinding = binding;
let storedItem = item;
const fetcher = vi.fn<typeof response>();
function deferred<T>() { let resolve!: (value:T)=>void; return { promise:new Promise<T>(yes=>{resolve=yes;}), resolve:(value:T)=>resolve(value) }; }
function reply(data: unknown, status = 200) { return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "X-Request-Id": "synthetic-designer-response" } }); }
async function response(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const path = new URL(String(input)).pathname;
  const body: Command = JSON.parse(String(init?.body));
  if (path.endsWith("purchase-product")) return reply({ product: { ...product, context: { ...context, confirmationId: body.confirmationId,
    designVersionId: body.confirmationId === confirmed.confirmationId ? id(6) : id(16) } } });
  if (path.endsWith("purchase-quote")) {
    const quantity = body.quantity ?? 1;
    return reply({ quote: { designVersionId: body.designVersionId, variantId: body.variantId, quantity, quoteVersion: "b".repeat(64), currency: "CNY", amountUnit: "CNY_fen",
      rules: { version: 1, mode: "fixed", fee_minor: 125, scope: "合成范围" }, basePriceMinor: 1200, customizationFeeMinor: 125, unitPriceMinor: 1325,
      subtotalMinor: 1325 * quantity, shippingFeeMinor: 250, totalMinor: 1325 * quantity + 250,
      delivery: { minimumDays: null, maximumDays: null, shippingMethod: "合成快递" }, validity: "revalidate_on_submission" } });
  }
  if (!path.endsWith("purchase-cart")) throw Error("Unexpected synthetic path");
  if (body.operation === "add") {
    writes.push(body);
    if (rejection) return reply({ error: "Synthetic refusal", code: rejection }, rejection === "AI_DESIGNER_CART_SCHEMA_REQUIRED" ? 503 : 409);
    saved = true;
    storedItem = { ...item, designVersionId: body.designVersionId ?? item.designVersionId, variantId: body.variantId ?? item.variantId, quantity: body.quantity ?? item.quantity };
    if (loseWrite) { loseWrite = false; throw Error("Synthetic lost write response"); }
    return reply({ cart: { id: item.id, revision: item.revision } });
  }
  if (body.operation !== "list") throw Error("Unexpected synthetic cart operation");
  if (loseRead) { loseRead = false; throw Error("Synthetic failed authority read"); }
  return reply({ cart: { items: saved ? [{ ...storedItem, ...(readMismatch ? { revision: id(12) } : {}) }] : [] } });
}
function Wrapper({ children }: PropsWithChildren) { return <ScreenFocusContext.Provider value={visible}>{children}</ScreenFocusContext.Provider>; }
beforeEach(() => {
  saved = false; loseRead = false; loseWrite = false; rejection = ""; readMismatch = false; visible = true; writes.length = 0; AppState.currentState = "active"; activeBinding = binding; storedItem = item;
  fetcher.mockReset().mockImplementation(response);
  const client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 1000 },
    metadata: { platform: "ios", version: "synthetic-phase42" }, sessionProvider: { readAccessSession: async () => ({ accessToken: "synthetic-token", sessionBinding: activeBinding }), recoverAccessSession: async () => null }, fetchImplementation: fetcher });
  boundary.request.mockReset().mockImplementation(client.request); boundary.requestWithMetadata.mockReset().mockImplementation(client.requestWithMetadata);
});
afterEach(cleanup);
async function ready() { const hook = renderHook(() => useDesignerProduct(binding, confirmed), { wrapper: Wrapper }); await waitFor(() => expect(hook.result.current.quote?.quantity).toBe(1)); return hook; }
it("confirms one original add after its exact cart authority", async () => {
  const hook = await ready(); await act(() => hook.result.current.add());
  expect(writes).toHaveLength(1); expect(hook.result.current.cartState).toBe("added");
});
it("only queries after an add receipt is verified and its first authority read is lost", async () => {
  const hook = await ready(); loseRead = true; await act(() => hook.result.current.add());
  expect(hook.result.current.cartState).toBe("error"); expect(writes).toHaveLength(1);
  await act(() => hook.result.current.add());
  expect(hook.result.current.cartState).toBe("added"); expect(writes).toHaveLength(1);
});
it.each(["AI_DESIGNER_CART_QUOTE_CHANGED", "AI_DESIGNER_CART_SCHEMA_REQUIRED"])("keeps an earlier unknown original command after later %s", async code => {
  const hook = await ready(); loseWrite = true; await act(() => hook.result.current.add());
  const original = writes[0]; rejection = code; await act(() => hook.result.current.add());
  expect(hook.result.current.cartUncertain).toBe(true); expect(hook.result.current.cartState).toBe("error");
  act(() => hook.result.current.changeQuantity(2)); expect(hook.result.current.quantity).toBe(1);
  rejection = ""; await act(() => hook.result.current.add());
  expect(writes).toHaveLength(3); expect(writes[2]).toEqual(original);
});
it("keeps a verified receipt through an authority mismatch without another add", async () => {
  const hook = await ready(); readMismatch = true; await act(() => hook.result.current.add());
  expect(hook.result.current.cartState).toBe("error"); readMismatch = false;
  await act(() => hook.result.current.add()); expect(writes).toHaveLength(1); expect(hook.result.current.cartState).toBe("added");
});
it("does not let an obsolete add callback send when the same screen becomes visible again", async () => {
  const hook = await ready(), obsolete = hook.result.current.add;
  visible = false; hook.rerender(); visible = true; hook.rerender();
  await waitFor(() => expect(hook.result.current.quote?.quantity).toBe(1));
  await act(() => obsolete()); expect(writes).toHaveLength(0);
});
it("pins original quote primitives while an unknown add waits for explicit retry", async () => {
  const hook = await ready(); loseWrite = true; await act(() => hook.result.current.add());
  const original = writes[0]; if (!hook.result.current.quote) throw Error("Synthetic quote missing");
  hook.result.current.quote.quantity = 2;
  hook.result.current.quote.designVersionId = id(90); hook.result.current.quote.variantId = id(91); hook.result.current.quote.quoteVersion = "c".repeat(64);
  await act(() => hook.result.current.add()); expect(writes[1]).toEqual(original);
});
it("retains a receipt when focus closes during its authority query in a still-mounted hook", async () => {
  const hook = await ready(), held = deferred<Response>();
  fetcher.mockImplementation((input, init) => {
    if (new URL(String(input)).pathname.endsWith("purchase-cart") && JSON.parse(String(init?.body)).operation === "list") return held.promise;
    return response(input, init);
  });
  let operation!: Promise<void>;
  act(() => { operation = hook.result.current.add(); });
  await waitFor(() => expect(fetcher.mock.calls.some((call) => JSON.parse(String(call[1]?.body)).operation === "list")).toBe(true));
  visible = false; hook.rerender(); await act(async () => { held.resolve(reply({ cart: { items: [item] } })); await operation; });
  fetcher.mockImplementation(response); visible = true; hook.rerender();
  await waitFor(() => expect(hook.result.current.quote?.quantity).toBe(1));
  await act(() => hook.result.current.add()); expect(writes).toHaveLength(1); expect(hook.result.current.cartState).toBe("added");
});

it.each(["AI_DESIGNER_CART_QUOTE_CHANGED", "AI_DESIGNER_CART_SCHEMA_REQUIRED"])("allows explicit price refresh after a first exact %s rejection", async code => {
  const hook = await ready(); rejection = code; await act(() => hook.result.current.add());
  expect(hook.result.current.cartState).toBe("rejected"); expect(hook.result.current.cartUncertain).toBe(false);
  expect(hook.result.current.quote).toBeNull(); const originalKey = writes[0]?.idempotencyKey;
  rejection = ""; act(() => hook.result.current.refreshPrice()); await waitFor(() => expect(hook.result.current.quote).not.toBeNull());
  await act(() => hook.result.current.add()); expect(hook.result.current.cartState).toBe("added");
  expect(writes[1]?.idempotencyKey).not.toBe(originalKey);
});
it.each([403, 409, 503])("does not discard an unknown original add after a later generic %s refusal", async status => {
  const hook = await ready(); loseWrite = true; await act(() => hook.result.current.add()); const original = writes[0];
  fetcher.mockImplementation((input, init) => {
    const command: Command = JSON.parse(String(init?.body));
    if (command.operation === "add") { writes.push(command); return Promise.resolve(reply({ code: "OTHER_REFUSAL", message: "Synthetic rejection" }, status)); }
    return response(input, init);
  });
  await act(() => hook.result.current.add()); expect(hook.result.current.cartUncertain).toBe(true);
  fetcher.mockImplementation(response); await act(() => hook.result.current.add());
  expect(writes[2]).toEqual(original); expect(hook.result.current.cartState).toBe("added");
});
it("does not treat a mismatched status and recognized rejection code as proof of absence", async () => {
  const hook = await ready();
  fetcher.mockImplementation((input, init) => {
    const command: Command = JSON.parse(String(init?.body));
    if (command.operation === "add") { writes.push(command); return Promise.resolve(reply({ code: "AI_DESIGNER_CART_QUOTE_CHANGED", message: "Wrong status" }, 503)); }
    return response(input, init);
  });
  await act(() => hook.result.current.add()); expect(hook.result.current.cartState).toBe("error"); expect(hook.result.current.cartUncertain).toBe(true);
  fetcher.mockImplementation(response); await act(() => hook.result.current.add()); expect(writes[1]).toEqual(writes[0]);
});
it("keeps a malformed mutation response unacknowledged and retries the original key", async () => {
  const hook = await ready();
  fetcher.mockImplementation(async (input, init) => {
    const command: Command = JSON.parse(String(init?.body));
    const result = await response(input, init);
    return command.operation === "add" ? reply({ cart: { id: item.id, revision: "not-a-uuid" } }) : result;
  });
  await act(() => hook.result.current.add()); expect(hook.result.current.cartState).toBe("error");
  expect(fetcher.mock.calls.some(call => JSON.parse(String(call[1]?.body)).operation === "list")).toBe(false);
  fetcher.mockImplementation(response); await act(() => hook.result.current.add()); expect(writes[1]).toEqual(writes[0]);
  expect(hook.result.current.cartState).toBe("added");
});
it.each(["absent", "wrong-design", "wrong-variant", "wrong-quantity", "duplicate"])("retains an exact receipt after %s authority without issuing another add", async kind => {
  const hook = await ready();
  fetcher.mockImplementation((input, init) => {
    const command: Command = JSON.parse(String(init?.body));
    if (command.operation !== "list") return response(input, init);
    const changed = { ...item, ...(kind === "wrong-design" ? { designVersionId: id(99) } : {}),
      ...(kind === "wrong-variant" ? { variantId: id(99) } : {}), ...(kind === "wrong-quantity" ? { quantity: 2 } : {}) };
    return Promise.resolve(reply({ cart: { items: kind === "absent" ? [] : kind === "duplicate" ? [item, item] : [changed] } }));
  });
  await act(() => hook.result.current.add()); expect(hook.result.current.cartState).toBe("error");
  fetcher.mockImplementation(response); await act(() => hook.result.current.add());
  expect(writes).toHaveLength(1); expect(hook.result.current.cartState).toBe("added");
});
it("serializes same-frame repeated add callbacks and keeps controls locked until authority", async () => {
  const hook = await ready(), held = deferred<Response>();
  fetcher.mockImplementation((input, init) => JSON.parse(String(init?.body)).operation === "list" ? held.promise : response(input, init));
  let first!: Promise<void>, duplicate!: Promise<void>;
  act(() => { first = hook.result.current.add(); duplicate = hook.result.current.add(); hook.result.current.changeQuantity(2); hook.result.current.refreshPrice(); });
  await waitFor(() => expect(writes).toHaveLength(1)); expect(hook.result.current.quantity).toBe(1);
  await act(async () => { held.resolve(reply({ cart: { items: [item] } })); await first; await duplicate; });
  expect(hook.result.current.cartState).toBe("added"); await act(() => hook.result.current.add()); expect(writes).toHaveLength(1);
});
it("retains an acknowledged operation across background without automatically replaying the write", async () => {
  const hook = await ready(); loseRead = true; await act(() => hook.result.current.add());
  act(() => { AppState.currentState = "background"; nativeEvents.activity.forEach(callback => callback("background")); });
  const old = hook.result.current.add;
  act(() => { AppState.currentState = "active"; nativeEvents.activity.forEach(callback => callback("active")); });
  await waitFor(() => expect(hook.result.current.quote).not.toBeNull()); await act(() => old()); expect(writes).toHaveLength(1);
  await act(() => hook.result.current.add()); expect(writes).toHaveLength(1); expect(hook.result.current.cartState).toBe("added");
});
it("isolates pending intent and callbacks across account A to B to A", async () => {
  const second = { ...confirmed, confirmationId: id(65), source: { ...confirmed.source, accountId: id(61), projectId: id(62), id: id(63) }, design: { ...confirmed.design, taskId: id(64) } };
  const hook = renderHook(({ session, value }) => useDesignerProduct(session, value), { initialProps: { session: binding, value: confirmed }, wrapper: Wrapper });
  await waitFor(() => expect(hook.result.current.quote).not.toBeNull()); loseWrite = true; await act(() => hook.result.current.add());
  const old = hook.result.current, original = writes[0];
  activeBinding = "synthetic-designer-cart-binding-B"; hook.rerender({ session: activeBinding, value: second });
  await waitFor(() => expect(hook.result.current.quote).not.toBeNull()); expect(hook.result.current.cartUncertain).toBe(false);
  await act(() => old.add()); expect(writes).toHaveLength(1);
  activeBinding = binding; hook.rerender({ session: binding, value: confirmed }); await waitFor(() => expect(hook.result.current.quote).not.toBeNull());
  await act(() => old.add()); expect(writes).toHaveLength(1);
  await act(() => hook.result.current.add()); expect(writes[1]?.idempotencyKey).not.toBe(original?.idempotencyKey);
});
it("isolates a confirmation change and cannot restore the old confirmation's callback", async () => {
  const second = { ...confirmed, confirmationId: id(15), source: { ...confirmed.source, id: id(13) }, design: { ...confirmed.design, taskId: id(14), taskVersion: 2 } };
  const hook = renderHook(({ value }) => useDesignerProduct(binding, value), { initialProps: { value: confirmed }, wrapper: Wrapper });
  await waitFor(() => expect(hook.result.current.quote).not.toBeNull()); loseWrite = true; await act(() => hook.result.current.add());
  const old = hook.result.current; hook.rerender({ value: second });
  await waitFor(() => expect(hook.result.current.quote?.designVersionId).toBe(id(16)));
  await act(() => old.add()); expect(writes).toHaveLength(1);
  await act(() => hook.result.current.add()); expect(writes[1]?.designVersionId).toBe(id(16)); expect(writes[1]?.idempotencyKey).not.toBe(writes[0]?.idempotencyKey);
  hook.rerender({ value: confirmed }); await waitFor(() => expect(hook.result.current.quote?.designVersionId).toBe(id(6)));
  await act(() => old.add()); expect(writes).toHaveLength(2);
});
it("keeps the credential binding fence when the provider changes before the screen commits", async () => {
  const hook = await ready(); activeBinding = "synthetic-provider-B"; await act(() => hook.result.current.add());
  expect(writes).toHaveLength(0); expect(hook.result.current.cartUncertain).toBe(true);
});
it("does not accept a late old-account read or let its finally unlock the new account's request", async () => {
  const secondConfirmation = { ...confirmed, confirmationId: id(65), source: { ...confirmed.source, accountId: id(61), projectId: id(62), id: id(63) }, design: { ...confirmed.design, taskId: id(64) } };
  const hook = renderHook(({ session, value }) => useDesignerProduct(session, value), { initialProps: { session: binding, value: confirmed }, wrapper: Wrapper });
  await waitFor(() => expect(hook.result.current.quote).not.toBeNull()); const first = deferred<Response>(), second = deferred<Response>(); let reads = 0;
  fetcher.mockImplementation((input, init) => JSON.parse(String(init?.body)).operation === "list" ? (++reads === 1 ? first.promise : second.promise) : response(input, init));
  let oldOperation!: Promise<void>; act(() => { oldOperation = hook.result.current.add(); }); await waitFor(() => expect(reads).toBe(1));
  activeBinding = "synthetic-new-account"; hook.rerender({ session: activeBinding, value: secondConfirmation }); await waitFor(() => expect(hook.result.current.quote).not.toBeNull());
  let newOperation!: Promise<void>; act(() => { newOperation = hook.result.current.add(); }); await waitFor(() => expect(reads).toBe(2));
  await act(async () => { first.resolve(reply({ cart: { items: [item] } })); await oldOperation; });
  expect(hook.result.current.cartState).toBe("adding"); await act(() => hook.result.current.add()); expect(writes).toHaveLength(2);
  await act(async () => { second.resolve(reply({ cart: { items: [storedItem] } })); await newOperation; }); expect(hook.result.current.cartState).toBe("added");
});
it("supports StrictMode replay and invalidates a ready callback after a same-identity remount", async () => {
  const hook = renderHook(() => useDesignerProduct(binding, confirmed), { wrapper: StrictMode });
  await waitFor(() => expect(hook.result.current.quote).not.toBeNull()); const old = hook.result.current;
  hook.unmount(); const fresh = await ready();
  await act(() => old.add()); expect(writes).toHaveLength(0);
  await act(() => fresh.result.current.add()); expect(writes).toHaveLength(1); expect(fresh.result.current.cartState).toBe("added");
});
type Hook = ReturnType<typeof useDesignerProduct>;
it.each(["receipt", "unknown"])("retains the original %s through same-owner Suspense hide and reveal while invalidating the previous visit", async phase => {
  const observed = vi.fn<(value: Hook) => void>(), waiting = new Promise<void>(() => {});
  function Probe({ suspend }: { suspend: boolean }) {
    const value = useDesignerProduct(binding, confirmed);
    useLayoutEffect(() => { observed(value); });
    if (suspend) throw waiting;
    return null;
  }
  const element = (suspend: boolean) => <Suspense fallback={<span>Waiting</span>}><Probe suspend={suspend} /></Suspense>;
  const view = render(element(false)); await waitFor(() => expect(observed.mock.lastCall?.[0].quote).toBeTruthy());
  const current = () => { const value = observed.mock.lastCall?.[0]; if (!value) throw Error("No committed hook"); return value; };
  if (phase === "receipt") loseRead = true; else loseWrite = true;
  await act(() => current().add()); const old = current(); expect(old.cartState).toBe("error");
  view.rerender(element(true)); view.rerender(element(false)); await waitFor(() => expect(current().quote).toBeTruthy());
  await act(() => old.add()); expect(writes).toHaveLength(1);
  await act(() => current().add()); expect(writes).toHaveLength(phase === "receipt" ? 1 : 2); expect(current().cartState).toBe("added");
  if (phase === "unknown") expect(writes[1]).toEqual(writes[0]);
});
it("does not let an uncommitted confirmation render adopt the committed owner's pending operation", async () => {
  const committed = vi.fn<(value: Hook) => void>(), rendered = vi.fn<(value: Hook, second: boolean) => void>(), waiting = new Promise<void>(() => {});
  const otherConfirmation = { ...confirmed, confirmationId: id(15) };
  function Probe({ second }: { second: boolean }) {
    const value = useDesignerProduct(binding, second ? otherConfirmation : confirmed);
    rendered(value, second); useLayoutEffect(() => { committed(value); });
    if (second) throw waiting;
    return null;
  }
  const element = (second: boolean) => <Suspense fallback={<span>Waiting</span>}><Probe second={second} /></Suspense>;
  const view = render(element(false)); await waitFor(() => expect(committed.mock.lastCall?.[0].quote).toBeTruthy());
  const old = committed.mock.lastCall![0]; loseRead = true; await act(() => old.add());
  act(() => startTransition(() => view.rerender(element(true))));
  const staged = rendered.mock.calls.filter(call => call[1]).at(-1)?.[0]; expect(staged).toBeTruthy();
  await act(() => staged!.add()); expect(writes).toHaveLength(1);
  view.rerender(element(false)); await waitFor(() => expect(committed.mock.lastCall?.[0].quote).toBeTruthy());
  await act(() => committed.mock.lastCall![0].add()); expect(writes).toHaveLength(1); expect(committed.mock.lastCall?.[0].cartState).toBe("added");
});
it("keeps the original key when focus closes before a late explicit write rejection can be accepted", async () => {
  const hook = await ready(), held = deferred<Response>();
  fetcher.mockImplementation((input, init) => {
    const command: Command = JSON.parse(String(init?.body));
    if (command.operation === "add") { writes.push(command); return held.promise; }
    return response(input, init);
  });
  let operation!: Promise<void>; act(() => { operation = hook.result.current.add(); }); await waitFor(() => expect(writes).toHaveLength(1));
  visible = false; hook.rerender(); await act(async () => { held.resolve(reply({ code: "AI_DESIGNER_CART_QUOTE_CHANGED", message: "Late refusal" }, 409)); await operation; });
  fetcher.mockImplementation(response); visible = true; hook.rerender(); await waitFor(() => expect(hook.result.current.quote).not.toBeNull());
  expect(hook.result.current.cartUncertain).toBe(true); await act(() => hook.result.current.add()); expect(writes[1]).toEqual(writes[0]);
});
