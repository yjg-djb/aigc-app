import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cloneElement, createElement, isValidElement, type ReactNode, StrictMode, Suspense, startTransition } from "react";
import { createMobileApiClient, type MobileApiClient } from "../src/platform/network/apiClient.ts";
import { DesignerCartPanel } from "../src/features/commerce/DesignerCartPanel.tsx";
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus.tsx";
import { cartCopy } from "../src/shared/messages/cart";
import { confirmedProductCopy as copy } from "../src/shared/messages/confirmedProduct.ts";
import { createDesignerCartClient, type DesignerCartItem } from "../src/shared/commerce/designerCartClient.ts";
import { AppState, nativeEvents } from "./native-test-boundary";
import { designerUuid as id } from "./designer-fixtures.ts";

const boundary = vi.hoisted(() => ({ request: vi.fn<MobileApiClient["request"]>(), requestWithMetadata: vi.fn<MobileApiClient["requestWithMetadata"]>() }));
const handlers = vi.hoisted(() => ({ values: [] as { label: string; press: () => void }[] }));
vi.mock("../src/shared/api/mobileApi.ts", () => ({ mobileApi: boundary }));
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("react-native", async () => {
  const native = await import("./native-test-boundary");
  return { ...native, View: ({children,testID}: {children?: ReactNode;testID?:string}) => createElement("div", {"data-testid":testID}, children),
    Pressable(props: Parameters<typeof native.Pressable>[0] & {onLongPress?: () => void;accessibilityActions?: readonly {name:string;label?:string}[]}) {
    const child = props.children;
    const label = isValidElement<{ children?: unknown }>(child) && typeof child.props.children === "string" ? child.props.children : "";
    if (props.onPress) handlers.values.push({ label: props.accessibilityLabel?.startsWith("确认移除") ? copy.removeConfirm : label, press: props.onPress });
    if (props.onLongPress) handlers.values.push({ label: props.accessibilityActions?.[0]?.label === cartCopy.hide ? copy.cancel : copy.remove, press: props.onLongPress });
    return cloneElement(native.Pressable(props), { onContextMenu: props.onLongPress });
  } };
});
const binding = "synthetic-cart-removal-A";
const first: DesignerCartItem = { id: id(1), revision: id(2), designVersionId: id(3), generationId: id(4), variantId: null, quantity: 1, productName: "合成作品 A", variantName: null };
const second: DesignerCartItem = { ...first, id: id(11), revision: id(12), designVersionId: id(13), generationId: id(14), productName: "合成作品 B" };
type Command = { operation: string; id?: string; revision?: string; idempotencyKey?: string };
type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
const fetcher = vi.fn<Fetch>(), open = vi.fn<(item: DesignerCartItem) => void>();
let api: MobileApiClient;
const receipts = new Map<string, { command: Command; result: { removed: true } }>();
let items: DesignerCartItem[] = [], activeBinding = binding, failReads = 0, loseReceipt = false, refusal: { status: number; code: string } | null = null;
const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "X-Request-Id": "synthetic-remove" } });
const body = (init?: RequestInit): Command => JSON.parse(String(init?.body));
const removes = () => fetcher.mock.calls.filter(([, init]) => body(init).operation === "remove");
const lists = () => fetcher.mock.calls.filter(([, init]) => body(init).operation === "list");
const respond: Fetch = async (_input, init) => {
  const command = body(init);
  if (command.operation === "list") {
    if (failReads > 0) { failReads--; throw TypeError("Synthetic authority unavailable"); }
    return reply({ cart: { items } });
  }
  if (command.operation !== "remove" || !command.idempotencyKey) throw Error("Unexpected synthetic operation");
  if (refusal) return reply({ code: refusal.code, message: "Synthetic refusal" }, refusal.status);
  const previous = receipts.get(command.idempotencyKey);
  if (previous) {
    if (JSON.stringify(previous.command) !== JSON.stringify(command)) return reply({ code: "AI_DESIGNER_CART_IDEMPOTENCY_CONFLICT" }, 409);
    return reply({ cart: previous.result });
  }
  const current = items.find(item => item.id === command.id);
  if (current && current.revision !== command.revision) return reply({ code: "AI_DESIGNER_CART_VERSION_CONFLICT" }, 409);
  items = items.filter(item => item.id !== command.id);
  receipts.set(command.idempotencyKey, { command, result: { removed: true } });
  if (loseReceipt) { loseReceipt = false; throw TypeError("Synthetic committed removal lost receipt"); }
  return reply({ cart: { removed: true } });
};
beforeEach(() => {
  items = [{ ...first }, { ...second }]; activeBinding = binding; failReads = 0; loseReceipt = false; refusal = null; receipts.clear(); open.mockReset(); handlers.values.length = 0; AppState.currentState = "active";
  fetcher.mockReset().mockImplementation(respond);
  const client = api = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 1000 },
    metadata: { platform: "ios", version: "synthetic-phase43" }, sessionProvider: { readAccessSession: async () => ({ accessToken: "synthetic-only", sessionBinding: activeBinding }), recoverAccessSession: async () => null }, fetchImplementation: fetcher });
  boundary.request.mockReset().mockImplementation(client.request); boundary.requestWithMetadata.mockReset().mockImplementation(client.requestWithMetadata);
});
afterEach(() => { cleanup(); expect(nativeEvents.activity.size).toBe(0); });
async function ready(strict = false) {
  const tree = (visible: boolean, owner = binding) => { const child = <ScreenFocusContext.Provider value={visible}><DesignerCartPanel binding={owner} onOpen={open} /></ScreenFocusContext.Provider>; return strict ? <StrictMode>{child}</StrictMode> : child; };
  const view = render(tree(true)); await screen.findByText(first.productName); await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  return { ...view, focus: (visible: boolean) => view.rerender(tree(visible)), account: (owner: string) => { activeBinding = owner; view.rerender(tree(true, owner)); } };
}
function card(name: string) { return within(screen.getByTestId(`cart-swipe-${name}`)); }
async function remove(name = first.productName) {
  fireEvent.contextMenu(screen.getByRole("button", { name: name }));
  fireEvent.click(card(name).getByRole("button", { name: cartCopy.removeItem(name) }));
  await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
}
async function retry() { fireEvent.click(screen.getByRole("button", { name: copy.retry })); await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull()); }
function captured(label: string) { const value = handlers.values.filter(value => value.label === label).at(-1); if (!value) throw Error(`No captured ${label}`); return value.press; }
function deferred<T>() { let resolve!: (value: T) => void; return { promise: new Promise<T>(yes => { resolve = yes; }), resolve: (value: T) => resolve(value) }; }
async function flush() { await act(async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); }); }

