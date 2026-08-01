import {
  analyzeIntentFallback,
  createFallbackDesignConcepts,
  deriveManufacturingProfile,
  deriveTemplateIntelligence,
  matchIntentToTemplate,
} from "../../domain/productDesign";
import type {
  AiDesignConcept,
  AiGenerationBudget,
  AiGuideMessage,
  AiGuideResponse,
  AppliedDesignResult,
  ConstrainedDesignResult,
  DesignContextPreview,
  DesignIntent,
  DesignIntentResponse,
  DesignSessionContext,
  DesignSessionDetail,
  DesignStrategyResponse,
  DisplayGenerationSession,
  GenerateProductInput,
  GeneratedAsset,
  GenerationJobStatus,
  RecentCreativeTemplate,
  ResetAppliedDesignResult,
  TemplateMatchResult,
} from "./types";
import { apiRequest, ApiRequestError, presentationDemoRequest } from "./client";

type GuideProductInput = GenerateProductInput & { history: AiGuideMessage[] };

type GenerateSceneInput = {
  title: string;
  productType: string;
  sourceImageUrl: string;
  productImageUrls?: string[];
  referenceImage?: string;
  prompt?: string;
};

export async function getAiGenerationBudget(
  kind: "product" | "scene" = "product",
): Promise<AiGenerationBudget> {
  try {
    return await apiRequest<AiGenerationBudget>(
      `/api/ai/budget?kind=${encodeURIComponent(kind)}`,
    );
  } catch (error) {
    if (!presentationDemoRequest) throw error;
    return {
      availableCredits: 120,
      reservedCredits: 0,
      lifetimeChargedCredits: 0,
      planKey: "starter",
      cycleEndsAt: new Date(Date.now() + 30 * 86400000).toISOString(),
      dailyUsed: 0,
      dailyLimit: 20,
      activeCount: 0,
      activeLimit: 2,
      queueDepth: 0,
      generationKind: kind,
      estimatedCredits: kind === "scene" ? 6 : 8,
      priceVersion: kind === "scene" ? "credits-v1-scene" : "credits-v1-product",
      failurePolicy: "provider_invoked",
      provider: "demo",
      model: "presentation-fallback",
      canGenerate: true,
      blockedReason: null,
      refreshedAt: new Date().toISOString(),
    };
  }
}

export async function getRecentCreativeTemplates(
  limit = 8,
): Promise<RecentCreativeTemplate[]> {
  try {
    return await apiRequest<RecentCreativeTemplate[]>(
      `/api/ai/templates/recent?limit=${Math.min(12, Math.max(1, limit))}`,
    );
  } catch (error) {
    if (!presentationDemoRequest) throw error;
    return [];
  }
}

export async function recordCreativeTemplateUsage(input: {
  templateKey: string;
  templateTitle: string;
  productType: string;
  sourceType: string;
  previewUrl?: string | null;
}): Promise<RecentCreativeTemplate> {
  try {
    return await apiRequest<RecentCreativeTemplate>("/api/ai/templates/recent", {
      method: "POST",
      body: JSON.stringify(input),
    });
  } catch (error) {
    if (!presentationDemoRequest) throw error;
    return {
      ...input,
      useCount: 1,
      lastUsedAt: new Date().toISOString(),
    };
  }
}

export async function generateProductDesign(input: GenerateProductInput): Promise<GeneratedAsset> {
  try {
    return await apiRequest<GeneratedAsset>("/api/ai/orchestrate", {
      method: "POST",
      body: JSON.stringify({ task: "product-generation", input }),
    });
  } catch (error) {
    // Keep only the explicit local presentation demo usable while providers are unavailable.
    if (presentationDemoRequest && input.sourceImageUrl) {
      return {
        generationId: `demo-${Date.now()}`,
        imageUrl: input.referenceImage || input.sourceImageUrl,
        mode: "demo",
        status: "completed",
      };
    }
    throw error;
  }
}

