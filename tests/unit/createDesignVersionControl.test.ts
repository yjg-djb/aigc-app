import { describe, expect, it, vi } from "vitest";
import {
  applyCreateDesignCandidateVersion,
  CreateVersionControlError,
  resolveAppliedCreateDesign,
  undoCreateDesignVersion,
  type CreateDesignVersion,
} from "../../src/app/orchestration/createDesignVersionControl";
import type { ManufacturingValidation } from "../../src/app/domain/productDesign";
import type { AppliedDesignResult } from "../../src/app/services/api";
import { ApiRequestError } from "../../src/app/services/api/errors";

const manufacturingValidation: ManufacturingValidation = {
  producible: true,
  confidence: "high",
  passedChecks: ["保留固定结构"],
  risks: [],
  requiredActions: ["量产前打样"],
  source: "rules",
};

function appliedResult(
  generationId: string,
  imageUrl = "https://example.com/applied.webp",
): AppliedDesignResult {
  return {
    sessionId: "session-1",
    currentStage: "completed",
    status: "completed",
    template: {
      templateKey: "template-1",
      title: "测试模板",
      category: "饰品",
      baseModel: "标准结构",
      fixedAttributes: [],
      editableAttributes: [],
      manufacturingRules: {
        allowedProcesses: [],
        forbiddenChanges: [],
        requiredMaterials: [],
        qualityChecks: [],
      },
      source: "catalog",
    },
    manufacturingProfile: {
      equipment: [],
      materials: [],
      process: [],
      limitations: [],
      source: "platform_default",
    },
    finalDesign: {
      generationId,
      imageUrl,
      mode: "live",
      status: "completed",
      strategyId: "strategy-1",
      strategyTitle: "设计方向",
      appliedGenerationId: generationId,
      appliedAt: "2026-07-25T00:00:00.000Z",
    },
    manufacturingValidation,
  };
}

