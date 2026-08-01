import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/app/utils/runtimeMode", () => ({ isPresentationDemoMode:() => true }));

import { PlatformFinancePage } from "../../src/app/components/PlatformFinancePage";

afterEach(cleanup);

describe("platform finance page", () => {
  it("shows reconciliation risk and keeps adjustments behind a second review", async () => {
    const user = userEvent.setup();
    render(<PlatformFinancePage onBack={vi.fn()} />);

    expect(screen.getByRole("heading", { name:"平台财务运营" })).toBeInTheDocument();
    expect(screen.getByText("待处理结算总额")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name:"对账" }));
    expect(screen.getByText("alipay-20260729.csv")).toBeInTheDocument();
    expect(screen.getAllByText("金额差异").length).toBeGreaterThanOrEqual(1);
    await user.click(screen.getByRole("button", { name:"申请差异调账" }));
    expect(screen.getByText("调账申请金额")).toBeInTheDocument();
    expect(screen.getByRole("button", { name:"提交另一管理员复核" })).toBeDisabled();
  });

  it("exposes payout evidence fields only while a batch is processing", async () => {
    const user = userEvent.setup();
    render(<PlatformFinancePage onBack={vi.fn()} />);
    await user.click(screen.getByRole("button", { name:"批次" }));
    await user.click(screen.getByRole("button", { name:/ST202607290018/ }));
    expect(screen.getByText("打款渠道")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("至少 6 位，作为对账主键")).toBeInTheDocument();
    expect(screen.getByRole("button", { name:"登记打款成功" })).toBeDisabled();
  });
});
