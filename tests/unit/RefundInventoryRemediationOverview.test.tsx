import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  RefundInventoryRemediationBadge,
  RefundInventoryRemediationOverview,
} from "../../src/app/features/after-sales/RefundInventoryRemediationOverview";
import type {
  RefundInventoryEffect,
  RefundInventorySummary,
} from "../../src/app/features/after-sales/types";

const summary: RefundInventorySummary = {
  windowDays: 30,
  windowStartedAt: "2026-08-02T00:00:00.000Z",
  asOf: "2026-09-01T00:00:00.000Z",
  totalEffects: 15,
  restoredEffects: 3,
  noActionEffects: 2,
  reconciliationEffects: 10,
  pendingSlaMinutes: 60,
  remediationUnrequestedEffects: 2,
  remediationPendingEffects: 3,
  remediationApprovedEffects: 1,
  remediationRetryableEffects: 2,
  remediationBlockedEffects: 2,
  overduePendingEffects: 2,
  restoredQuantity: 4,
  oldestReconciliationAt: "2026-08-20T00:00:00.000Z",
  oldestPendingAt: "2026-08-31T20:00:00.000Z",
};

const effect: RefundInventoryEffect = {
  refundId: "refund-1",
  afterSaleId: "after-sale-1",
  requestNo: "AS-1",
  orderId: "order-1",
  orderNo: "ORDER-1",
  fulfillmentId: "fulfillment-1",
  storeId: "store-1",
  storeName: "测试店铺",
  orderItemId: "item-1",
  requestType: "refund_only",
  inventoryAction: "restore_if_unshipped",
  decisionReason: "missing_inventory_scope",
  outcome: "reconciliation",
  remediationStatus: "retryable",
  compensationAttemptCount: 2,
  latestCompensationId: "compensation-2",
  latestCompensationStatus: "rejected",
  latestRemediationAt: "2026-09-01T00:00:00.000Z",
  pendingAgeMinutes: null,
  expectedItemCount: 1,
  targetItemCount: 1,
  restoredItemCount: 0,
  restoredQuantity: 0,
  movementCount: 0,
  providerEventId: "provider-event-1",
  createdAt: "2026-08-31T00:00:00.000Z",
};

describe("RefundInventoryRemediationOverview", () => {
  it("exposes exact counts, selected state, busy state, and filter actions", () => {
    const onSelect = vi.fn();
    const onSelectPendingSlaMinutes = vi.fn();
    const { rerender } = render(
      <RefundInventoryRemediationOverview
        summary={summary}
        selected="pending"
        pendingSlaMinutes={60}
        busy={false}
        onSelect={onSelect}
        onSelectPendingSlaMinutes={onSelectPendingSlaMinutes}
      />,
    );

    expect(screen.getByRole("heading", { name: "派生补偿处置队列" })).toBeVisible();
    expect(screen.getByText("3", { selector: "dd" })).toBeVisible();
    expect(screen.getByRole("button", { name: "待复核" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(screen.getByRole("button", { name: "不可自动处置" }));
    expect(onSelect).toHaveBeenCalledWith("blocked");
    fireEvent.change(screen.getByRole("combobox", { name: "待复核 SLA 阈值" }), {
      target: { value: "240" },
    });
    expect(onSelectPendingSlaMinutes).toHaveBeenCalledWith(240);

    rerender(
      <RefundInventoryRemediationOverview
        summary={summary}
        selected="blocked"
        pendingSlaMinutes={240}
        busy
        onSelect={onSelect}
        onSelectPendingSlaMinutes={onSelectPendingSlaMinutes}
      />,
    );
    expect(screen.getByRole("region", { name: "派生补偿处置队列" })).toHaveAttribute(
      "aria-busy",
      "true",
    );
    for (const button of screen.getAllByRole("button")) {
      expect(button).toBeDisabled();
    }
    expect(screen.getByRole("combobox", { name: "待复核 SLA 阈值" })).toBeDisabled();
  });

  it("announces retryable status and attempt count without relying on color", () => {
    const { rerender } = render(<RefundInventoryRemediationBadge item={effect} />);

    expect(
      screen.getByLabelText("库存补偿处置：已拒绝 / 可重提，历史申请 2 次"),
    ).toHaveTextContent("已拒绝 / 可重提 · 2");

    rerender(
      <RefundInventoryRemediationBadge item={{ ...effect, remediationStatus: "not_applicable" }} />,
    );
    expect(screen.queryByLabelText(/库存补偿处置/)).not.toBeInTheDocument();
  });

  it("announces the database-derived pending age in text", () => {
    render(
      <RefundInventoryRemediationBadge
        item={{
          ...effect,
          remediationStatus: "pending",
          latestCompensationStatus: "pending",
          pendingAgeMinutes: 125,
        }}
      />,
    );

    expect(
      screen.getByLabelText("库存补偿处置：待复核，历史申请 2 次，已等待 2 小时 5 分钟"),
    ).toHaveTextContent("待复核 · 2 · 等待 2 小时 5 分钟");
  });
});
