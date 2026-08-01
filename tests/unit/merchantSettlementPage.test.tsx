import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { MerchantSettlementPage } from "../../src/app/components/MerchantSettlementPage";

describe("merchant settlement page", () => {
  afterEach(cleanup);

  it("shows an honest demo ledger and refund-provider boundary", () => {
    render(<MerchantSettlementPage demo onBack={() => undefined} />);
    expect(screen.getByRole("heading", { name:"结算与对账" })).toBeInTheDocument();
    expect(screen.getByText("¥31,742.16")).toBeInTheDocument();
    expect(screen.getByText("退款渠道适配边界")).toBeInTheDocument();
    expect(screen.getByText("结算批次")).toBeInTheDocument();
    expect(screen.getByText("ST20260729003")).toBeInTheDocument();
    expect(screen.getByText("打款中")).toBeInTheDocument();
    expect(screen.getAllByText("销售收入").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("退款冲销")).toBeInTheDocument();
    expect(screen.getByText("佣金返还")).toBeInTheDocument();
  });
});
