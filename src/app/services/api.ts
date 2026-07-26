import type { Tables } from "../types/database";
import {
  analyzeIntentFallback,
  createFallbackDesignConcepts,
  deriveManufacturingProfile,
  deriveTemplateIntelligence,
  matchIntentToTemplate,
} from "../domain/productDesign";
import type {
  AiDesignBrief,
  AiDesignConcept,
  AiGuideMessage,
  DesignIntent,
  ManufacturingProfile,
  ManufacturingValidation,
  ProductTemplateIntelligence,
  TemplateMatchResult,
} from "../domain/productDesign";
import { isPresentationDemoMode } from "../utils/runtimeMode";

export type {
  AiDesignBrief,
  AiDesignConcept,
  AiGuideMessage,
  DesignIntent,
  ManufacturingProfile,
  ManufacturingValidation,
  ProductTemplateIntelligence,
  TemplateMatchResult,
} from "../domain/productDesign";

export type AiMode = "live" | "demo";

export type GeneratedAsset = {
  generationId: string;
  imageUrl: string;
  imageExpiresAt?: string | null;
  storedImageUrl?: string;
  storageBucket?: string | null;
  storagePath?: string | null;
  mode: AiMode;
  status: "completed";
};

export type GenerationJobStatus = {
  generationId: string;
  status: "queued" | "processing" | "completed" | "failed" | "cancel_requested" | "cancelled";
  mode: AiMode;
  model: string;
  imageUrl?: string | null;
  imageExpiresAt?: string | null;
  errorMessage?: string | null;
  retryable: boolean;
  createdAt: string;
  updatedAt?: string;
  startedAt?: string | null;
  cancelRequestedAt?: string | null;
  attemptCount?: number;
  completedAt?: string | null;
};

export type DisplayGenerationSession = {
  sessionId: string;
  workKey: string;
  title: string;
  productType: string;
  subjectKind: "person" | "vehicle" | "device" | "sport" | "scene";
  scenePreset: string;
  status: "active" | "completed" | "partial" | "failed" | "cancelled";
  generationIds: Partial<Record<"front" | "side" | "back", string>>;
  angles: Partial<Record<"front" | "side" | "back", GenerationJobStatus | null>>;
  createdAt: string;
  updatedAt: string;
  completedAt?: string | null;
  expiresAt: string;
};

export type ProductStatus = "draft" | "pending_review" | "active" | "rejected" | "archived";
export type ProductReviewStatus = Extract<ProductStatus, "pending_review" | "active" | "rejected">;

export type MarketApiProduct = {
  id: string;
  store_id?: string | null;
  sku?: string | null;
  name: string;
  category: string;
  resource_type: "product" | "template" | "element";
  description?: string | null;
  cover_url?: string | null;
  gallery?: string[];
  base_price: number;
  currency?: string;
  customizable?: boolean;
  customization_schema?: Record<string, unknown>;
  status?: ProductStatus;
  metadata?: {
    material?: string;
    size?: string;
    source?: string;
    source_type?: "brand" | "creator" | "merchant";
    label?: string;
    custom_count?: number;
    rating?: number;
    reviews?: number;
    custom_score?: number;
    [key: string]: unknown;
  };
  created_at?: string;
  updated_at?: string;
  submitted_at?: string | null;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
  review_reason?: string | null;
  product_variants?: ProductVariant[];
  stores?: {
    id?: string;
    name?: string;
    store_type?: "brand" | "creator" | "merchant";
    status?: string;
    owner_id?: string | null;
  } | null;
};

export type ProductVariant = {
  id: string;
  product_id: string;
  name: string;
  sku?: string | null;
  attributes: Record<string, string>;
  price: number;
  stock: number;
  created_at?: string;
};

export type ProductVariantInput = Omit<ProductVariant, "id" | "product_id" | "created_at">;

export type MerchantStore = {
  id: string;
  name: string;
  slug: string;
  store_type: "brand" | "creator" | "merchant";
  logo_url?: string | null;
  description?: string | null;
  status: "active";
};

