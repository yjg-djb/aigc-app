import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RefundReviewPage, RefundReviewPanel } from "../../src/app/features/admin/RefundReviewPanel";
import { createRefundReviewApi, type RefundOperation, type RefundReviewApi } from "../../src/app/features/admin/refundReviewApi";
import { getCurrentSession, onAuthStateChange, type AuthSession } from "../../src/app/services/identity";
import { sendApiRequest } from "../../src/app/services/httpTransport";

vi.mock("../../src/app/services/identity", () => ({ getCurrentSession: vi.fn(), onAuthStateChange: vi.fn(() => () => {}) }));
vi.mock("../../src/app/services/httpTransport", () => ({ sendApiRequest: vi.fn() }));
const id = "12345678-1234-4234-8234-123456789abc";
const row: RefundOperation = { refundId: id, afterSaleId: id, orderId: id, amountMinor: 5000, currency: "CNY", refundStatus: "processing", workStatus: "retry_wait", attempt: 1, nextAttemptAt: "2026-09-07T08:00:10Z", errorCode: "ALIPAY_REFUND_QUERY_UNCONFIRMED", dispatched: true };
const session: AuthSession = { access_token: "synthetic-admin", assuranceLevel: "aal2", authenticationMethods: ["otp"], user: { id, user_metadata: {}, app_metadata: { role: "admin" } } };
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(finish => { resolve = finish; }); return { promise, resolve }; };
afterEach(() => vi.resetAllMocks());
async function open() { fireEvent.click(await screen.findByRole("button", { name: `查看退款 ${id}` })); await screen.findByLabelText("核对说明"); }
it.each([
  ["ALIPAY_REFUND_QUERY_UNCONFIRMED", "渠道结果暂未确认，将按计划再次查询。"],
  ["ALIPAY_REFUND_RETRY_BUDGET_EXHAUSTED", "多次查询仍未确认，需要人工复核。"],
  ["ALIPAY_REFUND_EXECUTION_REVIEW_REQUIRED", "渠道状态或退款路径需要人工复核。"],
])("explains Alipay waiting and review reason %s", async (errorCode, text) => {
  const value = { ...row, errorCode };
  const api: RefundReviewApi = { list: async () => [value], read: async () => value, recheck: vi.fn() };
  render(<RefundReviewPage api={api} provider="alipay"/>); await open();
  expect(screen.getByRole("heading", { name: "支付宝退款核对" })).toBeVisible();
  expect(screen.getByText(text)).toBeVisible(); expect(screen.getByText(/首次查询需等待退款发起满10秒/)).toBeVisible();
  expect(screen.getByText("下次核对").nextElementSibling).toHaveTextContent(new Date(row.nextAttemptAt!).toLocaleString("zh-CN"));
});
it("keeps the Alipay original key after an unknown result and reads authoritative progress", async () => {
  const posts: RequestInit[] = [];
  vi.mocked(sendApiRequest).mockImplementation(async (path, init) => {
    expect(path).toMatch(/^\/api\/admin\/alipay-refunds/u);
    if (init?.method === "POST") { posts.push(init); if (posts.length === 1) throw Error("synthetic lost response"); return response({ replayed: true }, 202); }
    return response(path.includes("?limit=") ? [row] : { ...row, workStatus: posts.length === 2 ? "scheduled" : "retry_wait" });
  });
  const api = createRefundReviewApi({ accessToken: "synthetic", isCurrent: () => true }, "alipay");
  render(<RefundReviewPage api={api} provider="alipay"/>); await open();
  fireEvent.change(screen.getByLabelText("核对说明"), { target: { value: "已核实渠道原始退款记录，安排复核" } });
  fireEvent.click(screen.getByRole("button", { name: "安排原单复核" }));
  fireEvent.click(await screen.findByRole("button", { name: "使用原操作重试" }));
  await screen.findByText("复核请求已受理，退款结果以当前服务端状态为准。");
  expect(posts).toHaveLength(2); expect(posts[0]!.headers).toEqual(posts[1]!.headers); expect(posts[0]!.body).toEqual(posts[1]!.body);
  expect(screen.getByText("核对状态").nextElementSibling).toHaveTextContent("等待核对"); expect(screen.queryByText("退款成功")).not.toBeInTheDocument();
});
it.each([401, 403, 404])("presents unavailable or forbidden Alipay data without fake emptiness (%i)", async status => {
  vi.mocked(sendApiRequest).mockResolvedValue(response({}, status));
  render(<RefundReviewPage provider="alipay" api={createRefundReviewApi({ accessToken: "synthetic", isCurrent: () => true }, "alipay")}/>);
  expect(await screen.findByRole("alert")).toHaveTextContent(status === 404 ? "暂未开放" : "双重验证");
  expect(screen.queryByText("当前列表没有退款记录。")).not.toBeInTheDocument();
});
it("revokes an in-flight Alipay session on sign-out and ignores a late response", async () => {
  let change!: (value: AuthSession | null) => void; const pending = deferred<Response>(), unsubscribe = vi.fn();
  vi.mocked(getCurrentSession).mockResolvedValue(session);
  vi.mocked(onAuthStateChange).mockImplementation(callback => { change = callback; return unsubscribe; });
  vi.mocked(sendApiRequest).mockReturnValue(pending.promise);
  const page = render(<RefundReviewPanel provider="alipay"/>);
  await waitFor(() => expect(sendApiRequest).toHaveBeenCalledTimes(1));
  const signal = vi.mocked(sendApiRequest).mock.calls[0]![1]?.signal;
  act(() => change(null)); expect(signal?.aborted).toBe(true);
  await act(async () => pending.resolve(response([row])));
  expect(screen.queryByRole("heading", { name: "支付宝退款核对" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: `查看退款 ${id}` })).not.toBeInTheDocument(); page.unmount(); expect(unsubscribe).toHaveBeenCalledOnce();
});
it("lets the latest auth event win over a delayed initial session", async () => {
  let change!: (value: AuthSession | null) => void; const initial = deferred<AuthSession | null>();
  vi.mocked(getCurrentSession).mockReturnValue(initial.promise);
  vi.mocked(onAuthStateChange).mockImplementation(callback => { change = callback; return () => true; });
  vi.mocked(sendApiRequest).mockResolvedValue(response([])); render(<RefundReviewPanel provider="alipay"/>);
  act(() => change({ ...session, access_token: "synthetic-new-admin" }));
  await screen.findByText("当前列表没有退款记录。"); await act(async () => initial.resolve(session));
  expect(sendApiRequest).toHaveBeenCalledTimes(1); expect(sendApiRequest).toHaveBeenCalledWith(expect.anything(), expect.anything(), "synthetic-new-admin");
});
it("clears channel state and aborts the old request when switching to Alipay", async () => {
  const old = deferred<Response>(); vi.mocked(getCurrentSession).mockResolvedValue(session);
  vi.mocked(onAuthStateChange).mockImplementation(() => () => true);
  vi.mocked(sendApiRequest).mockImplementation(async path => path.includes("wechatpay") ? old.promise : response([]));
  const page = render(<RefundReviewPanel provider="wechatpay"/>);
  await waitFor(() => expect(sendApiRequest).toHaveBeenCalledTimes(1)); const signal = vi.mocked(sendApiRequest).mock.calls[0]![1]?.signal;
  page.rerender(<RefundReviewPanel provider="alipay"/>); await screen.findByText("当前列表没有退款记录。");
  expect(signal?.aborted).toBe(true); await act(async () => old.resolve(response([row])));
  expect(screen.getByRole("heading", { name: "支付宝退款核对" })).toBeVisible(); expect(screen.queryByText("¥50.00")).not.toBeInTheDocument();
  expect(sendApiRequest).toHaveBeenLastCalledWith("/api/admin/alipay-refunds?limit=50", expect.anything(), session.access_token);
});
