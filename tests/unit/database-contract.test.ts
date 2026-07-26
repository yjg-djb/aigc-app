import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import type { Database, Tables } from "../../src/app/types/database";

const fulfillmentFields = [
  "id",
  "order_id",
  "store_id",
  "status",
  "subtotal",
  "tracking_carrier",
  "tracking_no",
] as const satisfies ReadonlyArray<keyof Tables<"order_fulfillments">>;

const orderItemFulfillmentFields = [
  "store_id",
  "fulfillment_id",
  "inventory_restored_at",
  "inventory_restore_reason",
] as const satisfies ReadonlyArray<keyof Tables<"order_items">>;

const fulfillmentFunctions = [
  "restore_order_inventory",
  "transition_order",
  "transition_order_idempotent",
  "transition_order_with_notification",
  "transition_store_fulfillment",
  "transition_store_fulfillment_idempotent",
  "transition_store_fulfillment_with_notification",
] as const satisfies ReadonlyArray<keyof Database["public"]["Functions"]>;

const releaseFunctions = [
  "get_app_schema_version",
] as const satisfies ReadonlyArray<keyof Database["public"]["Functions"]>;

const orderCreationArguments = [
  "p_idempotency_key",
  "p_request_fingerprint",
] as const satisfies ReadonlyArray<keyof Database["public"]["Functions"]["create_order"]["Args"]>;

const productTemplateFields = [
  "base_model",
  "fixed_attributes",
  "editable_attributes",
  "manufacturing_rules",
] as const satisfies ReadonlyArray<keyof Tables<"product_templates">>;

const manufacturingProfileFields = [
  "shop_id",
  "equipment",
  "materials",
  "process",
  "limitations",
] as const satisfies ReadonlyArray<keyof Tables<"manufacturing_profiles">>;

const designSessionFields = [
  "user_id",
  "template_id",
  "input",
  "ai_strategy",
  "final_design",
  "manufacturing_validation",
] as const satisfies ReadonlyArray<keyof Tables<"design_sessions">>;

const displayGenerationSessionFields = [
  "user_id",
  "work_key",
  "subject_kind",
  "status",
  "generation_ids",
  "expires_at",
] as const satisfies ReadonlyArray<keyof Tables<"display_generation_sessions">>;

const generationAdmissionFields = [
  "generation_id",
  "user_id",
  "request_kind",
  "created_at",
] as const satisfies ReadonlyArray<keyof Tables<"ai_generation_admissions">>;

const contentSafetyFields = [
  "request_id",
  "request_type",
  "stage",
  "decision",
  "policy_version",
  "categories",
  "rule_ids",
  "input_fingerprint",
] as const satisfies ReadonlyArray<keyof Tables<"ai_content_safety_events">>;

const generationCostFields = [
  "generation_id",
  "attempt_count",
  "provider_invoked",
  "provider_request_id",
  "estimated_cost_micros",
  "status",
] as const satisfies ReadonlyArray<keyof Tables<"generation_cost_events">>;

const generationAdmissionFunctions = [
  "admit_new_ai_generation_job",
  "admit_retry_ai_generation_job",
] as const satisfies ReadonlyArray<keyof Database["public"]["Functions"]>;

const displayGenerationFunctions = [
  "reserve_display_generation_angle",
  "release_display_generation_angle",
] as const satisfies ReadonlyArray<keyof Database["public"]["Functions"]>;

const workerHeartbeatFields = [
  "worker_id",
  "status",
  "heartbeat_at",
  "current_job_id",
  "processed_count",
  "failed_count",
] as const satisfies ReadonlyArray<keyof Tables<"ai_worker_heartbeats">>;

const operationsFunctions = [
  "get_ai_operations_snapshot",
  "cleanup_expired_ai_operational_data",
] as const satisfies ReadonlyArray<keyof Database["public"]["Functions"]>;

