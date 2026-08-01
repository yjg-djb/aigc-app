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
  billing?: {
    estimatedCredits: number;
    priceVersion: string;
    failurePolicy: "never" | "provider_invoked";
  } | null;
};

export type AiGenerationBudget = {
  availableCredits: number;
  reservedCredits: number;
  lifetimeChargedCredits: number;
  planKey: string;
  cycleEndsAt: string;
  dailyUsed: number;
  dailyLimit: number;
  activeCount: number;
  activeLimit: number;
  queueDepth: number;
  generationKind: "product" | "scene";
  estimatedCredits: number;
  priceVersion: string;
  failurePolicy: "never" | "provider_invoked";
  provider: string;
  model: string;
  canGenerate: boolean;
  blockedReason:
    | "AI_CREDITS_INSUFFICIENT"
    | "AI_DAILY_QUOTA_EXCEEDED"
    | "AI_ACTIVE_LIMIT_EXCEEDED"
    | null;
  refreshedAt: string;
};

export type RecentCreativeTemplate = {
  templateKey: string;
  templateTitle: string;
  productType: string;
  sourceType: string;
  previewUrl?: string | null;
  useCount: number;
  lastUsedAt: string;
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

export type ProductStatus = "draft" | "pending_review" | "active" | "rejected" | "archived" | "suspended";
export type ProductReviewStatus = Extract<ProductStatus, "pending_review" | "active" | "rejected" | "suspended">;
export type PlatformQueuePage<T> = {
  items: T[];
  has_more: boolean;
  next_cursor: string | null;
};

export type ProductGovernanceAppeal = {
  id: string;
  product_id: string;
  store_id: string;
  submitted_by?: string | null;
  reason: string;
  status: "pending" | "approved" | "rejected" | "withdrawn";
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  resolution_note?: string | null;
  created_at: string;
  updated_at: string;
};

export type ProductReviewVersionStatus = "pending" | "approved" | "rejected" | "withdrawn";

export type ProductReviewSnapshot = {
  product: Record<string, unknown>;
  variants: Array<Record<string, unknown> & { id: string; name: string }>;
  template: Record<string, unknown> | null;
};

export type ProductReviewChange = {
  path: string;
  label: string;
  kind: "added" | "modified" | "removed";
  before: unknown;
  after: unknown;
};

export type ProductReviewVersion = {
  id: string;
  product_id: string;
  store_id: string;
  version: number;
  base_version_id?: string | null;
  status: ProductReviewVersionStatus;
  snapshot: ProductReviewSnapshot;
  submitted_by?: string | null;
  submitted_at: string;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  review_reason?: string | null;
  base_version?: { id: string; version: number; status: ProductReviewVersionStatus } | null;
  changes: ProductReviewChange[];
};

export type ProductAttributeLayer = "sales" | "display" | "manufacturing" | "ai_editable";
export type ProductAttributeValueType = "text" | "select" | "number" | "boolean";

export type ProductCategoryAttribute = {
  id: string;
  category_id: string;
  key: string;
  label: string;
  layer: ProductAttributeLayer;
  value_type: ProductAttributeValueType;
  required: boolean;
  unit?: string | null;
  options: string[];
  applies_to_descendants: boolean;
  status: "active" | "disabled";
  sort_order: number;
};

export type ManufacturingRequirements = {
  allowed_materials: string[];
  allowed_processes: string[];
  required_limitations: string[];
  required_quality_checks: string[];
};

export type ProductCategorySchema = {
  id: string;
  parent_id?: string | null;
  name: string;
  slug: string;
  allows_products: boolean;
  status: "active" | "disabled";
  sort_order: number;
  manufacturing_requirements: ManufacturingRequirements;
  attributes: ProductCategoryAttribute[];
};

export type ProductCategoryAttributeInput = Omit<ProductCategoryAttribute, "id" | "category_id"> & {
  id?: string;
};

export type ProductCategorySchemaInput = Omit<ProductCategorySchema, "id" | "attributes"> & {
  attributes?: ProductCategoryAttributeInput[];
};

export type MarketApiProduct = {
  id: string;
  store_id?: string | null;
  sku?: string | null;
  name: string;
  category: string;
  category_id?: string | null;
  brand_id?: string | null;
  ip_license_id?: string | null;
  policy_decision?: "allow" | "monitor" | "review" | "block";
  policy_rule_ids?: string[];
  catalog_attributes?: Record<string, string | number | boolean>;
  resource_type: "product" | "template" | "element";
  description?: string | null;
  cover_url?: string | null;
  gallery?: string[];
  base_price: number;
  currency?: string;
  delivery_min_days?: number;
  delivery_max_days?: number;
  after_sales_summary?: string;
  shipping_method?: string;
  shipping_fee?: number;
  price_version?: string;
  price_updated_at?: string;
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
  governance_reason?: string | null;
  governed_at?: string | null;
  governed_by?: string | null;
  governance_appeals?: ProductGovernanceAppeal[];
  current_review_version_id?: string | null;
  approved_review_version_id?: string | null;
  review_version?: ProductReviewVersion | null;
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
  barcode?: string | null;
  image_url?: string | null;
  attributes: Record<string, string>;
  price: number;
  price_version?: string;
  price_updated_at?: string;
  stock: number;
  low_stock_threshold?: number;
  weight_grams?: number;
  manufacturing_spec?: VariantManufacturingSpec;
  created_at?: string;
  updated_at?: string;
};

export type VariantManufacturingSpec = {
  materials: string[];
  processes: string[];
  limitations: string[];
  quality_checks: string[];
};

export type ProductVariantInput = Omit<ProductVariant, "id" | "product_id" | "created_at" | "updated_at">;

export type ProductCommerceReview = {
  id: string;
  reviewer_name: string;
  rating: number;
  body: string;
  published_at: string;
};

export type ProductCommerceDetail = {
  product: MarketApiProduct;
  commerce: {
    delivery_min_days: number;
    delivery_max_days: number;
    after_sales_summary: string;
    shipping_method: string;
    shipping_fee: number;
    price_version: string;
    price_updated_at: string;
    checked_at: string;
  };
  reviews: {
    average: number;
    total: number;
    items: ProductCommerceReview[];
    next_cursor: string | null;
  };
};

export type CheckoutPreflightLine = {
  line_key: string;
  product_id: string;
  variant_id: string | null;
  status: "ready" | "blocked";
  code: string | null;
  message: string | null;
  quantity: number;
  unit_price: number | null;
  line_total: number | null;
  stock: number | null;
  price_version: string | null;
  delivery_min_days: number | null;
  delivery_max_days: number | null;
  after_sales_summary: string | null;
  shipping_method: string | null;
  shipping_fee: number;
};

export type CheckoutPreflight = {
  ready: boolean;
  checked_at: string;
  currency: string;
  subtotal: number;
  shipping_fee: number;
  total: number;
  lines: CheckoutPreflightLine[];
};

export type ProductVariantGenerationAxis = {
  key: string;
  label: string;
  values: string[];
};

export type ProductVariantGenerationInput = {
  axes: ProductVariantGenerationAxis[];
  sku_prefix?: string;
  price: number;
  stock: number;
  low_stock_threshold?: number;
  image_url?: string | null;
  weight_grams?: number;
  manufacturing_spec?: VariantManufacturingSpec;
};

export type ProductVariantGenerationResult = {
  items: ProductVariant[];
  skipped: number;
};

export type MerchantInventoryAlert = {
  product_id: string;
  product_name: string;
  product_sku?: string | null;
  product_status: ProductStatus;
  variant_id: string;
  variant_name: string;
  variant_sku?: string | null;
  stock: number;
  low_stock_threshold: number;
  severity: "out_of_stock" | "critical" | "low";
};

export type MerchantInventoryAlertResult = {
  summary: {
    total: number;
    out_of_stock: number;
    critical: number;
    low: number;
  };
  items: MerchantInventoryAlert[];
};

export type MerchantInventoryMovement = {
  id: string;
  store_id: string;
  product_id?: string | null;
  variant_id?: string | null;
  event_type: "initial" | "increase" | "decrease" | "deleted";
  previous_stock?: number | null;
  new_stock?: number | null;
  delta: number;
  source: string;
  reason?: string | null;
  reference_type?: string | null;
  reference_id?: string | null;
  created_by?: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  product_name: string;
  variant_name: string;
  variant_sku?: string | null;
};

export type MerchantCatalogTaskType = "price_adjust" | "stock_adjust" | "status_change" | "product_import";
export type MerchantCatalogTaskStatus = "queued" | "running" | "retry_wait" | "completed" | "partial" | "failed" | "rolled_back";
export type MerchantCatalogTaskItemStatus = "pending" | "processing" | "succeeded" | "failed" | "rolled_back" | "rollback_failed";

export type MerchantCatalogTaskInput = {
  task_type: MerchantCatalogTaskType;
  product_ids?: string[];
  operation?: "set" | "increase" | "decrease" | "submit_review" | "deactivate" | "archive" | "import";
  value?: number;
  source_format?: "json" | "csv" | "manual";
  row_count?: number;
};

export type MerchantCatalogTaskItem = {
  id: string;
  task_id: string;
  target_type: "product" | "variant";
  product_id?: string | null;
  variant_id?: string | null;
  source_row?: number | null;
  source_data?: Record<string, unknown>;
  label: string;
  status: MerchantCatalogTaskItemStatus;
  before_value: Record<string, unknown>;
  after_value: Record<string, unknown>;
  error_message?: string | null;
  attempt_count?: number;
  processing_started_at?: string | null;
  created_at: string;
  updated_at: string;
};

export type MerchantCatalogTask = {
  id: string;
  store_id: string;
  created_by?: string | null;
  task_type: MerchantCatalogTaskType;
  status: MerchantCatalogTaskStatus;
  input: MerchantCatalogTaskInput;
  total_items: number;
  processed_items: number;
  succeeded_items: number;
  failed_items: number;
  rollback_supported: boolean;
  rollback_deadline?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  rolled_back_at?: string | null;
  attempt_count?: number;
  max_attempts?: number;
  chunk_size?: number;
  next_attempt_at?: string | null;
  last_error?: string | null;
  created_at: string;
  updated_at: string;
  items: MerchantCatalogTaskItem[];
};

export type MerchantCatalogTaskPreflight = {
  input: MerchantCatalogTaskInput;
  total_items: number;
  eligible_items: number;
  failed_items: number;
  issues: Array<{ label: string; message: string }>;
};

export type ProductImportSourceRow = {
  source_row: number;
  data: Record<string, unknown>;
};

export type ProductImportPreflightRow = {
  source_row: number;
  label: string;
  status: "eligible" | "failed";
  message?: string | null;
};

export type ProductImportPreflight = {
  input: MerchantCatalogTaskInput;
  total_items: number;
  eligible_items: number;
  failed_items: number;
  rows: ProductImportPreflightRow[];
};

export type MerchantStore = {
  id: string;
  name: string;
  slug: string;
  store_type: "brand" | "creator" | "merchant";
  logo_url?: string | null;
  description?: string | null;
  status: "active";
  application?: {
    entity_type?: "individual" | "company";
    entity_name?: string;
    contact_name?: string;
    contact_phone?: string;
    product_categories?: string[];
    agreement_version?: string;
    qualification_url?: string | null;
    fulfillment_note?: string | null;
  } | null;
  updated_at?: string;
};

export type MerchantStoreProfileInput = {
  name: string;
  logo_url?: string;
  description: string;
  contact_name: string;
  contact_phone: string;
  product_categories: string[];
  qualification_url?: string;
  fulfillment_note?: string;
};

export type MerchantManufacturingProfile = {
  id: string;
  shop_id: string;
  equipment: string[];
  materials: string[];
  process: string[];
  limitations: string[];
  quality_checks: string[];
  status: "draft" | "active" | "disabled";
  created_at?: string;
  updated_at?: string;
};

export type MerchantManufacturingProfileInput = Pick<
  MerchantManufacturingProfile,
  "equipment" | "materials" | "process" | "limitations" | "quality_checks"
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
  variants?: ProductVariant[];
  category?: ProductCategorySchema | null;
  manufacturingBinding?: ManufacturingBindingReport;
};

