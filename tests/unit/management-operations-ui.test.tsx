import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FinanceOperationForm } from "../../src/app/features/management/FinanceOperationForm";
import { PlatformFinance } from "../../src/app/features/management/PlatformFinance";
import { StoreProfile } from "../../src/app/features/management/StoreProfile";
import { AiManualTasks } from "../../src/app/features/management/AiManualTasks";
const mocks = vi.hoisted(() => ({ request: vi.fn(), readStore: vi.fn(), updateStore: vi.fn() }));
vi.mock("../../src/app/services/httpClient", () => ({ apiRequest: mocks.request }));
vi.mock("../../src/app/features/merchant/api", () => ({ getMerchantStore: mocks.readStore, updateMerchantStore: mocks.updateStore }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });
describe("management operation UI", () => {
  it("keeps the same financial intent key after an uncertain response", async () => {
    mocks.request.mockRejectedValueOnce(new Error("Response lost")).mockResolvedValueOnce({ id: "saved" }); const saved = vi.fn();
    render(<FinanceOperationForm title="保存复核" path="/api/admin/settlement-adjustments/id/actions" fields={[{ name: "note", label: "复核说明" }]} payload={values => ({ action: "approve", note: values.get("note") })} onSaved={saved} />);
    fireEvent.change(screen.getByLabelText("复核说明"), { target: { value: "Verified receipt" } }); fireEvent.click(screen.getByRole("button", { name: "保存复核" }));
    expect(mocks.request).not.toHaveBeenCalled(); fireEvent.click(screen.getByRole("button", { name: "确认提交" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Response lost"); expect(saved).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "确认提交" })); await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    const first = mocks.request.mock.calls[0]![1], second = mocks.request.mock.calls[1]![1]; expect(first.headers["Idempotency-Key"]).toBe(second.headers["Idempotency-Key"]); expect(JSON.parse(first.body).idempotency_key).toBe(first.headers["Idempotency-Key"]);
  });
  it("shows batches to a reader without financial mutation controls", async () => {
    mocks.request.mockResolvedValue({ items: [{ id: "id", store_id: "store", batch_no: "SETTLE-01", status: "draft", payable_amount: 25, currency: "CNY", cutoff_at: new Date().toISOString() }], next_cursor: null });
    render(<PlatformFinance canManage={false} />); expect(await screen.findByText("SETTLE-01")).toBeTruthy(); expect(screen.queryByRole("button", { name: "创建结算批次" })).toBeNull(); expect(screen.queryByRole("button", { name: "审核批次" })).toBeNull();
  });
  it("does not report a store save as verified if the authoritative reread is a different store", async () => {
    const store = { id: "mine", name: "My store", description: "Original description", slug: "mine", store_type: "merchant" as const, status: "active" as const }, changed = vi.fn(); mocks.updateStore.mockResolvedValue(store); mocks.readStore.mockResolvedValue({ ...store, id: "other" });
    render(<StoreProfile store={store} onChanged={changed} />); fireEvent.click(screen.getByRole("button", { name: "保存店铺资料" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("不一致"); expect(changed).not.toHaveBeenCalled();
  });
  it("keeps the claim available and hides generation retry for a restricted management response", async () => {
    const task = { id: "task", title: "测试失败工单", status: "open", version: 1, priority: "high", taskType: "generation_failure",
      userRef: "user", reason: "测试失败", assignedTo: null, generation: { status: "failed", retryable: true, attemptCount: 1 },
      capabilities: { retryGeneration: false } };
    mocks.request.mockImplementation(async (path: string) => path.endsWith("/task") ? task : { items: path.includes("/events") ? [] : [task], next_cursor: null });
    render(<AiManualTasks canManage />);
    fireEvent.click(await screen.findByRole("button", { name: /测试失败工单/ }));
    expect(await screen.findByRole("button", { name: "领取任务" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /重试生成/ })).toBeNull();
  });
  it("declares the exact AI task and generation version when retrying", async () => {
    const task = { id: "task", title: "生成失败复核", status: "open", version: 7, priority: "high", taskType: "generation_failed", userRef: "user", reason: "Test failure", assignedTo: null, generation: { generationId: "generation", status: "failed", attemptCount: 3, retryable: true } };
    mocks.request.mockImplementation(async (path: string, options?: { method?: string }) => { if (options?.method === "PATCH") throw new Error("版本冲突"); if (path.endsWith("/tasks/task")) return task; return { items: path.includes("/events") ? [] : [task], next_cursor: null }; });
    render(<AiManualTasks canManage />); fireEvent.click(await screen.findByRole("button", { name: /生成失败复核/ }));
    fireEvent.change(await screen.findByLabelText("处理原因"), { target: { value: "核查后重试任务" } }); fireEvent.click(screen.getByRole("button", { name: "重试生成（可能消耗额度）" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("版本冲突");
    const call = mocks.request.mock.calls.find(([, options]) => options?.method === "PATCH")!;
    expect(JSON.parse(call[1].body)).toMatchObject({ expected_version: 7, expected_status: "open", expected_generation_status: "failed", expected_generation_attempt_count: 3 });
  });
  it("shows an AI task reread failure after a mutation instead of silently retaining stale state", async () => {
    const task = { id: "task", title: "待领取任务", status: "open", version: 1, priority: "high", taskType: "generation_failure", userRef: "user", reason: "Test", assignedTo: null }; let changed = false;
    mocks.request.mockImplementation(async (path: string, options?: { method?: string }) => { if (options?.method === "PATCH") { changed = true; return {}; } if (path.endsWith("/tasks/task")) { if (changed) throw new Error("操作后读取失败"); return task; } return { items: path.includes("/events") ? [] : [task], next_cursor: null }; });
    render(<AiManualTasks canManage />); fireEvent.click(await screen.findByRole("button", { name: /待领取任务/ })); fireEvent.change(await screen.findByLabelText("处理原因"), { target: { value: "领取并核查任务" } }); fireEvent.click(screen.getByRole("button", { name: "领取任务" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("操作后读取失败");
  });
});
