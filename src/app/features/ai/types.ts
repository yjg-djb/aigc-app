export type AiMode = "live" | "demo";

export type GeneratedAsset = {
  generationId: string;
  imageUrl: string;
  mode: AiMode;
  status: "completed";
};

export type GenerationJobStatus = {
  generationId:string;
  status:"queued"|"processing"|"completed"|"failed"|"cancel_requested"|"cancelled";
  mode:AiMode;
  model:string;
  imageUrl?:string|null;
  errorMessage?:string|null;
  retryable:boolean;
  createdAt:string;
  updatedAt?:string;
  attemptCount?:number;
  billing?:{ estimatedCredits:number;priceVersion:string;failurePolicy:"provider_invoked" }|null;
};

export type AiGenerationBudget={
  availableCredits:number;reservedCredits:number;lifetimeChargedCredits:number;planKey:string;cycleEndsAt:string;dailyUsed:number;dailyLimit:number;
  activeCount:number;activeLimit:number;queueDepth:number;generationKind:"product"|"scene";estimatedCredits:number;priceVersion:string;
  failurePolicy:"provider_invoked";provider:string;model:string;canGenerate:boolean;blockedReason:"AI_CREDITS_INSUFFICIENT"|"AI_DAILY_QUOTA_EXCEEDED"|"AI_ACTIVE_LIMIT_EXCEEDED"|null;refreshedAt:string;
};

export type RecentCreativeTemplate={templateKey:string;templateTitle:string;productType:string;sourceType:string;previewUrl?:string|null;useCount:number;lastUsedAt:string};
export type DesignSessionDetail={sessionId:string;currentStage:string;status:"active"|"completed"|"failed"|"abandoned";template:Record<string,unknown>;manufacturingProfile:Record<string,unknown>;intent:Record<string,unknown>;strategies:AiDesignConcept[];finalDesign:Record<string,unknown>;version:number;generationJob?:GenerationJobStatus|null};
export type DisplayGenerationSession={sessionId:string;workKey:string;title:string;productType:string;subjectKind:"person"|"vehicle"|"device"|"sport"|"scene";scenePreset:string;status:"active"|"completed"|"partial"|"failed"|"cancelled";generationIds:Partial<Record<"front"|"side"|"back",string>>;angles:Partial<Record<"front"|"side"|"back",GenerationJobStatus|null>>;generationInput:GenerateSceneInput;version:number;createdAt:string;updatedAt:string;completedAt?:string|null;expiresAt:string};

export type AiGuideMessage = { role: "user" | "assistant"; content: string };

export type AiDesignBrief = {
  theme: string;
  style: string;
  colors: string[];
  personalization: string[];
  useCase: string;
  constraints: string[];
  designElements?: string[];
};

export type AiDesignConcept = {
  id: string;
  title: string;
  summary: string;
  keywords: string[];
  palette: string[];
  designMoves: string[];
  generationPrompt: string;
};

export type AiGuideResponse = {
  mode: AiMode;
  status: "needs_clarification" | "ready_to_generate";
  reply: string;
  nextQuestion: string;
  missingFields: string[];
  brief: AiDesignBrief;
  concepts: AiDesignConcept[];
  generationPrompt: string;
  responseId?: string;
};

export type GenerateProductInput = {
  templateId: string;
  title: string;
  productType: string;
  source: string;
  sourceImageUrl: string;
  referenceImage?: string;
  prompt: string;
  attributes: Record<string, string | undefined>;
  billingPriceVersion?: string;
};

export type GuideProductInput = GenerateProductInput & { history: AiGuideMessage[] };

export type GenerateSceneInput = {
  title: string;
  productType: string;
  sourceImageUrl: string;
  productImageUrls?: string[];
  referenceImage?: string;
  prompt?: string;
};
