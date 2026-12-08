import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { CommerceAddress, CommerceCartItem, CommerceCartSnapshot } from "../src/shared/commerce/commerceTypes";
import type { CommerceReadState } from "../src/shared/commerce/commerceReadState";
import { ConnectedCartScreen } from "../src/features/commerce/ConnectedCartScreen";
import { cartCopy } from "../src/shared/messages/cart";
import { ToastProvider } from "../src/shared/ui/ToastProvider";

const boundary = vi.hoisted(() => ({
  state: {} as CommerceReadState<CommerceCartSnapshot>,
  addressState: { status: "empty" } as CommerceReadState<readonly CommerceAddress[]>,
  busy: false,
  pending: false,
  execute: vi.fn(),
  retry: vi.fn(),
  designs: [] as { id: string; productName: string }[],
}));
vi.mock("../src/platform/auth/MobileSessionProvider", () => ({ useMobileSession: () => ({ status: "authenticated", sessionBinding: "synthetic-cart-account", signIn: vi.fn(), verify: vi.fn() }) }));
vi.mock("../src/features/commerce/useCommerceReads", () => ({
  useCommerceCart: () => ({ state: boundary.state, retry: boundary.retry, authorityReceiver: {} }),
  useCommerceAddresses: () => ({ state: boundary.addressState, retry: vi.fn(), authorityReceiver: {} }),
}));
vi.mock("../src/features/commerce/useCommerceMutationController", () => ({ useCommerceMutationController: () => ({ busy: boundary.busy, canRetrySameKey: boundary.pending, feedback: { status: "idle" }, execute: boundary.execute }) }));
vi.mock("../src/features/commerce/DesignerCartPanel", () => ({ DesignerCartPanel: ({ emptyContent, onOpen }: { emptyContent?: ReactNode; onOpen: (item: unknown) => void }) => <div>{boundary.designs.length ? boundary.designs.map(item => <button key={item.id} onClick={() => onOpen(item)}>{item.productName}</button>) : emptyContent}</div> }));
vi.mock("../src/features/content/PublicEntityDetailScreen", () => ({ PublicEntityDetailScreen: ({ entity }: { entity: { title: string } }) => <div>{entity.title}</div> }));
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("../src/shared/ui/DetailHeader", () => ({ DetailHeader: ({ title, right }: { title: string; right?: ReactNode }) => <div><h1>{title}</h1>{right}</div> }));
vi.mock("react-native", async () => {
  const native = await import("./native-test-boundary");
  return {
    ...native,
    Modal: ({ visible, children }: { visible: boolean; children: ReactNode }) => visible ? <section role="dialog">{children}</section> : null,
    Pressable: ({ onLongPress, ...props }: Parameters<typeof native.Pressable>[0] & { onLongPress?: () => void }) => (
      <button disabled={props.disabled} aria-label={props.accessibilityLabel} onClick={props.onPress} onContextMenu={onLongPress}>{props.children}</button>
    ),
  };
});

const item = (id: string, name: string, extra?: Partial<NonNullable<CommerceCartItem["product"]>>): CommerceCartItem => ({
  id, productId: id, variantId: null, quantity: 1, customization: {}, createdAt: "2026-10-07T00:00:00Z", updatedAt: "2026-10-07T00:00:00Z",
  product: { id, name, coverUrl: null, basePrice: 199, currency: "CNY", priceVersion: "v1", storeId: "store-1", storeName: "雪线户外", ...extra },
});
const items = [
  item("one", "圆月吊坠项链", { storeId: "store-1", storeName: "微光首饰", variantName: "银色 · 40cm", shippingFee: 0, afterSalesSummary: "七天无理由退换", customizable: true }),
  item("two", "极夜黑滑雪服", { storeId: "store-2", storeName: "雪线户外", variantName: "极夜黑 · L 码", shippingFee: 0 }),
];
const props = () => ({ onBack: vi.fn(), onCheckout: vi.fn(), onMarket: vi.fn(), onOpenDesign: vi.fn() });

beforeEach(() => {
  boundary.state = { status: "content", data: { items, version: "v1" } };
  boundary.addressState = { status: "empty" };
  boundary.busy = false;
  boundary.pending = false;
  boundary.designs = [];
  boundary.execute.mockReset().mockResolvedValue("success");
});
afterEach(cleanup);

it.each([false, true])("shows both item sources without category tabs from either entry (designs=%s)", initialDesigner => {
  boundary.designs = [{ id: "design", productName: "我的定制夹克" }];
  const callbacks = props(), view = render(<ConnectedCartScreen {...callbacks} initialDesigner={initialDesigner} />);
  view.rerender(<ConnectedCartScreen {...callbacks} initialDesigner={initialDesigner} />);
  expect(view.getAllByText("圆月吊坠项链")).toHaveLength(1);
  expect(view.getAllByText("我的定制夹克")).toHaveLength(1);
  expect(view.queryByRole("tab")).toBeNull();
  expect(view.queryByText("普通商品")).toBeNull();
  expect(view.getByText("圆月吊坠项链")).toBeDefined();
  fireEvent.click(view.getByText("我的定制夹克"));
  expect(callbacks.onOpenDesign).toHaveBeenCalledWith(boundary.designs[0]);
  expect(callbacks.onCheckout).not.toHaveBeenCalled();
  fireEvent.click(view.getByText("去结算 (2)"));
  expect(callbacks.onCheckout).toHaveBeenCalledOnce();
});

