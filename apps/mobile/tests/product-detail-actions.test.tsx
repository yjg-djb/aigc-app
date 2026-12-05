import { createElement, type ReactNode } from "react";
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const boundary = vi.hoisted(() => {
  vi.stubGlobal("require", () => 1);
  return { recorded: [] as string[], product: {} as Record<string, unknown>, add: vi.fn(), select: vi.fn(), favorite: vi.fn(), saved: false, favoriteBusy: false, binding: "account-A", cartError: false, conflict: false, existing: false, ready: false, retry: false, auth: false };
});
vi.mock("react-native", async () => {
  const original = await vi.importActual<object>("react-native");
  const View = ({ children, testID }: { children?: ReactNode; testID?: string }) => createElement("div", { "data-testid": testID }, children);
  return { ...original, View, ScrollView: View, ActivityIndicator: () => null,
    FlatList: ({data,renderItem,ListHeaderComponent,ListFooterComponent}: {data: unknown[];renderItem: (props: {item: unknown}) => ReactNode;ListHeaderComponent?: ReactNode;ListFooterComponent?: ReactNode}) => createElement("div", null,ListHeaderComponent,...data.map(item=>renderItem({item})),ListFooterComponent),
    Modal: ({visible,children}: {visible: boolean;children: ReactNode}) => visible ? createElement("div",{role:"dialog"},children):null,
  };
});
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({useReducedMotion: () => true}));
vi.mock("../src/features/market/useProductFavorite", () => ({ useProductFavorite: (_id: string, onOpenAccount: () => void) => ({ saved: boundary.saved, busy: boundary.favoriteBusy, error: null, toggle: boundary.auth ? onOpenAccount : boundary.favorite }) }));
vi.mock("../src/features/history/useRecordViewing.ts", () => ({ useRecordViewing: (type: string, id: string | null) => { boundary.recorded.push(`${type}:${id}`); } }));
vi.mock("../src/features/content/PublicEntityDetailScreen", () => ({PublicEntityDetailScreen: ({entity}: {entity: {id: string; title: string}}) => createElement("div", {"data-testid": "store-page"}, `${entity.id}:${entity.title}`)}));
vi.mock("../src/features/commerce/CartMutationFeedback", () => ({CartMutationFeedbackView: () => null}));
vi.mock("../src/features/market/usePublicProductDetail", () => ({usePublicProductDetail: () => ({
  state: {status:"content",data:{detail:{product:boundary.product,variants:{items:[variant],total:1,nextCursor:null,capped:false},reviews:{items:[],total:0,average:0,nextCursor:null,capped:false},commerce:{deliveryDays:{minimum:7,maximum:14},shipping:{method:"标准配送",fee:0},afterSalesSummary:"按订单售后政策",priceUpdatedAt:"2026-09-10T00:00:00Z"}},presentationEvidence:{requestId:"read",traceId:null}}},
  retry:vi.fn(),maxLoadedVariants:100,maxLoadedReviews:100,
})}));
vi.mock("../src/features/market/usePublicProductCart", () => ({usePublicProductCart: () => ({
  selectedVariantId:boundary.ready?variant.id:null,selectedVariant:boundary.ready?variant:null,selectionReady:boundary.ready,
  authenticated: !boundary.auth, customizationConflict: boundary.conflict, existingItem:boundary.existing?{id:"line-A",quantity:1}:null, sessionBusy:false, sessionBinding:boundary.binding,
  add:boundary.add,selectVariant:boundary.select,authenticate:vi.fn(),retryMutation:vi.fn(),
  mutation:{busy:false,canRetrySameKey:boundary.retry,feedback:{status:"idle"}},
  cart:{state:boundary.cartError?{status:"error",message:"cart down",retryable:true}:boundary.auth?{status:"authentication-required",message:"请登录"}:{status:"empty"},retry:vi.fn()},
})}));

import { PublicProductDetailScreen } from "../src/features/market/PublicProductDetailScreen";
const variant={id:"variant-A",productId:"product-A",name:"M",attributes:{color:"灰色"},price:680,priceVersion:"price-v1",stock:2};
const callbacks = () => ({onBack:vi.fn(),onOpenAccount:vi.fn(),onOpenCart:vi.fn(),onBuyNow:vi.fn(),onCustomize:vi.fn()});
beforeEach(()=>{boundary.product={id:"product-A",storeId:null,store:null,name:"雾灰机能长裤",category:"长裤",coverUrl:null,basePrice:680,currency:"CNY",customizable:true};boundary.ready=false;boundary.auth=false;boundary.cartError=false;boundary.conflict=false;boundary.existing=false;boundary.retry=false;boundary.binding="account-A";boundary.add.mockReset().mockResolvedValue("success");boundary.select.mockReset();});
afterEach(cleanup);
it("routes favorite taps to the server-backed controller and renders its authoritative saved state", () => {
  const cb = callbacks(), view = render(<PublicProductDetailScreen productId="product-A" {...cb} />);
  fireEvent.click(view.getByRole("button", { name: "收藏", exact: true })); expect(boundary.favorite).toHaveBeenCalledOnce();
  expect(view.queryByText("商品收藏暂未开放。")).toBeNull();
  boundary.saved = true; view.rerender(<PublicProductDetailScreen productId="product-A" {...cb} />);
  expect(view.getByRole("button", { name: "已收藏", exact: true })).toBeDefined();
  boundary.saved = false; boundary.favorite.mockReset();
});

