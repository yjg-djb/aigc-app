import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GenerationBudgetStrip } from "../../src/app/components/GenerationBudgetStrip";
import type { AiGenerationBudget } from "../../src/app/services/api";

afterEach(cleanup);

const budget: AiGenerationBudget = {
  availableCredits: 112,
  reservedCredits: 8,
  lifetimeChargedCredits: 0,
  planKey: "starter",
  cycleEndsAt: "2026-08-30T00:00:00.000Z",
  dailyUsed: 1,
  dailyLimit: 20,
  activeCount: 1,
  activeLimit: 2,
  queueDepth: 1,
  generationKind: "product",
  estimatedCredits: 8,
  priceVersion: "credits-v1-product",
  failurePolicy: "provider_invoked",
  provider: "doubao",
  model: "seedream",
  canGenerate: true,
  blockedReason: null,
  refreshedAt: "2026-07-31T00:00:00.000Z",
};

describe("GenerationBudgetStrip", () => {
  it("keeps the balance compact and leaves operational details out of the composer", async () => {
    const onRefresh = vi.fn();
    const user = userEvent.setup();
    render(
      <GenerationBudgetStrip
        budget={budget}
        loading={false}
        error=""
        onRefresh={onRefresh}
      />,
    );

    expect(screen.getByTestId("generation-budget-strip")).toHaveTextContent("AI112");
    expect(screen.queryByText(/本次预计/)).not.toBeInTheDocument();
    expect(screen.queryByText(/占用 8 点/)).not.toBeInTheDocument();
    expect(screen.queryByText(/供应商未开始处理会自动退回/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "刷新 AI 额度，当前可用 112 点" }));
    expect(onRefresh).toHaveBeenCalledOnce();
  });

  it("surfaces a server-side block reason", () => {
    render(
      <GenerationBudgetStrip
        budget={{
          ...budget,
          canGenerate: false,
          blockedReason: "AI_CREDITS_INSUFFICIENT",
        }}
        loading={false}
        error=""
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByText("本周期额度不足")).toBeInTheDocument();
  });
});
