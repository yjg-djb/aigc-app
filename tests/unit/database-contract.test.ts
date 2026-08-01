import { readFileSync } from "node:fs";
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
  "production_stage",
  "consumer_note",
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
  "transition_store_fulfillment_stage_idempotent",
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
  "quality_checks",
] as const satisfies ReadonlyArray<keyof Tables<"manufacturing_profiles">>;

const productCategoryFields = [
  "parent_id",
  "allows_products",
  "status",
  "manufacturing_requirements",
] as const satisfies ReadonlyArray<keyof Tables<"product_categories">>;

const categoryAttributeFields = [
  "category_id",
  "layer",
  "value_type",
  "required",
  "options",
  "applies_to_descendants",
] as const satisfies ReadonlyArray<keyof Tables<"category_attributes">>;

const layeredProductFields = [
  "category_id",
  "catalog_attributes",
] as const satisfies ReadonlyArray<keyof Tables<"products">>;

const governedProductFields = [
  "governance_reason",
  "governed_at",
  "governed_by",
] as const satisfies ReadonlyArray<keyof Tables<"products">>;

const platformGovernanceFunctions = [
  "change_platform_admin_role_idempotent",
  "review_product_versions_batch_idempotent",
  "submit_product_governance_appeal_idempotent",
  "transition_product_governance_idempotent",
] as const satisfies ReadonlyArray<keyof Database["public"]["Functions"]>;

const productVariantMerchandisingFields = [
  "image_url",
  "barcode",
  "weight_grams",
  "updated_at",
  "low_stock_threshold",
  "manufacturing_spec",
] as const satisfies ReadonlyArray<keyof Tables<"product_variants">>;

const inventoryMovementFields = [
  "store_id",
  "product_id",
  "variant_id",
  "previous_stock",
  "new_stock",
  "delta",
  "source",
  "created_at",
] as const satisfies ReadonlyArray<keyof Tables<"inventory_movements">>;

const productReviewVersionFields = [
  "product_id",
  "store_id",
  "version",
  "base_version_id",
  "status",
  "snapshot",
  "submitted_at",
  "reviewed_at",
] as const satisfies ReadonlyArray<keyof Tables<"product_review_versions">>;

const reviewProductVersionArguments = [
  "p_product_id",
  "p_review_version_id",
  "p_decision",
  "p_reason",
  "p_admin_id",
] as const satisfies ReadonlyArray<keyof Database["public"]["Functions"]["review_product_version"]["Args"]>;

const merchantCatalogTaskFields = [
  "store_id",
  "deployment_scope",
  "task_type",
  "status",
  "processed_items",
  "rollback_supported",
  "rollback_deadline",
  "idempotency_key",
  "request_fingerprint",
  "lease_owner",
  "lease_expires_at",
  "next_attempt_at",
] as const satisfies ReadonlyArray<keyof Tables<"merchant_catalog_tasks">>;

const merchantCatalogTaskItemFields = [
  "task_id",
  "target_type",
  "before_value",
  "after_value",
  "source_row",
  "source_data",
  "error_message",
  "attempt_count",
  "processing_started_at",
] as const satisfies ReadonlyArray<keyof Tables<"merchant_catalog_task_items">>;

const catalogTaskWorkerFunctions = [
  "claim_merchant_catalog_task",
] as const satisfies ReadonlyArray<keyof Database["public"]["Functions"]>;

const catalogTaskClaimArguments = [
  "p_worker_id",
  "p_deployment_scope",
  "p_lease_seconds",
] as const satisfies ReadonlyArray<
  keyof Database["public"]["Functions"]["claim_merchant_catalog_task"]["Args"]
>;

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
  "deployment_scope",
  "status",
  "heartbeat_at",
  "current_job_id",
  "processed_count",
  "failed_count",
] as const satisfies ReadonlyArray<keyof Tables<"ai_worker_heartbeats">>;

