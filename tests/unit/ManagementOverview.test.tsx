import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ManagementOverview } from "../../src/app/features/management/ManagementOverview";
const request = vi.hoisted(() => vi.fn());
vi.mock("../../src/app/services/httpClient", () => ({ apiRequest: request }));
vi.mock("../../src/app/features/admin/api", () => ({ getPlatformOverview: request }));
afterEach(() => { cleanup(); request.mockReset(); });
describe("management metric truthfulness", () => {
  it("labels zero and the snapshot definition without demo revenue", async () => {
    request.mockResolvedValue({ checked_at: "2026-09-13T05:00:00Z", metrics: [{ key: "products", label: "商品总数", value: 0, definition: "本店所有状态商品" }] });
    render(<ManagementOverview scope="store" storeId="store-id" />);
    expect(await screen.findByText("商品总数")).toBeTruthy(); expect(screen.getByText("0")).toBeTruthy();
    expect(request).toHaveBeenCalledWith("/api/merchant/overview?store_id=store-id");
    expect(screen.getByText(/非今日新增或营收/)).toBeTruthy();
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
