import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import { ManagementOverview } from "../../src/app/features/management/ManagementOverview";
const request = vi.hoisted(() => vi.fn());
vi.mock("../../src/app/services/httpClient", () => ({ apiRequest: request }));
vi.mock("../../src/app/features/admin/api", () => ({ getPlatformOverview: request }));
afterEach(() => { cleanup(); request.mockReset(); });
describe("management metric truthfulness", () => {
  it.each([undefined, { orders: 0, sales: 0, currency: "CNY" }])("shows an open-ended license without an expiry or a countdown with today=%o", async (today) => {
    request.mockResolvedValue({ checked_at: "2026-12-12T01:00:00Z", today, qualification_expires_at: "9999-12-31T15:59:59.999Z", metrics: [{key: "products", label: "商品总数", value: 0, definition: "本店商品"}] });
    render(<ManagementOverview scope="store" storeId="store-id" />);
    expect(await screen.findByText("长期有效")).toBeInTheDocument();
    expect(screen.queryByText(/9999|有效至|剩 .* 天/)).not.toBeInTheDocument();
  });
  it("labels zero and the snapshot definition without demo revenue", async () => {
    request.mockResolvedValue({ checked_at: "2026-09-13T05:00:00Z", metrics: [{ key: "products", label: "商品总数", value: 0, definition: "本店所有状态商品" }] });
    render(<ManagementOverview scope="store" storeId="store-id" />);
    expect(await screen.findByText("商品总数")).toBeTruthy(); expect(screen.getByText("0")).toBeTruthy();
    expect(request).toHaveBeenCalledWith("/api/merchant/overview?store_id=store-id");
  });
  it("shows today and turns each store to-do into a link to the page that handles it", async () => {
    request.mockResolvedValue({ checked_at: "2026-10-28T05:00:00Z", today: { orders: 3, sales: 268.5, currency: "CNY" }, qualification_expires_at: "2027-01-31T00:00:00Z", metrics: [
      { key: "awaiting_shipment", label: "待发货", value: 2, definition: "已付款、还没发货的订单" }, { key: "open_after_sales", label: "待处理售后", value: 0, definition: "买家申请、还没处理完的售后" },
      { key: "low_stock", label: "低库存", value: 1, definition: "库存低于提醒值的规格" }, { key: "rejected_products", label: "被驳回商品", value: 0, definition: "平台审核没通过的商品" },
      { key: "products", label: "商品总数", value: 9, definition: "本店所有状态的商品" }] });
    render(<MemoryRouter><ManagementOverview scope="store" storeId="store-id" base="/manage/store" /></MemoryRouter>);
    expect((await screen.findByText("待发货")).closest("a")?.getAttribute("href")).toBe("/manage/store/orders");
    expect(screen.getByText("待处理售后").closest("a")?.getAttribute("href")).toBe("/manage/store/after-sales");
    expect(screen.getByText("低库存").closest("a")?.getAttribute("href")).toBe("/manage/store/products");
    expect(screen.getByText("¥268.50")).toBeTruthy(); expect(screen.getByText("3")).toBeTruthy();
    expect(screen.getByText("商品总数").closest("a")).toBeNull(); expect(screen.getByText(/资质有效至/)).toBeTruthy();
  });
  it("shows the platform's day and turns each queue into a link to the page that handles it", async () => {
    request.mockResolvedValue({ checked_at: "2026-10-28T05:00:00Z", queues: { stores: 4, products: 0, publications: 1, orders: 7 }, today: { orders: 3, sales: 1398, new_users: 2, ai_generations: 14, ai_failures: 2 } });
    render(<MemoryRouter><ManagementOverview scope="platform" base="/manage/platform" /></MemoryRouter>);
    expect((await screen.findByText("待审店铺")).closest("a")?.getAttribute("href")).toBe("/manage/platform/stores");
    expect(screen.getByText("待审作品").closest("a")?.getAttribute("href")).toBe("/manage/platform/publications");
    expect(screen.getByText("¥1,398")).toBeTruthy(); expect(screen.getByText("失败 2")).toBeTruthy();
    expect(screen.getByText(/未完结订单/).closest("a")?.getAttribute("href")).toBe("/manage/platform/orders");
    expect(screen.queryByText(/pending/)).toBeNull();
  });
  it("reports failures instead of rendering zero as successful data", async () => {
    request.mockRejectedValue(new Error("权限已撤销"));
    render(<ManagementOverview scope="store" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("权限已撤销"); expect(screen.queryByText("0")).toBeNull();
  });
  it("does not display the previous scope while loading a different scope", async () => {
    request.mockResolvedValueOnce({ checked_at: "2026-09-13T05:00:00Z", metrics: [{ key: "products", label: "甲店商品", value: 42, definition: "本店" }] });
    const view = render(<ManagementOverview scope="store" storeId="a" />);
    await screen.findByText("甲店商品");
    request.mockImplementationOnce(() => new Promise(() => {}));
    view.rerender(<ManagementOverview scope="store" storeId="b" />);
    await waitFor(() => expect(screen.queryByText("甲店商品")).toBeNull());
  });
});
