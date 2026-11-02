import { databasePurgeSpecSha256 } from "./account-database-erasure-spec.ts";
export const coordinatorReviewBindings=[
  {
    "relation": "public.ai_agent_company_assets",
    "fields": [
      "user_id"
    ]
  },
  {
    "relation": "public.ai_agent_company_imports",
    "fields": [
      "owner_id"
    ]
  },
  {
    "relation": "public.ai_agent_system_models",
    "fields": [
      "source_user_id"
    ]
  },
  {
    "relation": "public.merchant_catalog_tasks",
    "fields": [
      "created_by"
    ]
  },
  {
    "relation": "public.platform_admin_audit_events",
    "fields": [
      "actor_id"
    ]
  },
  {
    "relation": "public.platform_admin_role_assignments",
    "fields": [
      "user_id"
    ]
  },
  {
    "relation": "public.platform_admin_takeover_plans",
    "fields": [
      "candidate_user_id",
      "created_by"
    ]
  },
  {
    "relation": "public.platform_alert_requeue_events",
    "fields": [
      "actor_id"
    ]
  },
  {
    "relation": "public.platform_product_review_batches",
    "fields": [
      "actor_id"
    ]
  },
  {
    "relation": "public.policy_governance_events",
    "fields": [
      "actor_id"
    ]
  },
  {
    "relation": "public.policy_governance_resources",
    "fields": [
      "created_by",
      "reviewed_by"
    ]
  },
  {
    "relation": "public.product_mutation_idempotency",
    "fields": [
      "actor_id"
    ]
  },
  {
    "relation": "public.product_review_versions",
    "fields": [
      "submitted_by",
      "reviewed_by"
    ]
  },
  {
    "relation": "public.products",
    "fields": [
      "reviewed_by"
    ]
  },
  {
    "relation": "public.refund_inventory_compensation_events",
    "fields": [
      "actor_id"
    ]
  },
  {
    "relation": "public.refund_inventory_compensations",
    "fields": [
      "reviewed_by"
    ]
  },
  {
    "relation": "public.settlement_adjustment_events",
    "fields": [
      "actor_id"
    ]
  },
  {
    "relation": "public.settlement_adjustments",
    "fields": [
      "reviewed_by"
    ]
  },
  {
    "relation": "public.settlement_reconciliation_export_events",
    "fields": [
      "actor_id"
    ]
  },
  {
    "relation": "public.store_governance_events",
    "fields": [
      "actor_id"
    ]
  },
  {
    "relation": "public.store_settlement_batch_events",
    "fields": [
      "actor_id"
    ]
  },
  {
    "relation": "public.store_settlement_batches",
    "fields": [
      "created_by"
    ]
  },
  {
    "relation": "public.stores",
    "fields": [
      "owner_id",
      "reviewed_by"
    ]
  }
] as const;
const reviewPredicates=coordinatorReviewBindings.map(b=>`exists(select 1 from ${b.relation} where ${b.fields.map(c=>c+"=owner").join(" or ")})`);
/** Fixed SQL under the coordinator capability. Holds are explicit; nothing here silently
 * classifies a case, licensed asset or management record as an ordinary private draft. */
