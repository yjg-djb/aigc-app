import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiMocks = vi.hoisted(() => ({
  cancelDisplayGenerationSession: vi.fn(),
  createDisplayGenerationSession: vi.fn(),
  getDisplayGenerationSession: vi.fn(),
  getLatestDisplayGenerationSession: vi.fn(),
  getGenerationStatus: vi.fn(),
  queueDisplayGenerationAngle: vi.fn(),
}));

vi.mock("../../src/app/services/api", () => apiMocks);

import { DisplayPage } from "../../src/app/pages/DisplayPage";
import { describeDisplayTaskFailure } from "../../src/app/orchestration/displayGenerationRecovery";
import { ApiRequestError } from "../../src/app/services/api/errors";

const completedSession = {
  sessionId: "display-session-recovered",
  workKey: "9001",
  title: "已恢复展示任务",
  productType: "服装",
  subjectKind: "person" as const,
  scenePreset: "雪场穿搭",
  status: "completed" as const,
  generationIds: { front: "display-front-recovered" },
  angles: {
    front: {
      generationId: "display-front-recovered",
      status: "completed" as const,
      mode: "live" as const,
      model: "test-image-model",
      imageUrl: "/try-on/products/technical-shell-black.webp",
      retryable: false,
      createdAt: "2026-07-27T00:00:00.000Z",
      completedAt: "2026-07-27T00:00:10.000Z",
    },
  },
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  completedAt: new Date().toISOString(),
  expiresAt: "2026-08-03T00:00:00.000Z",
};

function renderDisplay({ presentationDemo = false }: { presentationDemo?: boolean } = {}) {
  return render(
    <DisplayPage
      createdProducts={[]}
      cartItems={[]}
      cartIds={[]}
      presentationDemo={presentationDemo}
      onNavigate={vi.fn()}
      onAddToCart={vi.fn()}
      onBuy={vi.fn()}
    />,
  );
}

afterEach(cleanup);

