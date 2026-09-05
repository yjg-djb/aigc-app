import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OrderListSection } from "../../src/app/features/orders/OrderListSection";
import type { OrderReadState } from "../../src/app/features/orders/useOrders";

const base: OrderReadState = { loading: false, ready: true, unavailable: false, failure: null, pageBusy: false, pageFailure: null,
  evidence: [{ auth: "required", scope: "owned-order-page", requestId: "order-read-id" }], nextCursor: null, capped: false, needsRefresh: false };
function setup(read: Partial<OrderReadState> = {}, demo = false) {
  const onReload = vi.fn(), onLoadMore = vi.fn();
  render(<OrderListSection orders={[]} read={{ ...base, ...read }} demo={demo} onOrder={vi.fn()} onReload={onReload} onLoadMore={onLoadMore} />);
  return { onReload, onLoadMore };
}

describe("order collection accessible failure and recovery", () => {
  it("does not claim an empty collection during the first read or expose enabled busy actions", () => {
    setup({ loading: true, ready: false, evidence: [] });
    expect(screen.getByRole("status")).toHaveTextContent("正在读取账号订单");
    expect(screen.queryByText("当前账号暂无订单。")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "重新读取订单" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "重新读取订单" })).toHaveAttribute("aria-busy", "true");
  });

  it("provides a first-page retry alongside announced code and trace, not an inert continuation", () => {
    const { onReload, onLoadMore } = setup({ ready: false, evidence: [], failure: { code: "ORDER_UNAVAILABLE", message: "订单暂时不可用", traceId: "trace-".repeat(80) } });
    expect(screen.getByRole("alert")).toHaveTextContent("ORDER_UNAVAILABLE");
    expect(screen.getByRole("alert")).toHaveTextContent("Trace ID");
    fireEvent.click(screen.getByRole("button", { name: "重新读取订单" })); expect(onReload).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "加载更多订单" })).not.toBeInTheDocument(); expect(onLoadMore).not.toHaveBeenCalled();
  });

  it("labels continuation retry separately and exposes accepted GET evidence", () => {
    const { onLoadMore } = setup({ nextCursor: "cursor-a", pageFailure: { code: "ORDER_CONTINUATION_INVALID", message: "本页未合并", traceId: "duplicate-trace" } });
    fireEvent.click(screen.getByRole("button", { name: "使用同一游标重试加载更多订单" })); expect(onLoadMore).toHaveBeenCalledOnce();
    expect(screen.getByText("order-read-id")).toBeInTheDocument(); expect(screen.getByRole("alert")).toHaveTextContent("duplicate-trace");
  });

  it("announces the retention cap without claiming all orders loaded", () => {
    setup({ capped: true }); expect(screen.getByRole("status")).toHaveTextContent("100 条订单，尚有更多");
    expect(screen.getByRole("status")).not.toHaveTextContent("已全部加载");
    expect(screen.queryByRole("button", { name: "加载更多订单" })).not.toBeInTheDocument();
  });

  it("keeps unavailable and demo states distinct from authoritative emptiness", () => {
    setup({ ready: false, unavailable: true, evidence: [] }); expect(screen.getByRole("status")).toHaveTextContent("订单服务不可用");
    expect(screen.queryByRole("button", { name: "重新读取订单" })).not.toBeInTheDocument();
  });

  it("does not display real read evidence or retry controls in demo mode", () => {
    setup({}, true); expect(screen.getByRole("status")).toHaveTextContent("本机演示订单");
    expect(screen.queryByText("order-read-id")).not.toBeInTheDocument(); expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
