export type ProfileIdentity = {
  displayName: string;
  email?: string;
  avatarUrl: string;
  isDemo: boolean;
  role?: "consumer" | "merchant" | "admin";
};

export type WorkStatus = "创作中"|"已生成场景"|"待发布"|"已发布"|"已购买";

export type AccountProfile = {
  display_name: string;
  bio: string | null;
  avatar_url: string | null;
  version: number;
  account_status: "active" | "deletion_scheduled" | "deletion_executing" | "deleted";
  updated_at: string | null;
};

export type AccountPreferences = {
  auto_save_creations: boolean;
  publish_public_by_default: boolean;
  personalized_recommendations: boolean;
  analytics_consent: boolean;
  discoverable_profile: boolean;
  version: number;
  updated_at: string | null;
};

export type AccountDataExport = {
  id: string;
  status: "pending" | "processing" | "ready" | "failed" | "cancelled" | "expired";
  format: "json";
  requested_at: string;
  completed_at: string | null;
  expires_at: string | null;
  size_bytes: number | null;
  error_code: string | null;
};

export type AccountDeletionRequest = {
  id: string;
  status: "scheduled" | "executing" | "cancelled" | "completed" | "failed";
  version: number;
  requested_at: string;
  scheduled_for: string;
  cancelled_at: string | null;
};

export type AccountCenter = {
  profile: AccountProfile;
  preferences: AccountPreferences;
  exports: AccountDataExport[];
  deletion: AccountDeletionRequest | null;
};
