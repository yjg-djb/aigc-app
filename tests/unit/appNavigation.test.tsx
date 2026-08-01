import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildNavigationUrl,
  createAppHistoryState,
  readAppHistoryState,
  readRouteFromUrl,
} from "../../src/app/navigation/appHistory";
import { findProductByResourceId } from "../../src/app/navigation/productRoute";
import { useAppNavigation } from "../../src/app/navigation/useAppNavigation";
import type { ProductItem } from "../../src/app/domain/catalog";

const product: ProductItem = {
  id: 7,
  title: "测试商品",
  type: "服装",
  creator: "测试店铺",
  lvl: "Lv.1",
  canProduce: true,
  custom: 80,
  price: "¥299",
  remixes: 0,
  rating: 5,
  reviews: 0,
  material: "棉",
  size: "M",
  tag: "",
  story: "测试",
  img: "/test.png",
};
const order = {
  id: "#TEST-1",
  remoteId: "11111111-1111-4111-8111-111111111111",
  title: "测试订单",
  status: "待支付",
  step: 1,
  date: "2026-07-27",
  delivery: "待确认",
  price: "¥299",
  material: "棉",
  size: "M",
  tracking: "",
  itemIds: [7],
  img: "/test.png",
};
const creation = {
  projectId: "33333333-3333-4333-8333-333333333333",
  item: product,
  attrs: { prompt: "private creation" },
};