const operationsFunctions = [
  "get_ai_operations_snapshot",
  "get_ai_operations_snapshot_for_scope",
  "cleanup_expired_ai_operational_data",
] as const satisfies ReadonlyArray<keyof Database["public"]["Functions"]>;

const generationJobDeploymentFields = [
  "deployment_scope",
] as const satisfies ReadonlyArray<keyof Tables<"generation_jobs">>;

const afterSaleRequestFields = [
  "order_id",
  "fulfillment_id",
  "user_id",
  "store_id",
  "request_type",
  "status",
  "requested_amount",
  "approved_amount",
  "return_tracking_no",
  "replacement_tracking_no",
  "response_due_at",
  "refund_reference",
  "version",
] as const satisfies ReadonlyArray<keyof Tables<"after_sale_requests">>;

const afterSaleEventFields = [
  "request_id",
  "actor_role",
  "action",
  "from_status",
  "to_status",
  "created_at",
] as const satisfies ReadonlyArray<keyof Tables<"after_sale_events">>;

const afterSaleFunctions = [
  "create_after_sale_request_idempotent",
  "transition_after_sale_request_idempotent",
  "transition_after_sale_operation_idempotent",
  "apply_payment_refund_provider_result",
  "claim_payment_refund_retry",
] as const satisfies ReadonlyArray<keyof Database["public"]["Functions"]>;

const paymentRefundFields = [
  "after_sale_id",
  "amount",
  "status",
  "attempt_count",
  "deployment_scope",
  "max_attempts",
  "next_retry_at",
  "lease_expires_at",
  "provider_refund_id",
] as const satisfies ReadonlyArray<keyof Tables<"payment_refunds">>;

const paymentRefundEventFields = [
  "refund_id",
  "source_event_key",
  "event_type",
  "signature_verified",
] as const satisfies ReadonlyArray<keyof Tables<"payment_refund_events">>;

const settlementEntryFields = [
  "store_id",
  "order_id",
  "fulfillment_id",
  "entry_type",
  "amount",
  "available_at",
  "source_event_key",
] as const satisfies ReadonlyArray<keyof Tables<"store_settlement_entries">>;

const settlementStoreFields = [
  "commission_rate",
  "settlement_delay_days",
] as const satisfies ReadonlyArray<keyof Tables<"stores">>;

const settlementBatchFields = [
  "store_id",
  "batch_no",
  "cutoff_at",
  "entry_count",
  "payable_amount",
  "status",
  "payout_reference",
  "idempotency_key",
] as const satisfies ReadonlyArray<keyof Tables<"store_settlement_batches">>;

const settlementBatchFunctions = [
  "create_store_settlement_batch",
  "transition_store_settlement_batch",
] as const satisfies ReadonlyArray<keyof Database["public"]["Functions"]>;