export const accountCoordinatorScopeSql=`
create function account_erasure.coordinator_scope_management(owner uuid) returns void language plpgsql stable security definer set search_path=pg_catalog,public as $$begin
 if current_setting('role',true)<>'ido_account_erasure_coordinator' then raise exception 'ACCOUNT_ERASURE_COORDINATOR_AUTHORITY_REQUIRED';end if;
 if exists(select 1 from public.account_roles where user_id=owner and active and role<>'consumer') or exists(select 1 from public.stores where owner_id=owner)
 then raise exception 'ACCOUNT_ERASURE_MANAGEMENT_TRANSFER_REQUIRED';end if;
end $$;
create function account_erasure.coordinator_scope_preflight(owner uuid) returns void language plpgsql stable security definer set search_path=pg_catalog,public as $$begin
 if not account_erasure.coordinator_context(owner) then raise exception 'ACCOUNT_ERASURE_COORDINATOR_AUTHORITY_REQUIRED';end if;
 perform account_erasure.coordinator_scope_management(owner);
 if ${reviewPredicates.join(" or ")}
 then raise exception 'ACCOUNT_ERASURE_RELATED_EVIDENCE_REVIEW_REQUIRED';end if;
 if exists(select 1 from public.inventory_movements m where m.created_by=owner and not coalesce(m.reference_type='order' and exists(select 1 from public.orders o where o.id::text=m.reference_id and o.user_id=owner),false))
 or exists(select 1 from public.payment_refund_commands c where c.actor_id=owner and not exists(select 1 from public.payments p join public.orders o on o.id=p.order_id where p.id=c.payment_id and o.user_id=owner))
 or exists(select 1 from public.payment_refund_events e where e.actor_id=owner and not exists(select 1 from public.payment_refunds r join public.orders o on o.id=r.order_id where r.id=e.refund_id and o.user_id=owner))
 then raise exception 'ACCOUNT_ERASURE_FOREIGN_FINANCIAL_ACTOR_REVIEW_REQUIRED';end if;
 if exists(select 1 from public.after_sale_requests where user_id=owner) or exists(select 1 from public.after_sale_messages where sender_id=owner)
  or exists(select 1 from public.after_sale_message_reads where user_id=owner) or exists(select 1 from public.after_sale_message_read_authority where user_id=owner)
  or exists(select 1 from public.after_sale_events where actor_id=owner) or exists(select 1 from public.after_sale_idempotency where actor_id=owner)
 then raise exception 'ACCOUNT_ERASURE_AFTER_SALE_EVIDENCE_REVIEW_REQUIRED';end if;
 if exists(select 1 from public.content_reports where reporter_id=owner or assigned_to=owner or resource_id in(select id from public.creation_projects where user_id=owner) or resource_id in(select id from public.content_comments where user_id=owner))
  or exists(select 1 from public.content_moderation_appeals where submitted_by=owner or reviewed_by=owner) or exists(select 1 from public.content_moderation_events where actor_id=owner)
 then raise exception 'ACCOUNT_ERASURE_CONTENT_EVIDENCE_REVIEW_REQUIRED';end if;
 -- Reference discovery is only a conservative hold, never ownership/deletion authority.
 if exists(select 1 from public.legacy_import_records r where jsonb_path_exists(r.payload,'$.** ? (@ == $owner)',jsonb_build_object('owner',owner::text)) and account_erasure.auxiliary_legacy_owner(r.source_table,r.source_id,r.payload) is distinct from owner)
 then raise exception 'ACCOUNT_ERASURE_LEGACY_REFERENCE_REVIEW_REQUIRED';end if;
 perform account_erasure.security_preflight(owner,current_setting('app.erasure_step',true));
end $$;
create function account_erasure.coordinator_private_closed(owner uuid,request uuid) returns void language plpgsql stable security definer set search_path=pg_catalog,public as $$begin
 if not account_erasure.coordinator_context(owner) then raise exception 'ACCOUNT_ERASURE_COORDINATOR_AUTHORITY_REQUIRED';end if;
 if not account_erasure.purchase_independent_plan_ready(owner,request) then raise exception 'ACCOUNT_ERASURE_INDEPENDENT_PLAN_REQUIRED';end if;
 if not exists(select 1 from account_erasure.operational_batches where request_id=request and owner_id=owner and completed_at is not null) then raise exception 'ACCOUNT_ERASURE_OPERATIONAL_CAPTURE_REQUIRED';end if;
 if not exists(select 1 from account_erasure.photo_batches where request_id=request and owner_id=owner and completed_at is not null)
 or exists(select 1 from public.ai_personal_try_on_media where owner_id=owner) or exists(select 1 from public.ai_personal_try_on_media_grants where owner_id=owner)
 or exists(select 1 from account_erasure.photo_objects where request_id=request)
 then raise exception 'ACCOUNT_ERASURE_PHOTO_PROOFS_REMAIN';end if;
 if not exists(select 1 from account_erasure.artifact_batches where request_id=request and owner_id=owner and completed_at is not null)
 or exists(select 1 from public.creative_materials where owner_id=owner) or exists(select 1 from public.creative_material_previews where owner_id=owner)
 or exists(select 1 from material_storage.bindings where owner_id=owner) or exists(select 1 from account_erasure.artifact_objects where request_id=request)
 then raise exception 'ACCOUNT_ERASURE_ARTIFACT_PROOFS_REMAIN';end if;
 if not exists(select 1 from account_erasure.purchase_batches where request_id=request and owner_id=owner and completed_at is not null)
 or exists(select 1 from public.designer_purchase_versions where user_id=owner) or exists(select 1 from public.designer_delivery_jobs where user_id=owner)
 or exists(select 1 from public.designer_order_intents where user_id=owner) or exists(select 1 from account_erasure.purchase_objects where request_id=request)
 or not account_erasure.purchase_retention_ready(owner)
 then raise exception 'ACCOUNT_ERASURE_PURCHASE_PROOFS_REMAIN';end if;
end $$;
create function account_erasure.coordinator_database_closed(owner uuid,request uuid) returns void language plpgsql stable security definer set search_path=pg_catalog,public as $$begin
 perform account_erasure.coordinator_scope_preflight(owner);perform account_erasure.coordinator_private_closed(owner,request);
 if not exists(select 1 from account_erasure.history_batches where request_id=request and owner_id=owner and completed_at is not null) or account_erasure.history_remaining(owner)<>0
 then raise exception 'ACCOUNT_ERASURE_HISTORY_ROWS_REMAIN';end if;
 if not exists(select 1 from account_erasure.personal_batches where request_id=request and owner_id=owner and completed_at is not null) or account_erasure.personal_remaining(owner)<>0
 then raise exception 'ACCOUNT_ERASURE_PERSONAL_ROWS_REMAIN';end if;
 if not exists(select 1 from account_erasure.content_batches where request_id=request and owner_id=owner and completed_at is not null) or account_erasure.content_remaining(owner)<>0
 then raise exception 'ACCOUNT_ERASURE_CONTENT_ROWS_REMAIN';end if;
 if not exists(select 1 from account_erasure.auxiliary_batches where request_id=request and owner_id=owner and completed_at is not null)
 or exists(select 1 from public.legacy_import_records r join account_erasure.auxiliary_legacy_sources a on a.run_id=r.run_id and a.source_table=r.source_table and a.source_id=r.source_id where a.request_id=request)
 or exists(select 1 from public.notifications where user_id=owner or data->>'actor_id'=owner::text)
 or exists(select 1 from public.commerce_outbox where user_id=owner or payload#>>'{data,actor_id}'=owner::text)
 or exists(select 1 from public.checkout_order_submission_intents where user_id=owner) or exists(select 1 from public.checkout_order_submission_intent_events where user_id=owner)
 or exists(select 1 from public.commerce_action_idempotency where actor_id=owner) or exists(select 1 from public.observability_ingest_receipts where actor_id=owner)
 then raise exception 'ACCOUNT_ERASURE_AUXILIARY_ROWS_REMAIN';end if;
 if not exists(select 1 from account_erasure.database_batches where request_id=request and owner_id=owner and spec_sha256='${databasePurgeSpecSha256}' and completed_at is not null) or account_erasure.database_remaining(owner)<>0
 then raise exception 'ACCOUNT_ERASURE_DATABASE_ROWS_REMAIN';end if;
 perform account_erasure.security_verify_closed(owner);
end $$;
`;
