export type AiGenerationKind = "product" | "scene";
export type AiGenerationStatus = "queued" | "running" | "succeeded" | "failed" | "cancelling" | "cancelled";
export type AiGenerationMode = "live" | "demo";
export type AiDisplayAngle = "front" | "side" | "back";

export type AiGenerationJob = {
  readonly id: string;
  readonly status: AiGenerationStatus;
  readonly mode: AiGenerationMode;
  readonly model: string;
  readonly imageUrl: string | null;
  readonly errorMessage: string | null;
  readonly retryable: boolean;
  readonly attemptCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly startedAt: string | null;
  readonly cancelRequestedAt: string | null;
  readonly completedAt: string | null;
  readonly billing: {
    readonly estimatedCredits: number;
    readonly priceVersion: string;
    readonly failurePolicy: "provider_invoked" | "delivered";
  };
};

export type AiGenerationBudget = {
  readonly experience?: import("../../../../../shared/ai-experience-policy.ts").ExperienceAvailability;
  readonly availableCredits: number;
  readonly reservedCredits: number;
  readonly lifetimeChargedCredits: number;
  readonly planKey: string;
  readonly cycleEndsAt: string;
  readonly dailyUsed: number;
  readonly dailyLimit: number;
  readonly activeCount: number;
  readonly activeLimit: number;
  readonly queueDepth: number;
  readonly generationKind: AiGenerationKind;
  readonly estimatedCredits: number;
  readonly priceVersion: string;
  readonly failurePolicy: "provider_invoked" | "delivered";
  readonly provider: string;
  readonly model: string;
  readonly canGenerate: boolean;
  readonly blockedReason:
    | "AI_CREDITS_INSUFFICIENT"
    | "AI_DAILY_QUOTA_EXCEEDED"
    | "AI_ACTIVE_LIMIT_EXCEEDED"
    | "AI_EXPERIENCE_LIMIT"
    | "AI_EXPERIENCE_RATE_LIMIT"
    | "AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED"
    | "AI_DAILY_IDENTITY_QUOTA_EXCEEDED"
    | "AI_REAL_NAME_REQUIRED_FOR_QUOTA"
    | null;
  readonly refreshedAt: string;
};

export type AiGenerationInput = {
  readonly title: string;
  readonly productType: string;
  readonly prompt: string;
  readonly billingPriceVersion: string;
  readonly templateId?: string;
  readonly sourceImageUrl?: string;
  readonly referenceImageUrl?: string;
  readonly attributes?: Readonly<Record<string, string>>;
  readonly extra?: Readonly<Record<string, unknown>>;
};

export type AiDesignSession = {
  readonly id: string;
  readonly stage: string;
  readonly status: "active" | "completed" | "failed" | "abandoned";
  readonly template: Readonly<Record<string, unknown>>;
  readonly manufacturingProfile: Readonly<Record<string, unknown>>;
  readonly intent: Readonly<Record<string, unknown>>;
  readonly strategies: readonly Readonly<Record<string, unknown>>[];
  readonly finalDesign: Readonly<Record<string, unknown>>;
  readonly version: number;
  readonly generationJob: AiGenerationJob | null;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type AiDesignSessionInput = {
  readonly template: Readonly<Record<string, unknown>>;
  readonly manufacturingProfile?: Readonly<Record<string, unknown>>;
};
export type AiDesignSessionSummary = {
  readonly id: string; readonly title: string; readonly productType: string;
  readonly status: "active" | "completed" | "failed" | "abandoned";
  readonly version: number; readonly createdAt: string; readonly updatedAt: string;
};
export type AiDesignSessionPage = { readonly items: readonly AiDesignSessionSummary[]; readonly nextCursor: string | null };

export type AiDesignGenerationInput = {
  readonly strategyId: string;
  readonly expectedVersion: number;
  readonly extra?: Readonly<Record<string, unknown>>;
};

export type AiDesignIntentInput = {
  readonly prompt: string;
  readonly history?: readonly unknown[];
  readonly expectedVersion: number;
};

export type AiDesignStrategiesInput = {
  readonly expectedVersion: number;
};

export type AiDesignRetryInput = {
  readonly generationId: string;
  readonly expectedVersion: number;
  readonly billingPriceVersion: string;
};

export type AiDesignApplyInput = {
  readonly generationId: string;
  readonly expectedVersion: number;
};

export type AiDesignCancelInput = {
  readonly generationId: string;
  readonly expectedVersion: number;
};

export type AiDesignResetInput = {
  readonly generationId: string | null;
  readonly expectedVersion: number;
};

export type AiDisplaySession = {
  readonly id: string;
  readonly workKey: string;
  readonly title: string;
  readonly productType: string;
  readonly subjectKind: "person" | "vehicle" | "device" | "sport" | "scene";
  readonly scenePreset: string;
  readonly status: "active" | "completed" | "partial" | "failed" | "cancelled";
  readonly generationIds: Partial<Readonly<Record<AiDisplayAngle, string>>>;
  readonly angles: Partial<Readonly<Record<AiDisplayAngle, AiGenerationJob | null>>>;
  readonly generationInput: Readonly<Record<string, unknown>>;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly completedAt: string | null;
  readonly expiresAt: string;
};

export type AiDisplaySessionInput = {
  readonly workKey: string;
  readonly title: string;
  readonly productType: string;
  readonly subjectKind: AiDisplaySession["subjectKind"];
  readonly scenePreset: string;
  readonly generationInput: AiGenerationInput;
};
