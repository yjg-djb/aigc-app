import type { Tables } from "../../types/database";
import type {
  AiDesignBrief,
  AiDesignConcept,
  DesignIntent,
  ManufacturingProfile,
  ManufacturingValidation,
  ProductTemplateIntelligence,
  TemplateMatchResult,
} from "../../domain/productDesign";

export type {
  AiDesignBrief,
  AiDesignConcept,
  AiGuideMessage,
  DesignIntent,
  ManufacturingProfile,
  ManufacturingValidation,
  ProductTemplateIntelligence,
  TemplateMatchResult,
} from "../../domain/productDesign";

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