it("keeps favorite beside sharing and the five remaining footer actions functional",()=>{
  const cb=callbacks(),view=render(<PublicProductDetailScreen productId="product-A" {...cb}/>);
  for(const name of ["店铺","客服","收藏","加入购物车","定制同款","立即购买"]) expect(view.getByRole("button",{name,exact:true})).toBeDefined();
  expect(within(view.getByTestId("product-header-actions")).getByRole("button", {name:"收藏",exact:true})).toBeDefined();
  expect(within(view.getByTestId("product-footer")).queryByRole("button", {name:"收藏",exact:true})).toBeNull();
  fireEvent.click(view.getByRole("button",{name:"分享商品"}));expect(view.getByText("分享给")).toBeDefined();expect(view.getByText("复制链接")).toBeDefined();expect(view.getByText("生成海报")).toBeDefined();
  fireEvent.click(view.getByRole("button",{name:"返回商品列表"}));expect(cb.onBack).toHaveBeenCalledOnce();
});
it("keeps the same footer while disabling customization for standard stock and re-enables it for customizable stock",()=>{
  const cb=callbacks(),view=render(<PublicProductDetailScreen productId="product-A" {...cb}/>);
  fireEvent.click(view.getByRole("button",{name:"定制同款"}));expect(cb.onCustomize).toHaveBeenCalledWith(expect.objectContaining({id:"product-A",name:"雾灰机能长裤"}));
  boundary.product={...boundary.product,customizable:false};view.rerender(<PublicProductDetailScreen productId="product-A" {...cb}/>);
  const customize = view.getByRole("button",{name:"定制同款"});
  expect(customize.hasAttribute("disabled")).toBe(true);
  expect(view.getByText("标准商品")).toBeDefined();
  expect(view.getByRole("button",{name:"立即购买"}).hasAttribute("disabled")).toBe(false);
  fireEvent.click(customize); expect(cb.onCustomize).toHaveBeenCalledTimes(1);
  expect(view.queryByText("该商品目前未开放个性化定制。")).toBeNull();
  boundary.product={...boundary.product,customizable:true}; view.rerender(<PublicProductDetailScreen productId="product-A" {...cb}/>);
  expect(view.getByRole("button",{name:"定制同款"}).hasAttribute("disabled")).toBe(false);
  fireEvent.click(view.getByRole("button",{name:"定制同款"})); expect(cb.onCustomize).toHaveBeenCalledTimes(2);
});
it("does not submit or navigate before explicit specification selection",()=>{
  const cb=callbacks(),view=render(<PublicProductDetailScreen productId="product-A" {...cb}/>);
  fireEvent.click(view.getByRole("button",{name:"立即购买"}));
  expect(view.getByRole("button",{name:"请选择规格"}).hasAttribute("disabled")).toBe(true);
  expect(boundary.add).not.toHaveBeenCalled();expect(cb.onOpenCart).not.toHaveBeenCalled();
});

