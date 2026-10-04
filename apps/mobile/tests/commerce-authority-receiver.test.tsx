import { Suspense, StrictMode, startTransition, type ReactNode } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, expectTypeOf, it, vi } from "vitest";
import { createMobileApiClient, type MobileApiClient, type MobileApiRequestOptions } from "../src/platform/network/apiClient.ts";
import type { CommerceAddress, CommerceAddressInput } from "../src/shared/commerce/commerceTypes.ts";
import type { CommerceMutationRepository } from "../src/shared/commerce/commerceSessionRepository.ts";
import { assertAddressMutationAuthority } from "../src/shared/commerce/commerceMutationAuthority.ts";
import { useCommerceAddresses } from "../src/features/commerce/useCommerceReads.ts";
import { useCommerceMutationController } from "../src/features/commerce/useCommerceMutationController.ts";
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus.tsx";
import { AppState, nativeEvents } from "./native-test-boundary";
import { usePublicProductCart } from "../src/features/market/usePublicProductCart.ts";
import type { PublicProduct } from "../src/shared/catalog/publicCatalogTypes.ts";
import type { CommerceAuthorityReceiver } from "../src/shared/commerce/commerceMutationReceiver.ts";
import { useMobileSession, type MobileSessionOperation, type MobileSessionStatus } from "../src/platform/auth/MobileSessionProvider.tsx";

const boundary = vi.hoisted(() => ({ client: null as MobileApiClient | null, binding: "synthetic-commerce-receiver-account-A" as string | null,
  operation: null as MobileSessionOperation, status: "authenticated" as MobileSessionStatus, accountRead: "ready" as "ready" | "loading" | "offline", accountStatus: "active" }));
vi.mock("../src/shared/api/mobileApi.ts", () => ({ mobileApi: {
  request<T>(path: string, options?: MobileApiRequestOptions) { if (!boundary.client) throw Error("Missing test client"); return boundary.client.request<T>(path, options); },
  requestWithMetadata<T>(path: string, options?: MobileApiRequestOptions) { if (!boundary.client) throw Error("Missing test client"); return boundary.client.requestWithMetadata<T>(path, options); },
} }));
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid" } }));
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => ({ status: boundary.status, operation: boundary.operation,
  sessionBinding: boundary.binding, accountRead: { status: boundary.accountRead }, account: { profile: { accountStatus: boundary.accountStatus } }, verify: vi.fn() }) }));
type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
const fetcher = vi.fn<Fetch>();
const input: CommerceAddressInput = { recipient: "Synthetic", phone: "13800000000", province: "Synthetic", city: "Synthetic", district: "", detail: "Synthetic fixture only", isDefault: true };
const wire = { id: "96000000-0000-4000-8000-000000000001", ...input, isDefault: undefined, is_default: true,
  created_at: "2026-10-05T00:00:00.123Z", updated_at: "2026-10-05T00:00:00.123Z" };