it("reveals only one ordinary item and forwards an explicit removal with its exact server identity", async () => {
  const view = render(<ConnectedCartScreen {...props()} />);
  fireEvent.contextMenu(view.getByRole("button", { name: items[0]!.product!.name }));
  expect(boundary.execute).not.toHaveBeenCalled();
  fireEvent.contextMenu(view.getByRole("button", { name: items[1]!.product!.name }));
  expect(view.queryByRole("button", { name: cartCopy.removeItem(items[0]!.product!.name) })).toBeNull();
  fireEvent.click(view.getByRole("button", { name: cartCopy.removeItem(items[1]!.product!.name) }));
  await waitFor(() => expect(boundary.execute).toHaveBeenCalledOnce());
  expect(boundary.execute.mock.calls[0]![0]).toMatchObject({ operation: "commerce-cart-delete", targetId: "two" });
  expect(view.getByText(items[1]!.product!.name)).toBeDefined();
});

it("locks checkout and quantity while the original mutation still needs recovery", () => {
  boundary.pending = true;
  const callbacks = props(), view = render(<ConnectedCartScreen {...callbacks} />);
  fireEvent.click(view.getByText("去结算 (2)"));
  fireEvent.click(view.getByRole("button", { name: cartCopy.more(items[0]!.product!.name) }));
  expect(callbacks.onCheckout).not.toHaveBeenCalled();
  expect(boundary.execute).not.toHaveBeenCalled();
});

it("keeps a design-only cart visible without an empty banner or ordinary checkout", () => {
  boundary.state = { status: "empty" };
  boundary.designs = [{ id: "design", productName: "我的定制夹克" }];
  const view = render(<ConnectedCartScreen {...props()} />);
  expect(view.queryByText("购物车为空")).toBeNull();
  expect(view.queryByText(/^去结算/)).toBeNull();
  expect(view.getByText("我的定制夹克")).toBeDefined();
});

it("shows one empty state when both collections are empty", () => {
  boundary.state = { status: "empty" };
  const view = render(<ConnectedCartScreen {...props()} />);
  expect(view.getAllByText("购物车为空")).toHaveLength(1);
});