describe("database contract", () => {
  it("tracks the multistore fulfillment migration in generated client types", () => {
    const migration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260722140820_multistore_fulfillment_inventory_restore.sql",
      ),
      "utf8",
    );

    expect(migration).toContain("create table if not exists public.order_fulfillments");
    expect(fulfillmentFields).toContain("store_id");
    expect(orderItemFulfillmentFields).toContain("fulfillment_id");
    expect(fulfillmentFunctions).toContain("transition_store_fulfillment");
  });

  it("keeps order creation replay-safe and server-only", () => {
    const migration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260726085125_add_order_creation_idempotency.sql",
      ),
      "utf8",
    );

    expect(migration).toContain("create table if not exists private.order_creation_idempotency");
    expect(migration).toContain("primary key (user_id, idempotency_key)");
    expect(migration).toContain("pg_catalog.pg_advisory_xact_lock");
    expect(migration).toContain("pg_catalog.hashtextextended");
    expect(migration).toContain("ORDER_IDEMPOTENCY_CONFLICT");
    expect(migration).toContain("return v_existing_order_id");
    expect(migration).toContain("security invoker");
    expect(migration).toContain("to service_role");
    expect(migration).not.toMatch(/grant\s+execute[\s\S]+to\s+(anon|authenticated)/i);
    expect(orderCreationArguments).toContain("p_idempotency_key");
    expect(orderCreationArguments).toContain("p_request_fingerprint");
  });

  it("keeps platform and store transition notifications inside the RPC transaction", () => {
    const migration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260726110933_atomic_order_transition_notifications.sql",
      ),
      "utf8",
    );
    const orderRoutes = readFileSync(
      path.resolve(process.cwd(), "server/routes/orders.mjs"),
      "utf8",
    );

    expect(migration).toContain("transition_order_with_notification");
    expect(migration).toContain("transition_store_fulfillment_with_notification");
    expect(migration.match(/insert into public\.notifications/g)).toHaveLength(2);
    expect(migration.match(/security invoker/g)).toHaveLength(2);
    expect(migration.match(/set search_path = ''/g)).toHaveLength(2);
    expect(migration).toContain("from public, anon, authenticated, service_role");
    expect(migration).toContain("to service_role");
    expect(migration).not.toMatch(/grant\s+execute[\s\S]+to\s+(anon|authenticated)/i);
    expect(fulfillmentFunctions).toContain("transition_order_with_notification");
    expect(fulfillmentFunctions).toContain(
      "transition_store_fulfillment_with_notification",
    );
    expect(orderRoutes).not.toMatch(
      /supabaseRequest\("notifications",\s*\{\s*method:\s*"POST"/,
    );
  });

  it("keeps order action replay records private and transaction-scoped", () => {
    const migration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260726113553_add_order_action_idempotency.sql",
      ),
      "utf8",
    );
    const orderRoutes = readFileSync(
      path.resolve(process.cwd(), "server/routes/orders.mjs"),
      "utf8",
    );

    expect(migration).toContain("private.order_action_idempotency");
    expect(migration).toContain("primary key (actor_id, idempotency_key)");
    expect(migration).toContain("pg_catalog.pg_advisory_xact_lock");
    expect(migration).toContain("ORDER_ACTION_IDEMPOTENCY_CONFLICT");
    expect(migration).toContain("num_nonnulls(order_id, fulfillment_id) = 1");
    expect(migration).toContain("public.transition_order_with_notification");
    expect(migration).toContain(
      "public.transition_store_fulfillment_with_notification",
    );
    expect(migration).toContain("security invoker");
    expect(migration).toContain("from public, anon, authenticated, service_role");
    expect(migration).not.toMatch(/grant\s+execute[\s\S]+to\s+(anon|authenticated)/i);
    expect(fulfillmentFunctions).toContain("transition_order_idempotent");
    expect(fulfillmentFunctions).toContain(
      "transition_store_fulfillment_idempotent",
    );
    expect(orderRoutes).toContain('rpc/transition_order_idempotent');
    expect(orderRoutes).toContain('rpc/transition_store_fulfillment_idempotent');
  });

  it("requires the newest migration to expose the current remote schema version", () => {
    const migrationDirectory = path.resolve(process.cwd(), "supabase/migrations");
    const migrationNames = readdirSync(migrationDirectory)
      .filter(name => /^\d{14}_[a-z0-9_]+\.sql$/u.test(name))
      .sort();
    const latestMigration = migrationNames.at(-1);
    expect(latestMigration).toBeTruthy();

    const migration = readFileSync(
      path.resolve(migrationDirectory, latestMigration!),
      "utf8",
    );
    expect(migration).toContain("create or replace function public.get_app_schema_version()");
    expect(migration).toContain("supabase_migrations.schema_migrations");
    expect(migration).toContain("pg_catalog.max(migration.version)::text");
    expect(migration).toContain("security definer");
    expect(migration).toContain("set search_path = ''");
    expect(migration).toContain("from public, anon, authenticated, service_role");
    expect(migration).toContain("to service_role");
    expect(migration).not.toMatch(/grant\s+execute[\s\S]+to\s+(anon|authenticated)/i);
    expect(releaseFunctions).toContain("get_app_schema_version");
  });

  it("tracks the product design intelligence migration in client types", () => {
    const migration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260724234803_product_design_intelligence.sql",
      ),
      "utf8",
    );

    expect(migration).toContain("create table if not exists public.product_templates");
    expect(migration).toContain("alter table public.design_sessions enable row level security");
    expect(productTemplateFields).toContain("manufacturing_rules");
    expect(manufacturingProfileFields).toContain("limitations");
    expect(designSessionFields).toContain("manufacturing_validation");
  });

  it("keeps product template reads in one permissive RLS policy", () => {
    const migration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260724235009_consolidate_product_template_select_rls.sql",
      ),
      "utf8",
    );

    expect(migration).toContain('drop policy if exists "public reads active product templates"');
    expect(migration).toContain('create policy "read active or owned product templates"');
    expect(migration).toContain("status = 'active'");
    expect(migration).toContain("managed_store.owner_id = (select auth.uid())");
  });

  it("uses a least-privilege helper for cross-table store ownership checks", () => {
    const migration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260726015225_fix_store_owner_rls_privileges.sql",
      ),
      "utf8",
    );

    expect(migration).toContain(
      "create or replace function public.current_user_owns_active_store",
    );
    expect(migration).toContain("security definer");
    expect(migration).toContain("set search_path = ''");
    expect(migration).toContain("owned_store.owner_id = (select auth.uid())");
    expect(migration).toContain(
      "public.current_user_owns_active_store(order_fulfillments.store_id)",
    );
    expect(migration).toContain(
      "public.current_user_owns_active_store(order_items.store_id)",
    );
    expect(migration).toContain(
      "public.current_user_owns_active_store(manufacturing_profiles.shop_id)",
    );
    expect(migration).not.toMatch(/grant\s+select\s*\([^)]*owner_id/is);
  });

  it("moves the store-ownership helper outside the exposed API schema", () => {
    const migration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260726015443_move_store_owner_rls_helper_private.sql",
      ),
      "utf8",
    );

    expect(migration).toContain("create schema if not exists private");
    expect(migration).toContain(
      "create or replace function private.current_user_owns_active_store",
    );
    expect(migration).toContain("security definer");
    expect(migration).toContain("set search_path = ''");
    expect(migration).toContain(
      "private.current_user_owns_active_store(order_fulfillments.store_id)",
    );
    expect(migration).toContain(
      "drop function public.current_user_owns_active_store(uuid)",
    );
    expect(migration).not.toMatch(/grant\s+select\s*\([^)]*owner_id/is);
  });

  it("enforces one current merchant template per store product", () => {
    const migration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260725012309_enforce_one_template_per_store_product.sql",
      ),
      "utf8",
    );

    expect(migration).toContain("create unique index if not exists product_templates_store_product_unique_idx");
    expect(migration).toContain("on public.product_templates(store_id, product_id)");
    expect(migration).toContain("where store_id is not null");
    expect(migration).toContain("and product_id is not null");
  });

  it("seeds an isolated and explicitly labelled AI design test catalog", () => {
    const migration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260725014947_seed_ai_design_test_store_catalog.sql",
      ),
      "utf8",
    );

    expect(migration).toContain("platform-ai-design-test-store");
    expect(migration).toContain("TEST-AI-TEE-001");
    expect(migration).toContain("TEST-AI-SKI-001");
    expect(migration).toContain("TEST-AI-PENDANT-001");
    expect(migration).toContain('"is_test_data": true');
    expect(migration).toContain("仅用于测试数据，不代表真实工厂产能");
    expect(migration).toContain("ISO 811:2018");
    expect(migration).toContain("ISO 9202:2026");
    expect(migration).toContain("on conflict (sku) do update");
    expect(migration).not.toMatch(
      /'[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'/i,
    );
  });

  it("keeps AI working assets private and server-managed", () => {
    const migration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260725032011_harden_ai_assets_private.sql",
      ),
      "utf8",
    );
    const referenceMigration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260725032349_normalize_ai_asset_references.sql",
      ),
      "utf8",
    );

    expect(migration).toContain("public = false");
    expect(migration).toContain("file_size_limit = 10485760");
    expect(migration).toContain('drop policy if exists "users upload generated assets"');
    expect(migration).toContain('drop policy if exists "users update own generated assets"');
    expect(migration).toContain('drop policy if exists "users delete own generated assets"');
    expect(migration).not.toContain("create policy");
    expect(referenceMigration).toContain("'storage://ai-assets/'");
    expect(referenceMigration).toContain("update public.generation_jobs");
    expect(referenceMigration).toContain("update public.design_sessions");
    expect(referenceMigration).toContain("update public.creation_projects");
  });

  it("tracks resumable generation worker state in the database", () => {
    const migration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260725053526_harden_generation_job_queue.sql",
      ),
      "utf8",
    );

    expect(migration).toContain("attempt_count integer");
    expect(migration).toContain("cancel_requested_at timestamptz");
    expect(migration).toContain("generation_jobs_status_check");
    expect(migration).toContain("generation_jobs_queue_created_idx");
    expect(migration).toContain("'cancel_requested'");
    expect(migration).toContain("'cancelled'");
  });

  it("atomically admits AI jobs and keeps server-only cost events", () => {
    const migration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260725063033_add_ai_generation_admission_and_cost_audit.sql",
      ),
      "utf8",
    );

    expect(migration).toContain("create table if not exists public.ai_generation_admissions");
    expect(migration).toContain("create table if not exists public.generation_cost_events");
    expect(migration).toContain("pg_catalog.pg_advisory_xact_lock");
    expect(migration).toContain("security invoker");
    expect(migration).toContain("set search_path = ''");
    expect(migration).toContain("AI_DAILY_QUOTA_EXCEEDED");
    expect(migration).toContain("AI_ACTIVE_LIMIT_EXCEEDED");
    expect(migration).toContain("AI_REQUEST_TOO_FAST");
    expect(migration).toContain("alter table public.ai_generation_admissions enable row level security");
    expect(migration).toContain("alter table public.generation_cost_events enable row level security");
    expect(migration).toContain("from public, anon, authenticated");
    expect(generationAdmissionFields).toContain("request_kind");
    expect(generationCostFields).toContain("estimated_cost_micros");
    expect(generationAdmissionFunctions).toContain("admit_retry_ai_generation_job");
  });

  it("keeps content safety audit events private and privacy-minimized", () => {
    const migration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260725064802_add_ai_content_safety_audit.sql",
      ),
      "utf8",
    );

    expect(migration).toContain("create table if not exists public.ai_content_safety_events");
    expect(migration).toContain("alter table public.ai_content_safety_events enable row level security");
    expect(migration).toContain("revoke all on public.ai_content_safety_events from public, anon, authenticated");
    expect(migration).toContain("grant all privileges on public.ai_content_safety_events to service_role");
    expect(migration).toContain("input_fingerprint");
    expect(migration).not.toMatch(/\bprompt\s+text\b/);
    expect(contentSafetyFields).toContain("rule_ids");
    expect(contentSafetyFields).toContain("input_fingerprint");
  });

  it("keeps three-view recovery server-only and concurrency-safe", () => {
    const migration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260725074327_add_display_generation_sessions.sql",
      ),
      "utf8",
    );

    expect(migration).toContain("create table if not exists public.display_generation_sessions");
    expect(migration).toContain("alter table public.display_generation_sessions enable row level security");
    expect(migration).toContain("revoke all on public.display_generation_sessions");
    expect(migration).toContain("security invoker");
    expect(migration).toContain("set search_path = ''");
    expect(migration).toContain("for update");
    expect(migration).toContain("reserve_display_generation_angle");
    expect(migration).toContain("release_display_generation_angle");
    expect(migration).not.toMatch(/\b(reference_image|prompt)\b\s+text/);
    expect(displayGenerationSessionFields).toContain("generation_ids");
    expect(displayGenerationSessionFields).toContain("expires_at");
    expect(displayGenerationFunctions).toContain("reserve_display_generation_angle");
  });

  it("keeps worker monitoring and cleanup server-only", () => {
    const migration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260725081804_add_ai_worker_operations.sql",
      ),
      "utf8",
    );
    const indexMigration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260725082330_add_worker_heartbeat_job_index.sql",
      ),
      "utf8",
    );

    expect(migration).toContain("create table if not exists public.ai_worker_heartbeats");
    expect(migration).toContain("alter table public.ai_worker_heartbeats enable row level security");
    expect(migration).toContain("revoke all on public.ai_worker_heartbeats");
    expect(migration).toContain("security invoker");
    expect(migration).toContain("set search_path = ''");
    expect(migration).toContain("cron.schedule");
    expect(migration).toContain("cleanup_expired_ai_operational_data");
    expect(migration).not.toMatch(/grant\s+execute[\s\S]+to\s+(anon|authenticated)/i);
    expect(indexMigration).toContain("ai_worker_heartbeats_current_job_idx");
    expect(workerHeartbeatFields).toContain("heartbeat_at");
    expect(operationsFunctions).toContain("get_ai_operations_snapshot");
  });

  it("keeps legacy Data API grants explicit and least-privileged", () => {
    const migration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260725101053_harden_legacy_data_api_privileges.sql",
      ),
      "utf8",
    )
      .replace(/--.*$/gm, "")
      .replace(/\s+/g, " ")
      .toLowerCase();

    expect(migration).toContain(
      "alter default privileges for role postgres in schema public revoke all privileges on tables from anon, authenticated",
    );
    expect(migration).toContain(
      "revoke all privileges on all tables in schema public from anon, authenticated",
    );
    expect(migration).toContain(
      "grant select, insert, update, delete on table public.profiles, public.creation_projects, public.display_scenes, public.favorites, public.cart_items, public.addresses to authenticated",
    );
    expect(migration).toContain(
      "grant select on table public.generation_jobs, public.creation_assets, public.orders, public.order_items, public.order_fulfillments, public.payments, public.design_sessions to authenticated",
    );
    expect(migration).toContain(
      "foreach forbidden_privilege in array array['truncate', 'references', 'trigger']",
    );
    expect(migration).not.toMatch(
      /grant\s+(all|truncate|references|trigger)[\s\S]*\sto\s+(anon|authenticated)/,
    );
  });
});