function response(data: unknown, status = 200, key?: string) { return new Response(JSON.stringify(data), { status, headers: {
  "Content-Type": "application/json", "X-Request-Id": "synthetic-receiver", ...(key ? { "X-Idempotency-Key": key, "X-Idempotency-Replayed": "false" } : {}),
} }); }
const list = (items: readonly typeof wire[] = []) => response({ items, item_limit: 20 });
const key = (options?: RequestInit) => new Headers(options?.headers).get("Idempotency-Key") ?? "";
const writes = () => fetcher.mock.calls.filter(([, options]) => options?.method !== "GET");
const receipt: Fetch = async (_url, options) => response(wire, 201, key(options));
const settle = async () => { for (let n = 0; n < 50; n++) await Promise.resolve(); };
const flush = () => act(settle);
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes; }); return { promise, resolve }; }
type Addresses = ReturnType<typeof useCommerceAddresses>;
type Mutation = ReturnType<typeof useCommerceMutationController<"addresses">>;
function command(accept: Addresses["acceptAuthoritative"]) {
  let written: CommerceAddress | null = null;
  return { operation: "commerce-address-create" as const, fingerprint: JSON.stringify(input), successMessage: "Synthetic confirmed address",
    mutate: async (id: string, repository: CommerceMutationRepository) => { written = await repository.createAddress(input, id); },
    readAuthority: (repository: CommerceMutationRepository) => repository.listAddresses(),
    verifyAuthority: (authority: readonly CommerceAddress[]) => assertAddressMutationAuthority(input, written, authority, "create"),
    // Original API consumes this callback on baseline. The repaired controller
    // must use its current committed receiver instead of this frozen closure.
    acceptAuthority: accept,
  };
}
function mount(strict = false) {
  let latest: { addresses: Addresses; mutation: Mutation } | null = null;
  const blocker = new Promise<void>(() => {});
  function Probe({ suspended }: { suspended: boolean }) {
    const session = useMobileSession();
    const addresses = useCommerceAddresses();
    const mutation = useCommerceMutationController(session.sessionBinding, addresses.authorityReceiver);
    latest = { addresses, mutation };
    if (suspended) throw blocker;
    return <output data-testid="addresses">{addresses.state.status === "content" ? addresses.state.data.map(item => item.id).join(",") : addresses.state.status}</output>;
  }
  function Tree({ children }: { children: ReactNode }) { return strict ? <StrictMode>{children}</StrictMode> : children; }
  let focused = true;
  const tree = (suspended: boolean) => <Tree><ScreenFocusContext.Provider value={focused}><Suspense fallback={<span>Suspended</span>}><Probe suspended={suspended} /></Suspense></ScreenFocusContext.Provider></Tree>;
  const view = render(tree(false));
  const current = () => { if (!latest) throw Error("No committed probe"); return latest; };
  return { view, current, hide: () => view.rerender(tree(true)), reveal: () => view.rerender(tree(false)),
    focus: (value: boolean) => { focused = value; view.rerender(tree(false)); }, rerender: () => view.rerender(tree(false)) };
}
beforeEach(() => {
  boundary.binding = "synthetic-commerce-receiver-account-A"; boundary.operation = null; boundary.status = "authenticated";
  boundary.accountRead = "ready"; boundary.accountStatus = "active"; AppState.currentState = "active";
  fetcher.mockReset().mockRejectedValue(new TypeError("Synthetic unknown write"));
  boundary.client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 12000 },
    metadata: { platform: "ios", version: "synthetic-phase36" }, sessionProvider: {
      readAccessSession: async () => boundary.binding ? { accessToken: "synthetic-only", sessionBinding: boundary.binding } : null, recoverAccessSession: async () => null,
    }, fetchImplementation: fetcher });
});
afterEach(() => { cleanup(); expect(nativeEvents.activity.size).toBe(0); });

it("binds address and cart receivers and commands to distinct authority types", () => {
  expectTypeOf<CommerceAuthorityReceiver<"addresses">>().not.toExtend<CommerceAuthorityReceiver<"cart">>();
  type AddressCommand = Parameters<Mutation["execute"]>[0];
  expectTypeOf<AddressCommand["operation"]>().toEqualTypeOf<"commerce-address-create" | "commerce-address-update" | "commerce-address-delete">();
  expectTypeOf<Awaited<ReturnType<AddressCommand["readAuthority"]>>>().toEqualTypeOf<readonly CommerceAddress[]>();
});

it("updates the actual address read hook only after receipt and matching authority", async () => {
  fetcher.mockResolvedValueOnce(list()).mockImplementationOnce(receipt).mockResolvedValueOnce(list([wire]));
  const h = mount(); await flush();
  await act(async () => { expect(await h.current().mutation.execute(command(h.current().addresses.acceptAuthoritative))).toBe("success"); });
  expect(h.view.getByTestId("addresses").textContent).toBe(wire.id); expect(writes()).toHaveLength(1);
});

it("does not claim success when its exact GET receiver was replaced during the read", async () => {
  const pending = deferred<Response>();
  fetcher.mockResolvedValueOnce(list()).mockImplementationOnce(receipt).mockReturnValueOnce(pending.promise).mockResolvedValueOnce(list());
  const h = mount(); await flush(); let work!: Promise<string>;
  act(() => { work = h.current().mutation.execute(command(h.current().addresses.acceptAuthoritative)); }); await flush();
  act(() => h.current().addresses.retry()); await flush(); expect(h.view.getByTestId("addresses").textContent).toBe("empty");
  await act(async () => { pending.resolve(list([wire])); expect(await work).toBe("failure"); });
  expect(h.current().mutation.canRetrySameKey).toBe(true); expect(writes()).toHaveLength(1);
  fetcher.mockResolvedValueOnce(list([wire]));
  await act(async () => { expect(await h.current().mutation.retry()).toBe("success"); });
  expect(h.view.getByTestId("addresses").textContent).toBe(wire.id); expect(writes()).toHaveLength(1);
});

