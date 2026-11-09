import { createElement, type ReactNode } from "react";
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const boundary = vi.hoisted(() => {
  vi.stubGlobal("require", () => 1);
  return { loading: false, verifying: false, recorded: [] as string[], product: {} as Record<string, unknown>, add: vi.fn(), select: vi.fn(), favorite: vi.fn(), saved: false, favoriteBusy: false, binding: "account-A", cartError: false, conflict: false, existing: false, ready: false, retry: false, auth: false };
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
  verifying: boundary.verifying,
  state: boundary.loading ? {status:"loading"} : {status:"content",data:{detail:{product:boundary.product,variants:{items:[variant],total:1,nextCursor:null,capped:false},reviews:{items:[],total:0,average:0,nextCursor:null,capped:false},commerce:{deliveryDays:{minimum:7,maximum:14},shipping:{method:"标准配送",fee:0},afterSalesSummary:"按订单售后政策",priceUpdatedAt:"2026-09-10T00:00:00Z"}},presentationEvidence:{requestId:"read",traceId:null}}},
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

import { clearProductPreviews, rememberProductPreview } from "../src/shared/catalog/productPreviews";
afterEach(() => { boundary.loading = false; boundary.verifying = false; clearProductPreviews(); });

it("opens on the product's own frame with the name the list showed; the price waits and nothing can be pressed (plan B, 2026-11-09)", () => {
  rememberProductPreview({ id: "product-A", name: "雾灰机能长裤", coverUrl: null });
  boundary.loading = true;
  const cb = callbacks(), view = render(<PublicProductDetailScreen productId="product-A" {...cb} />);
  expect(view.getByText("雾灰机能长裤")).toBeDefined();               // Known at once from the list.
  expect(view.queryByText("¥680")).toBeNull();                        // The price is shown only once confirmed.
  expect(view.queryByText("正在核对价格、规格与交付信息。")).toBeNull();  // No page-wide spinner screen.
  for (const name of ["店铺", "客服", "加入购物车", "定制同款", "立即购买"])
    expect((view.getByRole("button", { name, exact: true }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(view.getByRole("button", { name: "返回商品列表" })); expect(cb.onBack).toHaveBeenCalledOnce();
  expect(view.queryByRole("button", { name: "分享商品" })).toBeNull();
});

it("without a known preview the picture and name are placeholders too", () => {
  boundary.loading = true;
  const view = render(<PublicProductDetailScreen productId="product-A" {...callbacks()} />);
  expect(view.queryByText("雾灰机能长裤")).toBeNull();
  expect((view.getByRole("button", { name: "立即购买", exact: true }) as HTMLButtonElement).disabled).toBe(true);
});

it("a recent read reopens complete, but buying waits until the current read confirms it", () => {
  boundary.verifying = true;
  const view = render(<PublicProductDetailScreen productId="product-A" {...callbacks()} />);
  expect(view.getByText("雾灰机能长裤")).toBeDefined();
  for (const name of ["加入购物车", "定制同款", "立即购买"])
    expect((view.getByRole("button", { name, exact: true }) as HTMLButtonElement).disabled).toBe(true);
  boundary.verifying = false; view.rerender(<PublicProductDetailScreen productId="product-A" {...callbacks()} />);
  expect((view.getByRole("button", { name: "立即购买", exact: true }) as HTMLButtonElement).disabled).toBe(false);
});