export type ManufacturingBindingIssue = {
  code: string;
  scope: "category" | "profile" | "variant" | "template";
  message: string;
  variant_id?: string;
  variant_name?: string;
};

export type ManufacturingBindingReport = {
  status: "ready" | "blocked";
  issues: ManufacturingBindingIssue[];
  category_requirements: ManufacturingRequirements;
  required: {
    materials: string[];
    processes: string[];
    limitations: string[];
    quality_checks: string[];
  };
  variants: Array<{
    variant_id: string;
    variant_name: string;
    status: "ready" | "blocked";
    issues: string[];
    spec: VariantManufacturingSpec;
  }>;
};

export type StoreApplicationStatus = "draft" | "pending" | "active" | "rejected" | "disabled";
export type StoreQualificationQueue = "expiring" | "expired" | "missing";
export type StoreGovernanceEvent = {
  id: string;
  store_id: string;
  action: "approve" | "reject" | "disable" | "restore" | "qualification_update";
  from_status: string;
  to_status: string;
  reason?: string | null;
  created_at: string;
};
export type StoreApplication = Omit<MerchantStore, "status"> & {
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
  qualification_type?: string | null;
  qualification_number?: string | null;
  qualification_expires_at?: string | null;
  qualification_state?: "current" | "expiring" | "expired" | "missing";
  qualification_verified_at?: string | null;
  suspension_reason?: string | null;
  suspended_at?: string | null;
  restored_at?: string | null;
  created_at?: string;
  updated_at?: string;
};

