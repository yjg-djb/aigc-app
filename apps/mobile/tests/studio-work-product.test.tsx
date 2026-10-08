import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useStudioWorkProduct } from "../src/features/studio/useStudioWorkProduct.ts";
import { useOriginalProduct } from "../src/features/commerce/useOriginalProduct.ts";
import type { AgentWorkspaceClient } from "../src/features/agents/useAgentWorkspace.ts";
import { designerUuid as id } from "./designer-fixtures.ts";

const state = vi.hoisted(() => ({ binding: "account-A", active: true, revision: 0, request: vi.fn(), catalog: vi.fn() }));
const transport = vi.hoisted(() => ({ requestWithMetadata: state.request }));
const isActive = vi.hoisted(() => () => state.active);
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => ({ sessionBinding: state.binding }) }));
vi.mock("../src/platform/navigation/ScreenFocus.tsx", () => ({ useScreenRequestGate: () => ({ client: transport, active: state.active, revision: state.revision, isActive }) }));
vi.mock("../src/shared/catalog/publicCatalogRepository.ts", () => ({ createPublicCatalogRepository: () => ({ getProductDetail: state.catalog }) }));
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({ mobileApiConfiguration: { status: "unconfigured" } }));
const confirmed = { source: { version: 1 as const, accountId: id(1), projectId: id(2), agent: "creative" as const, id: id(3) },
  design: { taskId: id(4), taskVersion: 1, identitySha256: "a".repeat(64) }, confirmationId: id(5), replayed: false };
const context = { designVersionId: id(6), confirmationId: id(5), productId: id(7), storeId: id(8), variants: [{ id: id(9), name: "M" }], variantRequired: true, validity: "quote_required" };
const summary = { designVersionId: id(6), currency: "CNY", amountUnit: "CNY_fen", unitPriceMinor: 10000, customizationFeeMinor: 100, priceKind: "from", validity: "quote_required" };
const owner = { getConfirmedWork: vi.fn().mockResolvedValue({ confirmed }) } as unknown as AgentWorkspaceClient;
beforeEach(() => {
  state.binding = "account-A"; state.active = true; state.revision = 0; state.request.mockReset(); state.catalog.mockReset();
  state.request.mockImplementation(async path => {
    if (path.endsWith("purchase-product")) return { status: 200, data: { product: { context, product: { name: "云白重磅T恤", storeName: "日常衣橱", description: "" } } } };
    if (path.endsWith("purchase-summary")) return { status: 200, data: { summary } };
    throw Error("Unexpected request");
  });
});
afterEach(cleanup);
it("reads the saved work name, merchant and authoritative unit price without adding or ordering", async () => {
  const view = renderHook(() => useStudioWorkProduct(owner, id(3)));
  await waitFor(() => expect(view.result.current.priceMinor).toBe(10000));
  expect(view.result.current).toMatchObject({ name: "云白重磅T恤", storeName: "日常衣橱" });
  expect(state.request.mock.calls).toHaveLength(2);
  expect(state.request.mock.calls[1]![1]).toMatchObject({ expectedSessionBinding: "account-A", body: { designVersionId: id(6) } });
});
it("keeps product information on quote failure, then retries the server price", async () => {
  const handler = state.request.getMockImplementation()!;
  state.request.mockImplementation((path, options) => path.endsWith("purchase-summary") ? Promise.reject(Error("offline")) : handler(path, options));
  const view = renderHook(() => useStudioWorkProduct(owner, id(3)));
  await waitFor(() => expect(view.result.current.priceError).toBe("价格读取失败"));
  expect(view.result.current.storeName).toBe("日常衣橱");
  expect(view.result.current.priceMinor).toBeUndefined();
  state.request.mockImplementation(handler); act(() => view.result.current.retry());
  await waitFor(() => expect(view.result.current.priceMinor).toBe(10000));
});
it("discards a late private price across account and focus changes", async () => {
  let release!: (value: unknown) => void;
  const handler = state.request.getMockImplementation()!;
  state.request.mockImplementation((path, options) => path.endsWith("purchase-summary") ? new Promise(resolve => { release = resolve; }) : handler(path, options));
  const view = renderHook(() => useStudioWorkProduct(owner, id(3)));
  await waitFor(() => expect(release).toBeTypeOf("function"));
  state.binding = "account-B"; state.active = false; state.revision++; view.rerender();
  await act(async () => { release({ status: 200, data: { summary } }); });
  expect(view.result.current.name).toBeUndefined(); expect(view.result.current.priceMinor).toBeUndefined();
});
it("rereads only the original product ID and suppresses stale template responses", async () => {
  let release!: (value: unknown) => void;
  state.catalog.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }))
    .mockResolvedValueOnce({ value: { product: { id: id(8), coverUrl: "original-B.png" }, variants: { items: [] } } });
  const view = renderHook(({ productId }) => useOriginalProduct(productId), { initialProps: { productId: id(7) } });
  view.rerender({ productId: id(8) });
  await act(async () => { release({ value: { product: { id: id(7), coverUrl: "original-A.png" }, variants: { items: [] } } }); });
  await waitFor(() => expect(view.result.current.product?.id).toBe(id(8)));
  expect(view.result.current.product?.coverUrl).toBe("original-B.png");
  expect(state.catalog.mock.calls.map(call => call[0])).toEqual([id(7), id(8)]);
});

it.each([["AI_DESIGNER_PURCHASE_RULES_REQUIRED", "定制计价待店铺配置"], ["AI_DESIGNER_PURCHASE_STOCK_SHORTAGE", "暂时缺货"], ["AI_DESIGNER_PURCHASE_PRODUCT_UNAVAILABLE", "商品暂不可购买"]])("explains %s without inventing a free price", async (code, message) => {
  const handler = state.request.getMockImplementation()!;
  state.request.mockImplementation((path, options) => path.endsWith("purchase-summary") ? Promise.reject({ code }) : handler(path, options));
  const view = renderHook(() => useStudioWorkProduct(owner, id(3)));
  await waitFor(() => expect(view.result.current.priceError).toBe(message));
  expect(view.result.current.priceMinor).toBeUndefined();
});
it("rejects malformed or mismatched summary money and never falls back to the base product price", async () => {
  const handler = state.request.getMockImplementation()!;
  state.request.mockImplementation((path, options) => path.endsWith("purchase-summary") ? Promise.resolve({ status: 200, data: { summary: { ...summary, customizationFeeMinor: 10001 } } }) : handler(path, options));
  const view = renderHook(() => useStudioWorkProduct(owner, id(3)));
  await waitFor(() => expect(view.result.current.priceError).toBe("价格读取失败"));
  expect(view.result.current.priceMinor).toBeUndefined();
});