export type MerchantManufacturingProfile = {
  id: string;
  shop_id: string;
  equipment: string[];
  materials: string[];
  process: string[];
  limitations: string[];
  status: "draft" | "active" | "disabled";
  created_at?: string;
  updated_at?: string;
};

export type MerchantManufacturingProfileInput = Pick<
  MerchantManufacturingProfile,
  "equipment" | "materials" | "process" | "limitations"
> & {
  status: "draft" | "active";
};

export type MerchantTemplateAttribute = {
  key: string;
  label: string;
  value?: string;
  options?: string[];
};

export type MerchantProductTemplate = {
  id: string;
  store_id: string;
  product_id: string;
  template_key: string;
  title: string;
  category: string;
  base_model: string;
  fixed_attributes: MerchantTemplateAttribute[];
  editable_attributes: MerchantTemplateAttribute[];
  manufacturing_rules: {
    allowed_processes: string[];
    required_materials: string[];
    forbidden_changes: string[];
    quality_checks: string[];
  };
  version: number;
  status: "draft" | "active" | "archived";
  created_at?: string;
  updated_at?: string;
};

export type MerchantProductTemplateInput = Pick<
  MerchantProductTemplate,
  | "title"
  | "base_model"
  | "fixed_attributes"
  | "editable_attributes"
  | "manufacturing_rules"
> & {
  status: "draft" | "active";
};

export type MerchantProductTemplateContext = {
  product: MarketApiProduct;
  template: MerchantProductTemplate | null;
  manufacturingProfile: MerchantManufacturingProfile | null;
};

export type StoreApplicationStatus = "draft" | "pending" | "active" | "rejected" | "disabled";
export type StoreApplication = Omit<MerchantStore, "status"> & {
  owner_id?: string | null;
  status: StoreApplicationStatus;
  application?: {
    entity_type?: "individual" | "company";
    entity_name?: string;
    contact_name?: string;
    contact_phone?: string;
    product_categories?: string[];
    agreement_version?: string;
  };
  rejection_reason?: string | null;
  submitted_at?: string | null;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
  created_at?: string;
  updated_at?: string;
};

export type StoreApplicationInput = {
  name: string;
  store_type: "brand" | "creator" | "merchant";
  logo_url?: string;
  description: string;
  entity_type: "individual" | "company";
  entity_name: string;
  contact_name: string;
  contact_phone: string;
  product_categories: string[];
  accept_agreement: boolean;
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
  productId?: string;
  storeId?: string;
};

type GuideProductInput = GenerateProductInput & { history: AiGuideMessage[] };

export type DesignSessionContext = {
  sessionId: string;
  currentStage: string;
  status: "active" | "completed" | "failed" | "abandoned";
  template: ProductTemplateIntelligence;
  manufacturingProfile: ManufacturingProfile;
  persistence?: "database" | "fallback";
};

export type DesignContextPreview = Pick<
  DesignSessionContext,
  "template" | "manufacturingProfile" | "persistence"
>;

export type DesignIntentResponse = DesignSessionContext & {
  mode: AiMode;
  intent: DesignIntent;
  needsClarification: boolean;
  nextQuestion: string;
};

export type DesignStrategyResponse = DesignSessionContext & {
  mode: AiMode;
  templateMatch: TemplateMatchResult;
  strategies: AiDesignConcept[];
};

export type CompletedConstrainedDesignResult = GeneratedAsset & {
  sessionId: string;
  strategy: AiDesignConcept;
  manufacturingValidation: ManufacturingValidation;
  designVersion?: {
    generationId: string;
    imageUrl: string;
    strategyId: string;
    strategyTitle: string;
    manufacturingValidation: ManufacturingValidation;
    applicationStatus: "candidate" | "applied" | "superseded";
    createdAt: string;
  };
};

export type QueuedDesignResult = Pick<
  GenerationJobStatus,
  "generationId" | "status" | "mode" | "model" | "createdAt" | "retryable"
> & {
  status: "queued";
  sessionId: string;
  strategy: AiDesignConcept;
};

export type ConstrainedDesignResult =
  | CompletedConstrainedDesignResult
  | QueuedDesignResult;

