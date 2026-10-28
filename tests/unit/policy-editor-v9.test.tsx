import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PolicyEditor } from "../../src/app/features/management/PolicyEditor";

const request = vi.hoisted(() => vi.fn());
vi.mock("../../src/app/services/httpClient", () => ({ apiRequest: request }));
vi.mock("../../src/app/features/merchant/api", () => ({ listStoreApplications: vi.fn(async () => ({ items: [{ id: "a1000000-0000-4000-8000-000000000001", name: "雪线户外" }] })) }));
vi.mock("../../src/app/features/admin/categoryApi", () => ({ listManagedCategories: vi.fn(async () => [{ id: "c1", name: "T恤", status: "active", allows_products: true }]) }));
afterEach(() => { cleanup(); request.mockReset(); });

const store = "a1000000-0000-4000-8000-000000000001";
const page = { checked_at: "2026-10-28T00:00:00Z", has_more: false, next_cursor: null, items: [
  { id: "b1", status: "pending", name: "雪线户外", owner_entity_name: "雪线户外品牌公司", owner_store_id: store },
  { id: "b2", status: "active", name: "微光", owner_entity_name: "微光工作室", owner_store_id: "unknown" },
] };

describe("brand and IP licence page (V9)", () => {
  it("lists registrations with store names and counts, and approves a pending one in its row", async () => {
    request.mockImplementation(async (path: string) => path.includes("/status") ? {} : page);
    render(<PolicyEditor />);
    expect(await screen.findByText("雪线户外品牌公司")).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText("雪线户外").length).toBeGreaterThan(1));  // brand name and resolved store name
    expect(screen.getByRole("button", { name: "待审核 1" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "通过" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith("/api/admin/policy-governance/brands/b1/status", expect.objectContaining({ method: "PATCH" })));
    const body = JSON.parse((request.mock.calls.find(call => String(call[0]).endsWith("/b1/status"))![1] as { body: string }).body);
    expect(body).toMatchObject({ status: "active" }); expect(body.reason.length).toBeGreaterThanOrEqual(4);
  });

  it("asks for the reason on the row before suspending", async () => {
    request.mockImplementation(async (path: string) => path.includes("/status") ? {} : page);
    render(<PolicyEditor />);
    fireEvent.click(await screen.findByRole("button", { name: "停用" }));
    const confirm = screen.getByRole("button", { name: "确认停用" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("停用原因"), { target: { value: "授权已到期" } });
    fireEvent.click(confirm);
    await waitFor(() => expect(request).toHaveBeenCalledWith("/api/admin/policy-governance/brands/b2/status", expect.objectContaining({ body: expect.stringContaining("授权已到期") })));
  });

  it("registers a brand with the chosen store instead of a pasted id", async () => {
    request.mockImplementation(async (path: string, init?: { method?: string }) => init?.method === "POST" ? {} : page);
    render(<PolicyEditor />);
    fireEvent.click(screen.getByRole("button", { name: "新增登记" }));
    fireEvent.change(screen.getByPlaceholderText("如：雪线户外"), { target: { value: "雪线户外" } });
    fireEvent.change(screen.getByPlaceholderText("如：雪线户外品牌有限公司"), { target: { value: "雪线户外品牌公司" } });
    await waitFor(() => expect(screen.getByRole("option", { name: "雪线户外" })).toBeTruthy());
    fireEvent.change(screen.getByLabelText("选择店铺"), { target: { value: store } });
    fireEvent.change(screen.getByPlaceholderText("如：签约后补登记"), { target: { value: "签约后补登记" } });
    fireEvent.click(screen.getByRole("button", { name: "保存为待审核" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith("/api/admin/policy-governance/brands", expect.objectContaining({ method: "POST" })));
    const body = JSON.parse((request.mock.calls.find(call => call[0] === "/api/admin/policy-governance/brands" && (call[1] as { method?: string })?.method === "POST")![1] as { body: string }).body);
    expect(body).toMatchObject({ name: "雪线户外", owner_entity_name: "雪线户外品牌公司", owner_store_id: store, reason: "签约后补登记" });
  });
});