export type StoreQualificationInput = {
  qualification_type: string;
  qualification_number: string;
  qualification_expires_at: string;
  reason: string;
};

export type PlatformAdminRole =
  | "super_admin"
  | "merchant_reviewer"
  | "catalog_reviewer"
  | "catalog_operator"
  | "order_operator"
  | "finance_operator"
  | "content_moderator"
  | "ai_operator"
  | "auditor";

export type PlatformAdminAccess = {
  userId: string | null;
  roles: PlatformAdminRole[];
  permissions: string[];
  source: "database" | "local_development";
  aal: "aal2";
  authenticatedAt: string | null;
};

export type PlatformAdminOverview = {
  generatedAt: string;
  merchants: {
    pending: number;
    active: number;
    disabled: number;
    qualificationExpiring: number;
  };
  catalog: { pendingReview: number };
  orders: { operating: number };
  afterSales: { open: number };
  finance: { exceptions: number };
  content: { pendingReports: number };
  ai: { failedJobs: number };
};

export type MarketExperienceItemType = "brand_intro" | "store" | "topic" | "section";

export type MarketExperienceItem = {
  id: string;
  item_key: string;
  item_type: MarketExperienceItemType;
  sort_order: number;
  store_id: string | null;
  title: string;
  subtitle: string;
  asset_url: string | null;
  payload: Record<string, unknown>;
  is_enabled?: boolean;
  version_id?: string;
  created_at?: string;
  updated_at?: string;
};

export type MarketExperienceVersion = {
  id: string;
  version_no: number;
  label: string;
  status: "draft" | "published" | "withdrawn" | "archived";
  cache_version: string;
  layout: Record<string, unknown>;
  effective_from: string;
  effective_until: string | null;
  source_version_id?: string | null;
  published_at: string | null;
  source?: "database" | "release_fallback";
  created_at?: string;
  updated_at?: string;
};

export type PublicMarketExperience = {
  version: MarketExperienceVersion;
  items: MarketExperienceItem[];
  next_cursor: string | null;
  fallback: boolean;
};

export type AdminMarketExperienceVersion = MarketExperienceVersion & {
  items: MarketExperienceItem[];
};

export type MarketExperienceAuditEvent = {
  id: string;
  actor_id: string | null;
  action: string;
  resource_id: string | null;
  reason: string;
  after_state?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  created_at: string;
};

export type MarketExperienceDraftInput = {
  version_id?: string | null;
  label: string;
  layout: Record<string, unknown>;
  effective_from: string;
  effective_until?: string | null;
  items: Array<Omit<MarketExperienceItem,"id">>;
  reason: string;
  idempotency_key: string;
};

export type BrandRegistryRecord = {
  id: string;
  name: string;
  aliases: string[];
  logo_url?: string | null;
  owner_entity_name: string;
  owner_store_id: string;
  status: "pending" | "active" | "suspended" | "rejected";
  verification_note?: string | null;
  created_at: string;
  updated_at: string;
};

export type IpLicenseGrant = {
  id: string;
  brand_id?: string | null;
  ip_name: string;
  licensor_name: string;
  licensee_store_id: string;
  territories: string[];
  channels: string[];
  category_ids: string[];
  starts_at: string;
  expires_at: string;
  status: "draft" | "pending" | "active" | "expired" | "revoked" | "rejected";
  evidence_attached: boolean;
  license_reference: string;
  review_note?: string | null;
  created_at: string;
  updated_at: string;
};

export type SensitiveTermRule = {
  id: string;
  term: string;
  match_mode: "exact" | "contains";
  scopes: Array<"product" | "content" | "ai">;
  decision: "monitor" | "review" | "block";
  status: "active" | "disabled";
  note?: string | null;
  version: number;
  created_at: string;
  updated_at: string;
};

