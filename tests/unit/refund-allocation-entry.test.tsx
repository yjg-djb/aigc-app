import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { refundId } from "../fixtures/refund-allocation";

vi.mock("../../src/app/features/after-sales/useAfterSalesOperations", () => ({ useAfterSalesOperations: () => ({ summary: null }) }));
vi.mock("../../src/app/features/after-sales/useOperationsConnection", () => ({ useOperationsConnection: (role: "merchant" | "platform") => ({ connection: { id: 1, role }, revision: 0 }) }));
vi.mock("../../src/app/features/after-sales/AfterSalesQueueSection", () => ({ AfterSalesQueueSection: () => <p>售后队列内容</p> }));
vi.mock("../../src/app/features/after-sales/AfterSalesOperationsSections", () => ({
  RefundInventoryOperationsSection: ({ onAllocate }: { onAllocate: (id: string) => void }) => <button onClick={() => onAllocate(refundId)}>查看该退款的金额分配</button>,
}));
vi.mock("../../src/app/features/admin/refund-allocation/RefundAllocationPanel", () => ({ RefundAllocationPanel: ({ initialRefundId }: { initialRefundId: string }) => <section aria-label="金额分配面板">{initialRefundId || "按编号查询"}</section> }));
import { AfterSalesOperationsPage } from "../../src/app/features/after-sales/AfterSalesOperationsPage";
afterEach(cleanup);
describe("platform allocation entry", () => {
  it("opens the allocation tab from platform after-sales", async () => {
    render(<AfterSalesOperationsPage role="platform" onBack={() => {}}/>); expect(screen.getByText("售后队列内容")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "金额分配" })); expect(await screen.findByRole("region", { name: "金额分配面板" })).toHaveTextContent("按编号查询");
  });
  it("carries the selected refund ID from inventory detail to allocation", async () => {
    render(<AfterSalesOperationsPage role="platform" onBack={() => {}}/>); fireEvent.click(screen.getByRole("button", { name: "库存对账" })); fireEvent.click(await screen.findByRole("button", { name: "查看该退款的金额分配" }));
    expect(await screen.findByRole("region", { name: "金额分配面板" })).toHaveTextContent(refundId); // Views load on demand.
  });
  it("does not expose financial allocation or change the merchant view", () => {
    render(<AfterSalesOperationsPage role="merchant" onBack={() => {}}/>); expect(screen.getByText("售后队列内容")).toBeVisible(); expect(screen.queryByRole("button", { name: "金额分配" })).not.toBeInTheDocument(); expect(screen.queryByRole("region", { name: "金额分配面板" })).not.toBeInTheDocument();
  });
});
