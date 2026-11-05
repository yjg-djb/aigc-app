vi.mock("../src/features/studio/useStudioWorkProduct.ts", () => ({ useStudioWorkProduct: () => ({}) }));
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { TryOnSourceItem } from "../src/shared/ai/agentClient/index.ts";
import { createAgentAppClient } from "../src/shared/ai/agentClient/index.ts";
import { useTryOnCatalog } from "../src/features/studio/useTryOnCatalog.ts";
import { CanvasDisplayControls } from "../src/features/studio/CanvasDisplayControls.tsx";

const h = vi.hoisted(() => ({ get: vi.fn(), transport: {}, isActive: () => true }));
vi.mock("../src/platform/navigation/ScreenFocus.tsx", () => ({ useScreenRequestGate: (enabled: boolean) => ({ active: enabled, revision: 0, client: h.transport, isActive: h.isActive }) }));
vi.mock("../src/shared/catalog/publicCatalogRepository.ts", () => ({ createPublicCatalogRepository: () => ({ getProductDetail: h.get }) }));
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({ mobileApiConfiguration: { status: "unconfigured" } }));
vi.mock("../src/shared/ui/RemoteImage.tsx", () => ({ RemoteImage: ({ uri, label }: { uri: string; label: string }) => <img src={uri} alt={label} /> }));
vi.mock("../src/shared/ui/AppIcon", () => ({ AppIcon: () => null }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const id = "80000000-0000-4000-8000-000000000001";
const unsupported: TryOnSourceItem = { source: "favorite", id, productId: id, garmentKey: id, variantId: null,
  title: "暂不可用于试穿", slot: null, contentPath: null, unavailableReason: "AI_TRY_ON_SLOT_UNAVAILABLE" };
let source = unsupported;
const requests = vi.fn();
const client = createAgentAppClient({ accountId: id, assertSessionBinding() {}, transport: { async requestWithMetadata<T>(path) {
  requests(path);
  return { data: { items: path.includes("source=favorite") ? [source] : [], nextAfter: null } as T,
    status: 200, requestId: null, traceId: null, idempotencyKey: null, idempotencyReplayed: null };
} } });
const onSelect = vi.fn(), onOpen = vi.fn();
function Harness() {
  const catalog = useTryOnCatalog(client, "test");
  return <CanvasDisplayControls client={client} catalog={catalog} onSelect={onSelect} onOpenItem={onOpen} disabled={false}
    onCreate={() => {}} onMarket={() => {}} onOpenAccount={() => {}} />;
}
it("shows the real favorite title and cover without pretending an unsupported product can be tried on", async () => {
  source = unsupported;
  h.get.mockResolvedValue({ value: { product: { name: "月弧戒指", basePrice: 199, currency: "CNY", store: { name: "月弧饰品" }, coverUrl: "https://assets.example/ring.png" } } });
  const view = render(<Harness />);
  await act(async () => { view.getByRole("button", { name: "我的收藏" }).click(); });
  await waitFor(() => expect(view.getByAltText("月弧戒指")).toBeDefined());
  expect(view.getByAltText("月弧戒指").getAttribute("src")).toBe("https://assets.example/ring.png");
  expect(view.getByText("月弧饰品")).toBeDefined(); expect(view.getByText("¥199")).toBeDefined();
  const badge = view.getByText("不支持服装试穿");
  expect(badge.parentElement?.parentElement?.contains(view.getByAltText("月弧戒指"))).toBe(true);
  expect(badge.parentElement?.parentElement?.contains(view.getByText("¥199"))).toBe(false);
  expect(view.getByRole("button", { name: "查看月弧戒指详情，这件商品暂不支持服装试穿" }).hasAttribute("disabled")).toBe(false);
  await act(async () => { view.getByRole("button", { name: "查看月弧戒指详情，这件商品暂不支持服装试穿" }).click(); });
  expect(onOpen).toHaveBeenCalledWith(source);
  expect(view.queryByRole("button", { name: "选择展示：月弧戒指" })).toBeNull();
  expect(requests.mock.calls.some(([path]) => path.endsWith("/content"))).toBe(false);
  view.rerender(<Harness />);
  expect(h.get).toHaveBeenCalledTimes(1);
  expect(onSelect).not.toHaveBeenCalled();
});

it("uses a public thumbnail for an eligible favorite and preserves its authoritative selection", async () => {
  source = { ...unsupported, title: "长裤", slot: "bottom", unavailableReason: null,
    contentPath: `/api/ai/try-on/sources/favorite/${id}/content` };
  h.get.mockResolvedValue({ value: { product: { name: "墨蓝丹宁长裤", basePrice: 299, currency: "CNY", store: { name: "丹宁店" }, coverUrl: "https://assets.example/pants.png" } } });
  const view = render(<Harness />);
  await act(async () => { view.getByRole("button", { name: "我的收藏" }).click(); });
  await waitFor(() => expect(view.getByAltText("墨蓝丹宁长裤")).toBeDefined());
  await act(async () => { view.getByRole("button", { name: "查看墨蓝丹宁长裤详情" }).click(); });
  expect(onOpen).toHaveBeenCalledWith(source); expect(onSelect).not.toHaveBeenCalled();
  await act(async () => { view.getByRole("button", { name: "选择展示：墨蓝丹宁长裤" }).click(); });
  expect(onSelect).toHaveBeenCalledWith(source);
  expect(requests.mock.calls.some(([path]) => path.endsWith("/content"))).toBe(false);
});