it("removes a confirmed item only after a typed receipt and an authoritative list", async () => {
  await ready(); await remove(); expect(removes()).toHaveLength(1); expect(screen.queryByText(first.productName)).toBeNull(); expect(screen.getByText(second.productName)).toBeTruthy();
});
it("reads once after removal and renders that same verified authority", async () => {
  await ready(); fetcher.mockClear(); await remove(); expect(removes()).toHaveLength(1); expect(lists()).toHaveLength(1);
});
it("only lists after a verified removal receipt when the original card is used to retry", async () => {
  await ready(); failReads = 1; await remove(); expect(screen.getByText(copy.cartError)).toBeTruthy();
  fireEvent.click(card(first.productName).getByRole("button", { name: cartCopy.removeItem(first.productName) }));
  await waitFor(() => expect(screen.queryByText(first.productName)).toBeNull()); expect(removes()).toHaveLength(1);
});
it("the existing reload control resolves an acknowledged invisible item and permits deleting another", async () => {
  await ready(); failReads = 1; await remove(); await retry(); expect(screen.queryByText(first.productName)).toBeNull();
  await remove(second.productName); expect(removes()).toHaveLength(2); expect(screen.getByText(copy.cartEmpty)).toBeTruthy();
});
it("the existing reload control explicitly recovers an unknown removal with its original exact command", async () => {
  await ready(); loseReceipt = true; await remove(); const original = body(removes()[0]?.[1]);
  await retry(); expect(removes()).toHaveLength(2); expect(body(removes()[1]?.[1])).toEqual(original);
  expect(screen.queryByText(first.productName)).toBeNull(); expect(screen.queryByText(copy.cartError)).toBeNull();
});
it("a first exact version refusal refreshes authority and permits a new explicitly selected deletion", async () => {
  await ready(); items = [{ ...first, revision: id(99) }, { ...second }]; await remove();
  expect(screen.getByText(first.productName)).toBeTruthy(); await remove(second.productName);
  expect(removes()).toHaveLength(2); expect(screen.queryByText(second.productName)).toBeNull();
});
it.each([403, 409, 503])("an unknown removal keeps its original command after a later %s response", async status => {
  await ready(); loseReceipt = true; await remove(); const original = body(removes()[0]?.[1]);
  refusal = { status, code: status === 409 ? "AI_DESIGNER_CART_VERSION_CONFLICT" : "SYNTHETIC_REFUSAL" }; await retry();
  expect(removes()).toHaveLength(2); expect(body(removes()[1]?.[1])).toEqual(original);
  await remove(second.productName); expect(removes()).toHaveLength(2);
  refusal = null; await retry(); expect(body(removes()[2]?.[1])).toEqual(original);
  await remove(second.productName); expect(removes()).toHaveLength(4);
});
it("a normal focus refresh cannot prove an unknown deletion even when its item disappears", async () => {
  const view = await ready(); loseReceipt = true; await remove(); const original = body(removes()[0]?.[1]);
  view.focus(false); view.focus(true); await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  expect(removes()).toHaveLength(1); expect(screen.queryByText(first.productName)).toBeNull(); expect(screen.getByText(copy.cartError)).toBeTruthy();
  await remove(second.productName); expect(removes()).toHaveLength(1);
  await retry(); expect(body(removes()[1]?.[1])).toEqual(original); await remove(second.productName); expect(removes()).toHaveLength(3);
});
it.each([403, 503])("keeps an acknowledged deletion through authority %s failures and only reads on explicit retry", async status => {
  await ready(); fetcher.mockImplementation((input, init) => body(init).operation === "list" ? Promise.resolve(reply({ code: "SYNTHETIC_READ_FAILURE" }, status)) : respond(input, init));
  await remove(); expect(screen.getByText(copy.cartError)).toBeTruthy(); expect(removes()).toHaveLength(1);
  fetcher.mockImplementation(respond); await retry(); expect(removes()).toHaveLength(1); expect(screen.queryByText(first.productName)).toBeNull();
});
it("a first version refusal whose refresh fails retains only read recovery across focus", async () => {
  const view = await ready(); items[0] = { ...first, revision: id(99) }; failReads = 1; await remove();
  expect(removes()).toHaveLength(1); view.focus(false); view.focus(true); await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  await retry(); expect(removes()).toHaveLength(1); await remove();
  expect(removes()).toHaveLength(2); expect(body(removes()[1]?.[1]).revision).toBe(id(99));
});
it("a mismatched status with the version-conflict code never releases unknown ownership", async () => {
  await ready(); refusal = { status: 503, code: "AI_DESIGNER_CART_VERSION_CONFLICT" }; await remove(); const original = body(removes()[0]?.[1]);
  await remove(second.productName); expect(removes()).toHaveLength(1); refusal = null; await retry(); expect(body(removes()[1]?.[1])).toEqual(original);
});
it("a malformed removal response does not become an acknowledgement", async () => {
  await ready(); fetcher.mockImplementation(async (input, init) => { const result = await respond(input, init); return body(init).operation === "remove" ? reply({ cart: { removed: false } }) : result; });
  await remove(); const original = body(removes()[0]?.[1]); expect(lists()).toHaveLength(1);
  fetcher.mockImplementation(respond); await retry(); expect(body(removes()[1]?.[1])).toEqual(original);
});
it("an acknowledged deletion remains pending if the authority still contains that item", async () => {
  await ready(); fetcher.mockImplementation((input, init) => body(init).operation === "list" ? Promise.resolve(reply({ cart: { items: [first, second] } })) : respond(input, init));
  await remove(); expect(screen.getByText(copy.cartError)).toBeTruthy(); fetcher.mockImplementation(respond); await retry();
  expect(removes()).toHaveLength(1); expect(screen.queryByText(first.productName)).toBeNull();
});
it("serializes same-frame confirmation and retry without a second write or list", async () => {
  await ready(); const held = deferred<Response>(); fetcher.mockImplementation((input, init) => body(init).operation === "list" ? held.promise : respond(input, init));
  fireEvent.contextMenu(screen.getByRole("button", { name: first.productName })); const confirm = captured(copy.removeConfirm), reload = captured(copy.retry);
  act(() => { confirm(); confirm(); reload(); }); await waitFor(() => expect(removes()).toHaveLength(1));
  expect(lists()).toHaveLength(2); held.resolve(reply({ cart: { items: [second] } })); await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  expect(removes()).toHaveLength(1); expect(screen.queryByText(first.productName)).toBeNull();
});
it("closes effective confirmation, selection and open callbacks after a focus visit ends", async () => {
  items = [{ ...first }]; const view = await ready(); const choose = captured(copy.remove), openItem = captured(copy.cartQuote);
  fireEvent.contextMenu(screen.getByRole("button", { name: first.productName })); const confirm = captured(copy.removeConfirm), cancel = captured(copy.cancel);
  view.focus(false); view.focus(true); await screen.findByText(first.productName); await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  act(() => { choose(); confirm(); cancel(); openItem(); }); await flush(); expect(removes()).toHaveLength(0); expect(open).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: cartCopy.removeItem(first.productName) })).toBeNull(); await remove(); expect(removes()).toHaveLength(1);
});
it("a cancelled confirmation cannot be executed later from its retained callback", async () => {
  await ready(); fireEvent.contextMenu(screen.getByRole("button", { name: first.productName })); const confirm = captured(copy.removeConfirm);
  fireEvent.contextMenu(screen.getByRole("button", { name: first.productName })); act(() => confirm()); await flush(); expect(removes()).toHaveLength(0);
});
it("keeps the original item primitives after an unknown request even if an exposed item object changes", async () => {
  await ready(); fireEvent.click(card(first.productName).getByRole("button", { name: copy.cartQuote })); const exposed = open.mock.lastCall?.[0]; if (!exposed) throw Error("No opened item");
  loseReceipt = true; await remove(); const original = body(removes()[0]?.[1]); exposed.id = id(88); exposed.revision = id(89);
  await retry(); expect(body(removes()[1]?.[1])).toEqual(original);
});
it("account A to B to A never revives the original effective remove callback", async () => {
  const view = await ready(); fireEvent.contextMenu(screen.getByRole("button", { name: first.productName })); const old = captured(copy.removeConfirm);
  view.account("synthetic-cart-B"); await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  act(() => old()); await flush(); expect(removes()).toHaveLength(0);
  view.account(binding); await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull()); act(() => old()); await flush(); expect(removes()).toHaveLength(0);
  await remove(); expect(removes()).toHaveLength(1);
});
it("background aborts a receipt authority request and foreground never repeats the remove automatically", async () => {
  await ready(); const held = deferred<Response>(); fetcher.mockImplementation((input, init) => body(init).operation === "list" ? held.promise : respond(input, init));
  fireEvent.contextMenu(screen.getByRole("button", { name: first.productName })); fireEvent.click(card(first.productName).getByRole("button", { name: cartCopy.removeItem(first.productName) }));
  await waitFor(() => expect(lists()).toHaveLength(2)); const options = lists()[1]?.[1];
  act(() => { AppState.currentState = "background"; nativeEvents.activity.forEach(listener => listener("background")); });
  expect(options?.signal?.aborted).toBe(true); held.resolve(reply({ cart: { items: [first, second] } })); await flush(); fetcher.mockImplementation(respond);
  act(() => { AppState.currentState = "active"; nativeEvents.activity.forEach(listener => listener("active")); }); await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  expect(removes()).toHaveLength(1); await retry(); expect(removes()).toHaveLength(1); expect(screen.queryByText(first.productName)).toBeNull();
});
it("a late old-account authority cannot render or release the new account operation", async () => {
  const view = await ready(), old = deferred<Response>(), fresh = deferred<Response>(); let calls = 0;
  fetcher.mockImplementation((input, init) => body(init).operation === "list" ? (++calls === 1 ? old.promise : calls === 2 ? respond(input, init) : fresh.promise) : respond(input, init));
  fireEvent.contextMenu(screen.getByRole("button", { name: first.productName })); fireEvent.click(card(first.productName).getByRole("button", { name: cartCopy.removeItem(first.productName) })); await waitFor(() => expect(calls).toBe(1));
  items = [{ ...first }, { ...second }]; view.account("synthetic-cart-B"); await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  fireEvent.contextMenu(screen.getByRole("button", { name: second.productName })); fireEvent.click(card(second.productName).getByRole("button", { name: cartCopy.removeItem(second.productName) })); await waitFor(() => expect(calls).toBe(3));
  old.resolve(reply({ cart: { items: [] } })); await flush(); expect(screen.getByRole("progressbar")).toBeTruthy();
  fresh.resolve(reply({ cart: { items: [first] } })); await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  expect(screen.getByText(first.productName)).toBeTruthy(); expect(removes()).toHaveLength(2);
});
it("StrictMode preserves explicit confirmation and closes callbacks on a genuine unmount", async () => {
  const view = await ready(true); fireEvent.contextMenu(screen.getByRole("button", { name: first.productName })); const old = captured(copy.removeConfirm);
  view.unmount(); act(() => old()); await flush(); expect(removes()).toHaveLength(0);
  await ready(); await remove(); expect(removes()).toHaveLength(1);
});
it.each(["id", "revision", "key"] as const)("rejects a crossed %s receipt before querying authority", async field => {
  const client = createDesignerCartClient(api, () => undefined), key = id(80);
  const receipt = await client.removeReceipt(first, key); const before = fetcher.mock.calls.length;
  await expect(client.confirmRemove(first, key, { ...receipt, [field]: id(81) })).rejects.toMatchObject({ kind: "protocol", code: "DESIGNER_CART_READBACK_MISMATCH" });
  expect(fetcher).toHaveBeenCalledTimes(before);
});
it("same-owner Suspense retains acknowledged recovery without reactivating an old confirmation", async () => {
  const waiting = new Promise<void>(() => {});
  function Probe({ suspended }: { suspended: boolean }) { if (suspended) throw waiting; return null; }
  const tree = (suspended: boolean) => <Suspense fallback={<span>Waiting</span>}><DesignerCartPanel binding={binding} onOpen={open} /><Probe suspended={suspended} /></Suspense>;
  const view = render(tree(false)); await screen.findByText(first.productName); failReads = 1; await remove(); const old = captured(copy.removeConfirm);
  view.rerender(tree(true)); view.rerender(tree(false)); await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  act(() => old()); await flush(); expect(removes()).toHaveLength(1); await retry(); expect(removes()).toHaveLength(1); expect(screen.queryByText(first.productName)).toBeNull();
});
it("an uncommitted account change does not dispose the currently displayed cart", async () => {
  const waiting = new Promise<void>(() => {});
  function Suspend({ active }: { active: boolean }) { if (active) throw waiting; return null; }
  const tree = (other: boolean) => <Suspense fallback={<span>Waiting</span>}><DesignerCartPanel binding={other ? "synthetic-other" : binding} onOpen={open} /><Suspend active={other} /></Suspense>;
  const view = render(tree(false)); await screen.findByText(first.productName); fireEvent.contextMenu(screen.getByRole("button", { name: first.productName })); const current = captured(copy.removeConfirm);
  act(() => startTransition(() => view.rerender(tree(true)))); act(() => current()); await waitFor(() => expect(removes()).toHaveLength(1));
  view.rerender(tree(false)); await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull()); expect(screen.queryByText(first.productName)).toBeNull();
});