describe("database contract", () => {
  it("tracks store-scoped after-sales, immutable history and platform refund confirmation", () => {
    const migration = readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20260728235930_add_after_sales_workflow.sql"),
      "utf8",
    );
    expect(migration).toContain("create table if not exists public.after_sale_requests");
    expect(migration).toContain("create table if not exists public.after_sale_events");
    expect(migration).toContain("create table if not exists private.after_sale_idempotency");
    expect(migration).toContain("approved_pending_refund");
    expect(migration).toContain("refund_confirmed");
    expect(migration).toContain("transition_after_sale_request_idempotent");
    expect(migration).toContain("after_sale_events_immutable_trigger");
    expect(afterSaleRequestFields).toContain("fulfillment_id");
    expect(afterSaleRequestFields).toContain("approved_amount");
    expect(afterSaleEventFields).toContain("from_status");
    expect(afterSaleFunctions).toContain("transition_after_sale_request_idempotent");
  });

  it("tracks return logistics, deadlines and durable refund results", () => {
    const migration = readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20260729003000_add_after_sale_logistics_and_refund_ledger.sql"),
      "utf8",
    );
    expect(migration).toContain("create table if not exists public.payment_refunds");
    expect(migration).toContain("create table if not exists public.payment_refund_events");
    expect(migration).toContain("transition_after_sale_operation_idempotent");
    expect(migration).toContain("payment_refund_events_immutable_trigger");
    expect(afterSaleRequestFields).toContain("return_tracking_no");
    expect(afterSaleRequestFields).toContain("response_due_at");
    expect(afterSaleFunctions).toContain("transition_after_sale_operation_idempotent");
    expect(paymentRefundFields).toContain("attempt_count");
    expect(paymentRefundEventFields).toContain("signature_verified");
  });

  it("tracks immutable merchant settlements and explicit commission policy", () => {
    const migration = readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20260729013000_add_store_settlement_ledger.sql"),
      "utf8",
    );
    expect(migration).toContain("create table if not exists public.store_settlement_entries");
    expect(migration).toContain("store_settlement_entries_immutable_trigger");
    expect(migration).toContain("order_fulfillment_settlement_trigger");
    expect(migration).toContain("payment_refund_settlement_trigger");
    expect(settlementEntryFields).toContain("source_event_key");
    expect(settlementStoreFields).toContain("commission_rate");
  });

  it("applies verified provider refund evidence through one service-only transaction", () => {
    const migration = readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20260729023000_add_verified_refund_provider_results.sql"),
      "utf8",
    );
    expect(migration).toContain("apply_payment_refund_provider_result");
    expect(migration).toContain("provider_webhook");
    expect(migration).toContain("payment_refunds_provider_refund_unique_idx");
    expect(migration).toContain("claim_payment_refund_retry");
    expect(migration).toContain("for update skip locked");
    expect(migration).toContain("payment_refunds_retry_queue_idx");
    expect(migration).toContain("security definer");
    expect(migration).toContain("from public, anon, authenticated");
    expect(afterSaleFunctions).toContain("apply_payment_refund_provider_result");
    expect(afterSaleFunctions).toContain("claim_payment_refund_retry");
    expect(paymentRefundFields).toContain("next_retry_at");
  });

  it("freezes payable ledger entries into dual-control settlement batches", () => {
    const migration = readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20260729030000_add_store_settlement_batches.sql"),
      "utf8",
    );
    expect(migration).toContain("create table if not exists public.store_settlement_batches");
    expect(migration).toContain("create table if not exists public.store_settlement_batch_entries");
    expect(migration).toContain("create table if not exists public.store_settlement_batch_events");
    expect(migration).toContain("SETTLEMENT_BATCH_SELF_APPROVAL_FORBIDDEN");
    expect(migration).toContain("store_settlement_batch_entries_immutable_trigger");
    expect(migration).toContain("for update");
    expect(settlementBatchFields).toContain("payable_amount");
    expect(settlementBatchFunctions).toContain("transition_store_settlement_batch");
  });

  it("reconciles provider statements and applies only dual-reviewed ledger adjustments", () => {
    const migration = readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20260729040000_add_settlement_reconciliation.sql"),
      "utf8",
    );
    expect(migration).toContain("create table if not exists public.settlement_reconciliation_imports");
    expect(migration).toContain("create table if not exists public.settlement_reconciliation_items");
    expect(migration).toContain("create table if not exists public.settlement_adjustments");
    expect(migration).toContain("settlement_reconciliation_items_immutable_trigger");
    expect(migration).toContain("SETTLEMENT_ADJUSTMENT_SELF_APPROVAL_FORBIDDEN");
    expect(migration).toContain("'reconciliation-adjustment:' || v_adjustment.id::text");
    expect(migration).toContain("v_adjustment.requested_by = p_actor_id");
  });

  it("separates fulfillment note audiences and records detailed production nodes", () => {
    const migration = readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20260729050000_add_fulfillment_production_workflow.sql"),
      "utf8",
    );
    expect(migration).toContain("add column if not exists production_stage");
    expect(migration).toContain("add column if not exists consumer_note");
    expect(migration).toContain("create table if not exists public.fulfillment_production_events");
    expect(migration).toContain("create table if not exists public.fulfillment_notes");
    expect(migration).toContain("create table if not exists public.merchant_fulfillment_tasks");
    expect(migration).toContain("fulfillment_notes_immutable_trigger");
    expect(migration).toContain("transition_store_fulfillment_stage_idempotent");
    expect(fulfillmentFields).toContain("production_stage");
    expect(fulfillmentFields).toContain("consumer_note");
    expect(fulfillmentFunctions).toContain("transition_store_fulfillment_stage_idempotent");
  });

  it("enforces scoped platform roles and immutable merchant governance history", () => {
    const migration = readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20260729060000_add_platform_admin_rbac_and_store_governance.sql"),
      "utf8",
    );
    expect(migration).toContain("create table if not exists public.platform_admin_role_assignments");
    expect(migration).toContain("create table if not exists public.platform_admin_audit_events");
    expect(migration).toContain("create table if not exists public.store_governance_events");
    expect(migration).toContain("platform_admin_audit_events_immutable_trigger");
    expect(migration).toContain("store_governance_events_immutable_trigger");
    expect(migration).toContain("transition_store_governance_idempotent");
    expect(migration).toContain("STORE_GOVERNANCE_IDEMPOTENCY_CONFLICT");
  });

  it("tracks administrator lifecycle, batch review, forced offline products, and merchant appeals", () => {
    const migration = readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20260729070000_add_platform_role_and_product_governance.sql"),
      "utf8",
    );
    expect(migration).toContain("change_platform_admin_role_idempotent");
    expect(migration).toContain("不能撤销最后一名有效超级管理员");
    expect(migration).toContain("review_product_versions_batch_idempotent");
    expect(migration).toContain("create table if not exists public.product_governance_appeals");
    expect(migration).toContain("product_governance_events_immutable_trigger");
    expect(migration).toContain("submit_product_governance_appeal_idempotent");
    expect(governedProductFields).toContain("governance_reason");
    expect(platformGovernanceFunctions).toContain("transition_product_governance_idempotent");
  });

  it("enforces merchant qualification expiry across governance and checkout", () => {
    const migration = readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20260729080000_add_store_qualification_lifecycle.sql"),
      "utf8",
    );
    expect(migration).toContain("update_store_qualification_idempotent");
    expect(migration).toContain("STORE_QUALIFICATION_IDEMPOTENCY_CONFLICT");
    expect(migration).toContain("stores_activation_qualification_trigger");
    expect(migration).toContain("order_items_store_qualification_trigger");
    expect(migration).toContain("STORE_QUALIFICATION_EXPIRED");
  });

  it("tracks content reports, manual review, hiding, and appeals with immutable history", () => {
    const migration = readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20260729090000_add_content_safety_center.sql"),
      "utf8",
    );
    expect(migration).toContain("create table if not exists public.content_comments");
    expect(migration).toContain("create table if not exists public.content_reports");
    expect(migration).toContain("create table if not exists public.content_moderation_appeals");
    expect(migration).toContain("content_moderation_events_immutable_trigger");
    expect(migration).toContain("submit_content_report_idempotent");
    expect(migration).toContain("submit_content_appeal_idempotent");
    expect(migration).toContain("transition_content_moderation_idempotent");
    expect(migration).toContain("platform.content.moderate");
  });

  it("tracks the category tree and layered product attribute schema", () => {
    const migration = readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20260728170000_add_product_category_schema.sql"),
      "utf8",
    );
    expect(migration).toContain("create table if not exists public.product_categories");
    expect(migration).toContain("create table if not exists public.category_attributes");
    expect(productCategoryFields).toContain("parent_id");
    expect(categoryAttributeFields).toContain("layer");
    expect(layeredProductFields).toContain("catalog_attributes");
  });

  it("tracks complete merchant SKU merchandising fields", () => {
    const migration = readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20260728190000_add_product_variant_merchandising.sql"),
      "utf8",
    );
    expect(migration).toContain("add column if not exists image_url");
    expect(migration).toContain("add column if not exists barcode");
    expect(migration).toContain("add column if not exists weight_grams");
    expect(migration).toContain("product_variants_barcode_unique_idx");
    expect(productVariantMerchandisingFields).toContain("updated_at");
  });

  it("binds category manufacturing rules to profiles, SKUs, templates, and review evidence", () => {
    const migration = readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20260728234500_bind_manufacturing_constraints.sql"),
      "utf8",
    );
    expect(migration).toContain("add column if not exists manufacturing_requirements");
    expect(migration).toContain("add column if not exists quality_checks");
    expect(migration).toContain("add column if not exists manufacturing_spec");
    expect(migration).toContain("resolve_category_manufacturing_requirements");
    expect(migration).toContain("product_templates_enforce_manufacturing_binding");
    expect(migration).toContain("product_variants_deactivate_template_content_update");
    expect(migration).toContain("'manufacturing_spec', variant.manufacturing_spec");
    expect(manufacturingProfileFields).toContain("quality_checks");
    expect(productCategoryFields).toContain("manufacturing_requirements");
    expect(productVariantMerchandisingFields).toContain("manufacturing_spec");
  });

  it("tracks durable merchant catalog tasks and guarded rollback evidence", () => {
    const migration = readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20260728203000_add_merchant_catalog_tasks.sql"),
      "utf8",
    );
    expect(migration).toContain("create table if not exists public.merchant_catalog_tasks");
    expect(migration).toContain("create table if not exists public.merchant_catalog_task_items");
    expect(migration).toContain("rollback_deadline");
    expect(migration).toContain("deployment_scope text");
    expect(migration).toContain("revoke all on public.merchant_catalog_tasks");
    expect(merchantCatalogTaskFields).toContain("deployment_scope");
    expect(merchantCatalogTaskFields).toContain("rollback_supported");
    expect(merchantCatalogTaskItemFields).toContain("before_value");
  });

  it("extends catalog tasks with row-level product import evidence", () => {
    const migration = readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20260728233000_add_product_import_tasks.sql"),
      "utf8",
    );
    expect(migration).toContain("'product_import'");
    expect(migration).toContain("add column if not exists source_row");
    expect(migration).toContain("add column if not exists source_data");
    expect(migration).toContain("merchant_catalog_task_items_source_row_idx");
    expect(merchantCatalogTaskItemFields).toContain("source_row");
    expect(merchantCatalogTaskItemFields).toContain("source_data");
  });

  it("leases catalog task chunks to background workers with retry and idempotency evidence", () => {
    const migration = readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20260728235500_add_catalog_task_worker_leases.sql"),
      "utf8",
    );
    expect(migration).toContain("add column if not exists idempotency_key");
    expect(migration).toContain("add column if not exists lease_owner");
    expect(migration).toContain("'retry_wait'");
    expect(migration).toContain("for update skip locked");
    expect(migration).toContain("task.deployment_scope = v_deployment_scope");
    expect(migration).toContain(
      "merchant_catalog_tasks(deployment_scope, store_id, idempotency_key)",
    );
    expect(migration).toContain("create or replace function public.claim_merchant_catalog_task");
    expect(migration).toContain("revoke all on function public.claim_merchant_catalog_task");
    expect(merchantCatalogTaskFields).toContain("request_fingerprint");
    expect(merchantCatalogTaskItemFields).toContain("processing_started_at");
    expect(catalogTaskWorkerFunctions).toContain("claim_merchant_catalog_task");
    expect(catalogTaskClaimArguments).toContain("p_deployment_scope");
  });

  it("tracks SKU thresholds and an immutable inventory movement ledger", () => {
    const migration = readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20260728220000_add_inventory_alerts_and_ledger.sql"),
      "utf8",
    );
    expect(migration).toContain("add column if not exists low_stock_threshold");
    expect(migration).toContain("create table if not exists public.inventory_movements");
    expect(migration).toContain("product_variant_inventory_movement_trigger");
    expect(migration).toContain("before update or delete on public.inventory_movements");
    expect(migration).toContain("revoke update, delete on public.inventory_movements from service_role");
    expect(productVariantMerchandisingFields).toContain("low_stock_threshold");
    expect(inventoryMovementFields).toContain("delta");
  });

  it("tracks immutable product review snapshots and exact-version decisions", () => {
    const migration = readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20260728230000_add_product_review_versions.sql"),
      "utf8",
    );
    expect(migration).toContain("create table if not exists public.product_review_versions");
    expect(migration).toContain("build_product_review_snapshot");
    expect(migration).toContain("products_capture_review_version_trigger");
    expect(migration).toContain("product_variants_review_lock_content_update");
    expect(migration).toContain("product_templates_review_lock_content_update");
    expect(migration).toContain("Product review snapshot evidence is immutable");
    expect(migration).toContain("review_product_version");
    expect(productReviewVersionFields).toContain("snapshot");
    expect(reviewProductVersionArguments).toContain("p_review_version_id");
  });

  it("keeps trigger-only security-definer functions out of the public RPC surface", () => {
    const migration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260728235900_harden_new_trigger_function_privileges.sql",
      ),
      "utf8",
    );
    const triggerFunctions = [
      "capture_inventory_movement",
      "prevent_inventory_movement_mutation",
      "capture_product_review_version",
      "prevent_review_asset_mutation",
      "prevent_reviewed_product_mutation",
      "protect_product_review_evidence",
      "deactivate_templates_for_manufacturing_change",
      "enforce_product_template_manufacturing_binding",
    ];

    for (const functionName of triggerFunctions) {
      expect(migration).toContain(`revoke all on function public.${functionName}()`);
    }
    expect(migration.match(/from public, anon, authenticated;/g)).toHaveLength(
      triggerFunctions.length,
    );
  });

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
    expect(orderRoutes).toContain('rpc/transition_store_fulfillment_stage_idempotent');
  });

  it("exposes the current remote schema version without client access", () => {
    const migration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260726122140_read_current_migration_version.sql",
      ),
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

  it("keeps seeded catalog URLs aligned with optimized public assets", () => {
    const migration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260727165134_update_fashion_catalog_webp_urls.sql",
      ),
      "utf8",
    );

    expect(migration).toContain("TEST-AI-TEE-001");
    expect(migration).toContain("TEST-AI-SKI-001");
    expect(migration).toContain(
      "/product-assets/fashion-collection/tee-arc-white.webp",
    );
    expect(migration).toContain(
      "/product-assets/fashion-collection/ski-polar-glacier.webp",
    );
    expect(migration).toContain("jsonb_array_elements_text");
    expect(migration).not.toMatch(/alter\s+table/i);
    expect(migration).not.toMatch(/create\s+policy/i);
    expect(migration).not.toMatch(/grant\s+/i);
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

  it("isolates Worker heartbeats and generation queues by deployment", () => {
    const migration = readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20260728133200_isolate_ai_worker_deployment_scopes.sql",
      ),
      "utf8",
    );

    expect(migration).toContain("alter table public.generation_jobs");
    expect(migration).toContain("alter table public.ai_worker_heartbeats");
    expect(migration).toContain("deployment_scope text");
    expect(migration).toContain("set deployment_scope = 'preview'");
    expect(migration).toContain("generation_jobs_scope_queue_created_idx");
    expect(migration).toContain("ai_worker_heartbeats_scope_freshness_idx");
    expect(migration).toContain("get_ai_operations_snapshot_for_scope");
    expect(migration).toContain(
      "worker.deployment_scope = parameters.deployment_scope",
    );
    expect(migration).toContain(
      "job.deployment_scope = parameters.deployment_scope",
    );
    expect(migration).toContain("security invoker");
    expect(migration).toContain("to service_role");
    expect(migration).not.toContain(
      "drop function public.get_ai_operations_snapshot",
    );
    expect(migration).not.toMatch(
      /grant\s+execute[\s\S]+to\s+(anon|authenticated)/i,
    );
    expect(workerHeartbeatFields).toContain("deployment_scope");
    expect(generationJobDeploymentFields).toContain("deployment_scope");
    expect(operationsFunctions).toContain(
      "get_ai_operations_snapshot_for_scope",
    );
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

  it("keeps AI operations scoped, privacy-minimized, idempotent, and server-only", () => {
    const migration = readFileSync(path.resolve(process.cwd(),"supabase/migrations/20260729100000_add_ai_operations_center.sql"),"utf8");
    expect(migration).toContain("create table if not exists public.ai_manual_tasks");
    expect(migration).toContain("create table if not exists public.ai_operations_events");
    expect(migration).toContain("deployment_scope");
    expect(migration).toContain("retry_ai_generation_from_task_idempotent");
    expect(migration).toContain("transition_ai_manual_task_idempotent");
    expect(migration).toContain("get_ai_operations_metrics_for_scope");
    expect(migration).toContain("date_trunc('month'");
    expect(migration).toContain("AI_OPERATIONS_EVENTS_IMMUTABLE");
    expect(migration).toContain("platform.ai.manage");
    expect(migration).toContain("admit_retry_ai_generation_job");
    expect(migration).toContain("for update");
    expect(migration).toContain("set search_path = ''");
    expect(migration).toContain("revoke all on public.ai_manual_tasks from public, anon, authenticated");
    expect(migration).not.toMatch(/\b(prompt|image_bytes|provider_secret)\b\s+text/i);
    expect(migration).not.toMatch(/grant\s+(select|insert|update|delete|all)[\s\S]+to\s+(anon|authenticated)/i);
  });

  it("keeps backup takeover one-time, AAL2-gated by the server, and fully audited", () => {
    const migration = readFileSync(path.resolve(process.cwd(),"supabase/migrations/20260729110000_add_platform_audit_and_backup_takeover.sql"),"utf8");
    expect(migration).toContain("create table if not exists public.platform_admin_takeover_plans");
    expect(migration).toContain("token_hash text not null unique");
    expect(migration).toContain("platform_admin_takeover_one_armed_candidate_idx");
    expect(migration).toContain("activate_platform_admin_takeover_idempotent");
    expect(migration).toContain("backup_takeover.activate");
    expect(migration).toContain("for update");
    expect(migration).toContain("只有有效超级管理员可以创建备用接管计划");
    expect(migration).toContain("to service_role");
    expect(migration).not.toMatch(/\bactivation_token\b\s+text/i);
    expect(migration).not.toMatch(/grant\s+(select|insert|update|delete|all)[\s\S]+to\s+(anon|authenticated)/i);
  });

  it("keeps product detail reads minimal and checkout decisions server-enforced", () => {
    const migration = readFileSync(path.resolve(process.cwd(),"supabase/migrations/20260730140527_add_product_detail_checkout_consistency.sql"),"utf8");
    expect(migration).toContain("create table if not exists public.product_reviews");
    expect(migration).toContain("product_reviews_product_feed_idx");
    expect(migration).toContain("create or replace function public.preflight_checkout");
    expect(migration).toContain("CHECKOUT_PRICE_CHANGED");
    expect(migration).toContain("for update of variant");
    expect(migration).toContain("store.qualification_expires_at > now()");
    expect(migration).toContain("expected_price_version");
    expect(migration).toContain("set search_path = ''");
    expect(migration).toContain("from public, anon, authenticated, service_role");
    expect(migration).not.toMatch(/grant\s+(select|insert|update|delete|all)[\s\S]+to\s+(anon|authenticated)/i);
  });
});