type FallbackDesignSession = DesignSessionContext & {
  input: GenerateProductInput;
  intent?: DesignIntent;
  templateMatch?: TemplateMatchResult;
  strategies?: AiDesignConcept[];
};

const fallbackDesignSessions = new Map<string, FallbackDesignSession>();

function fallbackTemplateFor(input: GenerateProductInput) {
  return deriveTemplateIntelligence({
    templateKey: input.templateId,
    title: input.title,
    productType: input.productType,
    materials: [input.attributes.material],
    sizes: [input.attributes.size],
    colors: [input.attributes.color, input.attributes.accent],
    positions: [input.attributes.position],
    source: "catalog",
  });
}

export async function createProductDesignSession(
  input: GenerateProductInput,
): Promise<DesignSessionContext> {
  try {
    const response = await apiRequest<DesignSessionContext>("/api/ai/design/sessions", {
      method: "POST",
      body: JSON.stringify(input),
    });
    fallbackDesignSessions.set(response.sessionId, { ...response, input });
    return response;
  } catch (error) {
    if (!presentationDemoRequest) throw error;
    const template = fallbackTemplateFor(input);
    const manufacturingProfile = deriveManufacturingProfile(template);
    const response: DesignSessionContext = {
      sessionId: `demo-session-${Date.now()}`,
      currentStage: "template_analysis",
      status: "active",
      template,
      manufacturingProfile,
      persistence: "fallback",
    };
    fallbackDesignSessions.set(response.sessionId, { ...response, input });
    return response;
  }
}

export async function getProductDesignContext(
  input: GenerateProductInput,
): Promise<DesignContextPreview> {
  try {
    return await apiRequest<DesignContextPreview>("/api/ai/design/context", {
      method: "POST",
      body: JSON.stringify(input),
    });
  } catch (error) {
    if (!presentationDemoRequest) throw error;
    const template = fallbackTemplateFor(input);
    return {
      template,
      manufacturingProfile: deriveManufacturingProfile(template),
      persistence: "fallback",
    };
  }
}

export async function analyzeProductDesignIntent(
  sessionId: string,
  input: { prompt: string; attributes: Record<string, string | undefined>; history: AiGuideMessage[] },
): Promise<DesignIntentResponse> {
  try {
    const response = await apiRequest<DesignIntentResponse>(
      `/api/ai/design/sessions/${encodeURIComponent(sessionId)}/intent`,
      { method: "POST", body: JSON.stringify(input) },
    );
    const fallbackSession = fallbackDesignSessions.get(sessionId);
    if (fallbackSession) {
      fallbackDesignSessions.set(sessionId, {
        ...fallbackSession,
        ...response,
        intent: response.intent,
      });
    }
    return response;
  } catch (error) {
    if (!presentationDemoRequest) throw error;
    const session = fallbackDesignSessions.get(sessionId);
    if (!session) throw new Error("设计会话已失效，请重新提交需求");
    const combinedPrompt = [
      ...input.history.filter(item => item.role === "user").map(item => item.content),
      input.prompt,
    ].join(" ");
    const intent = analyzeIntentFallback(combinedPrompt);
    const response: DesignIntentResponse = {
      ...session,
      currentStage: "template_matching",
      mode: "demo",
      intent,
      needsClarification: false,
      nextQuestion: "",
    };
    fallbackDesignSessions.set(sessionId, { ...session, ...response, intent });
    return response;
  }
}

