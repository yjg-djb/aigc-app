import {
  analyzeProductDesignIntent,
  createProductDesignSession,
  generateProductDesignStrategies,
  type AiGuideMessage,
  type AiGuideResponse,
  type DesignIntentResponse,
  type DesignSessionContext,
  type DesignStrategyResponse,
  type GenerateProductInput,
} from "../services/api";
import {
  matchIntentToTemplate,
  type TemplateMatchResult,
} from "../domain/productDesign";

export type DesignStrategyPipelineStage =
  | "intent_analysis"
  | "template_matching"
  | "strategy_generation";

export type DesignStrategyPipelineServices = {
  createSession: typeof createProductDesignSession;
  analyzeIntent: typeof analyzeProductDesignIntent;
  generateStrategies: typeof generateProductDesignStrategies;
};

type DesignStrategyPipelineInput = {
  sessionId?: string;
  sessionInput: GenerateProductInput;
  prompt: string;
  attributes: Record<string, string | undefined>;
  history: AiGuideMessage[];
  onSessionCreated?: (session: DesignSessionContext) => void;
  onStageChange?: (stage: DesignStrategyPipelineStage) => void;
  onIntentAnalyzed?: (
    response: DesignIntentResponse,
    templateMatch: TemplateMatchResult,
  ) => void;
};

export type DesignStrategyPipelineResult = {
  sessionId: string;
  intentResponse: DesignIntentResponse;
  strategyResponse: DesignStrategyResponse;
  guide: AiGuideResponse;
  assistantContent: string;
};

const defaultServices: DesignStrategyPipelineServices = {
  createSession: createProductDesignSession,
  analyzeIntent: analyzeProductDesignIntent,
  generateStrategies: generateProductDesignStrategies,
};

export async function runCreateDesignStrategyPipeline(
  {
    sessionId,
    sessionInput,
    prompt,
    attributes,
    history,
    onSessionCreated,
    onStageChange,
    onIntentAnalyzed,
  }: DesignStrategyPipelineInput,
  services: DesignStrategyPipelineServices = defaultServices,
): Promise<DesignStrategyPipelineResult> {
  let activeSessionId = sessionId;
  if (!activeSessionId) {
    const session = await services.createSession(sessionInput);
    activeSessionId = session.sessionId;
    onSessionCreated?.(session);
  }

  onStageChange?.("intent_analysis");
  const intentResponse = await services.analyzeIntent(activeSessionId, {
    prompt,
    attributes,
    history,
  });
  const clientTemplateMatch = matchIntentToTemplate(
    intentResponse.intent,
    intentResponse.template,
  );
  onIntentAnalyzed?.(intentResponse, clientTemplateMatch);

  onStageChange?.("template_matching");
  onStageChange?.("strategy_generation");
  const strategyResponse = await services.generateStrategies(activeSessionId);
  const guide: AiGuideResponse = {
    mode: strategyResponse.mode,
    status: "ready_to_generate",
    reply: strategyResponse.templateMatch.unsupported.length
      ? "我已根据当前商品可以实现的范围优化了你的想法，并整理出三个接近原意的设计方向。"
      : "我已完成设计适配，下面是三个可以继续深化的方向。",
    nextQuestion: "",
    missingFields: [],
    brief: {
      theme: intentResponse.intent.summary,
      style: intentResponse.intent.style,
      colors: intentResponse.intent.colors,
      personalization: intentResponse.intent.requestedChanges,
      useCase: intentResponse.intent.usage,
      constraints: strategyResponse.templateMatch.appliedConstraints,
      designElements: strategyResponse.strategies[0]?.designMoves,
    },
    concepts: strategyResponse.strategies,
    generationPrompt: "",
  };
  const assistantContent = [guide.reply, guide.nextQuestion]
    .filter(Boolean)
    .join(" ")
    || "我已经理解你的方向，可以继续细化或生成候选效果。";

  return {
    sessionId: activeSessionId,
    intentResponse,
    strategyResponse,
    guide,
    assistantContent,
  };
}