export type PolicyGovernanceCollection = "brands" | "licenses" | "rules";
export type PolicyGovernanceResourceMap = {
  brands: BrandRegistryRecord;
  licenses: IpLicenseGrant;
  rules: SensitiveTermRule;
};
export type PolicyGovernanceScopeMap = {
  brands: "all" | "pending" | "active" | "suspended" | "rejected";
  licenses: "all" | "effective" | "expiring" | "expired" | "draft" | "pending" | "revoked" | "rejected";
  rules: "all" | "active" | "disabled";
};
export type PolicyGovernanceResource = PolicyGovernanceResourceMap[PolicyGovernanceCollection];
export type PolicyGovernanceScope = PolicyGovernanceScopeMap[PolicyGovernanceCollection];
export type PolicyGovernanceSummary = {
  checkedAt: string;
  activeBrands: number;
  pendingBrands: number;
  activeLicenses: number;
  expiringLicenses: number;
  activeRules: number;
};
export type PolicyGovernancePage<T> = {
  items: T[];
  has_more: boolean;
  next_cursor: string | null;
  checked_at: string;
};

export type ContentResourceType = "creation" | "comment";
export type ContentSafetyQueue = "reported" | "reviewing" | "hidden" | "appealed" | "resolved";
export type ContentReportCategory = "illegal" | "abuse" | "infringement" | "spam" | "privacy" | "misleading" | "other";
export type ContentReport = {
  id: string;
  reporter_id?: string | null;
  resource_type: ContentResourceType;
  resource_id: string;
  category: ContentReportCategory;
  details: string;
  status: "pending" | "under_review" | "resolved" | "dismissed";
  assigned_to?: string | null;
  resolution?: string | null;
  created_at: string;
  updated_at: string;
  resolved_at?: string | null;
};
export type ContentModerationAppeal = {
  id: string;
  resource_type: ContentResourceType;
  resource_id: string;
  submitted_by?: string | null;
  reason: string;
  status: "pending" | "approved" | "rejected";
  resolution_note?: string | null;
  created_at: string;
  updated_at: string;
};
export type ContentModerationEvent = {
  id: string;
  resource_type: ContentResourceType;
  resource_id: string;
  actor_id?: string | null;
  actor_role: "consumer" | "platform" | "system";
  action: "report_submit" | "start_review" | "hide" | "dismiss" | "restore" | "appeal_submit" | "appeal_approve" | "appeal_reject";
  from_status: string;
  to_status: string;
  reason: string;
  report_id?: string | null;
  appeal_id?: string | null;
  created_at: string;
};
export type ContentSafetyCase = {
  id: string;
  resource_type: ContentResourceType;
  resource_id: string;
  owner_id?: string | null;
  title: string;
  body: string;
  image_url?: string | null;
  publication_status?: "private" | "pending_review" | "published" | "rejected" | "deleted" | null;
  moderation_status: "active" | "reviewing" | "hidden";
  moderation_reason?: string | null;
  created_at: string;
  reports: ContentReport[];
  appeals: ContentModerationAppeal[];
  events: ContentModerationEvent[];
  active_report?: ContentReport | null;
  active_appeal?: ContentModerationAppeal | null;
  publication_appeals?: ContentPublicationAppeal[];
  active_publication_appeal?: ContentPublicationAppeal | null;
};

export type ContentPublicationStatus = "private" | "pending_review" | "published" | "rejected" | "deleted";
export type ContentPublicationAppeal = {
  id:string;
  creation_id:string;
  publication_version:number;
  reason:string;
  status:"pending" | "approved" | "rejected" | "superseded";
  resolution_note?:string | null;
  reviewed_at?:string | null;
  created_at:string;
  updated_at:string;
};
export type ContentFeedItem = {
  id: string;
  kind: "product" | "scene" | "video";
  title: string;
  body: string;
  cover_url: string;
  cover_expires_at?: string | null;
  video_url?: string | null;
  video_expires_at?: string | null;
  author: { id:string;name:string;avatar_url?:string | null };
  product?: {
    id:string;
    name:string;
    category:string;
    cover_url?:string | null;
    base_price:number;
    currency:string;
    customizable:boolean;
  } | null;
  related_product_ids: string[];
  publication_version: number;
  published_at: string;
  like_count: number;
  comment_count: number;
  share_count: number;
  viewer_liked: boolean;
  viewer_saved: boolean;
  viewer_following: boolean;
};
export type ContentFeedPage = {
  items: ContentFeedItem[];
  next_cursor?: string | null;
};
export type ContentComment = {
  id:string;
  creation_id:string;
  parent_id?:string | null;
  author:{ id:string;name:string;avatar_url?:string | null };
  parent_author?:{ id:string;name:string } | null;
  body:string;
  moderation_status:"active" | "reviewing" | "hidden";
  presentation_state:"active" | "reviewing" | "hidden" | "deleted";
  viewer_can_delete:boolean;
  created_at:string;
};
export type ContentCommentPage = {
  items:ContentComment[];
  next_cursor?:string | null;
};
export type ContentReactionKind = "like" | "save";
export type ContentShareChannel = "wechat" | "poster" | "link" | "download";
export type ContentReportReceipt = {
  id:string;
  resource_type:ContentResourceType;
  resource_id:string;
  category:ContentReportCategory;
  status:"pending" | "under_review" | "resolved" | "dismissed";
  created_at:string;
};
export type PrivateContentPublication = {
  id: string;
  title: string;
  body: string;
  kind: "product" | "scene" | "video";
  creation_status: string;
  publication_status: ContentPublicationStatus;
  publication_version: number;
  policy_decision: "allow" | "monitor" | "review";
  moderation_status: "active" | "reviewing" | "hidden";
  review_note?: string | null;
  publication_appeal?: ContentPublicationAppeal | null;
  published_at?: string | null;
  updated_at: string;
};
export type ContentPublicationInput = {
  creation_id?: string;
  title: string;
  body: string;
  content_kind: "product" | "scene" | "video";
  expected_version: number;
};