export type AppliedDesignResult = DesignSessionContext & {
  finalDesign: GeneratedAsset & {
    strategyId: string;
    strategyTitle: string;
    appliedGenerationId: string;
    appliedAt: string;
  };
  manufacturingValidation: ManufacturingValidation;
};

export type ResetAppliedDesignResult = DesignSessionContext & {
  finalDesign: DesignSessionDetail["finalDesign"];
  manufacturingValidation: null;
};

export type DesignSessionDetail = DesignSessionContext & {
  intent: DesignIntent;
  templateMatch: TemplateMatchResult;
  strategies: AiDesignConcept[];
  finalDesign: Omit<Partial<GeneratedAsset>, "status"> & {
    status?: "generating" | "cancelling" | "cancelled" | "completed" | "failed";
    activeGenerationId?: string | null;
    failedGenerationId?: string | null;
    strategyId?: string;
    strategyTitle?: string;
    pendingStrategyId?: string;
    pendingStrategyTitle?: string;
    appliedGenerationId?: string | null;
    retryable?: boolean;
    versions?: Array<GeneratedAsset & {
      strategyId: string;
      strategyTitle: string;
      manufacturingValidation: ManufacturingValidation;
      applicationStatus: "candidate" | "applied" | "superseded";
      createdAt: string;
    }>;
  };
  generationJob?: GenerationJobStatus | null;
  manufacturingValidation: ManufacturingValidation;
};

type GenerateSceneInput = {
  title: string;
  productType: string;
  sourceImageUrl: string;
  productImageUrls?: string[];
  referenceImage?: string;
  prompt?: string;
};

export type ApiFavorite = { product_id: string; created_at?: string };
export type ApiCartItem = {
  id: string;
  product_id: string;
  variant_id?: string | null;
  quantity: number;
  customization?: Record<string, unknown>;
  products?: MarketApiProduct;
  created_at?: string;
  updated_at?: string;
};
export type ApiAddress = {
  id: string;
  recipient: string;
  phone: string;
  province?: string;
  city?: string;
  district?: string;
  detail: string;
  is_default?: boolean;
};
export type ApiOrderItem = {
  id: string;
  product_id?: string | null;
  variant_id?: string | null;
  store_id?: string | null;
  fulfillment_id?: string | null;
  product_name: string;
  product_image?: string | null;
  sku?: string | null;
  unit_price: number;
  quantity: number;
  customization?: Record<string, unknown>;
  line_total: number;
  inventory_restored_at?: string | null;
};
export type OrderFulfillmentStatus = "pending_payment" | "paid" | "processing" | "shipped" | "completed" | "cancelled" | "refunded";
type ApiOrderFulfillmentRow = Omit<Tables<"order_fulfillments">, "status"> & {
  status: OrderFulfillmentStatus;
};
export type ApiOrderFulfillment = ApiOrderFulfillmentRow & {
  order_items?: ApiOrderItem[];
  orders?: {
    id: string;
    order_no: string;
    user_id: string;
    note?: string;
    currency?: string;
    payment_status: "unpaid" | "paid" | "refunding" | "refunded" | "failed";
    created_at: string;
    addresses?: {
      recipient: string;
      phone: string;
      province?: string;
      city?: string;
      district?: string;
      detail: string;
    } | null;
  } | null;
};
export type ApiOrder = {
  id: string;
  order_no: string;
  user_id?: string;
  address_id?: string | null;
  status: "pending_payment" | "paid" | "processing" | "shipped" | "completed" | "cancelled" | "refunded";
  payment_status: "unpaid" | "paid" | "refunding" | "refunded" | "failed";
  subtotal: number;
  shipping_fee: number;
  discount: number;
  total: number;
  currency: string;
  note?: string;
  metadata?: Record<string, unknown>;
  created_at: string;
  updated_at?: string;
  paid_at?: string | null;
  processing_at?: string | null;
  shipped_at?: string | null;
  completed_at?: string | null;
  cancelled_at?: string | null;
  refunded_at?: string | null;
  tracking_carrier?: string | null;
  tracking_no?: string | null;
  admin_note?: string | null;
  status_updated_by?: string | null;
  addresses?: {
    recipient: string;
    phone: string;
    province?: string;
    city?: string;
    district?: string;
    detail: string;
  } | null;
  order_items: ApiOrderItem[];
  order_fulfillments?: ApiOrderFulfillment[];
};
export type AdminOrderStatus = ApiOrder["status"] | "all";
export type AdminOrderAction = "confirm_payment" | "start_processing" | "ship" | "complete" | "cancel" | "refund";
export type MerchantOrderStatus = Exclude<OrderFulfillmentStatus, "pending_payment"> | "all";
export type MerchantOrderAction = "start_processing" | "ship" | "complete";
export type ApiNotification = {
  id: string;
  type: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  is_read: boolean;
  created_at: string;
};