it.each(["unknown", "received"] as const)("uses a new committed read receiver after Suspense with the %s original operation", async stage => {
  fetcher.mockResolvedValueOnce(list());
  const h = mount(); await flush(); const old = h.current(), original = command(old.addresses.acceptAuthoritative);
  if (stage === "received") fetcher.mockImplementationOnce(receipt);
  await act(async () => { expect(await old.mutation.execute(original)).toBe("failure"); });
  const originalKey = key(writes()[0]?.[1]); expect(originalKey).not.toBe("");
  h.hide(); fetcher.mockResolvedValueOnce(list()); h.reveal(); await flush();
  expect(h.view.getByTestId("addresses").textContent).toBe("empty");
  expect(h.current().mutation.canRetrySameKey).toBe(true);
  if (stage === "unknown") fetcher.mockImplementationOnce(receipt);
  fetcher.mockResolvedValueOnce(list([wire]));
  await act(async () => { expect(await h.current().mutation.retry()).toBe("success"); });
  expect(h.view.getByTestId("addresses").textContent).toBe(wire.id);
  expect(writes().map(([, options]) => key(options))).toEqual(stage === "unknown" ? [originalKey, originalKey] : [originalKey]);
  const before = fetcher.mock.calls.length;
  await act(async () => { expect(await old.mutation.retry()).toBe("failure"); old.addresses.acceptAuthoritative([]); });
  expect(fetcher).toHaveBeenCalledTimes(before); expect(h.view.getByTestId("addresses").textContent).toBe(wire.id);
});

it("does not let a delayed empty first read replace newly accepted mutation authority", async () => {
  fetcher.mockResolvedValueOnce(list()); const h = mount(); await flush();
  await act(async () => { await h.current().mutation.execute(command(h.current().addresses.acceptAuthoritative)); });
  h.hide(); const first = deferred<Response>(); fetcher.mockReturnValueOnce(first.promise); h.reveal(); await flush();
  fetcher.mockImplementationOnce(receipt).mockResolvedValueOnce(list([wire]));
  await act(async () => { expect(await h.current().mutation.retry()).toBe("success"); });
  await act(async () => { first.resolve(list()); await settle(); });
  expect(h.view.getByTestId("addresses").textContent).toBe(wire.id); expect(writes()).toHaveLength(2);
});

it.each(["focus", "background"] as const)("keeps an unknown command through %s without automatic write or old callbacks", async mode => {
  fetcher.mockResolvedValueOnce(list()); const h = mount(); await flush(); const old = h.current().mutation;
  await act(async () => { await old.execute(command(h.current().addresses.acceptAuthoritative)); });
  const originalKey = key(writes()[0]?.[1]);
  if (mode === "focus") h.focus(false); else act(() => { AppState.currentState = "background"; nativeEvents.activity.forEach(fn => fn("background")); });
  await act(async () => { expect(await old.retry()).toBe("failure"); }); expect(writes()).toHaveLength(1);
  if (mode === "focus") h.focus(true); else act(() => { AppState.currentState = "active"; nativeEvents.activity.forEach(fn => fn("active")); });
  await flush(); expect(writes()).toHaveLength(1);
  fetcher.mockImplementationOnce(receipt).mockResolvedValueOnce(list([wire]));
  await act(async () => { expect(await h.current().mutation.retry()).toBe("success"); });
  expect(writes().map(([, options]) => key(options))).toEqual([originalKey, originalKey]);
});

it("publishes a definite refusal before its optional refresh so leaving cannot strand busy state", async () => {
  const refresh = deferred<Response>();
  fetcher.mockResolvedValueOnce(list()).mockResolvedValueOnce(response({ code: "SYNTHETIC_CONFLICT", message: "Synthetic refusal" }, 409)).mockReturnValueOnce(refresh.promise);
  const h = mount(); await flush(); let work!: Promise<string>;
  act(() => { work = h.current().mutation.execute(command(h.current().addresses.acceptAuthoritative)); }); await flush();
  h.focus(false); h.focus(true); await flush();
  expect(h.current().mutation.busy).toBe(false); expect(h.current().mutation.canRetrySameKey).toBe(false);
  fetcher.mockImplementationOnce(receipt).mockResolvedValueOnce(list([wire]));
  await act(async () => { expect(await h.current().mutation.execute(command(h.current().addresses.acceptAuthoritative))).toBe("success"); });
  await act(async () => { refresh.resolve(list()); expect(await work).toBe("failure"); });
  expect(h.view.getByTestId("addresses").textContent).toBe(wire.id); expect(writes()).toHaveLength(2);
});