describe("display generation recovery gate", () => {
  beforeEach(() => {
    Object.values(apiMocks).forEach(mock => mock.mockReset());
  });

  it("keeps checking status when the server reports an existing active task", () => {
    const failure = describeDisplayTaskFailure(
      new ApiRequestError(
        "已有生成任务正在处理中，请等待完成后再试",
        429,
        { code: "AI_ACTIVE_LIMIT_EXCEEDED", retryable: true },
      ),
      "展示生成失败",
      true,
    );

    expect(failure.recoveryRequired).toBe(true);
  });

  it("does not surface cloud recovery failures during a local presentation demo", async () => {
    apiMocks.getLatestDisplayGenerationSession.mockRejectedValue(new Error("offline"));
    renderDisplay({ presentationDemo:true });

    await waitFor(() => {
      expect(apiMocks.getLatestDisplayGenerationSession).toHaveBeenCalledOnce();
    });
    expect(screen.queryByText(/状态待核验|服务暂时无法连接/u)).not.toBeInTheDocument();
  });

  it("filters the long work list and recovers from an empty result", async () => {
    apiMocks.getLatestDisplayGenerationSession.mockResolvedValueOnce(null);
    const user = userEvent.setup();
    renderDisplay();
    await waitFor(() => expect(apiMocks.getLatestDisplayGenerationSession).toHaveBeenCalledOnce());

    await user.type(screen.getByRole("textbox", { name:"搜索展示作品" }), "完全不存在的作品");
    expect(screen.getByText("没有匹配的展示作品")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name:"查看全部作品" }));
    expect(screen.queryByText("没有匹配的展示作品")).not.toBeInTheDocument();
    expect(screen.getByText(/个匹配作品/)).toBeInTheDocument();
  });

  it("removes the current product after revealing the swipe action", async () => {
    apiMocks.getLatestDisplayGenerationSession.mockResolvedValueOnce(null);
    const user = userEvent.setup();
    renderDisplay();
    await waitFor(() => expect(apiMocks.getLatestDisplayGenerationSession).toHaveBeenCalledOnce());

    await user.click(screen.getByTestId("display-generation-status"));
    const row = document.querySelector<HTMLElement>(
      '[data-testid^="display-product-row-"]',
    );
    expect(row).not.toBeNull();
    if (!row) throw new Error("未找到当前展示商品行");
    const content = row.querySelector("[data-swipe-revealed]");
    fireEvent.touchStart(content!, {
      touches: [{ clientX: 240, clientY: 80 }],
    });
    fireEvent.touchEnd(content!, {
      changedTouches: [{ clientX: 150, clientY: 82 }],
    });

    expect(content).toHaveAttribute("data-swipe-revealed", "true");
    await user.click(screen.getByRole("button", { name: "移除展示" }));
    expect(screen.getByText("还没有选择展示商品")).toBeInTheDocument();
  });

  it("requires a successful status check before generating after recovery lookup fails", async () => {
    apiMocks.getLatestDisplayGenerationSession
      .mockRejectedValueOnce(new ApiRequestError(
        "暂时无法读取展示任务",
        0,
        { code: "NETWORK_ERROR", retryable: true },
      ))
      .mockResolvedValueOnce(null);
    const user = userEvent.setup();

    renderDisplay();

    const action = await screen.findByRole("button", { name: "核验上次生成状态" });
    expect(apiMocks.createDisplayGenerationSession).not.toHaveBeenCalled();

    await user.click(action);

    await waitFor(() => expect(apiMocks.getLatestDisplayGenerationSession).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("未发现仍在运行的展示任务，可以重新生成"))
      .toBeInTheDocument();
    expect(screen.getByTestId("display-generate-action"))
      .toHaveAttribute("aria-label", expect.stringMatching(/^生成/));
    expect(apiMocks.createDisplayGenerationSession).not.toHaveBeenCalled();
  });

  it("recovers a submitted session after the create response is lost without creating twice", async () => {
    apiMocks.getLatestDisplayGenerationSession
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(completedSession);
    apiMocks.createDisplayGenerationSession.mockRejectedValueOnce(new ApiRequestError(
      "服务暂时无法连接，请检查网络后重试",
      0,
      { code: "NETWORK_ERROR", retryable: true },
    ));
    const user = userEvent.setup();

    renderDisplay();
    await waitFor(() => expect(apiMocks.getLatestDisplayGenerationSession).toHaveBeenCalledOnce());

    await user.click(screen.getByTestId("display-generate-action"));

    const recoveryAction = await screen.findByRole("button", { name: "核验上次生成状态" });
    expect(screen.getByText(/生成状态待核验，请勿重复生成/)).toBeInTheDocument();
    expect(apiMocks.createDisplayGenerationSession).toHaveBeenCalledOnce();

    await user.click(recoveryAction);

    await waitFor(() => expect(apiMocks.getLatestDisplayGenerationSession).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByTestId("display-generation-status"))
      .toHaveAttribute("data-tooltip", expect.stringMatching(/已生成/)));
    expect(apiMocks.createDisplayGenerationSession).toHaveBeenCalledOnce();
  });

  it("shows the rate-limit wait time without marking a rejected request as uncertain", async () => {
    apiMocks.getLatestDisplayGenerationSession.mockResolvedValueOnce(null);
    apiMocks.createDisplayGenerationSession.mockRejectedValueOnce(new ApiRequestError(
      "展示生成请求过于频繁",
      429,
      { retryable: true, retryAfterSeconds: 9 },
    ));
    const user = userEvent.setup();

    renderDisplay();
    await waitFor(() => expect(apiMocks.getLatestDisplayGenerationSession).toHaveBeenCalledOnce());
    await user.click(screen.getByTestId("display-generate-action"));

    expect(await screen.findByText("展示生成请求过于频繁（请在 9 秒后重试）"))
      .toBeInTheDocument();
    expect(screen.getByTestId("display-generate-action"))
      .toHaveAttribute("aria-label", expect.stringMatching(/^生成/));
  });

  it("does not mistake the previous completed session for a lost new submission", async () => {
    apiMocks.getLatestDisplayGenerationSession
      .mockResolvedValueOnce(completedSession)
      .mockResolvedValueOnce(completedSession);
    apiMocks.createDisplayGenerationSession.mockRejectedValueOnce(new ApiRequestError(
      "服务暂时无法连接，请检查网络后重试",
      0,
      { code: "NETWORK_ERROR", retryable: true },
    ));
    const user = userEvent.setup();

    renderDisplay();
    await waitFor(() => expect(screen.getByTestId("display-generation-status"))
      .toHaveAttribute("data-tooltip", expect.stringMatching(/已生成/)));

    await user.click(screen.getByTestId("display-generate-action"));
    await user.click(await screen.findByRole("button", { name: "核验上次生成状态" }));

    expect(await screen.findByText("未发现仍在运行的展示任务，可以重新生成"))
      .toBeInTheDocument();
    expect(apiMocks.createDisplayGenerationSession).toHaveBeenCalledOnce();
  });
});
