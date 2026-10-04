import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RefundAllocationPage } from "../../src/app/features/admin/refund-allocation/RefundAllocationPage";
import { RefundAllocationPanel } from "../../src/app/features/admin/refund-allocation/RefundAllocationPanel";
import { createAllocationController } from "../../src/app/features/admin/refund-allocation/controller";
import type { AllocationApi } from "../../src/app/features/admin/refund-allocation/api";
import type { AuthSession } from "../../src/app/services/identity";
import { ApiRequestError } from "../../src/app/services/httpClient";
import { actorId, approved, deferred, evidenceRef, key, proposal, proposalId, reason, refundId, reviewerId, reviewNote, snapshot } from "../fixtures/refund-allocation";

const identity = vi.hoisted(() => ({ get: vi.fn(), subscribe: vi.fn() }));
vi.mock("../../src/app/services/identity", () => ({ getCurrentSession: identity.get, onAuthStateChange: identity.subscribe }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.resetAllMocks(); });
function fixture({ readOnly = false, reviewer = false, pending = false } = {}) {
  const api = { actorId: reviewer ? reviewerId : actorId, access: vi.fn<AllocationApi["access"]>(async () => ({ userId: reviewer ? reviewerId : actorId, canManage: !readOnly })),
    refund: vi.fn<AllocationApi["refund"]>(async () => ({ ...snapshot, proposals: pending ? [proposal] : [] })), proposal: vi.fn<AllocationApi["proposal"]>(async () => proposal), write: vi.fn<AllocationApi["write"]>(async () => proposal) } satisfies AllocationApi;
  const controller = createAllocationController(api, () => true, () => key);
  return { api, controller };
}
async function fillProposal() {
  fireEvent.change(screen.getByLabelText("商品 1 分配金额（CNY）"), { target: { value: "20.00" } });
  fireEvent.change(screen.getByLabelText("商品 2 分配金额（CNY）"), { target: { value: "0" } });
  fireEvent.change(screen.getByLabelText("分配说明（8–1000 字）"), { target: { value: reason } });
  fireEvent.change(screen.getByLabelText("证据引用（8–200 字）"), { target: { value: evidenceRef } });
}
describe("platform allocation forms", () => {
  it("queries by refund, shows amounts, submits and displays the authoritative record", async () => {
    const s = fixture(); render(<RefundAllocationPage controller={s.controller}/>); expect(s.api.refund).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("textbox", { name: "退款编号" }), { target: { value: refundId } }); fireEvent.click(screen.getByRole("button", { name: "查询分配记录" }));
    await screen.findByLabelText("商品 1 分配金额（CNY）"); await fillProposal(); expect(screen.getByRole("status")).toHaveTextContent("合计一致");
    fireEvent.click(screen.getByRole("button", { name: "提交给另一名财务复核" })); await screen.findByText("分配记录 · 待独立复核"); expect(s.api.write).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "确认通过分配" })).not.toBeInTheDocument(); expect(screen.getByText(/你是提交人/)).toBeVisible();
  });
  it("shows read-only access without write forms", async () => {
    const s = fixture({ readOnly: true, pending: true }); render(<RefundAllocationPage controller={s.controller} initialRefundId={refundId}/>);
    await screen.findByText("分配记录 · 待独立复核"); expect(screen.queryByText("提交逐项分配")).not.toBeInTheDocument(); expect(screen.queryByRole("button", { name: /确认通过/ })).not.toBeInTheDocument(); expect(s.api.write).not.toHaveBeenCalled();
  });
  it("lets another financial operator review a proposal by ID", async () => {
    const s = fixture({ reviewer: true }); render(<RefundAllocationPage controller={s.controller}/>);
    fireEvent.change(screen.getByRole("combobox", { name: "查询类型" }), { target: { value: "proposal" } }); fireEvent.change(screen.getByRole("textbox", { name: "方案编号" }), { target: { value: proposalId } }); fireEvent.click(screen.getByRole("button", { name: "查询分配记录" }));
    await screen.findByLabelText("复核说明（8–1000 字）"); s.api.write.mockResolvedValue(approved); s.api.proposal.mockResolvedValue(approved);
    fireEvent.change(screen.getByLabelText("复核说明（8–1000 字）"), { target: { value: reviewNote } }); fireEvent.click(screen.getByRole("button", { name: "确认通过分配" }));
    await screen.findByText("分配记录 · 已通过"); expect(screen.getByText("已回读确认：方案通过。")).toBeVisible();
  });
  it("supports an independent rejection and records its note", async () => {
    const s = fixture({ reviewer: true, pending: true }); render(<RefundAllocationPage controller={s.controller} initialRefundId={refundId}/>);
    await screen.findByLabelText("复核结论"); const rejected = { ...approved, status: "rejected" as const }; s.api.write.mockResolvedValue(rejected); s.api.proposal.mockResolvedValue(rejected);
    fireEvent.change(screen.getByLabelText("复核结论"), { target: { value: "reject" } }); fireEvent.change(screen.getByLabelText("复核说明（8–1000 字）"), { target: { value: reviewNote } }); fireEvent.click(screen.getByRole("button", { name: "确认拒绝分配" }));
    await screen.findByText("分配记录 · 已拒绝"); expect(screen.getByText("提交逐项分配")).toBeVisible(); expect(s.api.write.mock.calls[0]?.[0]).toMatchObject({ decision: "reject", note: reviewNote });
  });
  it("focuses a validation error and never sends an overallocated form", async () => {
    const s = fixture(); render(<RefundAllocationPage controller={s.controller} initialRefundId={refundId}/>); await screen.findByLabelText("商品 1 分配金额（CNY）"); await fillProposal();
    fireEvent.change(screen.getByLabelText("商品 1 分配金额（CNY）"), { target: { value: "30.01" } }); fireEvent.click(screen.getByRole("button", { name: "提交给另一名财务复核" }));
    const alert = await screen.findByRole("alert"); expect(alert).toHaveFocus(); expect(alert).toHaveTextContent("合计须等于退款总额"); expect(s.api.write).not.toHaveBeenCalled();
  });
  it("locks uncertain fields and query navigation; explicit retry keeps the original key", async () => {
    const s = fixture(); s.api.write.mockRejectedValueOnce(new TypeError("lost")); render(<RefundAllocationPage controller={s.controller} initialRefundId={refundId}/>); await screen.findByLabelText("商品 1 分配金额（CNY）"); await fillProposal(); fireEvent.click(screen.getByRole("button", { name: "提交给另一名财务复核" }));
    await screen.findByRole("button", { name: "使用原操作重试" }); expect(screen.getByLabelText("商品 1 分配金额（CNY）")).toBeDisabled(); expect(screen.getByRole("button", { name: "查询分配记录" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "使用原操作重试" })); await screen.findByText("分配记录 · 待独立复核"); expect(s.api.write.mock.calls.map(([c]) => c.key)).toEqual([key, key]);
  });
  it("renders unavailable schema as an error, never as empty successful data", async () => {
    const s = fixture(); s.api.refund.mockRejectedValue(new ApiRequestError("schema", 503, "REFUND_ALLOCATION_SCHEMA_REQUIRED", null)); render(<RefundAllocationPage controller={s.controller} initialRefundId={refundId}/>);
    expect(await screen.findByRole("alert")).toHaveTextContent("尚未启用"); expect(screen.queryByText("此退款尚无金额分配方案。")).not.toBeInTheDocument(); expect(screen.getByRole("button", { name: "刷新当前记录" })).toBeEnabled();
  });
  it("keeps all form controls labelled and supports keyboard-only query", async () => {
    const s = fixture(), user = userEvent.setup(); render(<RefundAllocationPage controller={s.controller}/>);
    await user.tab(); expect(screen.getByRole("combobox", { name: "查询类型" })).toHaveFocus(); await user.tab(); await user.type(screen.getByRole("textbox", { name: "退款编号" }), refundId); await user.keyboard("{Enter}");
    await screen.findByLabelText("商品 1 分配金额（CNY）"); const region = screen.getByRole("region", { name: "退款金额分配" }); for (const field of within(region).getAllByRole("textbox")) expect(field).toHaveAccessibleName();
  });
});

