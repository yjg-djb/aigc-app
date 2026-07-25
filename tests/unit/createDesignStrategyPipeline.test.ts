import { describe, expect, it, vi } from "vitest";
import {
  analyzeIntentFallback,
  createFallbackDesignConcepts,
  deriveManufacturingProfile,
  deriveTemplateIntelligence,
  matchIntentToTemplate,
} from "../../src/app/domain/productDesign";
import {
  runCreateDesignStrategyPipeline,
  type DesignStrategyPipelineServices,
  type DesignStrategyPipelineStage,
} from "../../src/app/orchestration/createDesignStrategyPipeline";
import type {
  DesignIntentResponse,
  DesignSessionContext,
  DesignStrategyResponse,
  GenerateProductInput,
} from "../../src/app/services/api";

function fixtures() {
  const template = deriveTemplateIntelligence({
    templateKey: "strategy-test",
    title: "城市科技滑雪服",
    productType: "滑雪服",
    materials: ["三层防水布"],
    sizes: ["M"],
    colors: ["黑色", "冰蓝"],
    positions: ["胸前"],
    source: "catalog",
  });
  const manufacturingProfile = deriveManufacturingProfile(template);
  const intent = analyzeIntentFallback("未来科技风，黑色和冰蓝，适合城市户外");
  const templateMatch = matchIntentToTemplate(intent, template);
  const session: DesignSessionContext = {
    sessionId: "session-1",
    currentStage: "template_analysis",
    status: "active",
    template,
    manufacturingProfile,
    persistence: "database",
  };
  const intentResponse: DesignIntentResponse = {
    ...session,
    currentStage: "template_matching",
    mode: "live",
    intent,
    needsClarification: false,
    nextQuestion: "",
  };
  const strategyResponse: DesignStrategyResponse = {
    ...session,
    currentStage: "strategy_generation",
    mode: "live",
    templateMatch,
    strategies: createFallbackDesignConcepts(intent, template, manufacturingProfile),
  };
  const sessionInput: GenerateProductInput = {
    templateId: template.templateKey,
    title: template.title,
    productType: "滑雪服",
    source: "测试店铺",
    sourceImageUrl: "https://example.com/ski.jpg",
    prompt: intent.summary,
    attributes: { material: "三层防水布", color: "黑色" },
  };
  return { session, intentResponse, strategyResponse, sessionInput };
}

describe("create design strategy pipeline", () => {
  it("creates a session and advances intent, matching, and strategy stages in order", async () => {
    const { session, intentResponse, strategyResponse, sessionInput } = fixtures();
    const services: DesignStrategyPipelineServices = {
      createSession: vi.fn().mockResolvedValue(session),
      analyzeIntent: vi.fn().mockResolvedValue(intentResponse),
      generateStrategies: vi.fn().mockResolvedValue(strategyResponse),
    };
    const stages: DesignStrategyPipelineStage[] = [];
    const onSessionCreated = vi.fn();
    const onIntentAnalyzed = vi.fn();

    const result = await runCreateDesignStrategyPipeline({
      sessionInput,
      prompt: sessionInput.prompt,
      attributes: sessionInput.attributes,
      history: [{ role: "user", content: "我想要城市户外风格" }],
      onSessionCreated,
      onStageChange: stage => stages.push(stage),
      onIntentAnalyzed,
    }, services);

    expect(services.createSession).toHaveBeenCalledWith(sessionInput);
    expect(services.analyzeIntent).toHaveBeenCalledWith("session-1", {
      prompt: sessionInput.prompt,
      attributes: sessionInput.attributes,
      history: [{ role: "user", content: "我想要城市户外风格" }],
    });
    expect(services.generateStrategies).toHaveBeenCalledWith("session-1");
    expect(stages).toEqual([
      "intent_analysis",
      "template_matching",
      "strategy_generation",
    ]);
    expect(onSessionCreated).toHaveBeenCalledWith(session);
    expect(onIntentAnalyzed).toHaveBeenCalledWith(
      intentResponse,
      expect.objectContaining({ feasible: true }),
    );
    expect(result.guide.concepts).toHaveLength(3);
    expect(result.guide.brief).toMatchObject({
      style: intentResponse.intent.style,
      colors: intentResponse.intent.colors,
    });
  });

  it("reuses an existing session without creating a replacement", async () => {
    const { session, intentResponse, strategyResponse, sessionInput } = fixtures();
    const services: DesignStrategyPipelineServices = {
      createSession: vi.fn().mockResolvedValue(session),
      analyzeIntent: vi.fn().mockResolvedValue(intentResponse),
      generateStrategies: vi.fn().mockResolvedValue(strategyResponse),
    };
    const onSessionCreated = vi.fn();

    const result = await runCreateDesignStrategyPipeline({
      sessionId: "existing-session",
      sessionInput,
      prompt: "继续深化上一轮",
      attributes: sessionInput.attributes,
      history: [],
      onSessionCreated,
    }, services);

    expect(services.createSession).not.toHaveBeenCalled();
    expect(services.analyzeIntent).toHaveBeenCalledWith(
      "existing-session",
      expect.objectContaining({ prompt: "继续深化上一轮" }),
    );
    expect(services.generateStrategies).toHaveBeenCalledWith("existing-session");
    expect(onSessionCreated).not.toHaveBeenCalled();
    expect(result.sessionId).toBe("existing-session");
  });
});