export async function generateProductDesignStrategies(
  sessionId: string,
): Promise<DesignStrategyResponse> {
  try {
    const response = await apiRequest<DesignStrategyResponse>(
      `/api/ai/design/sessions/${encodeURIComponent(sessionId)}/strategies`,
      { method: "POST", body: "{}" },
    );
    const fallbackSession = fallbackDesignSessions.get(sessionId);
    if (fallbackSession) {
      fallbackDesignSessions.set(sessionId, {
        ...fallbackSession,
        ...response,
        templateMatch: response.templateMatch,
        strategies: response.strategies,
      });
    }
    return response;
  } catch (error) {
    if (!presentationDemoRequest) throw error;
    const session = fallbackDesignSessions.get(sessionId);
    if (!session?.intent) throw new Error("请先完成需求理解阶段");
    const templateMatch = matchIntentToTemplate(session.intent, session.template);
    const strategies = createFallbackDesignConcepts(
      session.intent,
      session.template,
      session.manufacturingProfile,
    );
    const response: DesignStrategyResponse = {
      ...session,
      currentStage: "strategy_generation",
      mode: "demo",
      templateMatch,
      strategies,
    };
    fallbackDesignSessions.set(sessionId, {
      ...session,
      ...response,
      templateMatch,
      strategies,
    });
    return response;
  }
}

export async function generateConstrainedProductDesign(
  sessionId: string,
  strategyId: string,
  referenceImage?: string,
  billingPriceVersion?: string,
  idempotencyKey: string = crypto.randomUUID(),
): Promise<ConstrainedDesignResult> {
  try {
    return await apiRequest<ConstrainedDesignResult>(
      `/api/ai/design/sessions/${encodeURIComponent(sessionId)}/generate`,
      {
        method: "POST",
        body: JSON.stringify({
          strategyId,
          referenceImage,
          billingPriceVersion,
          idempotencyKey,
        }),
      },
    );
  } catch (error) {
    if (error instanceof ApiRequestError && error.generationId) throw error;
    if (!presentationDemoRequest) throw error;
    const session = fallbackDesignSessions.get(sessionId);
    const strategy = session?.strategies?.find(item => item.id === strategyId);
    if (!session || !strategy) throw new Error("设计方案已失效，请重新生成");
    if (!strategy.feasibility.producible) {
      throw new Error("该方案尚未通过制造约束检查");
    }
    return {
      generationId: `demo-${Date.now()}`,
      imageUrl: referenceImage || session.input.sourceImageUrl,
      mode: "demo",
      status: "completed",
      sessionId,
      strategy,
      manufacturingValidation: strategy.feasibility,
    };
  }
}

export function getProductDesignSession(
  sessionId: string,
): Promise<DesignSessionDetail> {
  return apiRequest<DesignSessionDetail>(
    `/api/ai/design/sessions/${encodeURIComponent(sessionId)}`,
  );
}

export function getGenerationStatus(
  generationId: string,
): Promise<GenerationJobStatus> {
  return apiRequest<GenerationJobStatus>(
    `/api/ai/generations/${encodeURIComponent(generationId)}`,
  );
}

export function retryConstrainedProductDesign(
  sessionId: string,
  generationId: string,
  billingPriceVersion?: string,
): Promise<ConstrainedDesignResult> {
  return apiRequest<ConstrainedDesignResult>(
    `/api/ai/design/sessions/${encodeURIComponent(sessionId)}/retry`,
    {
      method: "POST",
      body: JSON.stringify({ generationId, billingPriceVersion }),
    },
  );
}

export function cancelConstrainedProductDesign(
  sessionId: string,
): Promise<{
  sessionId: string;
  finalDesign: DesignSessionDetail["finalDesign"];
  generationJob: GenerationJobStatus;
}> {
  return apiRequest(
    `/api/ai/design/sessions/${encodeURIComponent(sessionId)}/cancel`,
    {
      method: "POST",
      body: "{}",
    },
  );
}

export async function applyProductDesignCandidate(
  sessionId: string,
  generationId: string,
): Promise<AppliedDesignResult> {
  return apiRequest<AppliedDesignResult>(
    `/api/ai/design/sessions/${encodeURIComponent(sessionId)}/apply`,
    {
      method: "POST",
      body: JSON.stringify({ generationId }),
    },
  );
}