describe("app navigation history", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/?demo=1");
  });

  it("preserves unrelated query parameters and writes stable route identifiers", () => {
    const detailUrl = buildNavigationUrl(
      "market",
      { view: "productDetail", data: product },
      "http://localhost/?demo=1&legacy=kept",
    );
    expect(detailUrl).toBe("/?demo=1&legacy=kept&tab=market&view=product&id=7");

    const rootUrl = buildNavigationUrl("create", null, `http://localhost${detailUrl}`);
    expect(rootUrl).toBe("/?demo=1&legacy=kept&tab=create");

    const remoteUrl = buildNavigationUrl("market", {
      view: "productDetail",
      data: { ...product, remoteId: "remote-product-7" },
    }, "http://localhost/?demo=1");
    expect(remoteUrl).toContain("id=remote-product-7");

    const merchantUrl = buildNavigationUrl("market", {
      view:"merchantWorkbench",
      data:{ section:"orders" },
    }, "http://localhost/?demo=1");
    expect(merchantUrl).toBe("/?demo=1&tab=market&view=merchant&section=orders");
    expect(readRouteFromUrl("https://example.com/?tab=market&view=merchant&section=finance"))
      .toEqual({ view:"merchantWorkbench", data:{ section:"finance" } });
    expect(readRouteFromUrl(`http://localhost${merchantUrl}`)).toEqual({
      view:"merchantWorkbench",
      data:{ section:"orders" },
    });
    const platformUrl = buildNavigationUrl("market", {
      view:"platformAdmin",
      data:{ section:"merchants" },
    });
    expect(platformUrl).toContain("view=platform");
    expect(platformUrl).toContain("section=merchants");
    expect(readRouteFromUrl(`http://localhost${platformUrl}`)).toEqual({
      view:"platformAdmin",
      data:{ section:"merchants" },
    });
  });

  it("reads only valid public product intents from copied URLs", () => {
    expect(readRouteFromUrl("http://localhost/?tab=market&view=product&id=remote_7"))
      .toEqual({ view: "productDetailLookup", data: { resourceId: "remote_7" } });
    expect(readRouteFromUrl("http://localhost/?view=order&id=%23PRIVATE"))
      .toBeNull();
    expect(readRouteFromUrl("http://localhost/?view=product&id=bad%2Fpath"))
      .toBeNull();
  });

  it("writes and restores only opaque UUID order links", () => {
    const orderUrl = buildNavigationUrl(
      "profile",
      { view: "orderDetail", data: order },
      "http://localhost/?demo=1",
    );
    expect(orderUrl).toBe(
      "/?demo=1&tab=profile&view=order&id=11111111-1111-4111-8111-111111111111",
    );
    expect(readRouteFromUrl(`http://localhost${orderUrl}`)).toEqual({
      view: "orderDetailLookup",
      data: { resourceId: order.remoteId },
    });
    expect(readRouteFromUrl("http://localhost/?view=order&id=%23TEST-1"))
      .toBeNull();
  });

  it("writes and restores a creation as an account-scoped UUID lookup", () => {
    const creationUrl = buildNavigationUrl(
      "profile",
      { view: "createdProduct", data: creation },
      "http://localhost/?demo=1",
    );
    expect(creationUrl).toBe(
      "/?demo=1&tab=profile&view=creation&id=33333333-3333-4333-8333-333333333333",
    );
    expect(readRouteFromUrl(`http://localhost${creationUrl}`)).toEqual({
      view: "creationDetailLookup",
      data: { resourceId: creation.projectId },
    });
    expect(createAppHistoryState({
      tab: "profile",
      route: { view: "createdProduct", data: creation },
      depth: 1,
    }, "user:a").route).toEqual({
      view: "creationDetailLookup",
      data: { resourceId: creation.projectId },
    });
  });

  it("restores a copied product URL as a lookup route", () => {
    window.history.replaceState(
      null,
      "",
      "/?demo=1&tab=market&view=product&id=remote-product-7",
    );
    const { result } = renderHook(() => useAppNavigation("demo"));

    expect(result.current.tab).toBe("market");
    expect(result.current.route).toEqual({
      view: "productDetailLookup",
      data: { resourceId: "remote-product-7" },
    });
    expect(window.location.search).toContain("view=product");
  });

  it("resolves product links by stable remote id before local catalog id", () => {
    const remoteProduct = { ...product, id: 99, remoteId: "remote-product-7" };
    expect(findProductByResourceId([product, remoteProduct], "remote-product-7"))
      .toBe(remoteProduct);
    expect(findProductByResourceId([product], "7")).toBe(product);
    expect(findProductByResourceId([product], "missing")).toBeNull();
  });

  it("rejects route state from another signed-in data scope", () => {
    const state = createAppHistoryState({
      tab: "market",
      route: { view: "productDetail", data: product },
      depth: 1,
    }, "user:a");

    expect(readAppHistoryState(state, "user:a")?.route?.view).toBe("productDetail");
    expect(readAppHistoryState(state, "user:b")).toBeNull();
  });

  it("writes tab and detail navigation to browser history", () => {
    const { result } = renderHook(() => useAppNavigation("demo"));

    act(() => result.current.navigateTab("market"));
    expect(result.current.tab).toBe("market");
    expect(window.location.search).toContain("tab=market");

    act(() => result.current.pushRoute({ view: "productDetail", data: product }));
    expect(result.current.route?.view).toBe("productDetail");
    expect(result.current.historyDepth).toBe(1);
    expect(window.location.search).toContain("view=product");
    expect(window.location.search).toContain("id=7");
  });

  it("restores the previous application entry on browser popstate", () => {
    const { result } = renderHook(() => useAppNavigation("demo"));

    act(() => result.current.navigateTab("market"));
    act(() => result.current.pushRoute({ view: "productDetail", data: product }));
    const productState = window.history.state;
    const productUrl = window.location.href;
    act(() => result.current.pushRoute({
      view: "checkout",
      data: { items: [product], source: "product" },
    }));

    act(() => {
      window.history.replaceState(productState, "", productUrl);
      window.dispatchEvent(new PopStateEvent("popstate", { state: productState }));
    });

    expect(result.current.route?.view).toBe("productDetail");
    expect(result.current.historyDepth).toBe(1);
  });

  it("uses browser back for a nested route and replaces checkout after completion", () => {
    const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
    const { result } = renderHook(() => useAppNavigation("demo"));

    act(() => result.current.pushRoute({
      view: "checkout",
      data: { items: [product], source: "market" },
    }));
    act(() => result.current.replaceRoute({
      view: "orderDetail",
      data: order,
    }));

    expect(result.current.route?.view).toBe("orderDetail");
    expect(window.history.state.route).toEqual({
      view: "orderDetailLookup",
      data: { resourceId: order.remoteId },
    });

    act(() => result.current.popRoute());
    expect(back).toHaveBeenCalledOnce();
  });

  it("clears account-bound route data when the identity scope changes", () => {
    const { result, rerender } = renderHook(
      ({ scope }) => useAppNavigation(scope),
      { initialProps: { scope: "user:a" as string | null } },
    );
    act(() => result.current.navigateTab("profile"));
    act(() => result.current.pushRoute({ view: "orderDetail", data: order }));

    rerender({ scope: "user:b" });

    expect(result.current.tab).toBe("discover");
    expect(result.current.route).toBeNull();
    expect(window.history.state.scope).toBe("user:b");
    expect(window.location.search).toBe("?demo=1");
  });

  it("preserves public product details across identity resolution", () => {
    const { result, rerender } = renderHook(
      ({ scope }) => useAppNavigation(scope),
      { initialProps: { scope: null as string | null } },
    );
    act(() => result.current.navigateTab("market"));
    act(() => result.current.pushRoute({ view: "productDetail", data: product }));

    rerender({ scope: "user:a" });

    expect(result.current.tab).toBe("market");
    expect(result.current.route?.view).toBe("productDetail");
    expect(result.current.historyDepth).toBe(0);
    expect(window.history.state.scope).toBe("user:a");
  });

  it("preserves an order lookup only while the initial account is resolving", () => {
    window.history.replaceState(
      null,
      "",
      `/?tab=profile&view=order&id=${order.remoteId}`,
    );
    const { result, rerender } = renderHook(
      ({ scope }) => useAppNavigation(scope),
      { initialProps: { scope: null as string | null } },
    );

    expect(result.current.route?.view).toBe("orderDetailLookup");
    rerender({ scope: "user:a" });
    expect(result.current.route?.view).toBe("orderDetailLookup");
    expect(window.history.state.scope).toBe("user:a");

    rerender({ scope: "user:b" });
    expect(result.current.route).toBeNull();
    expect(result.current.tab).toBe("discover");
  });

  it("preserves a creation lookup only for initial identity resolution", () => {
    window.history.replaceState(
      null,
      "",
      `/?tab=profile&view=creation&id=${creation.projectId}`,
    );
    const { result, rerender } = renderHook(
      ({ scope }) => useAppNavigation(scope),
      { initialProps: { scope: null as string | null } },
    );

    expect(result.current.route?.view).toBe("creationDetailLookup");
    rerender({ scope: "user:a" });
    expect(result.current.route?.view).toBe("creationDetailLookup");

    rerender({ scope: "user:b" });
    expect(result.current.route).toBeNull();
    expect(result.current.tab).toBe("discover");
  });
});