export type AiManualTaskAction = "claim" | "resolve" | "dismiss" | "retry_generation";
export type AiManualTask = {
  id: string;
  deploymentScope: string;
  taskType: "generation_failure" | "safety_review" | "cost_anomaly" | "worker_incident" | "quota_review";
  sourceType: "generation_job" | "safety_event" | "cost_event" | "worker" | "quota";
  sourceId: string;
  generationId?: string | null;
  safetyEventId?: string | null;
  userRef: string;
  title: string;
  priority: "low" | "medium" | "high" | "critical";
  status: "open" | "in_progress" | "resolved" | "dismissed";
  assignedTo?: string | null;
  reason: string;
  resolution?: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string | null;
  events: Array<{ id:string;action:"task_open" | AiManualTaskAction;fromStatus?:string | null;toStatus:string;reason:string;actorRef:string;createdAt:string }>;
};
export type AiOperationsDashboard = {
  checkedAt: string;
  deploymentScope: string;
  health: {
    ok: boolean;
    status: "healthy" | "worker_unavailable" | "worker_release_mismatch" | "queue_backlogged" | "generation_failures";
    reasons: string[];
    worker: { deploymentScope:string;freshCount:number;totalCount:number;lastHeartbeatAt?:string | null;heartbeatAgeMs?:number | null;staleAfterMs:number;expectedReleaseSha?:string | null;releaseCompatible?:boolean | null };
    queue: { queuedCount:number;activeCount:number;oldestQueuedAt?:string | null;oldestQueuedAgeMs:number;alertDepth:number;alertAgeMs:number };
    failures: { lastHour:number;lastDay:number;alertCount:number };
    workers: Array<{ workerId:string;runtimeName:string;deploymentScope:string;releaseSha?:string | null;status:string;heartbeatAt:string;processedCount:number;failedCount:number;lastJobAt?:string | null;lastErrorAt?:string | null }>;
  };
  reliability: { completed24h:number;failed24h:number;cancelled24h:number;failureRate:number };
  quota: { dailyLimitPerUser:number;activeLimitPerUser:number;minimumIntervalMs:number;admissionsToday:number;activeUsers:number;topConsumers:Array<{userRef:string;count:number}> };
  cost: { currency:string;todayEstimatedMicros:number;monthEstimatedMicros:number;invokedAttempts:number;accountingBasis:"estimated";providerBreakdown:Array<{provider:string;model:string;attempts:number;estimatedCostMicros:number}> };
  safety: { total24h:number;review24h:number;blocked24h:number;categories:Array<{category:string;count:number}>;events:Array<{id:string;userRef:string;requestType:string;stage:string;decision:"allow" | "review" | "block";enforcementMode:"enforce" | "monitor";policyVersion:string;categories:string[];ruleIds:string[];createdAt:string}> };
  queue: { jobs:Array<{id:string;userRef:string;status:"queued" | "processing" | "completed" | "failed" | "cancel_requested" | "cancelled";mode:string;model:string;attemptCount:number;failureCategory?:"timeout" | "rate_limited" | "safety" | "provider" | "unknown" | null;createdAt:string;startedAt?:string | null;completedAt?:string | null}> };
  manual: { open:number;inProgress:number;highPriority:number;tasks:AiManualTask[] };
};

export type ExperienceMetricSummary = {
  sampleCount:number;
  p75:number | null;
  p95:number | null;
  good:number;
  needsImprovement:number;
  poor:number;
};

export type ObservabilitySloObjective = {
  code:string;
  label:string;
  actual:number;
  target:number;
  unit:"count" | "milliseconds" | "percent" | "ratio" | "seconds";
  status:"met" | "warning" | "critical" | "insufficient_data";
};

export type ExperienceObservabilitySnapshot = {
  checkedAt:string;
  windowMinutes:number;
  status:"healthy" | "attention" | "insufficient_data";
  sampleCount:number;
  vitals:{
    lcp:ExperienceMetricSummary;
    cls:ExperienceMetricSummary;
    fcp:ExperienceMetricSummary;
    ttfb:ExperienceMetricSummary;
    interactionLatency:ExperienceMetricSummary;
  };
  api:{
    requests:number;
    errors:number;
    errorRate:number;
    p75:number | null;
    p95:number | null;
    networkErrors:number;
    serverErrors:number;
  };
  frontend:{
    errors:number;
    unhandledRejections:number;
    resourceErrors:number;
  };
  routes:Array<{ routeGroup:string;count:number;poorCount:number }>;
  issues:string[];
  storage:"database" | "process_memory" | "demo";
  deploymentScope?:string | null;
  releaseSha?:string | null;
  retentionDays?:number | null;
  operational?:{
    workers:{ freshCount:number;staleCount:number };
    aiQueue:{ queuedCount:number;oldestQueuedSeconds:number };
    creditReservations:{ reservedCount:number;staleCount:number };
    afterSales:{ backlogCount:number;oldestSeconds:number };
    refunds:{ processingCount:number;staleCount:number;failed24h:number };
    catalogTasks:{ activeCount:number;failed24h:number };
  };
  slo?:{
    status:"healthy" | "warning" | "critical" | "insufficient_data";
    warningCount:number;
    criticalCount:number;
    evaluatedCount:number;
    objectives:ObservabilitySloObjective[];
  };
  privacy:{
    accountIdentifiers:false;
    rawUrls:false;
    errorMessages:false;
    promptsOrAssets:false;
  };
};

export type AlertDeliveryStatus = "queued" | "processing" | "delivered" | "dead_letter";
export type AlertDeliveryStatusScope = "active" | "dead_letter" | "delivered" | "all";

export type AlertDeliveryOverview = {
  checkedAt:string;
  queuedCount:number;
  retryWaitCount:number;
  processingCount:number;
  expiredLeaseCount:number;
  deadLetterCount:number;
  delivered24hCount:number;
  oldestQueuedAt:string | null;
  oldestQueuedSeconds:number;
  lastDeliveredAt:string | null;
};