describe("allocation session isolation", () => {
  const session = (id: string): AuthSession => ({ access_token: `synthetic-${id}`, assuranceLevel: "aal2", authenticationMethods: ["otp"], user: { id, app_metadata: { role: "admin" }, user_metadata: {} } });
  it("hides prior-account data and rejects late responses across A-B-A", async () => {
    let listener!: (session: AuthSession | null) => void; const unsubscribe = vi.fn(); identity.subscribe.mockImplementation((fn: typeof listener) => { listener = fn; return unsubscribe; }); identity.get.mockResolvedValue(session(actorId));
    const pending = deferred<Response>(), requests: string[] = []; let refunds = 0;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      requests.push(url);
      if (url.endsWith("/access")) return new Response(JSON.stringify({ userId: new Headers(init?.headers).get("Authorization")?.includes(reviewerId) ? reviewerId : actorId, source: "postgres", aal: "aal2", permissions: ["platform.finance.read"] }));
      return ++refunds === 1 ? pending.promise : new Response(JSON.stringify(snapshot));
    });
    const view = render(<RefundAllocationPanel initialRefundId={refundId}/>); await waitFor(() => expect(requests).toHaveLength(2));
    act(() => listener(session(reviewerId))); await screen.findByText("此退款尚无金额分配方案。");
    act(() => listener(session(actorId))); await screen.findByText("此退款尚无金额分配方案。");
    pending.resolve(new Response(JSON.stringify({ ...snapshot, proposals: [proposal] }))); await act(async () => { await Promise.resolve(); });
    expect(screen.queryByText("分配记录 · 待独立复核")).not.toBeInTheDocument(); expect(screen.getByText("此退款尚无金额分配方案。")).toBeVisible(); view.unmount(); expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
  it("does not query finance APIs for a consumer or AAL1 session", async () => {
    identity.subscribe.mockReturnValue(() => {}); identity.get.mockResolvedValue({ ...session(actorId), assuranceLevel: "aal1" }); const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    render(<RefundAllocationPanel initialRefundId={refundId}/>); expect(await screen.findByText(/金额分配需要平台管理身份/)).toBeVisible(); expect(fetcher).not.toHaveBeenCalled();
  });
});
