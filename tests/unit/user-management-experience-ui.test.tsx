import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { UserManagement } from "../../src/app/features/management/UserManagement";
const request = vi.hoisted(() => vi.fn());
vi.mock("../../src/app/services/httpClient", () => ({ apiRequest: request }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });
const user = { id: "11111111-1111-4111-8111-111111111111", display_name: "Quota user", account_status: "active", management_version: 1, created_at: "2026-11-01T00:00:00Z" };
const quota = { available_credits: 5, reserved_credits: 1, lifetime_charged_credits: 3, daily_limit: 20, active_limit: 3, quota_version: 1, cycle_ends_at: "2027-01-01T00:00:00Z", daily_used: 9, active_count: 1 };
const experience = { version: 4, feature: "creation", dailyLimit: 30, dailyRemaining: 28, resetsAt: "2026-11-11T16:00:00Z", activeLimit: 1, activeCount: 1, bonusRemaining: 0, blockedReason: "AI_ACTIVE_LIMIT_EXCEEDED", retryAt: null };
function detail(active = true) { return { user, quota, deletion: null, platform_roles: [], ...(active ? { experience } : {}) }; }
async function open(active = true, canQuota = true) {
  request.mockImplementation(async (path: string) => path.includes("?query=") ? { items: [user], next_cursor: null, has_more: false } : detail(active));
  render(<UserManagement canManage={false} canQuota={canQuota} />);
  fireEvent.click(await screen.findByRole("button", { name: /Quota user/ }));
  await screen.findByRole("heading", { name: "AI 次数与积分" });
}
it("shows authoritative shared allowance and disables the unrelated legacy daily field", async () => {
  await open();
  expect(screen.getByText("每日免费次数：30 次（创作与展示共用）")).toBeTruthy();
  expect(screen.getByText("本周期剩余：28 次")).toBeTruthy();
  expect(screen.getByText(/下次恢复：/)).toBeTruthy();
  expect((screen.getByLabelText("旧积分模式每日逻辑任务上限") as HTMLInputElement).disabled).toBe(true);
  expect(screen.getByRole("link", { name: "前往每日免费 AI 额度设置" }).getAttribute("href")).toBe("/manage/platform/ai-operations#daily-quota");
  expect(screen.getByText("活动任务：1 / 1")).toBeTruthy();
});
it("submits the preserved legacy value when a disabled input is absent from FormData", async () => {
  await open();
  fireEvent.change(screen.getByLabelText(/本次操作原因/), { target: { value: "调整账号并发" } });
  fireEvent.change(screen.getByLabelText("账号同时活动任务上限"), { target: { value: "0" } });
  fireEvent.click(screen.getByRole("button", { name: "保存额度规则" }));
  await waitFor(() => expect(request.mock.calls.some(call => call[1]?.method === "PATCH")).toBe(true));
  const body = JSON.parse(request.mock.calls.find(call => call[1]?.method === "PATCH")![1].body);
  expect(body).toMatchObject({ daily_limit: 20, active_limit: 0, credit_delta: 0, expected_version: 1 });
});
it("refreshes a stale legacy form after a newly activated policy refuses the change", async () => {
  await open(false); let activated = false;
  request.mockImplementation(async (_path: string, init?: RequestInit) => {
    if (init?.method === "PATCH") { activated = true; throw Object.assign(new Error("每日免费规则已启用，请刷新"), { code: "SUPERVISION_LEGACY_DAILY_LIMIT_INACTIVE" }); }
    return detail(activated);
  });
  const field = screen.getByLabelText("旧积分模式每日逻辑任务上限") as HTMLInputElement;
  expect(field.disabled).toBe(false); fireEvent.change(field, { target: { value: "8" } });
  fireEvent.change(screen.getByLabelText(/本次操作原因/), { target: { value: "历史每日限额" } });
  fireEvent.click(screen.getByRole("button", { name: "保存额度规则" }));
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", "每日免费规则已启用，请刷新");
  await waitFor(() => expect((screen.getByLabelText("旧积分模式每日逻辑任务上限") as HTMLInputElement).disabled).toBe(true));
  expect((screen.getByLabelText("旧积分模式每日逻辑任务上限") as HTMLInputElement).value).toBe("20");
  expect((screen.getByLabelText(/本次操作原因/) as HTMLInputElement).value).toBe("历史每日限额");
  expect(request.mock.calls.filter(call => call[1]?.method === "PATCH")).toHaveLength(1);
});
it("keeps read-only management free of mutation controls while showing current allowance", async () => {
  await open(true, false);
  expect(screen.getByText("本周期剩余：28 次")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "保存额度规则" })).toBeNull();
  expect(screen.queryByLabelText("旧积分模式每日逻辑任务上限")).toBeNull();
});

it("keeps purchased credits and expiry visible but omits both from a limits-only save", async () => {
  const limited = { ...detail(), quota_controls: { paid_adjustments: false } };
  request.mockImplementation(async (path: string) => path.includes("?query=")
    ? { items: [user], next_cursor: null, has_more: false }
    : limited);
  render(<UserManagement canManage canQuota />);
  fireEvent.click(await screen.findByRole("button", { name: /Quota user/ }));
  expect(await screen.findByText("可用付费积分：5")).toBeTruthy();
  expect(screen.getByText(/付费积分有效期：/)).toBeTruthy();
  expect(screen.queryByLabelText(/可用付费积分增减/)).toBeNull();
  expect(screen.queryByLabelText(/新的付费积分有效期/)).toBeNull();
  fireEvent.change(screen.getByLabelText(/本次操作原因/), { target: { value: "调整任务限额" } });
  fireEvent.change(screen.getByLabelText("账号同时活动任务上限"), { target: { value: "2" } });
  fireEvent.click(screen.getByRole("button", {name: "保存额度规则"}));
  await waitFor(() => expect(request.mock.calls.some(call => call[1]?.method === "PATCH")).toBe(true));
  const body = JSON.parse(request.mock.calls.find(call => call[1]?.method === "PATCH")![1].body);
  expect(body.active_limit).toBe(2);
  expect(body).not.toHaveProperty("credit_delta");
  expect(body).not.toHaveProperty("expires_at");
});