it.each(["empty", "existing", "customized", "unavailable"])("buys the selected SKU directly when the saved cart is %s", cartState => {
  boundary.ready = true; boundary.existing = cartState === "existing"; boundary.conflict = cartState === "customized"; boundary.cartError = cartState === "unavailable";
  const cb = callbacks(), view = render(<PublicProductDetailScreen productId="product-A" {...cb} />);
  fireEvent.click(view.getByRole("button", { name: "立即购买" }));
  fireEvent.click(view.getByRole("button", { name: "确认", exact: true }));
  expect(cb.onBuyNow).toHaveBeenCalledOnce();
  expect(cb.onBuyNow).toHaveBeenCalledWith(expect.objectContaining({ productId: "product-A", variantId: "variant-A", quantity: 1, expectedPriceVersion: "price-v1" }));
  expect(boundary.add).not.toHaveBeenCalled(); expect(cb.onOpenCart).not.toHaveBeenCalled();
});
it("requires authentication without adding or buying automatically", () => {
  boundary.ready = true; boundary.auth = true; const cb = callbacks(), view = render(<PublicProductDetailScreen productId="product-A" {...cb} />);
  fireEvent.click(view.getByRole("button", { name: "立即购买" })); fireEvent.click(view.getByRole("button", { name: "登录并继续" }));
  expect(cb.onOpenAccount).toHaveBeenCalledOnce(); expect(cb.onBuyNow).not.toHaveBeenCalled(); expect(boundary.add).not.toHaveBeenCalled();
});
it("the plus cart control opens specifications and only adds, never navigates", async () => {
  boundary.ready = true; const cb = callbacks(), view = render(<PublicProductDetailScreen productId="product-A" {...cb} />);
  expect(view.getByTestId("add-cart-plus")).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "加入购物车" }));
  const actions = view.getAllByRole("button", { name: "加入购物车" }); fireEvent.click(actions[actions.length - 1]!);
  await waitFor(() => expect(boundary.add).toHaveBeenCalledOnce());
  await waitFor(() => expect(view.queryByText("选择规格")).toBeNull());
  expect(view.getByTestId("add-cart-toast").textContent).toContain("已加入购物车");
  expect(cb.onBuyNow).not.toHaveBeenCalled(); expect(cb.onOpenCart).not.toHaveBeenCalled();
});
it("existing cart items cannot be added twice", () => {
  boundary.ready = true; boundary.existing = true; const cb = callbacks(), view = render(<PublicProductDetailScreen productId="product-A" {...cb} />);
  fireEvent.click(view.getByRole("button", { name: "加入购物车" }));
  expect(view.getByRole("button", { name: "已加入购物车" }).hasAttribute("disabled")).toBe(true);
  expect(boundary.add).not.toHaveBeenCalled(); expect(cb.onBuyNow).not.toHaveBeenCalled();
});
it("failed add remains retryable on the specification sheet", async () => {
  boundary.ready = true; boundary.add.mockResolvedValue("failure"); const cb = callbacks(), view = render(<PublicProductDetailScreen productId="product-A" {...cb} />);
  fireEvent.click(view.getByRole("button", { name: "加入购物车" }));
  fireEvent.click(view.getAllByRole("button", { name: "加入购物车" }).at(-1)!);
  await waitFor(() => expect(boundary.add).toHaveBeenCalledOnce());
  expect(view.getByText("选择规格")).toBeDefined();
  expect(view.queryByTestId("add-cart-toast")).toBeNull();
  expect(cb.onBuyNow).not.toHaveBeenCalled(); expect(cb.onOpenCart).not.toHaveBeenCalled();
});

it("shows authoritative information and honest empty reviews without a duplicate specification entry", () => {
  const view = render(<PublicProductDetailScreen productId="product-A" {...callbacks()} />);
  const information = within(view.getByTestId("product-detail-information"));
  for (const text of ["商品信息", "长裤", "支持个性定制", "物流与交付", "预计 7–14 天", "标准配送 · 包邮", "服务政策", "按订单售后政策"]) {
    expect(information.getByText(text)).toBeDefined();
  }
  expect(view.getByText("暂无买家评价")).toBeDefined();
  expect(view.queryByRole("button", { name: "选择商品规格" })).toBeNull();
  expect(view.queryByText(/100%|次日达|7天无理由/)).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "立即购买", exact: true }));
  expect(view.getByText("选择规格")).toBeDefined();
});

it("shows the product's store between information and reviews and opens the same store page as the footer", () => {
  const view = render(<PublicProductDetailScreen productId="product-A" {...callbacks()} />);
  expect(view.queryByRole("button", { name: /进店逛逛/u })).toBeNull();  // No store: no strip.
  cleanup();
  boundary.product = { ...boundary.product, storeId: "store-A", store: { id: "store-A", name: "雪线户外", storeType: "merchant" } };
  const withStore = render(<PublicProductDetailScreen productId="product-A" {...callbacks()} />);
  const strip = withStore.getByRole("button", { name: "进店逛逛：雪线户外" });
  expect(within(strip).getByText("平台已审核")).toBeDefined();
  const after = (first: Element, second: Element) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
  expect(after(withStore.getByTestId("product-detail-information"), strip)).toBe(true);
  expect(after(strip, withStore.getByText("暂无买家评价"))).toBe(true);
  fireEvent.click(strip);
  expect(withStore.getByTestId("store-page").textContent).toBe("store-A:雪线户外");
  expect(withStore.getByRole("button", { name: "店铺", exact: true })).toBeDefined();  // The footer action stays.
});

it("records a view of the loaded product for the account history", () => {
  boundary.recorded.length = 0;
  render(<PublicProductDetailScreen productId="product-A" {...callbacks()} />);
  expect(boundary.recorded).toContain("product:product-A");
});
