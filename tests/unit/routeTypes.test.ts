import { beforeEach, describe, expect, it } from "vitest";

import type { ProductItem } from "../../src/app/features/catalog/viewModel";
import type { DisplayOrder } from "../../src/app/utils/commerce";
import {
  cacheSubEntry,
  parseAppRoute,
  pathForMarketWorkspace,
  pathForMainTab,
  readSubEntry,
  type SubEntry,
} from "../../src/app/routes/routeTypes";

const product: ProductItem = {
  id: 42,
  remoteId: "00000000-0000-4000-8000-000000000042",
  title: "测试商品",
  type: "戒指",
  creator: "Tester",
  lvl: "Lv.1",
  canProduce: true,
  custom: 80,
  price: "¥680",
  remixes: 1,
  rating: 5,
  reviews: 1,
  material: "925银",
  size: "12号",
  tag: "",
  story: "route test",
  img: "/product.png",
};

describe("URL-backed application routes", () => {
  beforeEach(() => window.sessionStorage.clear());

  it("maps main tabs and profile orders to stable URLs", () => {
    expect(pathForMainTab("discover")).toBe("/discover");
    expect(pathForMainTab("profile", 1)).toBe("/profile/orders");
    expect(parseAppRoute("/profile/orders")).toEqual({ kind:"main", tab:"profile", profileSection:1 });
  });

  it("maps merchant and administrator workspaces to role URLs", () => {
    expect(pathForMarketWorkspace("merchant-products")).toBe("/merchant/products");
    expect(pathForMarketWorkspace("admin-orders")).toBe("/admin/orders");
    expect(parseAppRoute("/merchant/apply")).toEqual({ kind:"workspace", workspace:"merchant-apply" });
    expect(parseAppRoute("/admin/products")).toEqual({ kind:"workspace", workspace:"admin-products" });
  });

  it("uses product identity in the URL and restores the typed payload", () => {
    const entry: SubEntry<"productDetail"> = { view:"productDetail", data:product, originTab:"market" };
    const target = cacheSubEntry("demo:user", entry);
    expect(target.path).toBe(`/products/${product.remoteId}`);

    const route = parseAppRoute(target.path);
    expect(route.kind).toBe("sub");
    if (route.kind !== "sub") throw new Error("expected sub route");
    expect(readSubEntry("demo:user", route, null)).toEqual(entry);
  });

  it("uses the server-owned order UUID instead of the display number in cloud-capable URLs",()=>{
    const order:DisplayOrder={id:"#OD-ROUTE-1",remoteId:"10000000-0000-4000-8000-000000000099",title:"订单商品",status:"待支付",step:0,date:"2026/9/2",delivery:"待支付",price:"¥99",material:"订单摘要",size:"1 件",tracking:"打开后读取服务端详情",itemIds:[],img:"/product.png"};
    const target=cacheSubEntry("cloud:account",{view:"orderDetail",data:order,originTab:"profile"});
    expect(target.path).toBe(`/orders/${order.remoteId}`);
    expect(parseAppRoute(target.path)).toEqual({kind:"sub",view:"orderDetail",id:order.remoteId});
  });

  it("rejects malformed cached payloads", () => {
    const route = parseAppRoute("/orders/order-1");
    if (route.kind !== "sub") throw new Error("expected sub route");
    window.sessionStorage.setItem("atelier:route:demo:user:orderDetail:order-1", JSON.stringify({ view:"orderDetail", data:{ id:1 } }));
    expect(readSubEntry("demo:user", route, null)).toBeNull();
  });
});
