import type { StoredZone } from "./designZones";
export type StoreReturnAddress = {
  recipient: string;
  phone: string;
  province: string;
  city: string;
  district: string;
  detail: string;
};

export type MerchantStore = {
  id: string;
  name: string;
  slug: string;
  store_type: "brand" | "creator" | "merchant";
  logo_url?: string | null;
  description?: string | null;
  status: "active";
  /** Platform-registered qualification; the APP hides the store's products once it is missing or expired. */
  qualification_type?: string | null;
  qualification_expires_at?: string | null;
  return_address?: StoreReturnAddress | null;
};

export type StoreApplicationStatus = "draft" | "pending" | "active" | "rejected" | "disabled";
export type StoreGovernanceQueueStatus = Exclude<StoreApplicationStatus,"draft">;
export type StoreQualificationState = "current" | "expiring" | "expired" | "missing";
export type StoreQualificationFilter = "all" | StoreQualificationState | "renewal_pending";

export type StoreApplication = Omit<MerchantStore, "status"> & {
  review_revision?: string;
  owner_id?: string | null;
  status: StoreApplicationStatus;
  application?: {
    entity_type?: "individual" | "sole_proprietor" | "company";
    entity_name?: string;
    contact_name?: string;
    contact_phone?: string;
    product_categories?: string[];
    agreement_version?: string;
    credit_code?: string;
    legal_rep_name?: string;
    license_file_id?: string;
    return_address?: StoreReturnAddress;
  };
  rejection_reason?: string | null;
  submitted_at?: string | null;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
  qualification_type?: string | null;
  qualification_number?: string | null;
  qualification_expires_at?: string | null;
  qualification_verified_at?: string | null;
  qualification_state?: "current" | "expiring" | "expired" | "missing";
  suspension_reason?: string | null;
  suspended_at?: string | null;
  restored_at?: string | null;
  created_at?: string;
  updated_at?: string;
};

export type StoreGovernanceQueueItem = {
  id:string;
  name:string;
  store_type:"brand" | "creator" | "merchant";
  logo_url:string|null;
  description:string|null;
  status:StoreGovernanceQueueStatus;
  application_entity_name:string|null;
  submitted_at:string|null;
  qualification_type:string|null;
  qualification_expires_at:string|null;
  qualification_state:StoreQualificationState;
  updated_at:string;
  // Products the store currently has on sale.
  active_products?:number;
  pending_renewal_count?:number;
};

export type StoreGovernancePage<T>={items:T[];has_more:boolean;next_cursor:string|null};

export type StoreGovernanceEvent = {
  id: string;
  store_id: string;
  action: "approve" | "reject" | "disable" | "restore" | "qualification_update";
  from_status: StoreApplicationStatus;
  to_status: StoreApplicationStatus;
  reason?: string | null;
  created_at: string;
};

export type StoreQualificationInput = {
  qualification_type: string;
  qualification_number: string;
  qualification_expires_at: string;
  reason: string;
};

export type ManufacturingProfile = {
  id: string;
  store_id: string;
  equipment: string[];
  materials: string[];
  process: string[];
  limitations: string[];
  quality_checks: string[];
  status: "draft" | "active";
  version: number;
  created_at: string;
  updated_at: string;
};

export type ProductTemplateAttribute = { key:string;label:string;value?:string;options?:string[] };
export type ProductTemplate = {
  id: string;
  store_id: string;
  product_id: string;
  template_key: string;
  title: string;
  category: string;
  base_model: string;
  fixed_attributes: ProductTemplateAttribute[];
  editable_attributes: ProductTemplateAttribute[];
  manufacturing_rules: { allowed_processes:string[];required_materials:string[];forbidden_changes:string[];quality_checks:string[];expose_processes_to_buyer?:boolean;design_zones?:StoredZone[] };
  status: "draft" | "active" | "archived";
  version: number;
};

export type ProductTemplateContext = {
  product: { id:string;name:string;status:string;customizable:boolean };
  template: ProductTemplate | null;
  manufacturingProfile: ManufacturingProfile | null;
  manufacturingBinding: { status:"ready" | "blocked";issues:Array<{ code:string;message:string }> };
};

export type MerchantCatalogTask = {
  id: string;
  task_type: "price_adjust" | "stock_adjust" | "status_change" | "product_import";
  deployment_scope: "preview" | "production";
  status: "queued" | "running" | "retry_wait" | "completed" | "partial" | "failed" | "rolled_back";
  item_count: number;
  success_count: number;
  failure_count: number;
  created_at: string;
  updated_at: string;
};

export type MerchantCatalogTaskPage = {items:MerchantCatalogTask[];next_cursor:string|null;has_more:boolean};
export type MerchantCatalogTaskItem = {
  id:string;source_row:number|null;target_type:"product"|"variant";target_id:string|null;
  status:"pending"|"processing"|"succeeded"|"failed"|"rolled_back"|"rollback_failed";
  error_code:string|null;error_message:string|null;created_at:string;updated_at:string;
};
export type MerchantCatalogTaskItemPage = {items:MerchantCatalogTaskItem[];next_cursor:string|null;has_more:boolean};

export type StoreApplicationInput = {
  name: string;
  store_type: "brand" | "creator" | "merchant";
  logo_url?: string;
  description: string;
  entity_type: "individual" | "sole_proprietor" | "company";
  entity_name: string;
  contact_name: string;
  contact_phone: string;
  product_categories: string[];
  credit_code?: string;
  legal_rep_name?: string;
  license_file_id?: string;
  accept_agreement: boolean;
};