it.each(["receipt", "authority"] as const)("never releases an acknowledged command because COMMERCE_AUTHORITY_MISMATCH came from %s", async mismatch => {
  const wrong = { ...wire, detail: "Synthetic different field" };
  fetcher.mockResolvedValueOnce(list()).mockImplementationOnce(async (_url, options) => response(mismatch === "receipt" ? wrong : wire, 201, key(options))).mockResolvedValueOnce(list([wrong]));
  const h = mount(); await flush();
  await act(async () => { expect(await h.current().mutation.execute(command(h.current().addresses.acceptAuthoritative))).toBe("failure"); });
  expect(h.current().mutation.feedback).toMatchObject({ status: "failure", code: "COMMERCE_AUTHORITY_MISMATCH", retryPolicy: "same-key", authorityRefreshed: false });
  expect(h.current().mutation.reset()).toBe(false); expect(h.view.getByTestId("addresses").textContent).toBe("empty");
  fetcher.mockResolvedValueOnce(list([wrong]));
  await act(async () => { expect(await h.current().mutation.retry()).toBe("failure"); });
  expect(writes()).toHaveLength(1); expect(h.current().mutation.canRetrySameKey).toBe(true);
});

it("keeps a committed unknown command through an uncommitted Suspense transition", async () => {
  fetcher.mockResolvedValueOnce(list()); const h = mount(true); await flush();
  const committed = h.current(); await act(async () => { await committed.mutation.execute(command(committed.addresses.acceptAuthoritative)); });
  const original = key(writes()[0]?.[1]); act(() => startTransition(h.hide));
  expect(h.view.getByTestId("addresses").textContent).toBe("empty"); expect(writes()).toHaveLength(1);
  h.reveal(); await flush(); fetcher.mockImplementationOnce(receipt).mockResolvedValueOnce(list([wire]));
  await act(async () => { expect(await h.current().mutation.retry()).toBe("success"); });
  expect(writes().map(([, options]) => key(options))).toEqual([original, original]);
});

it("does not revive a formerly effective command after the account changes A-B-A", async () => {
  fetcher.mockResolvedValueOnce(list()); const h = mount(); await flush(); const old = h.current();
  await act(async () => { await old.mutation.execute(command(old.addresses.acceptAuthoritative)); });
  const oldKey = key(writes()[0]?.[1]);
  boundary.binding = "synthetic-commerce-receiver-account-B"; fetcher.mockResolvedValueOnce(list()); h.rerender(); await flush();
  boundary.binding = "synthetic-commerce-receiver-account-A"; fetcher.mockResolvedValueOnce(list()); h.rerender(); await flush();
  const before = fetcher.mock.calls.length;
  await act(async () => { expect(await old.mutation.retry()).toBe("failure"); expect(await old.mutation.execute(command(old.addresses.acceptAuthoritative))).toBe("failure"); });
  expect(fetcher).toHaveBeenCalledTimes(before); expect(h.current().mutation.canRetrySameKey).toBe(false);
  fetcher.mockImplementationOnce(receipt).mockResolvedValueOnce(list([wire]));
  await act(async () => { expect(await h.current().mutation.execute(command(h.current().addresses.acceptAuthoritative))).toBe("success"); });
  expect(key(writes()[1]?.[1])).not.toBe(oldKey);
});

it.each(["unknown", "received"] as const)("preserves the %s original command while the same account temporarily verifies", async mode => {
  fetcher.mockResolvedValueOnce(list()); const h = mount(); await flush(); const old = h.current();
  if (mode === "received") fetcher.mockImplementationOnce(receipt);
  await act(async () => { expect(await old.mutation.execute(command(old.addresses.acceptAuthoritative))).toBe("failure"); });
  const originalKey = key(writes()[0]?.[1]);
  boundary.operation = "verify"; h.rerender(); await flush(); const blocked = h.current().mutation;
  const before = fetcher.mock.calls.length;
  await act(async () => { expect(await old.mutation.retry()).toBe("failure"); expect(await blocked.retry()).toBe("failure"); expect(await blocked.execute(command(h.current().addresses.acceptAuthoritative))).toBe("failure"); });
  expect(fetcher).toHaveBeenCalledTimes(before);
  boundary.operation = null; fetcher.mockResolvedValueOnce(list()); h.rerender(); await flush();
  expect(h.current().mutation.canRetrySameKey).toBe(true);
  await act(async () => { expect(await blocked.retry()).toBe("failure"); expect(await old.mutation.retry()).toBe("failure"); });
  if (mode === "unknown") fetcher.mockImplementationOnce(receipt);
  fetcher.mockResolvedValueOnce(list([wire]));
  await act(async () => { expect(await h.current().mutation.retry()).toBe("success"); });
  expect(h.view.getByTestId("addresses").textContent).toBe(wire.id);
  expect(writes().map(([, options]) => key(options))).toEqual(mode === "unknown" ? [originalKey, originalKey] : [originalKey]);
});