export type AlertDeliveryJob = {
  id:string;
  alertCode:string;
  severity:"warning" | "critical";
  alertState:"open" | "recovered";
  status:AlertDeliveryStatus;
  providerCode:string | null;
  attemptCount:number;
  maxAttempts:number;
  availableAt:string | null;
  leaseExpiresAt:string | null;
  lastErrorCode:string | null;
  actualValue:number;
  targetValue:number;
  unit:string;
  observedAt:string | null;
  deliveredAt:string | null;
  deadLetteredAt:string | null;
  createdAt:string | null;
  updatedAt:string | null;
};

export type AlertDeliveryAttempt = {
  id:string;
  attemptNumber:number;
  providerCode:string;
  outcome:"retry" | "delivered" | "dead_letter";
  errorCode:string | null;
  hasDeliveryReference:boolean;
  attemptedAt:string | null;
};

export type AlertDeliveryAdapterState = {
  providerCode:string | null;
  adapterAvailable:boolean;
  configured:boolean;
  ready:boolean;
  message:string;
};

export type AlertDeliveryCapabilities = { canRequeue:boolean };

export type AlertDeliveryOperationsPage = {
  overview:AlertDeliveryOverview;
  items:AlertDeliveryJob[];
  has_more:boolean;
  next_cursor:string | null;
  adapter:AlertDeliveryAdapterState;
  capabilities:AlertDeliveryCapabilities;
};

export type AlertDeliveryJobDetail = {
  job:AlertDeliveryJob;
  attempts:{
    items:AlertDeliveryAttempt[];
    has_more:boolean;
    next_cursor:string | null;
  };
  adapter:AlertDeliveryAdapterState;
  capabilities:AlertDeliveryCapabilities;
};

export type PlatformRoleAssignment = {
  id: string;
  user_id: string;
  role: PlatformAdminRole;
  status: "active" | "revoked";
  reason: string;
  expires_at?: string | null;
  created_at: string;
  revoked_at?: string | null;
  profiles?: { display_name?: string | null; avatar_url?: string | null } | null;
};

export type PlatformRoleAssignmentScope = "all" | "effective" | "expired" | "revoked";

export type PlatformRoleAssignmentPage = {
  items: PlatformRoleAssignment[];
  has_more: boolean;
  next_cursor: string | null;
  checked_at: string;
};

export type PlatformAdminTakeoverPlan = {
  id: string;
  candidate_user_id: string;
  status: "armed" | "activated" | "revoked";
  token_last4: string;
  reason: string;
  expires_at: string;
  created_at: string;
  activated_at?: string | null;
  revoked_at?: string | null;
  activation_token?: string;
  profiles?: { display_name?: string | null; avatar_url?: string | null } | null;
};

export type PlatformTakeoverPlanScope = "all" | "available" | "expired" | "activated" | "revoked";

export type PlatformTakeoverPlanPage = {
  items: PlatformAdminTakeoverPlan[];
  has_more: boolean;
  next_cursor: string | null;
  checked_at: string;
};

export type PlatformAdminTakeoverEligibility = Pick<
  PlatformAdminTakeoverPlan,
  "id" | "status" | "token_last4" | "reason" | "expires_at" | "created_at"
>;

export type PlatformAuditEvent = {
  id: string;
  actor_id?: string | null;
  permission: string;
  action: string;
  resource_type: string;
  resource_id?: string | null;
  reason: string;
  before_state: Record<string, unknown>;
  after_state: Record<string, unknown>;
  metadata: Record<string, unknown>;
  created_at: string;
};

export type PlatformAuditEventPage = {
  items: PlatformAuditEvent[];
  nextCursor?: string | null;
};

export type PlatformAuditFilters = {
  permission?: string;
  action?: string;
  resourceType?: string;
  resourceId?: string;
  actorId?: string;
  from?: string;
  to?: string;
  cursor?: string;
  limit?: number;
};