describe("create design version control", () => {
  it("stores the initial template before applying the first candidate", async () => {
    const applyCandidate = vi.fn().mockResolvedValue(
      appliedResult("generation-1"),
    );

    const result = await applyCreateDesignCandidateVersion({
      sessionId: "session-1",
      generationId: "generation-1",
      conversationId: "conversation-1",
      currentDesign: null,
      template: {
        id: "template-1",
        imageUrl: "https://example.com/template.webp",
      },
      versionId: "version-1",
      createdAt: 123,
    }, { applyCandidate, resetCandidate: vi.fn() });

    expect(applyCandidate).toHaveBeenCalledWith("session-1", "generation-1");
    expect(result.previousVersion).toEqual({
      id: "version-1",
      createdAt: 123,
      label: "初始模板",
      imageUrl: "https://example.com/template.webp",
      generationId: "template:template-1",
      mode: "demo",
    });
    expect(result.design.generationId).toBe("generation-1");
    expect(result.appliedConversationId).toBe("conversation-1");
  });

  it("stores the current generated design before applying a newer candidate", async () => {
    const applyCandidate = vi.fn().mockResolvedValue(
      appliedResult("generation-2"),
    );

    const result = await applyCreateDesignCandidateVersion({
      sessionId: "session-1",
      generationId: "generation-2",
      conversationId: "conversation-2",
      currentDesign: {
        generationId: "generation-1",
        imageUrl: "https://example.com/first.webp",
        mode: "live",
      },
      template: {
        id: "template-1",
        imageUrl: "https://example.com/template.webp",
      },
      versionId: "version-2",
      createdAt: 456,
    }, { applyCandidate, resetCandidate: vi.fn() });

    expect(result.previousVersion).toMatchObject({
      id: "version-2",
      label: "上一版设计",
      generationId: "generation-1",
      imageUrl: "https://example.com/first.webp",
    });
  });

  it("synchronizes a generated history version with the server before undoing", async () => {
    const applyCandidate = vi.fn().mockResolvedValue(
      appliedResult("generation-previous", "https://example.com/previous.webp"),
    );
    const previousVersion: CreateDesignVersion = {
      id: "version-previous",
      createdAt: 123,
      label: "上一版设计",
      generationId: "generation-previous",
      imageUrl: "https://example.com/previous.webp",
      mode: "live",
    };

    const result = await undoCreateDesignVersion({
      sessionId: "session-1",
      previousVersion,
      conversationItems: [
        { id: "conversation-previous", generationId: "generation-previous" },
      ],
    }, { applyCandidate, resetCandidate: vi.fn() });

    expect(applyCandidate).toHaveBeenCalledWith(
      "session-1",
      "generation-previous",
    );
    expect(result).toMatchObject({
      source: "generated_version",
      appliedConversationId: "conversation-previous",
      design: {
        generationId: "generation-previous",
        imageUrl: "https://example.com/previous.webp",
      },
      manufacturingValidation,
    });
  });

  it("returns to the initial template locally and clears stale validation", async () => {
    const applyCandidate = vi.fn();
    const resetCandidate = vi.fn().mockResolvedValue({
      manufacturingValidation: null,
    });
    const previousVersion: CreateDesignVersion = {
      id: "version-template",
      createdAt: 123,
      label: "初始模板",
      generationId: "template:template-1",
      imageUrl: "https://example.com/template.webp",
      mode: "demo",
    };

    const result = await undoCreateDesignVersion({
      sessionId: "session-1",
      previousVersion,
      conversationItems: [],
    }, { applyCandidate, resetCandidate });

    expect(applyCandidate).not.toHaveBeenCalled();
    expect(resetCandidate).toHaveBeenCalledWith("session-1");
    expect(result).toEqual({
      design: null,
      manufacturingValidation: null,
      appliedConversationId: "",
      notice: "已回到初始模板",
      source: "initial_template",
    });
  });

  it("keeps an unapplied candidate out of the product's current design", () => {
    expect(resolveAppliedCreateDesign({
      finalDesign: {
        status: "completed",
        generationId: "generation-candidate",
        imageUrl: "https://example.com/candidate.webp",
        mode: "live",
        appliedGenerationId: null,
      },
      manufacturingValidation,
    })).toBeNull();
  });

  it("resolves only the server-applied history version as the current design", () => {
    const olderValidation: ManufacturingValidation = {
      ...manufacturingValidation,
      passedChecks: ["上一版复核"],
    };
    expect(resolveAppliedCreateDesign({
      finalDesign: {
        status: "completed",
        generationId: "generation-candidate",
        imageUrl: "https://example.com/candidate.webp",
        mode: "live",
        appliedGenerationId: "generation-applied",
        versions: [
          {
            generationId: "generation-applied",
            imageUrl: "https://example.com/applied.webp",
            mode: "live",
            status: "completed",
            strategyId: "strategy-applied",
            strategyTitle: "上一版",
            manufacturingValidation: olderValidation,
            applicationStatus: "applied",
            createdAt: "2026-07-25T00:00:00.000Z",
          },
        ],
      },
      manufacturingValidation,
    })).toEqual({
      design: {
        generationId: "generation-applied",
        imageUrl: "https://example.com/applied.webp",
        mode: "live",
      },
      manufacturingValidation: olderValidation,
    });
  });

  it("recovers an applied candidate after the mutation response is lost", async () => {
    const applyCandidate = vi.fn().mockRejectedValueOnce(new ApiRequestError(
      "服务暂时无法连接，请检查网络后重试",
      0,
      { code: "NETWORK_ERROR", retryable: true },
    ));
    const getSession = vi.fn().mockResolvedValue({
      finalDesign: {
        status: "completed",
        generationId: "generation-recovered",
        imageUrl: "https://example.com/recovered.webp",
        mode: "live",
        appliedGenerationId: "generation-recovered",
      },
      manufacturingValidation,
    });

    const result = await applyCreateDesignCandidateVersion({
      sessionId: "session-1",
      generationId: "generation-recovered",
      conversationId: "conversation-recovered",
      currentDesign: null,
      template: {
        id: "template-1",
        imageUrl: "https://example.com/template.webp",
      },
      versionId: "version-recovered",
      createdAt: 789,
    }, {
      applyCandidate,
      resetCandidate: vi.fn(),
      getSession,
    });

    expect(applyCandidate).toHaveBeenCalledOnce();
    expect(getSession).toHaveBeenCalledWith("session-1");
    expect(result.design.generationId).toBe("generation-recovered");
    expect(result.notice).toContain("状态已从服务端恢复");
  });

  it("recovers a reset to the initial template after the response is lost", async () => {
    const resetCandidate = vi.fn().mockRejectedValueOnce(new ApiRequestError(
      "服务暂时无法连接，请检查网络后重试",
      0,
      { code: "NETWORK_ERROR", retryable: true },
    ));
    const getSession = vi.fn().mockResolvedValue({
      finalDesign: {
        status: "completed",
        appliedGenerationId: null,
        versions: [],
      },
      manufacturingValidation: null,
    });
    const previousVersion: CreateDesignVersion = {
      id: "version-template-recovery",
      createdAt: 123,
      label: "初始模板",
      generationId: "template:template-1",
      imageUrl: "https://example.com/template.webp",
      mode: "demo",
    };

    const result = await undoCreateDesignVersion({
      sessionId: "session-1",
      previousVersion,
      conversationItems: [],
    }, {
      applyCandidate: vi.fn(),
      resetCandidate,
      getSession,
    });

    expect(resetCandidate).toHaveBeenCalledOnce();
    expect(result.source).toBe("initial_template");
    expect(result.notice).toContain("状态已从服务端恢复");
  });

  it("reports an uncertain version result without exposing the session lookup failure", async () => {
    const applyCandidate = vi.fn().mockRejectedValueOnce(new ApiRequestError(
      "服务暂时无法连接，请检查网络后重试",
      0,
      { code: "NETWORK_ERROR", retryable: true },
    ));
    const getSession = vi.fn().mockRejectedValueOnce(new Error("database password leaked"));

    await expect(applyCreateDesignCandidateVersion({
      sessionId: "session-1",
      generationId: "generation-uncertain",
      conversationId: "conversation-uncertain",
      currentDesign: null,
      template: {
        id: "template-1",
        imageUrl: "https://example.com/template.webp",
      },
    }, {
      applyCandidate,
      resetCandidate: vi.fn(),
      getSession,
    })).rejects.toEqual(expect.objectContaining<CreateVersionControlError>({
      name: "CreateVersionControlError",
      message: expect.stringContaining("结果暂时无法确认，请勿重复操作"),
    }));
  });
});
