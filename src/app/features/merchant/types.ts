export type MerchantStore = {
  id: string;
  name: string;
  slug: string;
  store_type: "brand" | "creator" | "merchant";
  logo_url?: string | null;
  description?: string | null;
  status: "active";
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