export async function resetProductDesignCandidate(
  sessionId: string,
): Promise<ResetAppliedDesignResult> {
  return apiRequest<ResetAppliedDesignResult>(
    `/api/ai/design/sessions/${encodeURIComponent(sessionId)}/reset`,
    {
      method: "POST",
      body: "{}",
    },
  );
}

export async function guideProductDesign(input: GuideProductInput): Promise<AiGuideResponse> {
  try {
    return await apiRequest<AiGuideResponse>("/api/ai/orchestrate", {
      method: "POST",
      body: JSON.stringify({ task: "guide", input }),
    });
  } catch (error) {
    if (!presentationDemoRequest) throw error;
    const combinedPrompt = [
      ...input.history.filter(item => item.role === "user").map(item => item.content),
      input.prompt,
    ].map(item => item.trim()).filter(Boolean).join(" ");
    const intent = analyzeIntentFallback(combinedPrompt);
    const template = fallbackTemplateFor(input);
    const profile = deriveManufacturingProfile(template);
    const templateMatch = matchIntentToTemplate(intent, template);
    const concepts = createFallbackDesignConcepts(intent, template, profile);
    return {
      mode: "demo",
      status: "ready_to_generate",
      reply: `已将“${intent.summary}”转换为模板边界内的三个可制造方向。`,
      nextQuestion: "",
      missingFields: [],
      brief: {
        theme: intent.summary,
        style: intent.style,
        colors: intent.colors,
        personalization: intent.requestedChanges,
        useCase: intent.usage,
        constraints: templateMatch.appliedConstraints,
        designElements: concepts[0]?.designMoves,
      },
      concepts,
      generationPrompt: concepts[0]?.generationPrompt ?? "",
    };
  }
}

export async function generateDisplayScene(input: GenerateSceneInput): Promise<GenerationJobStatus> {
  return apiRequest<GenerationJobStatus>("/api/ai/orchestrate", {
    method: "POST",
    body: JSON.stringify({ task: "display-generation", input }),
  });
}

export function createDisplayGenerationSession(input: {
  workKey: string;
  title: string;
  productType: string;
  subjectKind: DisplayGenerationSession["subjectKind"];
  scenePreset: string;
  generationInput: GenerateSceneInput;
}): Promise<DisplayGenerationSession> {
  return apiRequest<DisplayGenerationSession>("/api/ai/display/sessions", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function getDisplayGenerationSession(
  sessionId: string,
): Promise<DisplayGenerationSession> {
  return apiRequest<DisplayGenerationSession>(
    `/api/ai/display/sessions/${encodeURIComponent(sessionId)}`,
  );
}

export function getLatestDisplayGenerationSession(
  workKey: string,
): Promise<DisplayGenerationSession | null> {
  return apiRequest<DisplayGenerationSession | null>(
    `/api/ai/display/sessions/latest?workKey=${encodeURIComponent(workKey)}`,
  );
}

export function queueDisplayGenerationAngle(
  sessionId: string,
  angle: Exclude<keyof DisplayGenerationSession["angles"], "front">,
): Promise<DisplayGenerationSession> {
  return apiRequest<DisplayGenerationSession>(
    `/api/ai/display/sessions/${encodeURIComponent(sessionId)}/angles/${angle}`,
    {
      method: "POST",
      body: "{}",
    },
  );
}

export function cancelDisplayGenerationSession(
  sessionId: string,
): Promise<DisplayGenerationSession> {
  return apiRequest<DisplayGenerationSession>(
    `/api/ai/display/sessions/${encodeURIComponent(sessionId)}/cancel`,
    {
      method: "POST",
      body: "{}",
    },
  );
}

export function cancelGeneration(
  generationId: string,
): Promise<GenerationJobStatus> {
  return apiRequest<GenerationJobStatus>(
    `/api/ai/generations/${encodeURIComponent(generationId)}/cancel`,
    {
      method: "POST",
      body: "{}",
    },
  );
}