it("supports C1 store grouping, store-level selection, service tags, address pill, invalid items, and manage batch delete", async () => {
  const onOpenProduct = vi.fn(), onOpenAddresses = vi.fn();
  boundary.addressState = {
    status: "content",
    data: [{ id: "addr-1", recipient: "张三", phone: "13800138000", province: "广东省", city: "深圳市", district: "南山区", detail: "科技园 1 号", isDefault: true, createdAt: "2026-12-05T00:00:00Z", updatedAt: "2026-12-05T00:00:00Z" }],
  };
  const withInvalid = [
    ...items,
    item("three", "售罄限量帽", { storeId: "store-2", storeName: "雪线户外", available: false }),
  ];
  boundary.state = { status: "content", data: { items: withInvalid, version: "v2" } };
  const callbacks = { ...props(), onOpenProduct, onOpenAddresses };
  const view = render(<ConnectedCartScreen {...callbacks} />);

  // Header shows active item count, full-width address bar, store names, spec pill, real service tags, and invalid card.
  expect(view.getByText("购物车 (2)")).toBeDefined();
  expect(view.getByText("收货至")).toBeDefined();
  expect(view.getByText("南山区 科技园 1 号")).toBeDefined();
  expect(view.getByText("微光首饰")).toBeDefined();
  expect(view.getByText("雪线户外")).toBeDefined();
  expect(view.getByText("银色 · 40cm")).toBeDefined();
  expect(view.getByText("七天无理由")).toBeDefined();
  expect(view.getByText("支持定制")).toBeDefined();
  expect(view.getByText("失效商品 (1)")).toBeDefined();

  fireEvent.click(view.getByRole("button", { name: cartCopy.openAddresses }));
  expect(onOpenAddresses).toHaveBeenCalledOnce();

  // Store-level checkbox toggles that store's items cleanly.
  fireEvent.click(view.getByRole("button", { name: cartCopy.unselectStore("微光首饰") }));
  fireEvent.click(view.getByText("去结算 (1)"));
  expect(callbacks.onCheckout).toHaveBeenCalledExactlyOnceWith(["two"]);

  // Unselecting remaining item disables checkout; select-all restores it.
  fireEvent.click(view.getByRole("button", { name: cartCopy.unselectItem(items[1]!.product!.name) }));
  expect((view.getByText("去结算").closest("button") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(view.getByRole("button", { name: cartCopy.selectAll }));
  expect((view.getByText("去结算 (2)").closest("button") as HTMLButtonElement).disabled).toBe(false);

  // Tapping product opens detail.
  fireEvent.click(view.getByRole("button", { name: cartCopy.openProduct(items[0]!.product!.name) }));
  expect(onOpenProduct).toHaveBeenCalledExactlyOnceWith("one");

  // Manage mode switches footer CTA to batch delete and removes all selected items via authoritative mutation.
  fireEvent.click(view.getByText("管理"));
  fireEvent.click(view.getByText("删除所选 (2)"));
  await waitFor(() => expect(boundary.execute).toHaveBeenCalledTimes(2));
  expect(boundary.execute.mock.calls.map(call => call[0].targetId)).toEqual(["one", "two"]);
});

it("scopes manage-mode batch delete strictly to visible filtered rows and never touches off-screen valid items (#19)", async () => {
  const withInvalid = [
    ...items,
    item("three", "售罄限量帽", { storeId: "store-2", storeName: "雪线户外", available: false, availabilityReason: "out_of_stock" }),
  ];
  boundary.state = { status: "content", data: { items: withInvalid, version: "v3" } };
  const view = render(<ConnectedCartScreen {...props()} />);

  // Switch to "失效" filter, enter manage mode -> only the 1 visible invalid item is selected (not the 2 off-screen valid items!)
  fireEvent.click(view.getByText("失效 (1)"));
  fireEvent.click(view.getByText("管理"));
  expect(view.getByText("已选 1 种商品")).toBeDefined();
  fireEvent.click(view.getByText("删除所选 (1)"));
  await waitFor(() => expect(boundary.execute).toHaveBeenCalledTimes(1));
  expect(boundary.execute.mock.calls[0]![0]).toMatchObject({ operation: "commerce-cart-delete", targetId: "three" });
});

it("retains the merchant's conditions, exclusions and shipping costs on seven-day returns", () => {
  const summaries = [
    "七天无理由退货（仅限未拆封）",
    "七天无理由退货，定制款除外",
    "支持7天无理由退货，买家承担运费",
  ];
  boundary.state = {
    status: "content",
    data: { items: summaries.map((afterSalesSummary, index) =>
      item(`conditional-${index}`, `商品 ${index}`, { afterSalesSummary })), version: "v4" },
  };
  const view = render(<ConnectedCartScreen {...props()} />);
  for (const summary of summaries) expect(view.getByText(summary)).toBeDefined();
  expect(view.queryByText("七天无理由")).toBeNull();
});

it("never rewrites negative or exchange-only after-sales summaries into 七天无理由 (#21)", () => {
  const restrictedItems = [
    item("r1", "定制羽绒服", { storeId: "s1", storeName: "极地工坊", afterSalesSummary: "定制商品不支持七天无理由退货" }),
    item("r2", "贴身配饰", { storeId: "s1", storeName: "极地工坊", afterSalesSummary: "7天仅换不退" }),
  ];
  boundary.state = { status: "content", data: { items: restrictedItems, version: "v4" } };
  const view = render(<ConnectedCartScreen {...props()} />);
  expect(view.queryByText("七天无理由")).toBeNull();
  expect(view.getByText("定制商品不支持七天无理由退货")).toBeDefined();
  expect(view.getByText("7天仅换不退")).toBeDefined();
});

it("reports exact partial failure counts on clear-invalid and supports one-tap stock adjustment + neutral store label (#25, #26)", async () => {
  const mixedItems = [
    item("ok1", "无店名商品", { storeId: null, storeName: null }),
    {
      ...item("low1", "紧俏外套", { storeId: "s2", storeName: "雪线户外", available: false, stock: 2, availabilityReason: "insufficient_stock" }),
      quantity: 5,
    },
    item("out1", "已下架配饰", { storeId: "s2", storeName: "雪线户外", available: false, stock: 0, availabilityReason: "product_or_store_unavailable" }),
  ];
  boundary.state = { status: "content", data: { items: mixedItems, version: "v5" } };
  boundary.execute
    .mockResolvedValueOnce("success")
    .mockResolvedValueOnce("failure")
    .mockResolvedValueOnce("success");
  const view = render(<ToastProvider><ConnectedCartScreen {...props()} /></ToastProvider>);

  // #26: Neutral store fallback (no hardcoded IDO brand) & exact shortage reason + 1-tap adjust button
  expect(view.getByText("商品店铺")).toBeDefined();
  expect(view.queryByText("IDO 合作店铺")).toBeNull();
  expect(view.getByText("库存仅剩 2 件（当前 5 件），可调减数量后结算")).toBeDefined();
  expect(view.getByText("商品已下架或商家当前不可交易")).toBeDefined();

  // #25: Partial failure when clearing invalid items does not falsely claim all cleared
  fireEvent.click(view.getByRole("button", { name: cartCopy.clearInvalid }));
  await waitFor(() => expect(view.getByText("已删除 1 条，剩余 1 条删除失败，请重试")).toBeDefined());
  expect(view.queryByText("已清空失效商品")).toBeNull();

  // #26: One-tap stock adjust updates quantity to available stock (2)
  fireEvent.click(view.getByRole("button", { name: "将紧俏外套数量调整为2件" }));
  await waitFor(() => expect(boundary.execute).toHaveBeenCalledTimes(3));
  expect(boundary.execute.mock.calls[2]![0]).toMatchObject({ operation: "commerce-cart-update", targetId: "low1" });
});
