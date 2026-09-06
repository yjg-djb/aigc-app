import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RefundReviewPage, WechatpayRefundPanel } from "../../src/app/features/admin/WechatpayRefundPanel";
import type { RefundOperation, RefundReviewApi } from "../../src/app/features/admin/wechatpayRefundApi";
import { ApiRequestError } from "../../src/app/services/httpClient";
import { getCurrentSession, onAuthStateChange } from "../../src/app/services/identity";
vi.mock("../../src/app/services/identity", () => ({ getCurrentSession: vi.fn(async () => null), onAuthStateChange: vi.fn(() => () => {}) }));
const id = "12345678-1234-4234-8234-123456789abc", second = "22345678-1234-4234-8234-123456789abc";
const row: RefundOperation = { refundId: id, afterSaleId: id, orderId: id, amountMinor: 5000, currency: "CNY", refundStatus: "processing", workStatus: "needs_review", attempt: 12, nextAttemptAt: null, errorCode: "WECHATPAY_REFUND_RETRY_BUDGET_EXHAUSTED", dispatched: true };
function setup(rows: readonly RefundOperation[] = [row]) {
  const api: RefundReviewApi = { list: vi.fn(async () => rows), read: vi.fn(async () => row), recheck: vi.fn(async () => {}) };
  return { api, ...render(<RefundReviewPage api={api}/>) };
}
async function open() { fireEvent.click(await screen.findByRole("button", { name: `查看退款 ${id}` })); await screen.findByLabelText("核对说明"); }
function submit() { fireEvent.change(screen.getByLabelText("核对说明"), { target: { value: "已经核实原退款记录，请安排复核" } }); fireEvent.click(screen.getByRole("button", { name: "安排原单复核" })); }
afterEach(() => vi.clearAllMocks());
it("shows money, readable status, scoped filters and a labelled review form", async () => {
  setup([row, { ...row, refundId: second, refundStatus: "succeeded", workStatus: "completed" }]);
  await screen.findByRole("button", { name: `查看退款 ${id}` });
  fireEvent.change(screen.getByRole("combobox", { name: "显示状态" }), { target: { value: "completed" } });
  expect(screen.queryByRole("button", { name: `查看退款 ${id}` })).not.toBeInTheDocument(); expect(screen.getByText("退款成功")).toBeVisible();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "all" } }); await open();
  expect(screen.getByText("多次查询仍未确认，需要人工复核。")).toBeVisible(); expect(screen.getByRole("button", { name: "安排原单复核" })).toBeDisabled();
});
it.each(["leased", "completed", "scheduled"] as const)("does not offer review for an ineligible refund: %s", async workStatus => {
  const value = { ...row, workStatus, refundStatus: workStatus === "completed" ? "succeeded" as const : "processing" as const, dispatched: workStatus !== "scheduled" };
  const s = setup([value]); vi.mocked(s.api.read).mockResolvedValue(value);
  fireEvent.click(await screen.findByRole("button", { name: `查看退款 ${id}` })); await screen.findByRole("heading", { name: "退款详情" }); await waitFor(() => expect(s.api.read).toHaveBeenCalled());
  expect(screen.queryByLabelText("核对说明")).not.toBeInTheDocument();
});
it("renders unavailable API as an error, not an empty refund list", async () => {
  const s = setup(); vi.mocked(s.api.list).mockRejectedValue(new ApiRequestError("synthetic", 404, null, null));
  expect(await screen.findByRole("alert")).toHaveTextContent("暂未开放"); expect(screen.queryByText("当前列表没有退款记录。")).not.toBeInTheDocument();
});
it("locks the original command after an unknown result and reuses it on retry", async () => {
  const s = setup(); vi.mocked(s.api.recheck).mockRejectedValueOnce(new Error("unknown")); await open(); submit();
  await screen.findByRole("button", { name: "使用原操作重试" }); expect(screen.getByLabelText("核对说明")).toBeDisabled(); expect(screen.getByRole("button", { name: "刷新列表" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "使用原操作重试" })); await screen.findByText("复核请求已受理，退款结果以当前服务端状态为准。");
  const calls = vi.mocked(s.api.recheck).mock.calls; expect(calls).toHaveLength(2); expect(calls[0]![0]).toEqual(calls[1]![0]);
});
it("re-reads after an accepted command without submitting it again", async () => {
  const s = setup(); await open(); vi.mocked(s.api.read).mockRejectedValueOnce(new Error("read lost")); submit();
  fireEvent.click(await screen.findByRole("button", { name: "重读最新状态" })); await screen.findByText("复核请求已受理，退款结果以当前服务端状态为准。");
  expect(s.api.recheck).toHaveBeenCalledTimes(1);
});
it("prevents duplicate clicks while a command is pending", async () => {
  const s = setup(); let complete!: () => void; vi.mocked(s.api.recheck).mockImplementation(() => new Promise(resolve => { complete = resolve; })); await open(); submit();
  fireEvent.submit(screen.getByLabelText("核对说明").closest("form")!); expect(s.api.recheck).toHaveBeenCalledTimes(1);
  await act(async () => complete());
});
it("ignores an older detail response after selecting another refund", async () => {
  const s = setup([row, { ...row, refundId: second }]); let finish!: (value: RefundOperation) => void;
  vi.mocked(s.api.read).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce({ ...row, refundId: second, amountMinor: 1234 });
  fireEvent.click(await screen.findByRole("button", { name: `查看退款 ${id}` })); fireEvent.click(screen.getByRole("button", { name: `查看退款 ${second}` }));
  await screen.findByText("¥12.34"); await act(async () => finish(row)); expect(screen.getByText("¥12.34")).toBeVisible();
});
it("rejects multiline review reasons without issuing a command", async () => {
  const s = setup(); await open(); fireEvent.change(screen.getByLabelText("核对说明"), { target: { value: "退款原始记录\n请安排复核" } });
  fireEvent.submit(screen.getByLabelText("核对说明").closest("form")!); expect(await screen.findByRole("alert")).toHaveTextContent("单行"); expect(s.api.recheck).not.toHaveBeenCalled();
});
it("requires a verified administrator session before creating the page", async () => {
  render(<WechatpayRefundPanel/>); await screen.findByText("退款核对需要管理员身份及双重验证，请重新登录后进入。");
  expect(screen.queryByRole("heading", { name: "微信退款核对" })).not.toBeInTheDocument(); expect(getCurrentSession).toHaveBeenCalled(); expect(onAuthStateChange).toHaveBeenCalled();
});
