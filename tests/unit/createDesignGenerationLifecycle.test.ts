import { describe, expect, it, vi } from "vitest";
import {
  describeCreateDesignGenerationFailure,
  executeCreateDesignGeneration,
  executeCreateDesignGenerationCancellation,
  requestCreateDesignGenerationCancellation,
  runCreateDesignGeneration,
  type DesignGenerationLifecycleServices,
} from "../../src/app/orchestration/createDesignGenerationLifecycle";
import {
  ApiRequestError,
  type CompletedConstrainedDesignResult,
  type QueuedDesignResult,
} from "../../src/app/services/api";

const idempotencyKey = "11111111-1111-4111-8111-111111111111";

const completedResult = {
  status: "completed",
  generationId: "generation-completed",
  imageUrl: "https://example.com/completed.webp",
  mode: "live",
  sessionId: "session-1",
  strategy: { id: "strategy-1" },
  manufacturingValidation: { producible: true },
} as CompletedConstrainedDesignResult;

const queuedResult = {
  status: "queued",
  generationId: "generation-queued",
  mode: "live",
  model: "test-model",
  createdAt: "2026-07-25T00:00:00.000Z",
  retryable: true,
  sessionId: "session-1",
  strategy: { id: "strategy-1" },
} as QueuedDesignResult;

function services(): DesignGenerationLifecycleServices {
  return {
    start: vi.fn().mockResolvedValue(completedResult),
    retry: vi.fn().mockResolvedValue(queuedResult),
    cancel: vi.fn().mockResolvedValue({
      sessionId: "session-1",
      finalDesign: { status: "cancelled" },
      generationJob: { status: "cancelled" },
    }),
  };
}

describe("create design generation lifecycle", () => {
  it("classifies an immediately completed first generation", async () => {
    const lifecycleServices = services();

    const outcome = await runCreateDesignGeneration({
      type: "start",
      sessionId: "session-1",
      strategyId: "strategy-1",
      referenceImage: "https://example.com/reference.webp",
      idempotencyKey,
    }, lifecycleServices);

    expect(lifecycleServices.start).toHaveBeenCalledWith(
      "session-1",
      "strategy-1",
      "https://example.com/reference.webp",
      undefined,
      idempotencyKey,
    );
    expect(lifecycleServices.retry).not.toHaveBeenCalled();
    expect(outcome).toEqual({
      state: "completed",
      result: completedResult,
    });
  });

  it("classifies a retry that returns to the worker queue", async () => {
    const lifecycleServices = services();

    const outcome = await runCreateDesignGeneration({
      type: "retry",
      sessionId: "session-1",
      generationId: "generation-failed",
    }, lifecycleServices);

    expect(lifecycleServices.retry).toHaveBeenCalledWith(
      "session-1",
      "generation-failed",
    );
    expect(lifecycleServices.start).not.toHaveBeenCalled();
    expect(outcome).toEqual({
      state: "queued",
      generationId: "generation-queued",
      result: queuedResult,
    });
  });

  it("preserves retry metadata from an API failure", () => {
    const failure = describeCreateDesignGenerationFailure(
      new ApiRequestError("模型调用超时", 503, {
        generationId: "generation-timeout",
        retryable: true,
      }),
      "生成失败",
    );

    expect(failure).toEqual({
      message: "模型调用超时",
      generationId: "generation-timeout",
      retryable: true,
      outcomeUncertain: true,
    });
    expect(describeCreateDesignGenerationFailure(null, "生成失败")).toEqual({
      message: "生成失败",
      retryable: false,
      outcomeUncertain: false,
    });
  });

  it("distinguishes immediate cancellation from an accepted cancel request", async () => {
    const cancelledServices = services();
    const cancelled = await requestCreateDesignGenerationCancellation(
      "session-1",
      cancelledServices,
    );

    expect(cancelledServices.cancel).toHaveBeenCalledWith("session-1");
    expect(cancelled.state).toBe("cancelled");

    const pendingServices = services();
    vi.mocked(pendingServices.cancel).mockResolvedValue({
      sessionId: "session-1",
      finalDesign: { status: "cancelling" },
      generationJob: {
        generationId: "generation-active",
        status: "cancel_requested",
        mode: "live",
        model: "test-model",
        retryable: false,
        createdAt: "2026-07-25T00:00:00.000Z",
      },
    });
    const pending = await requestCreateDesignGenerationCancellation(
      "session-1",
      pendingServices,
    );

    expect(pending.state).toBe("cancel_requested");
  });

  it("dispatches queued and failed lifecycle outcomes to one callback boundary", async () => {
    const lifecycleServices = services();
    const onQueued = vi.fn();
    const onFailed = vi.fn();

    const queued = await executeCreateDesignGeneration({
      type: "retry",
      sessionId: "session-1",
      generationId: "generation-failed",
    }, {
      fallbackMessage: "重试失败",
      onCompleted: vi.fn(),
      onQueued,
      onFailed,
    }, lifecycleServices);

    expect(queued).toBe("queued");
    expect(onQueued).toHaveBeenCalledWith("generation-queued", queuedResult);
    expect(onFailed).not.toHaveBeenCalled();

    vi.mocked(lifecycleServices.start).mockRejectedValue(
      new ApiRequestError("仍可重试", 503, {
        generationId: "generation-retryable",
        retryable: true,
      }),
    );
    const failed = await executeCreateDesignGeneration({
      type: "start",
      sessionId: "session-1",
      strategyId: "strategy-1",
      idempotencyKey,
    }, {
      fallbackMessage: "生成失败",
      onCompleted: vi.fn(),
      onQueued: vi.fn(),
      onFailed,
    }, lifecycleServices);

    expect(failed).toBe("failed");
    expect(onFailed).toHaveBeenCalledWith({
      message: "仍可重试",
      generationId: "generation-retryable",
      retryable: true,
      outcomeUncertain: true,
    });
  });

  it("dispatches cancellation failures without leaking transport branching", async () => {
    const lifecycleServices = services();
    const onFailed = vi.fn();
    vi.mocked(lifecycleServices.cancel).mockRejectedValue(
      new Error("取消服务不可用"),
    );

    const state = await executeCreateDesignGenerationCancellation(
      "session-1",
      {
        fallbackMessage: "取消失败",
        onCancelled: vi.fn(),
        onCancelRequested: vi.fn(),
        onFailed,
      },
      lifecycleServices,
    );

    expect(state).toBe("failed");
    expect(onFailed).toHaveBeenCalledWith({
      message: "取消失败",
      retryable: false,
      outcomeUncertain: false,
    });
  });

  it("marks a lost start response as uncertain so the caller preserves its idempotency key", () => {
    expect(describeCreateDesignGenerationFailure(
      new ApiRequestError("请求等待时间过长", 0, {
        code:"REQUEST_TIMEOUT",
        retryable:true,
      }),
      "生成失败",
    )).toEqual({
      message:"请求等待时间过长",
      retryable:false,
      outcomeUncertain:true,
    });
  });
});