type ApiAccessTokenProvider = () => string | null | Promise<string | null>;
type ApiAuthRequiredListener = (error: ApiRequestError) => void;

let accessTokenProvider: ApiAccessTokenProvider | null = null;
let sessionRecoveryProvider: ApiAccessTokenProvider | null = null;
let sessionRecoveryPromise: Promise<string | null> | null = null;
let lastRejectedAccessToken: string | null | undefined;
const authRequiredListeners = new Set<ApiAuthRequiredListener>();

const configuredApiBaseUrl = String(import.meta.env.VITE_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
const presentationDemoRequest = isPresentationDemoMode();
const localStaticPreviewApiBaseUrl = typeof window !== "undefined"
  && ["localhost", "127.0.0.1"].includes(window.location.hostname)
  && window.location.port === "5173"
  ? "http://127.0.0.1:8787"
  : "";
const apiBaseUrl = configuredApiBaseUrl || localStaticPreviewApiBaseUrl;

export function setApiAccessTokenProvider(provider: ApiAccessTokenProvider | null) {
  accessTokenProvider = provider;
}

export function setApiSessionRecoveryProvider(provider: ApiAccessTokenProvider | null) {
  sessionRecoveryProvider = provider;
  sessionRecoveryPromise = null;
  lastRejectedAccessToken = undefined;
}

export function onApiAuthRequired(listener: ApiAuthRequiredListener) {
  authRequiredListeners.add(listener);
  return () => {
    authRequiredListeners.delete(listener);
  };
}

export class ApiRequestError extends Error {
  statusCode: number;
  generationId?: string;
  retryable: boolean;
  code?: string;
  retryAfterSeconds?: number;
  requestId?: string;

  constructor(
    message: string,
    statusCode: number,
    options?: {
      generationId?: string;
      retryable?: boolean;
      code?: string;
      retryAfterSeconds?: number;
      requestId?: string;
    },
  ) {
    super(message);
    this.name = "ApiRequestError";
    this.statusCode = statusCode;
    this.generationId = options?.generationId;
    this.retryable = Boolean(options?.retryable);
    this.code = options?.code;
    this.retryAfterSeconds = options?.retryAfterSeconds;
    this.requestId = options?.requestId;
  }
}

async function recoverApiAccessToken() {
  if (!sessionRecoveryProvider) return null;
  if (!sessionRecoveryPromise) {
    sessionRecoveryPromise = Promise.resolve()
      .then(() => sessionRecoveryProvider?.() ?? null)
      .finally(() => {
        sessionRecoveryPromise = null;
      });
  }
  return sessionRecoveryPromise;
}

async function fetchApiResponse(path: string, init: RequestInit | undefined, accessToken: string | null) {
  try {
    return await fetch(`${apiBaseUrl}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...(presentationDemoRequest ? { "X-Zdy-Presentation-Demo": "1" } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new ApiRequestError(
      "服务暂时无法连接，请检查网络后重试",
      0,
      { retryable: true, code: "NETWORK_ERROR" },
    );
  }
}

function notifyApiAuthRequired(error: ApiRequestError, rejectedAccessToken: string | null) {
  if (lastRejectedAccessToken === rejectedAccessToken) return;
  lastRejectedAccessToken = rejectedAccessToken;
  authRequiredListeners.forEach(listener => listener(error));
}

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  let accessToken = await accessTokenProvider?.() ?? null;
  let response = await fetchApiResponse(path, init, accessToken);

  if (response.status === 401 && !presentationDemoRequest && sessionRecoveryProvider) {
    try {
      const recoveredAccessToken = await recoverApiAccessToken();
      if (recoveredAccessToken) {
        accessToken = recoveredAccessToken;
        response = await fetchApiResponse(path, init, accessToken);
      }
    } catch {
      throw new ApiRequestError(
        "登录状态暂时无法校验，请检查网络后重试",
        0,
        {
          retryable: true,
          code: "SESSION_REFRESH_FAILED",
          requestId: response.headers.get("x-request-id") || undefined,
        },
      );
    }
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new ApiRequestError(
      payload?.message || "服务暂时不可用，请稍后重试",
      response.status,
      {
        generationId: payload?.generationId,
        retryable: payload?.retryable,
        code: payload?.code,
        retryAfterSeconds: payload?.retryAfterSeconds,
        requestId: payload?.requestId || response.headers.get("x-request-id") || undefined,
      },
    );
    if (response.status === 401 && !presentationDemoRequest && sessionRecoveryProvider) {
      notifyApiAuthRequired(error, accessToken);
    }
    throw error;
  }
  lastRejectedAccessToken = undefined;
  return payload as T;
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
): Promise<ConstrainedDesignResult> {
  try {
    return await apiRequest<ConstrainedDesignResult>(
      `/api/ai/design/sessions/${encodeURIComponent(sessionId)}/generate`,
      {
        method: "POST",
        body: JSON.stringify({ strategyId, referenceImage }),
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
): Promise<ConstrainedDesignResult> {
  return apiRequest<ConstrainedDesignResult>(
    `/api/ai/design/sessions/${encodeURIComponent(sessionId)}/retry`,
    {
      method: "POST",
      body: JSON.stringify({ generationId }),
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

export async function saveCreation<T>(payload: T): Promise<T> {
  const saved = await apiRequest<{ payload?: T }>("/api/creations", {
    method: "POST",
    body: JSON.stringify({ payload }),
  });
  if (saved.payload === undefined) {
    throw new Error("服务器未返回已保存的作品数据，请重试");
  }
  return saved.payload;
}

export async function listCreations<T>(): Promise<T[]> {
  const response = await apiRequest<{ items: Array<{ payload: T }> }>("/api/creations");
  return response.items.map(item => item.payload).filter(Boolean);
}

export async function listProducts(): Promise<MarketApiProduct[]> {
  const response = await apiRequest<{ items: MarketApiProduct[] }>("/api/products");
  return response.items;
}

export async function getMerchantStore(): Promise<MerchantStore> {
  return (await apiRequest<{ store: MerchantStore }>("/api/merchant/store")).store;
}

export async function getMerchantManufacturingProfile(): Promise<MerchantManufacturingProfile | null> {
  return (
    await apiRequest<{ profile: MerchantManufacturingProfile | null }>(
      "/api/merchant/manufacturing-profile",
    )
  ).profile;
}

export async function saveMerchantManufacturingProfile(
  input: MerchantManufacturingProfileInput,
): Promise<{
  profile: MerchantManufacturingProfile;
  templatesDeactivated: number;
}> {
  const response = await apiRequest<{
    profile: MerchantManufacturingProfile;
    templatesDeactivated?: number;
  }>(
    "/api/merchant/manufacturing-profile",
    { method: "PUT", body: JSON.stringify(input) },
  );
  return {
    profile: response.profile,
    templatesDeactivated: Number(response.templatesDeactivated || 0),
  };
}

export async function getMerchantProductTemplate(
  productId: string,
): Promise<MerchantProductTemplateContext> {
  return apiRequest<MerchantProductTemplateContext>(
    `/api/merchant/products/${encodeURIComponent(productId)}/template`,
  );
}

export async function saveMerchantProductTemplate(
  productId: string,
  input: MerchantProductTemplateInput,
): Promise<{
  product: MarketApiProduct;
  template: MerchantProductTemplate;
}> {
  return apiRequest(
    `/api/merchant/products/${encodeURIComponent(productId)}/template`,
    { method: "PUT", body: JSON.stringify(input) },
  );
}

export async function getStoreApplication(): Promise<StoreApplication | null> {
  return (await apiRequest<{ store: StoreApplication | null }>("/api/store-application")).store;
}

export async function submitStoreApplication(input: StoreApplicationInput): Promise<StoreApplication> {
  return apiRequest<StoreApplication>("/api/store-application", { method: "POST", body: JSON.stringify(input) });
}

export async function listStoreApplications(status?: StoreApplicationStatus): Promise<StoreApplication[]> {
  const query = status ? `?status=${encodeURIComponent(status)}` : "";
  return (await apiRequest<{ items: StoreApplication[] }>(`/api/admin/store-applications${query}`)).items;
}

export async function reviewStoreApplication(storeId: string, decision: "approve" | "reject", reason?: string): Promise<StoreApplication> {
  return apiRequest<StoreApplication>(`/api/admin/store-applications/${encodeURIComponent(storeId)}`, {
    method: "PATCH",
    body: JSON.stringify({ decision, reason }),
  });
}

export async function listProductReviews(status: ProductReviewStatus = "pending_review"): Promise<MarketApiProduct[]> {
  return (await apiRequest<{ items: MarketApiProduct[] }>(`/api/admin/product-reviews?status=${encodeURIComponent(status)}`)).items;
}

export async function reviewProduct(productId: string, decision: "approve" | "reject", reason?: string): Promise<MarketApiProduct> {
  return apiRequest<MarketApiProduct>(`/api/admin/product-reviews/${encodeURIComponent(productId)}`, {
    method: "PATCH",
    body: JSON.stringify({ decision, reason }),
  });
}

export async function listMerchantProducts(): Promise<MarketApiProduct[]> {
  return (await apiRequest<{ items: MarketApiProduct[] }>("/api/merchant/products")).items;
}

export async function listMerchantOrders(status: MerchantOrderStatus = "all"): Promise<ApiOrderFulfillment[]> {
  return (await apiRequest<{ items: ApiOrderFulfillment[] }>(`/api/merchant/orders?status=${encodeURIComponent(status)}`)).items;
}

export async function updateMerchantOrder(fulfillmentId: string, input: {
  action: MerchantOrderAction;
  note?: string;
  tracking_carrier?: string;
  tracking_no?: string;
}): Promise<ApiOrderFulfillment> {
  return apiRequest<ApiOrderFulfillment>(`/api/merchant/orders/${encodeURIComponent(fulfillmentId)}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export async function updateMerchantProduct(productId: string, patch: Partial<Omit<MarketApiProduct, "id" | "store_id" | "created_at" | "updated_at">>): Promise<MarketApiProduct> {
  return apiRequest<MarketApiProduct>(`/api/merchant/products/${encodeURIComponent(productId)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export async function listMerchantProductVariants(productId: string): Promise<ProductVariant[]> {
  return (await apiRequest<{ items: ProductVariant[] }>(`/api/merchant/products/${encodeURIComponent(productId)}/variants`)).items;
}

export async function createMerchantProductVariant(productId: string, input: ProductVariantInput): Promise<ProductVariant> {
  return apiRequest<ProductVariant>(`/api/merchant/products/${encodeURIComponent(productId)}/variants`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function updateMerchantProductVariant(productId: string, variantId: string, input: ProductVariantInput): Promise<ProductVariant> {
  return apiRequest<ProductVariant>(`/api/merchant/products/${encodeURIComponent(productId)}/variants/${encodeURIComponent(variantId)}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export async function deleteMerchantProductVariant(productId: string, variantId: string): Promise<void> {
  await apiRequest(`/api/merchant/products/${encodeURIComponent(productId)}/variants/${encodeURIComponent(variantId)}`, { method: "DELETE" });
}

export async function createProduct(product: Omit<MarketApiProduct, "id" | "created_at">): Promise<MarketApiProduct> {
  return apiRequest<MarketApiProduct>("/api/products", {
    method: "POST",
    body: JSON.stringify(product),
  });
}

export async function importProducts(products: Array<Omit<MarketApiProduct, "id" | "created_at">>): Promise<MarketApiProduct[]> {
  const response = await apiRequest<{ items: MarketApiProduct[]; count: number }>("/api/products/import", {
    method: "POST",
    body: JSON.stringify({ items: products }),
  });
  return response.items;
}

export async function uploadProductImage(file: File): Promise<{ path: string; url: string }> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw new Error("仅支持 JPG、PNG 或 WebP 图片");
  }
  if (!file.size || file.size > 6 * 1024 * 1024) {
    throw new Error("商品图片不能超过 6 MB");
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("无法读取图片文件"));
    reader.readAsDataURL(file);
  });
  const dataBase64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  return apiRequest<{ path: string; url: string }>("/api/products/assets", {
    method: "POST",
    body: JSON.stringify({ fileName:file.name, contentType:file.type, dataBase64 }),
  });
}

export async function listFavorites(): Promise<ApiFavorite[]> {
  return (await apiRequest<{ items: ApiFavorite[] }>("/api/favorites")).items;
}

export async function addFavorite(productId: string): Promise<ApiFavorite> {
  return apiRequest<ApiFavorite>("/api/favorites", { method: "POST", body: JSON.stringify({ productId }) });
}

export async function removeFavorite(productId: string): Promise<void> {
  await apiRequest(`/api/favorites/${encodeURIComponent(productId)}`, { method: "DELETE" });
}

export async function listCart(): Promise<ApiCartItem[]> {
  return (await apiRequest<{ items: ApiCartItem[] }>("/api/cart")).items;
}

export async function addCartItem(input: { productId: string; variantId?: string; quantity?: number; customization?: Record<string, unknown> }): Promise<ApiCartItem> {
  return apiRequest<ApiCartItem>("/api/cart", { method: "POST", body: JSON.stringify(input) });
}

export async function updateCartItem(itemId: string, input: { quantity: number; customization?: Record<string, unknown> }): Promise<ApiCartItem> {
  return apiRequest<ApiCartItem>(`/api/cart/${encodeURIComponent(itemId)}`, { method: "PATCH", body: JSON.stringify(input) });
}

export async function removeCartItem(itemId: string): Promise<void> {
  await apiRequest(`/api/cart/${encodeURIComponent(itemId)}`, { method: "DELETE" });
}

export async function removeCartProduct(productId: string): Promise<void> {
  await apiRequest(`/api/cart/product/${encodeURIComponent(productId)}`, { method: "DELETE" });
}

export async function listAddresses(): Promise<ApiAddress[]> {
  return (await apiRequest<{ items: ApiAddress[] }>("/api/addresses")).items;
}

export async function createAddress(input: Omit<ApiAddress, "id">): Promise<ApiAddress> {
  return apiRequest<ApiAddress>("/api/addresses", { method: "POST", body: JSON.stringify({ ...input, isDefault: input.is_default }) });
}

export async function listOrders(): Promise<ApiOrder[]> {
  return (await apiRequest<{ items: ApiOrder[] }>("/api/orders")).items;
}

export async function createOrder(input: { items: Array<{ product_id: string; variant_id?: string; quantity: number; customization?: Record<string, unknown> }>; addressId?: string; note?: string }): Promise<ApiOrder> {
  return apiRequest<ApiOrder>("/api/orders", { method: "POST", body: JSON.stringify(input) });
}

export async function listAdminOrders(status: AdminOrderStatus = "all"): Promise<ApiOrder[]> {
  return (await apiRequest<{ items: ApiOrder[] }>(`/api/admin/orders?status=${encodeURIComponent(status)}`)).items;
}

export async function updateAdminOrder(orderId: string, input: {
  action: AdminOrderAction;
  note?: string;
  tracking_carrier?: string;
  tracking_no?: string;
}): Promise<ApiOrder> {
  return apiRequest<ApiOrder>(`/api/admin/orders/${encodeURIComponent(orderId)}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export async function listNotifications(): Promise<ApiNotification[]> {
  return (await apiRequest<{ items: ApiNotification[] }>("/api/notifications")).items;
}

export async function markNotificationsRead(ids?: string[]): Promise<void> {
  await apiRequest("/api/notifications/read", { method: "PATCH", body: JSON.stringify({ ids }) });
}