export type PlatformBatchActionResult = {
  batch: {
    id: string;
    status: "running" | "completed" | "partial" | "failed";
    total_count: number;
    succeeded_count: number;
    failed_count: number;
    completed_at?: string | null;
  };
  items: Array<{ resource_id: string; status: "succeeded" | "failed"; error_message?: string | null }>;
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
  billingPriceVersion?: string;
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
export type FulfillmentProductionStage = "awaiting_materials" | "materials_ready" | "in_production" | "quality_check" | "ready_to_ship" | "shipped" | "completed" | "cancelled" | "refunded";
type ApiOrderFulfillmentRow = Omit<Tables<"order_fulfillments">, "status" | "production_stage"> & {
  status: OrderFulfillmentStatus;
  production_stage?: FulfillmentProductionStage;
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
export type MerchantOrderAction = "mark_materials_ready" | "start_processing" | "start_quality_check" | "mark_ready_to_ship" | "ship" | "complete";

export type MerchantFulfillmentBatchItemInput = {
  fulfillment_id: string;
  tracking_carrier?: string;
  tracking_no?: string;
};

export type MerchantFulfillmentBatchInput = {
  action: MerchantOrderAction;
  items: MerchantFulfillmentBatchItemInput[];
  internal_note?: string;
  consumer_note?: string;
};

export type MerchantFulfillmentBatchPreflightRow = MerchantFulfillmentBatchItemInput & {
  order_no?: string;
  status: "eligible" | "failed";
  from_stage?: FulfillmentProductionStage;
  to_stage?: FulfillmentProductionStage;
  message?: string;
};

export type MerchantFulfillmentBatchPreflight = MerchantFulfillmentBatchInput & {
  total_items: number;
  eligible_items: number;
  failed_items: number;
  rows: MerchantFulfillmentBatchPreflightRow[];
};

export type MerchantFulfillmentTaskItem = {
  id: string;
  task_id: string;
  fulfillment_id: string;
  order_no: string;
  status: "pending" | "succeeded" | "failed" | "skipped";
  from_stage?: FulfillmentProductionStage | null;
  to_stage?: FulfillmentProductionStage | null;
  error_code?: string | null;
  error_message?: string | null;
  result: Record<string, unknown>;
  created_at: string;
  completed_at?: string | null;
};

export type MerchantFulfillmentTask = {
  id: string;
  task_no: string;
  store_id: string;
  action: MerchantOrderAction;
  status: "running" | "completed" | "partial" | "failed";
  total_items: number;
  succeeded_items: number;
  failed_items: number;
  created_at: string;
  completed_at?: string | null;
  merchant_fulfillment_task_items: MerchantFulfillmentTaskItem[];
};

export type AfterSaleRequestType = "cancel_refund" | "refund_only" | "return_refund" | "exchange" | "reship";
export type AfterSaleStatus =
  | "pending_merchant"
  | "awaiting_consumer"
  | "merchant_approved"
  | "merchant_rejected"
  | "pending_platform"
  | "approved"
  | "approved_pending_refund"
  | "awaiting_consumer_return"
  | "return_in_transit"
  | "inspecting_return"
  | "replacement_pending"
  | "replacement_shipped"
  | "refund_processing"
  | "refund_failed"
  | "refund_confirmed"
  | "resolved"
  | "rejected"
  | "withdrawn";
export type ConsumerAfterSaleAction = "withdraw" | "supplement" | "escalate" | "submit_return" | "confirm_resolution";
export type MerchantAfterSaleAction = "request_evidence" | "accept" | "reject" | "complete" | "receive_return" | "approve_inspection" | "reject_inspection" | "ship_replacement";
export type PlatformAfterSaleAction = "approve" | "reject" | "prepare_refund" | "fail_refund" | "retry_refund" | "confirm_refund";

export type ApiAfterSaleEvent = {
  id: string;
  request_id: string;
  actor_id?: string | null;
  actor_role: "consumer" | "merchant" | "platform" | "system";
  action: string;
  from_status?: string | null;
  to_status: AfterSaleStatus;
  note: string;
  evidence?: Record<string, unknown>;
  created_at: string;
};

export type ApiPublicRefundReceipt = {
  receipt_no: string;
  status: "processing" | "succeeded" | "failed";
  amount: number;
  currency: string;
  channel_label: string;
  reference_masked?: string | null;
  requested_at: string;
  completed_at?: string | null;
  updated_at: string;
  failure_summary?: string | null;
};

export type AfterSaleMessageAudience = "participants" | "merchant_platform" | "platform_internal";
export type AfterSaleConversationRole = "consumer" | "merchant" | "platform";
export type ApiAfterSaleMessage = {
  id: string;
  request_id: string;
  sender_role: AfterSaleConversationRole;
  audience: AfterSaleMessageAudience;
  body: string;
  attachments: Array<{
    file_name: string;
    mime_type: string;
    size_bytes: number;
    available: boolean;
  }>;
  created_at: string;
};
export type ApiAfterSaleConversationPage = {
  items: ApiAfterSaleMessage[];
  unread_count: number;
  next_cursor?: string | null;
};

export type ApiAfterSaleRequest = {
  id: string;
  request_no: string;
  order_id: string;
  fulfillment_id: string;
  order_item_id?: string | null;
  user_id: string;
  store_id: string;
  request_type: AfterSaleRequestType;
  status: AfterSaleStatus;
  reason_code: string;
  reason: string;
  requested_amount: number;
  approved_amount?: number | null;
  consumer_evidence?: Record<string, unknown>;
  merchant_response?: string;
  platform_decision?: string;
  version: number;
  merchant_responded_at?: string | null;
  platform_decided_at?: string | null;
  resolved_at?: string | null;
  return_address?: { detail?: string; recipient?: string; phone?: string } | null;
  return_tracking_carrier?: string | null;
  return_tracking_no?: string | null;
  return_shipped_at?: string | null;
  return_received_at?: string | null;
  inspection_note?: string;
  inspected_at?: string | null;
  replacement_tracking_carrier?: string | null;
  replacement_tracking_no?: string | null;
  replacement_shipped_at?: string | null;
  response_due_at?: string | null;
  return_due_at?: string | null;
  refund_due_at?: string | null;
  refund_requested_at?: string | null;
  refund_reference?: string | null;
  refund_confirmed_at?: string | null;
  created_at: string;
  updated_at: string;
  after_sale_events?: ApiAfterSaleEvent[];
  orders?: { order_no: string; status: ApiOrder["status"] } | null;
  order_fulfillments?: {
    store_name: string;
    status: OrderFulfillmentStatus;
    subtotal: number;
  } | null;
  refund_receipt?: ApiPublicRefundReceipt | null;
  payment_refunds?: ApiPaymentRefund[];
};

export type ApiPaymentRefund = {
  id: string;
  refund_no: string;
  after_sale_id: string;
  order_id: string;
  payment_id?: string | null;
  provider: string;
  provider_refund_id?: string | null;
  amount: number;
  currency: string;
  status: "processing" | "succeeded" | "failed";
  attempt_count: number;
  failure_code?: string | null;
  failure_message?: string | null;
  requested_at: string;
  completed_at?: string | null;
  updated_at: string;
};

export type SettlementEntryType = "sale" | "commission" | "refund" | "commission_refund" | "adjustment";

export type ApiStoreSettlementEntry = {
  id: string;
  store_id: string;
  order_id: string;
  fulfillment_id: string;
  after_sale_id?: string | null;
  payment_refund_id?: string | null;
  entry_type: SettlementEntryType;
  amount: number;
  currency: string;
  available_at: string;
  source_event_key: string;
  description: string;
  metadata: Record<string, unknown>;
  created_at: string;
  status: "pending" | "available";
};

export type SettlementBatchStatus = "pending_approval" | "approved" | "processing" | "paid" | "failed";

export type ApiStoreSettlementBatch = {
  id: string;
  batch_no: string;
  store_id: string;
  currency: string;
  period_start: string;
  period_end: string;
  cutoff_at: string;
  entry_count: number;
  payable_amount: number;
  status: SettlementBatchStatus;
  payout_provider?: string | null;
  payout_reference?: string | null;
  failure_message?: string | null;
  approved_at?: string | null;
  paid_at?: string | null;
  version: number;
  created_at: string;
  updated_at: string;
};

export type MerchantSettlementReport = {
  summary: {
    currency: string;
    gross_sales: number;
    commission_fees: number;
    refunds: number;
    commission_refunds: number;
    net_total: number;
    available_balance: number;
    pending_balance: number;
    in_batch_balance: number;
    paid_total: number;
    entry_count: number;
    batch_count: number;
  };
  refund_provider: {
    provider: string;
    mode: "manual" | "live" | "adapter_pending" | "unsupported";
    configured: boolean;
    adapter_available?: boolean;
    message: string;
  };
  batches: ApiStoreSettlementBatch[];
  items: ApiStoreSettlementEntry[];
};

export type ReconciliationDifferenceType = "matched" | "missing_internal" | "missing_provider" | "amount_mismatch" | "currency_mismatch" | "status_mismatch";

export type ApiSettlementReconciliationItem = {
  id: string;
  import_id: string;
  settlement_batch_id?: string | null;
  source_row?: number | null;
  provider_reference: string;
  provider_amount?: number | null;
  internal_amount?: number | null;
  difference_amount: number;
  currency: string;
  provider_status?: string | null;
  internal_status?: string | null;
  difference_type: ReconciliationDifferenceType;
  provider_paid_at?: string | null;
  raw_payload: Record<string, unknown>;
  created_at: string;
  store_settlement_batches?: Pick<ApiStoreSettlementBatch, "batch_no" | "store_id" | "payable_amount" | "status" | "payout_provider" | "payout_reference"> | null;
};

export type ApiSettlementReconciliation = {
  id: string;
  import_no: string;
  provider: string;
  source_filename: string;
  file_sha256: string;
  currency: string;
  period_start?: string | null;
  period_end?: string | null;
  row_count: number;
  matched_count: number;
  difference_count: number;
  status: "processing" | "completed" | "failed";
  imported_by?: string | null;
  created_at: string;
  completed_at?: string | null;
  settlement_reconciliation_items: ApiSettlementReconciliationItem[];
};

export type ApiSettlementAdjustment = {
  id: string;
  adjustment_no: string;
  reconciliation_item_id: string;
  store_id: string;
  amount: number;
  currency: string;
  reason: string;
  status: "pending_approval" | "applied" | "rejected";
  requested_by: string;
  reviewed_by?: string | null;
  review_note?: string | null;
  created_at: string;
  reviewed_at?: string | null;
  applied_at?: string | null;
  settlement_reconciliation_items?: ApiSettlementReconciliationItem | null;
};

export type ApiNotification = {
  id: string;
  type: string;
  category: "order" | "work" | "interaction" | "system" | "support";
  title: string;
  body: string;
  is_read: boolean;
  created_at: string;
  target?: NotificationTarget | null;
};
export type NotificationTarget = {
  type:"order" | "creation" | "content" | "product";
  resource_id:string;
  comment_id?:string | null;
};
export type NotificationPage = {
  items:ApiNotification[];
  unread_count:number;
  next_cursor?:string | null;
};
export type NotificationPreferences = {
  follow_enabled:boolean;
  interaction_enabled:boolean;
  include_message_preview:boolean;
};

export type DiscoverySearchType = "all" | "content" | "product" | "store" | "creator";

export type DiscoverySearchResult = {
  type:Exclude<DiscoverySearchType,"all">;
  id:string;
  title:string;
  subtitle:string;
  image_url?:string | null;
  badge:string;
  score:number;
  target:{ type:Exclude<DiscoverySearchType,"all">;resource_id:string };
  product?:{
    category:string;
    base_price:number;
    currency:string;
    customizable:boolean;
  };
  content_id?:string | null;
};

export type DiscoverySearchPage = {
  items:DiscoverySearchResult[];
  next_cursor?:string | null;
  suggestions:string[];
  meta:{
    query:string;
    type:DiscoverySearchType;
    result_count:number;
    latency_bucket:string;
    authenticated:boolean;
  };
};

export type SearchHistoryItem = {
  id:string;
  query_text:string;
  resource_type:DiscoverySearchType;
  filters:Record<string,unknown>;
  searched_at:string;
};

export type AccountProfile = {
  display_name:string;
  bio?:string | null;
  avatar_url?:string | null;
  avatar_object_path?:string | null;
  version:number;
  account_status:"active" | "deletion_scheduled" | "deletion_executing" | "deleted";
  updated_at?:string | null;
};

export type AccountPreferences = {
  auto_save_creations:boolean;
  publish_public_by_default:boolean;
  personalized_recommendations:boolean;
  analytics_consent:boolean;
  discoverable_profile:boolean;
  version:number;
  updated_at?:string | null;
};

export type AccountDataExport = {
  id:string;
  status:"pending" | "processing" | "ready" | "failed" | "cancelled" | "expired";
  format:"json";
  requested_at?:string | null;
  completed_at?:string | null;
  expires_at?:string | null;
  size_bytes?:number | null;
  error_code?:string | null;
};

export type AccountDeletionRequest = {
  id:string;
  status:"scheduled" | "executing" | "cancelled" | "completed" | "failed";
  version:number;
  requested_at?:string | null;
  scheduled_for?:string | null;
  cancelled_at?:string | null;
};

export type AccountCenter = {
  profile:AccountProfile;
  preferences:AccountPreferences;
  exports:AccountDataExport[];
  deletion?:AccountDeletionRequest | null;
};

export type AccountExportDownload = {
  url?:string;
  expires_at?:string;
  filename?:string;
  inline_data?:unknown;
};