const product: PublicProduct = { id: "96000000-0000-4000-8000-000000000011", storeId: null, name: "Synthetic product", category: "product", resourceType: "product",
  description: null, coverUrl: null, gallery: [], basePrice: 10, currency: "CNY", deliveryDays: { minimum: 1, maximum: 2 }, afterSalesSummary: "",
  shipping: { method: "Synthetic", fee: 0 }, priceVersion: "synthetic", priceUpdatedAt: wire.created_at, customizable: true, metadata: {}, variants: [], store: null };
const cartWire = { id: "96000000-0000-4000-8000-000000000012", product_id: product.id, variant_id: null, quantity: 1, customization: {}, products: null,
  created_at: wire.created_at, updated_at: wire.updated_at };
const cartList = (items: readonly typeof cartWire[] = []) => response({ items, item_limit: 50, cart_version: "synthetic-cart-version" });
it.each(["unknown", "received"] as const)("restores the actual public-product cart after Suspense with a %s original add", async mode => {
  let latest: ReturnType<typeof usePublicProductCart> | null = null; const blocker = new Promise<void>(() => {});
  function Product({ hidden }: { hidden: boolean }) { const value = usePublicProductCart(product); latest = value;
    if (hidden) throw blocker;
    return <output data-testid="cart">{value.existingItem?.id ?? value.cart.state.status}</output>;
  }
  const tree = (hidden: boolean) => <Suspense fallback={<span>Suspended</span>}><Product hidden={hidden} /></Suspense>;
  const current = () => { if (!latest) throw Error("No product controller"); return latest; };
  fetcher.mockResolvedValueOnce(cartList()); const view = render(tree(false)); await flush();
  if (mode === "received") fetcher.mockImplementationOnce(async (_url, options) => response(cartWire, 201, key(options)));
  await act(async () => { expect(await current().add()).toBe("failure"); });
  const originalKey = key(writes()[0]?.[1]); view.rerender(tree(true));
  fetcher.mockResolvedValueOnce(cartList()); view.rerender(tree(false)); await flush(); expect(view.getByTestId("cart").textContent).toBe("empty");
  if (mode === "unknown") fetcher.mockImplementationOnce(async (_url, options) => response(cartWire, 201, key(options)));
  fetcher.mockResolvedValueOnce(cartList([cartWire]));
  await act(async () => { expect(await current().retryMutation()).toBe("success"); });
  expect(view.getByTestId("cart").textContent).toBe(cartWire.id);
  expect(writes().map(([, options]) => key(options))).toEqual(mode === "unknown" ? [originalKey, originalKey] : [originalKey]);
});

it.each(["update-profile", "verify", "refresh", "offline"] as const)("retains the actual product add acknowledgement during same-account %s", async reason => {
  const observed: { value: ReturnType<typeof usePublicProductCart> | null } = { value: null };
  function Product() { const value = usePublicProductCart(product); observed.value = value;
    return <output data-testid="cart">{value.existingItem?.id ?? value.cart.state.status}</output>; }
  const current = () => { if (!observed.value) throw Error("Missing product"); return observed.value; };
  fetcher.mockResolvedValueOnce(cartList()); const view = render(<Product />); await flush();
  fetcher.mockImplementationOnce(async (_url, options) => response(cartWire, 201, key(options)));
  await act(async () => { expect(await current().add()).toBe("failure"); });
  const originalKey = key(writes()[0]?.[1]); const old = current();
  if (reason === "offline") boundary.accountRead = "offline";
  else { boundary.operation = reason; boundary.accountRead = "loading"; }
  view.rerender(<Product />); await flush(); const blocked = current();
  const before = fetcher.mock.calls.length;
  await act(async () => { expect(await old.retryMutation()).toBe("failure"); expect(await blocked.retryMutation()).toBe("failure"); expect(await blocked.add()).toBe("failure"); });
  expect(fetcher).toHaveBeenCalledTimes(before);
  boundary.operation = null; boundary.accountRead = "ready";
  fetcher.mockResolvedValueOnce(cartList()); view.rerender(<Product />); await flush();
  expect(writes()).toHaveLength(1);
  expect(current().mutation.canRetrySameKey).toBe(true); fetcher.mockResolvedValueOnce(cartList([cartWire]));
  await act(async () => { expect(await current().retryMutation()).toBe("success"); });
  expect(view.getByTestId("cart").textContent).toBe(cartWire.id);
  expect(writes().map(([, options]) => key(options))).toEqual([originalKey]);
});

