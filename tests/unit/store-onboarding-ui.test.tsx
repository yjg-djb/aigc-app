import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
const api = vi.hoisted(() => ({ submit: vi.fn() }));
vi.mock("../../src/app/features/management/storeOnboardingApi", () => ({ submitStoreOnboarding: api.submit }));
import { StoreOnboarding } from "../../src/app/features/management/StoreOnboarding";
import type { StoreOnboardingState } from "../../src/app/features/management/storeOnboardingApi";
afterEach(() => { cleanup(); api.submit.mockReset(); });
const pending: StoreOnboardingState = { authorized: false, revision: "2026-09-15T00:00:00.000000Z", store: { id: "11111111-1111-4111-8111-111111111111", slug: "synthetic", name: "测试店铺", store_type: "merchant", status: "pending" } };
it("submits a minimal labelled form once and moves to a refreshable review status", async () => {
  const refresh = vi.fn(); let resolve!: (value: StoreOnboardingState) => void;
  api.submit.mockImplementation(() => new Promise(done => { resolve = done; }));
  render(<StoreOnboarding initial={{ store: null, revision: null, authorized: false }} onRefresh={refresh} />);
  for (const [label, value] of [["店铺名称", "测试店铺"], ["店铺简介", "测试经营简介"], ["主体姓名", "测试主体"], ["联系人", "测试联系人"], ["联系手机号", "13800138000"]]) fireEvent.change(screen.getByLabelText(label!), { target: { value } });
  fireEvent.click(screen.getByRole("checkbox", { name: "礼物定制" }));
  fireEvent.click(screen.getByRole("checkbox", { name: /我已阅读入驻说明/u }));
  fireEvent.click(screen.getByRole("button", { name: "提交入驻申请" }));
  const busy = screen.getByRole("button", { name: "正在提交…" }); expect(busy).toBeDisabled(); fireEvent.click(busy);
  expect(api.submit).toHaveBeenCalledOnce();
  expect(api.submit).toHaveBeenCalledWith(expect.objectContaining({ name: "测试店铺", accept_agreement: true }), null, expect.any(String));
  resolve(pending); await screen.findByRole("heading", { name: "入驻申请审核中" });
  expect(screen.queryByLabelText("店铺名称")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "刷新申请状态" })); expect(refresh).toHaveBeenCalledOnce();
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
});
it("keeps rejection feedback with editable existing details and requires renewed consent", () => {
  render(<StoreOnboarding initial={{ ...pending, store: { ...pending.store!, status: "rejected", rejection_reason: "请补全主体资料" } }} onRefresh={() => {}} />);
  expect(screen.getByText("审核意见：请补全主体资料")).toBeInTheDocument();
  expect(screen.getByLabelText("店铺名称")).toHaveValue("测试店铺");
  expect(screen.getByRole("checkbox", { name: /我已阅读入驻说明/u })).not.toBeChecked();
});
it.each(["disabled", "active"] as const)("never turns %s into a fresh application or exposes a platform login link", status => {
  render(<StoreOnboarding initial={{ ...pending, store: { ...pending.store!, status } }} onRefresh={() => {}} />);
  expect(screen.queryByRole("button", { name: "提交入驻申请" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
});
it("keeps the original idempotency key after a lost response instead of duplicating applications", async () => {
  api.submit.mockRejectedValueOnce(new Error("连接中断，请重试。")); api.submit.mockResolvedValueOnce(pending);
  render(<StoreOnboarding initial={{ ...pending, store: { ...pending.store!, status: "rejected", description: "测试经营简介", application: { entity_name: "测试主体", contact_name: "测试联系人", contact_phone: "13800138000", product_categories: ["礼物定制"] } } }} onRefresh={() => {}} />);
  fireEvent.click(screen.getByRole("checkbox", { name: /我已阅读入驻说明/u }));
  fireEvent.click(screen.getByRole("button", { name: "提交入驻申请" })); await screen.findByRole("alert");
  await waitFor(() => expect(screen.getByRole("button", { name: "提交入驻申请" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "提交入驻申请" })); await screen.findByRole("heading", { name: "入驻申请审核中" });
  expect(api.submit.mock.calls[0]![2]).toBe(api.submit.mock.calls[1]![2]);
});
