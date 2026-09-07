import { afterEach, describe, expect, it, vi } from "vitest";
import { createRefundReviewApi, decodeRefundOperation } from "../../src/app/features/admin/refundReviewApi";
import { setApiAccessTokenProvider, setApiSessionRecoveryProvider } from "../../src/app/services/httpClient";
import { sendApiRequest } from "../../src/app/services/httpTransport";
vi.mock("../../src/app/services/httpTransport", () => ({ sendApiRequest: vi.fn() }));
const id = "12345678-1234-4234-8234-123456789abc";
const row = { refundId: id, afterSaleId: id, orderId: id, amountMinor: 5000, currency: "CNY", refundStatus: "processing", workStatus: "needs_review", attempt: 12, nextAttemptAt: null, errorCode: null, dispatched: true };
const signal = () => new AbortController().signal;
describe.each(["wechatpay", "alipay"] as const)("%s refund API", provider => {
const api = () => createRefundReviewApi({ accessToken: "synthetic-original", isCurrent: () => true }, provider);
afterEach(() => { vi.clearAllMocks(); vi.useRealTimers(); setApiAccessTokenProvider(null); setApiSessionRecoveryProvider(null); });
it.each([{ amountMinor: 0 }, { amountMinor: 1.5 }, { refundId: "wrong" }, { workStatus: "unknown" }, { workStatus: "completed" }, { nextAttemptAt: "invalid" }, { attempt: -1 }, { dispatched: "true" }])("rejects invalid financial presentation %j", override => {
  expect(() => decodeRefundOperation({ ...row, ...override })).toThrow();
});
it("projects only public fields and rejects duplicate list entries", async () => {
  expect(decodeRefundOperation({ ...row, token: "private" })).not.toHaveProperty("token");
  vi.mocked(sendApiRequest).mockResolvedValue(new Response(JSON.stringify([row, row])));
  await expect(api().list(signal())).rejects.toThrow();
});
it("pins the original token and does not retry a scoped 401 with another identity", async () => {
  const provider = vi.fn(async () => "synthetic-new"), recovery = vi.fn(async () => "synthetic-new"); setApiAccessTokenProvider(provider); setApiSessionRecoveryProvider(recovery);
  vi.mocked(sendApiRequest).mockResolvedValue(new Response("{}", { status: 401 }));
  await expect(api().list(signal())).rejects.toMatchObject({ status: 401 });
  expect(provider).not.toHaveBeenCalled(); expect(recovery).not.toHaveBeenCalled(); expect(sendApiRequest).toHaveBeenCalledTimes(1);
  expect(sendApiRequest).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ cache: "no-store" }), "synthetic-original");
});
it("rejects a revoked scope before dispatch and after a late response", async () => {
  let current = false; const client = createRefundReviewApi({ accessToken: "synthetic", isCurrent: () => current }, provider);
  await expect(client.list(signal())).rejects.toThrow(); expect(sendApiRequest).not.toHaveBeenCalled();
  current = true; vi.mocked(sendApiRequest).mockImplementation(async () => { current = false; return new Response(JSON.stringify([row])); });
  await expect(client.list(signal())).rejects.toThrow();
});
it("checks detail identity and the accepted review receipt", async () => {
  vi.mocked(sendApiRequest).mockResolvedValue(new Response(JSON.stringify({ ...row, refundId: "22345678-1234-4234-8234-123456789abc" })));
  await expect(api().read(id, signal())).rejects.toThrow();
  vi.mocked(sendApiRequest).mockResolvedValue(new Response(JSON.stringify({ replayed: false }), { status: 202 }));
  await api().recheck({ refundId: id, key: id, note: "已经核对退款原始记录" }, signal());
  expect(sendApiRequest).toHaveBeenLastCalledWith(`/api/admin/${provider}-refunds/${id}/recheck`, expect.objectContaining({ method: "POST", headers: { "Idempotency-Key": id }, body: JSON.stringify({ note: "已经核对退款原始记录" }) }), "synthetic-original");
  vi.mocked(sendApiRequest).mockResolvedValue(new Response(JSON.stringify({ replayed: false }), { status: 200 }));
  await expect(api().recheck({ refundId: id, key: id, note: "已经核对退款原始记录" }, signal())).rejects.toThrow();
});
it("bounds a response that never resolves", async () => {
  vi.useFakeTimers(); vi.mocked(sendApiRequest).mockImplementation(() => new Promise(() => {}));
  const result = api().list(signal()); const assertion = expect(result).rejects.toThrow("超时");
  await vi.advanceTimersByTimeAsync(10000); await assertion;
});
it("uses the selected channel for list and detail", async () => {
  vi.mocked(sendApiRequest).mockResolvedValueOnce(new Response(JSON.stringify([row]))).mockResolvedValueOnce(new Response(JSON.stringify(row)));
  await api().list(signal()); await api().read(id, signal());
  expect(sendApiRequest).toHaveBeenNthCalledWith(1, `/api/admin/${provider}-refunds?limit=50`, expect.anything(), "synthetic-original");
  expect(sendApiRequest).toHaveBeenNthCalledWith(2, `/api/admin/${provider}-refunds/${id}`, expect.anything(), "synthetic-original");
});
});