it.each(["deleted", "signed-out"] as const)("does not use raw owner identity as authorization when %s", async mode => {
  fetcher.mockResolvedValueOnce(list()); const h = mount(); await flush(); const old = h.current();
  await act(async () => { await old.mutation.execute(command(old.addresses.acceptAuthoritative)); });
  if (mode === "deleted") boundary.accountStatus = "deleted";
  else { boundary.status = "signed-out"; boundary.binding = null; }
  h.rerender(); await flush(); const blocked = h.current(); const before = fetcher.mock.calls.length;
  await act(async () => { expect(await old.mutation.retry()).toBe("failure"); expect(await blocked.mutation.retry()).toBe("failure");
    expect(await blocked.mutation.execute(command(blocked.addresses.acceptAuthoritative))).toBe("failure"); });
  expect(fetcher).toHaveBeenCalledTimes(before);
  if (mode === "signed-out") {
    boundary.status = "authenticated"; boundary.binding = "synthetic-commerce-receiver-account-A";
    fetcher.mockResolvedValueOnce(list()); h.rerender(); await flush();
    expect(h.current().mutation.canRetrySameKey).toBe(false);
    await act(async () => { expect(await old.mutation.retry()).toBe("failure"); });
    expect(writes()).toHaveLength(1);
  }
});

it("aborts authority during temporary verification and its old completion cannot clear the resumed read", async () => {
  const oldRead = deferred<Response>(), freshRead = deferred<Response>();
  fetcher.mockResolvedValueOnce(list()).mockImplementationOnce(receipt).mockReturnValueOnce(oldRead.promise);
  const h = mount(); await flush(); let original!: Promise<string>;
  act(() => { original = h.current().mutation.execute(command(h.current().addresses.acceptAuthoritative)); }); await flush();
  const oldSignal = fetcher.mock.calls[2]?.[1]?.signal; expect(oldSignal?.aborted).toBe(false);
  boundary.operation = "verify"; h.rerender(); await flush(); expect(oldSignal?.aborted).toBe(true);
  expect(h.current().mutation.busy).toBe(false);
  boundary.operation = null; fetcher.mockResolvedValueOnce(list()); h.rerender(); await flush();
  fetcher.mockReturnValueOnce(freshRead.promise); let resumed!: Promise<string>;
  act(() => { resumed = h.current().mutation.retry(); }); await flush(); expect(h.current().mutation.busy).toBe(true);
  await act(async () => { oldRead.resolve(list()); expect(await original).toBe("failure"); });
  expect(h.current().mutation.busy).toBe(true); expect(h.view.getByTestId("addresses").textContent).toBe("empty");
  await act(async () => { freshRead.resolve(list([wire])); expect(await resumed).toBe("success"); });
  expect(writes()).toHaveLength(1); expect(h.view.getByTestId("addresses").textContent).toBe(wire.id);
});

it("does not let an uncommitted blocked render dispose or borrow the committed authorized lease", async () => {
  fetcher.mockResolvedValueOnce(list()); const h = mount(); await flush(); const committed = h.current();
  await act(async () => { await committed.mutation.execute(command(committed.addresses.acceptAuthoritative)); });
  const originalKey = key(writes()[0]?.[1]); boundary.operation = "verify"; act(() => startTransition(h.hide));
  const blocked = h.current(); const before = fetcher.mock.calls.length;
  await act(async () => { expect(await blocked.mutation.retry()).toBe("failure"); }); expect(fetcher).toHaveBeenCalledTimes(before);
  // Cancel the uncommitted provider transition before publishing new command
  // state; the mock provider must not leak its candidate value into that render.
  boundary.operation = null; h.reveal(); await flush();
  fetcher.mockImplementationOnce(receipt).mockResolvedValueOnce(list([wire]));
  await act(async () => { expect(await committed.mutation.retry()).toBe("success"); });
  expect(h.view.getByTestId("addresses").textContent).toBe(wire.id);
  expect(writes().map(([, options]) => key(options))).toEqual([originalKey, originalKey]);
});
