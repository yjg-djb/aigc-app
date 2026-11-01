/* Exact subset of the user-returned read-only catalog; no business rows. */
export const historyTables = [
  "public.ai_design_generation_apply_receipts",
  "public.ai_design_generation_cancel_receipts",
  "public.ai_design_generation_receipts",
  "public.ai_design_generation_retry_receipts",
  "public.ai_design_intent_receipts",
  "public.ai_design_session_create_receipts",
  "public.ai_design_session_reset_receipts",
  "public.ai_design_strategy_receipts",
  "public.ai_display_angle_admission_receipts",
  "public.ai_display_session_cancel_receipts",
  "public.ai_display_session_create_receipts",
  "public.ai_generation_cancel_receipts",
  "public.ai_template_usage",
  "public.ai_template_usage_events",
  "public.content_favorite_mutation_receipts",
  "public.ai_design_sessions",
  "public.ai_display_sessions"
] as const;
export const historySourceCatalog = {
  "relations": [
    {
      "force_rls": false,
      "kind": "r",
      "name": "account_deletion_requests",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_design_generation_apply_receipts",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_design_generation_cancel_receipts",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_design_generation_receipts",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_design_generation_retry_receipts",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_design_intent_receipts",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_design_session_create_receipts",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_design_session_reset_receipts",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_design_sessions",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_design_strategy_receipts",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_display_angle_admission_receipts",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_display_session_cancel_receipts",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_display_session_create_receipts",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_display_sessions",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_generation_cancel_receipts",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_generation_jobs",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_template_usage",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_template_usage_events",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "content_favorite_mutation_receipts",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "profiles",
      "rls": false,
      "schema": "public"
    }
  ],
  "columns": [
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "account_deletion_requests",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "account_deletion_requests",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "subject_hash",
      "position": 3,
      "relation": "account_deletion_requests",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "165ed4fa2eec2ff84119c388e4915749b19928a991ec9d197b25694ab82671a7",
      "name": "status",
      "position": 4,
      "relation": "account_deletion_requests",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b",
      "name": "version",
      "position": 5,
      "relation": "account_deletion_requests",
      "required": true,
      "schema": "public",
      "type": "bigint"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "requested_at",
      "position": 6,
      "relation": "account_deletion_requests",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "scheduled_for",
      "position": 7,
      "relation": "account_deletion_requests",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "cancelled_at",
      "position": 8,
      "relation": "account_deletion_requests",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 9,
      "relation": "account_deletion_requests",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 1,
      "relation": "ai_design_generation_apply_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_design_generation_apply_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "session_id",
      "position": 3,
      "relation": "ai_design_generation_apply_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 4,
      "relation": "ai_design_generation_apply_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "expected_session_version",
      "position": 5,
      "relation": "ai_design_generation_apply_receipts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "result_session_version",
      "position": 6,
      "relation": "ai_design_generation_apply_receipts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "generation_image_url",
      "position": 7,
      "relation": "ai_design_generation_apply_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "generation_completed_at",
      "position": 8,
      "relation": "ai_design_generation_apply_receipts",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 9,
      "relation": "ai_design_generation_apply_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 10,
      "relation": "ai_design_generation_apply_receipts",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 1,
      "relation": "ai_design_generation_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_design_generation_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "session_id",
      "position": 3,
      "relation": "ai_design_generation_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 4,
      "relation": "ai_design_generation_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "expected_session_version",
      "position": 5,
      "relation": "ai_design_generation_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "result_session_version",
      "position": 6,
      "relation": "ai_design_generation_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "result_generation_status",
      "position": 7,
      "relation": "ai_design_generation_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "result_session_status",
      "position": 8,
      "relation": "ai_design_generation_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 9,
      "relation": "ai_design_generation_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 10,
      "relation": "ai_design_generation_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 1,
      "relation": "ai_design_generation_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_design_generation_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "session_id",
      "position": 3,
      "relation": "ai_design_generation_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "expected_session_version",
      "position": 4,
      "relation": "ai_design_generation_receipts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "result_session_version",
      "position": 5,
      "relation": "ai_design_generation_receipts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "strategy_id",
      "position": 6,
      "relation": "ai_design_generation_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "strategy",
      "position": 7,
      "relation": "ai_design_generation_receipts",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 8,
      "relation": "ai_design_generation_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "generation_input_fingerprint",
      "position": 9,
      "relation": "ai_design_generation_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 10,
      "relation": "ai_design_generation_receipts",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 1,
      "relation": "ai_design_generation_retry_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_design_generation_retry_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "session_id",
      "position": 3,
      "relation": "ai_design_generation_retry_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 4,
      "relation": "ai_design_generation_retry_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "expected_session_version",
      "position": 5,
      "relation": "ai_design_generation_retry_receipts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "result_session_version",
      "position": 6,
      "relation": "ai_design_generation_retry_receipts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "expected_price_version",
      "position": 7,
      "relation": "ai_design_generation_retry_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "reserved_attempt_count",
      "position": 8,
      "relation": "ai_design_generation_retry_receipts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 9,
      "relation": "ai_design_generation_retry_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 10,
      "relation": "ai_design_generation_retry_receipts",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 1,
      "relation": "ai_design_intent_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_design_intent_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "session_id",
      "position": 3,
      "relation": "ai_design_intent_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "expected_session_version",
      "position": 4,
      "relation": "ai_design_intent_receipts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "result_session_version",
      "position": 5,
      "relation": "ai_design_intent_receipts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "result_intent",
      "position": 6,
      "relation": "ai_design_intent_receipts",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 7,
      "relation": "ai_design_intent_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 8,
      "relation": "ai_design_intent_receipts",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 1,
      "relation": "ai_design_session_create_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_design_session_create_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "session_id",
      "position": 3,
      "relation": "ai_design_session_create_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b",
      "name": "result_session_version",
      "position": 4,
      "relation": "ai_design_session_create_receipts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "result_template",
      "position": 5,
      "relation": "ai_design_session_create_receipts",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "result_manufacturing_profile",
      "position": 6,
      "relation": "ai_design_session_create_receipts",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 7,
      "relation": "ai_design_session_create_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b",
      "name": "receipt_version",
      "position": 8,
      "relation": "ai_design_session_create_receipts",
      "required": true,
      "schema": "public",
      "type": "smallint"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 9,
      "relation": "ai_design_session_create_receipts",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 1,
      "relation": "ai_design_session_reset_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_design_session_reset_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "session_id",
      "position": 3,
      "relation": "ai_design_session_reset_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "previous_generation_id",
      "position": 4,
      "relation": "ai_design_session_reset_receipts",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "previous_generation_status",
      "position": 5,
      "relation": "ai_design_session_reset_receipts",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "expected_session_version",
      "position": 6,
      "relation": "ai_design_session_reset_receipts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "result_session_version",
      "position": 7,
      "relation": "ai_design_session_reset_receipts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 8,
      "relation": "ai_design_session_reset_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 9,
      "relation": "ai_design_session_reset_receipts",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "ai_design_sessions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_design_sessions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "bc587d16fe04f2dc435392330ab3f1d862259110e3f739541615410e35793930",
      "name": "status",
      "position": 3,
      "relation": "ai_design_sessions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "bc981ec8cf04b21037520ed22a134266177a5340af549e62b58535b9e4969e5d",
      "name": "current_stage",
      "position": 4,
      "relation": "ai_design_sessions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "8001f2ba79d7ee0ed7c18f82705408c75c1e6f9ac6859477febdad7f5599c099",
      "name": "template",
      "position": 5,
      "relation": "ai_design_sessions",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "8001f2ba79d7ee0ed7c18f82705408c75c1e6f9ac6859477febdad7f5599c099",
      "name": "manufacturing_profile",
      "position": 6,
      "relation": "ai_design_sessions",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "8001f2ba79d7ee0ed7c18f82705408c75c1e6f9ac6859477febdad7f5599c099",
      "name": "intent",
      "position": 7,
      "relation": "ai_design_sessions",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "3fad7390b7bffb3cf2f50703d5e74be1cd9c8738608b6702cfea68f9d98e02bb",
      "name": "strategies",
      "position": 8,
      "relation": "ai_design_sessions",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "8001f2ba79d7ee0ed7c18f82705408c75c1e6f9ac6859477febdad7f5599c099",
      "name": "final_design",
      "position": 9,
      "relation": "ai_design_sessions",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b",
      "name": "version",
      "position": 10,
      "relation": "ai_design_sessions",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 11,
      "relation": "ai_design_sessions",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 12,
      "relation": "ai_design_sessions",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 1,
      "relation": "ai_design_strategy_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_design_strategy_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "session_id",
      "position": 3,
      "relation": "ai_design_strategy_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "expected_session_version",
      "position": 4,
      "relation": "ai_design_strategy_receipts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "result_session_version",
      "position": 5,
      "relation": "ai_design_strategy_receipts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "result_intent",
      "position": 6,
      "relation": "ai_design_strategy_receipts",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "result_strategies",
      "position": 7,
      "relation": "ai_design_strategy_receipts",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "intent_fingerprint",
      "position": 8,
      "relation": "ai_design_strategy_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 9,
      "relation": "ai_design_strategy_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 10,
      "relation": "ai_design_strategy_receipts",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 1,
      "relation": "ai_display_angle_admission_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_display_angle_admission_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "session_id",
      "position": 3,
      "relation": "ai_display_angle_admission_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "angle",
      "position": 4,
      "relation": "ai_display_angle_admission_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 5,
      "relation": "ai_display_angle_admission_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "expected_session_version",
      "position": 6,
      "relation": "ai_display_angle_admission_receipts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "result_session_version",
      "position": 7,
      "relation": "ai_display_angle_admission_receipts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "result_generation_ids",
      "position": 8,
      "relation": "ai_display_angle_admission_receipts",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 9,
      "relation": "ai_display_angle_admission_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "generation_input_fingerprint",
      "position": 10,
      "relation": "ai_display_angle_admission_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "billing_price_version",
      "position": 11,
      "relation": "ai_display_angle_admission_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "d4735e3a265e16eee03f59718b9b5d03019c07d8b6c51f90da3a666eec13ab35",
      "name": "receipt_version",
      "position": 12,
      "relation": "ai_display_angle_admission_receipts",
      "required": true,
      "schema": "public",
      "type": "smallint"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 13,
      "relation": "ai_display_angle_admission_receipts",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 1,
      "relation": "ai_display_session_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_display_session_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "session_id",
      "position": 3,
      "relation": "ai_display_session_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "expected_session_version",
      "position": 4,
      "relation": "ai_display_session_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "result_session_version",
      "position": 5,
      "relation": "ai_display_session_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "generation_ids",
      "position": 6,
      "relation": "ai_display_session_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "result_job_statuses",
      "position": 7,
      "relation": "ai_display_session_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 8,
      "relation": "ai_display_session_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 9,
      "relation": "ai_display_session_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 1,
      "relation": "ai_display_session_create_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_display_session_create_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "session_id",
      "position": 3,
      "relation": "ai_display_session_create_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 4,
      "relation": "ai_display_session_create_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "result_session_version",
      "position": 5,
      "relation": "ai_display_session_create_receipts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 6,
      "relation": "ai_display_session_create_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "generation_input_fingerprint",
      "position": 7,
      "relation": "ai_display_session_create_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "billing_price_version",
      "position": 8,
      "relation": "ai_display_session_create_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 9,
      "relation": "ai_display_session_create_receipts",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "ai_display_sessions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_display_sessions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "work_key",
      "position": 3,
      "relation": "ai_display_sessions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "title",
      "position": 4,
      "relation": "ai_display_sessions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "product_type",
      "position": 5,
      "relation": "ai_display_sessions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "subject_kind",
      "position": 6,
      "relation": "ai_display_sessions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "scene_preset",
      "position": 7,
      "relation": "ai_display_sessions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "bc587d16fe04f2dc435392330ab3f1d862259110e3f739541615410e35793930",
      "name": "status",
      "position": 8,
      "relation": "ai_display_sessions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "8001f2ba79d7ee0ed7c18f82705408c75c1e6f9ac6859477febdad7f5599c099",
      "name": "generation_ids",
      "position": 9,
      "relation": "ai_display_sessions",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "generation_input",
      "position": 10,
      "relation": "ai_display_sessions",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 11,
      "relation": "ai_display_sessions",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 12,
      "relation": "ai_display_sessions",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "completed_at",
      "position": 13,
      "relation": "ai_display_sessions",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "8baa81d9b1deb946d8c67c25bc1e3960f2dd9f546c01c980f4053a372a2f0ea1",
      "name": "expires_at",
      "position": 14,
      "relation": "ai_display_sessions",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 15,
      "relation": "ai_display_sessions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 16,
      "relation": "ai_display_sessions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b",
      "name": "version",
      "position": 17,
      "relation": "ai_display_sessions",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 1,
      "relation": "ai_generation_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_generation_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 3,
      "relation": "ai_generation_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "expected_status",
      "position": 4,
      "relation": "ai_generation_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "expected_attempt_count",
      "position": 5,
      "relation": "ai_generation_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "result_status",
      "position": 6,
      "relation": "ai_generation_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 7,
      "relation": "ai_generation_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 8,
      "relation": "ai_generation_cancel_receipts",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "id",
      "position": 1,
      "relation": "ai_generation_jobs",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_generation_jobs",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "project_id",
      "position": 3,
      "relation": "ai_generation_jobs",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "kind",
      "position": 4,
      "relation": "ai_generation_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "920ca217af670763272ef2a643e7baedb0cb3d49984e3c8d1a1bd4c24732bfa0",
      "name": "status",
      "position": 5,
      "relation": "ai_generation_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "provider",
      "position": 6,
      "relation": "ai_generation_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "model",
      "position": 7,
      "relation": "ai_generation_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "mode",
      "position": 8,
      "relation": "ai_generation_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "prompt",
      "position": 9,
      "relation": "ai_generation_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "input",
      "position": 10,
      "relation": "ai_generation_jobs",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "input_fingerprint",
      "position": 11,
      "relation": "ai_generation_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "billing_price_version",
      "position": 12,
      "relation": "ai_generation_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "estimated_credits",
      "position": 13,
      "relation": "ai_generation_jobs",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": "fcbcf165908dd18a9e49f7ff27810176db8e9f63b4352213741664245224f8aa",
      "name": "provider_invoked",
      "position": 14,
      "relation": "ai_generation_jobs",
      "required": true,
      "schema": "public",
      "type": "boolean"
    },
    {
      "default_sha256": "5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9",
      "name": "attempt_count",
      "position": 15,
      "relation": "ai_generation_jobs",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": "4e07408562bedb8b60ce05c1decfe3ad16b72230967de01f640b7e4729b49fce",
      "name": "max_attempts",
      "position": 16,
      "relation": "ai_generation_jobs",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "available_at",
      "position": 17,
      "relation": "ai_generation_jobs",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "lease_owner",
      "position": 18,
      "relation": "ai_generation_jobs",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "lease_until",
      "position": 19,
      "relation": "ai_generation_jobs",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "image_url",
      "position": 20,
      "relation": "ai_generation_jobs",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "storage_path",
      "position": 21,
      "relation": "ai_generation_jobs",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "error_code",
      "position": 22,
      "relation": "ai_generation_jobs",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "error_message",
      "position": 23,
      "relation": "ai_generation_jobs",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "b5bea41b6c623f7c09f1bf24dcae58ebab3c0cdd90ad966bc43a45b44867e12b",
      "name": "retryable",
      "position": 24,
      "relation": "ai_generation_jobs",
      "required": true,
      "schema": "public",
      "type": "boolean"
    },
    {
      "default_sha256": null,
      "name": "cancel_requested_at",
      "position": 25,
      "relation": "ai_generation_jobs",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "started_at",
      "position": 26,
      "relation": "ai_generation_jobs",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "completed_at",
      "position": 27,
      "relation": "ai_generation_jobs",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 28,
      "relation": "ai_generation_jobs",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 29,
      "relation": "ai_generation_jobs",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 1,
      "relation": "ai_template_usage",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "template_key",
      "position": 2,
      "relation": "ai_template_usage",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "template_title",
      "position": 3,
      "relation": "ai_template_usage",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "product_type",
      "position": 4,
      "relation": "ai_template_usage",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "source_type",
      "position": 5,
      "relation": "ai_template_usage",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "preview_url",
      "position": 6,
      "relation": "ai_template_usage",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b",
      "name": "use_count",
      "position": 7,
      "relation": "ai_template_usage",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "last_used_at",
      "position": 8,
      "relation": "ai_template_usage",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9",
      "name": "baseline_use_count",
      "position": 9,
      "relation": "ai_template_usage",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "baseline_template_title",
      "position": 10,
      "relation": "ai_template_usage",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "baseline_product_type",
      "position": 11,
      "relation": "ai_template_usage",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "baseline_source_type",
      "position": 12,
      "relation": "ai_template_usage",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "baseline_preview_url",
      "position": 13,
      "relation": "ai_template_usage",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "baseline_last_used_at",
      "position": 14,
      "relation": "ai_template_usage",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9",
      "name": "last_event_sequence",
      "position": 15,
      "relation": "ai_template_usage",
      "required": true,
      "schema": "public",
      "type": "bigint"
    },
    {
      "default_sha256": "a95c1bf095bb1996a27b8765d373b0a34cb587b3ce2895ad8d171aeced590218",
      "name": "event_sequence",
      "position": 1,
      "relation": "ai_template_usage_events",
      "required": true,
      "schema": "public",
      "type": "bigint"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_template_usage_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "event_type",
      "position": 3,
      "relation": "ai_template_usage_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "event_id",
      "position": 4,
      "relation": "ai_template_usage_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 5,
      "relation": "ai_template_usage_events",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "template_key",
      "position": 6,
      "relation": "ai_template_usage_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "template_title",
      "position": 7,
      "relation": "ai_template_usage_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "product_type",
      "position": 8,
      "relation": "ai_template_usage_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "source_type",
      "position": 9,
      "relation": "ai_template_usage_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "preview_url",
      "position": 10,
      "relation": "ai_template_usage_events",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 11,
      "relation": "ai_template_usage_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "b5bea41b6c623f7c09f1bf24dcae58ebab3c0cdd90ad966bc43a45b44867e12b",
      "name": "counts_toward_projection",
      "position": 12,
      "relation": "ai_template_usage_events",
      "required": true,
      "schema": "public",
      "type": "boolean"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 13,
      "relation": "ai_template_usage_events",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "result_use_count",
      "position": 14,
      "relation": "ai_template_usage_events",
      "required": false,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "result_last_used_at",
      "position": 15,
      "relation": "ai_template_usage_events",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 1,
      "relation": "content_favorite_mutation_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 2,
      "relation": "content_favorite_mutation_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "product_id",
      "position": 3,
      "relation": "content_favorite_mutation_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "active",
      "position": 4,
      "relation": "content_favorite_mutation_receipts",
      "required": true,
      "schema": "public",
      "type": "boolean"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 5,
      "relation": "content_favorite_mutation_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "response_payload",
      "position": 6,
      "relation": "content_favorite_mutation_receipts",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 7,
      "relation": "content_favorite_mutation_receipts",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "id",
      "position": 1,
      "relation": "profiles",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "676219f025870b893c0df8670464cfdae5f5cc073c6c44841e35f1805c6b81ce",
      "name": "display_name",
      "position": 2,
      "relation": "profiles",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "bio",
      "position": 3,
      "relation": "profiles",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "avatar_url",
      "position": 4,
      "relation": "profiles",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 5,
      "relation": "profiles",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 6,
      "relation": "profiles",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "identity_issuer",
      "position": 7,
      "relation": "profiles",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "identity_subject",
      "position": 8,
      "relation": "profiles",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "email",
      "position": 9,
      "relation": "profiles",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b",
      "name": "profile_version",
      "position": 10,
      "relation": "profiles",
      "required": true,
      "schema": "public",
      "type": "bigint"
    },
    {
      "default_sha256": "bc587d16fe04f2dc435392330ab3f1d862259110e3f739541615410e35793930",
      "name": "account_status",
      "position": 11,
      "relation": "profiles",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b",
      "name": "management_version",
      "position": 12,
      "relation": "profiles",
      "required": true,
      "schema": "public",
      "type": "bigint"
    },
    {
      "default_sha256": "2a0aaeba1844ae2ec07333b79a5d9c52ebaee476e1aa98e159360d38802b9960",
      "name": "account_domain",
      "position": 13,
      "relation": "profiles",
      "required": true,
      "schema": "public",
      "type": "text"
    }
  ],
  "constraints": [
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "account_deletion_requests_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "account_deletion_requests",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "df8517b04356ec3737f6c7252ec7340ba2a0dd03de652ebd5e5402e629fa380a",
      "name": "account_deletion_requests_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "account_deletion_requests",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "df1a69021779bcc67957056f03ffe853b563c83c1c1d24c58ff556cf0e913d5f",
      "name": "account_deletion_requests_user_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "account_deletion_requests",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3,
        5
      ],
      "definition_sha256": "53a25075b6fb3f63042ecfa6ac2486a93b925aaba931e2449ec2d5a2fcb4435a",
      "name": "ai_design_generation_apply_re_session_id_expected_session_v_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_apply_receipts",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "0f1201e761873e08ed82aa895c5d274b39459505af065ac814474b7b864b95fa",
      "name": "ai_design_generation_apply_recei_expected_session_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_apply_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6,
        5
      ],
      "definition_sha256": "0779cd1e8c8701c82e0fb140bdfc31e9fd903f9887304a40b4958b275a5ed391",
      "name": "ai_design_generation_apply_receipts_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_apply_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "a7a18ec53e91a9e4995e8a5a236040c08f39a193810a7d3d5fe7c86eb78e60f5",
      "name": "ai_design_generation_apply_receipts_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_design_generation_apply_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2,
        1
      ],
      "definition_sha256": "854ca237646c1cd1d6354fb3df8cd3bc83d931e1ed8b8919b7146698d68aea20",
      "name": "ai_design_generation_apply_receipts_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_apply_receipts",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "b53cd02ba32a732b15186d9e6b715daea3194ba26fd999fcc0949b5356fc0cd3",
      "name": "ai_design_generation_apply_receipts_request_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_apply_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "8a1efb374c4b45b2a224b11636dd78f0f38b009112d22118cd1b0862554db445",
      "name": "ai_design_generation_apply_receipts_session_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_design_sessions",
      "relation": "ai_design_generation_apply_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_design_generation_apply_receipts_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_design_generation_apply_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3,
        5
      ],
      "definition_sha256": "53a25075b6fb3f63042ecfa6ac2486a93b925aaba931e2449ec2d5a2fcb4435a",
      "name": "ai_design_generation_cancel_r_session_id_expected_session_v_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_cancel_receipts",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "0f1201e761873e08ed82aa895c5d274b39459505af065ac814474b7b864b95fa",
      "name": "ai_design_generation_cancel_rece_expected_session_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_cancel_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "0d1dd41925c983209f7ecb8d783893951889011863582b545722b16bac2102b1",
      "name": "ai_design_generation_cancel_rece_result_generation_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_cancel_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "a21e8a561fce9d2a3ce1ae8a34d973829ec602efe8201343f9d8ef6885118e14",
      "name": "ai_design_generation_cancel_receipt_result_session_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_cancel_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6,
        5
      ],
      "definition_sha256": "0779cd1e8c8701c82e0fb140bdfc31e9fd903f9887304a40b4958b275a5ed391",
      "name": "ai_design_generation_cancel_receipts_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_cancel_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        7,
        8
      ],
      "definition_sha256": "d0d6a4403ddfeef569f3f8dbb294a770239cfceabac10a271cd785702c16514e",
      "name": "ai_design_generation_cancel_receipts_check1",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_cancel_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "a7a18ec53e91a9e4995e8a5a236040c08f39a193810a7d3d5fe7c86eb78e60f5",
      "name": "ai_design_generation_cancel_receipts_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_design_generation_cancel_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2,
        1
      ],
      "definition_sha256": "854ca237646c1cd1d6354fb3df8cd3bc83d931e1ed8b8919b7146698d68aea20",
      "name": "ai_design_generation_cancel_receipts_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_cancel_receipts",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "b53cd02ba32a732b15186d9e6b715daea3194ba26fd999fcc0949b5356fc0cd3",
      "name": "ai_design_generation_cancel_receipts_request_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_cancel_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "8a1efb374c4b45b2a224b11636dd78f0f38b009112d22118cd1b0862554db445",
      "name": "ai_design_generation_cancel_receipts_session_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_design_sessions",
      "relation": "ai_design_generation_cancel_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_design_generation_cancel_receipts_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_design_generation_cancel_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "baf365a0e6cd773cdf07436362c7f5404c7cc4b09a39db1a7c3bc2b606148151",
      "name": "ai_design_generation_receipt_generation_input_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        5,
        4
      ],
      "definition_sha256": "0779cd1e8c8701c82e0fb140bdfc31e9fd903f9887304a40b4958b275a5ed391",
      "name": "ai_design_generation_receipts_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        7,
        6
      ],
      "definition_sha256": "48f0faeb289d0c6f19f332504f3e35620a729336e6cc098721e9b394dcde69ab",
      "name": "ai_design_generation_receipts_check1",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "0f1201e761873e08ed82aa895c5d274b39459505af065ac814474b7b864b95fa",
      "name": "ai_design_generation_receipts_expected_session_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "c142d9ecdb4f524f256b43c8d0a228a63ba178fb082774a6bc5e358c004e10cc",
      "name": "ai_design_generation_receipts_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_receipts",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "b53cd02ba32a732b15186d9e6b715daea3194ba26fd999fcc0949b5356fc0cd3",
      "name": "ai_design_generation_receipts_request_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3,
        4
      ],
      "definition_sha256": "53a25075b6fb3f63042ecfa6ac2486a93b925aaba931e2449ec2d5a2fcb4435a",
      "name": "ai_design_generation_receipts_session_id_expected_session_v_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_receipts",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "8a1efb374c4b45b2a224b11636dd78f0f38b009112d22118cd1b0862554db445",
      "name": "ai_design_generation_receipts_session_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_design_sessions",
      "relation": "ai_design_generation_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_design_generation_receipts_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_design_generation_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3,
        5
      ],
      "definition_sha256": "53a25075b6fb3f63042ecfa6ac2486a93b925aaba931e2449ec2d5a2fcb4435a",
      "name": "ai_design_generation_retry_re_session_id_expected_session_v_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_retry_receipts",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "0f1201e761873e08ed82aa895c5d274b39459505af065ac814474b7b864b95fa",
      "name": "ai_design_generation_retry_recei_expected_session_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_retry_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "903931ca331ef9df11b7113e40c63117685f3ccf9e6a8903d890aa60dbf0dbc2",
      "name": "ai_design_generation_retry_receipt_reserved_attempt_count_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_retry_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6,
        5
      ],
      "definition_sha256": "0779cd1e8c8701c82e0fb140bdfc31e9fd903f9887304a40b4958b275a5ed391",
      "name": "ai_design_generation_retry_receipts_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_retry_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "a7a18ec53e91a9e4995e8a5a236040c08f39a193810a7d3d5fe7c86eb78e60f5",
      "name": "ai_design_generation_retry_receipts_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_design_generation_retry_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "c142d9ecdb4f524f256b43c8d0a228a63ba178fb082774a6bc5e358c004e10cc",
      "name": "ai_design_generation_retry_receipts_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_retry_receipts",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "b53cd02ba32a732b15186d9e6b715daea3194ba26fd999fcc0949b5356fc0cd3",
      "name": "ai_design_generation_retry_receipts_request_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_generation_retry_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "8a1efb374c4b45b2a224b11636dd78f0f38b009112d22118cd1b0862554db445",
      "name": "ai_design_generation_retry_receipts_session_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_design_sessions",
      "relation": "ai_design_generation_retry_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_design_generation_retry_receipts_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_design_generation_retry_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        5,
        4
      ],
      "definition_sha256": "0779cd1e8c8701c82e0fb140bdfc31e9fd903f9887304a40b4958b275a5ed391",
      "name": "ai_design_intent_receipts_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_intent_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "0f1201e761873e08ed82aa895c5d274b39459505af065ac814474b7b864b95fa",
      "name": "ai_design_intent_receipts_expected_session_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_intent_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2,
        1
      ],
      "definition_sha256": "854ca237646c1cd1d6354fb3df8cd3bc83d931e1ed8b8919b7146698d68aea20",
      "name": "ai_design_intent_receipts_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_intent_receipts",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "b53cd02ba32a732b15186d9e6b715daea3194ba26fd999fcc0949b5356fc0cd3",
      "name": "ai_design_intent_receipts_request_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_intent_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "8828858e607b124d2decf0f4a9f0c6fc5f966a8daab74be0cfbd073ad62d691b",
      "name": "ai_design_intent_receipts_result_intent_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_intent_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3,
        4
      ],
      "definition_sha256": "53a25075b6fb3f63042ecfa6ac2486a93b925aaba931e2449ec2d5a2fcb4435a",
      "name": "ai_design_intent_receipts_session_id_expected_session_versi_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_intent_receipts",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "8a1efb374c4b45b2a224b11636dd78f0f38b009112d22118cd1b0862554db445",
      "name": "ai_design_intent_receipts_session_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_design_sessions",
      "relation": "ai_design_intent_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_design_intent_receipts_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_design_intent_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "2b17ded185235f7f6f5c96681068cd687d6873bd89af4110f0b0003e9f985484",
      "name": "ai_design_session_create_rec_result_manufacturing_profile_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_session_create_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2,
        1
      ],
      "definition_sha256": "854ca237646c1cd1d6354fb3df8cd3bc83d931e1ed8b8919b7146698d68aea20",
      "name": "ai_design_session_create_receipts_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_session_create_receipts",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "cd884a246e820aca8d2a75855e1eb8d15e176198991e11c796bd0955e2fcd7db",
      "name": "ai_design_session_create_receipts_receipt_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_session_create_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "b53cd02ba32a732b15186d9e6b715daea3194ba26fd999fcc0949b5356fc0cd3",
      "name": "ai_design_session_create_receipts_request_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_session_create_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "aca42e67a84b22901ee56c7b1f04a2a3638c5ce82dda3c4df02241545d115dfa",
      "name": "ai_design_session_create_receipts_result_session_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_session_create_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "2e557043526f1af35309c40fb295ca62159296943da857c4785db13444b90d05",
      "name": "ai_design_session_create_receipts_result_template_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_session_create_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "8a1efb374c4b45b2a224b11636dd78f0f38b009112d22118cd1b0862554db445",
      "name": "ai_design_session_create_receipts_session_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_design_sessions",
      "relation": "ai_design_session_create_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "191fcc25c205d877e3bd884fe0c89091068526a2f3984aa84eb8bef916d9cf56",
      "name": "ai_design_session_create_receipts_session_id_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_session_create_receipts",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_design_session_create_receipts_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_design_session_create_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3,
        6
      ],
      "definition_sha256": "53a25075b6fb3f63042ecfa6ac2486a93b925aaba931e2449ec2d5a2fcb4435a",
      "name": "ai_design_session_reset_recei_session_id_expected_session_v_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_session_reset_receipts",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "d39b40116e6bdb971b6c1ca1bb5e3ba65d3ed54d1591b0ce325ca00976d8deed",
      "name": "ai_design_session_reset_receip_previous_generation_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_session_reset_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        7,
        6
      ],
      "definition_sha256": "0779cd1e8c8701c82e0fb140bdfc31e9fd903f9887304a40b4958b275a5ed391",
      "name": "ai_design_session_reset_receipts_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_session_reset_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4,
        5
      ],
      "definition_sha256": "7869be0eabf1709e326587b2f2ccd0f1ec5360f67299570b7404ff99d0a4dce9",
      "name": "ai_design_session_reset_receipts_check1",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_session_reset_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "0f1201e761873e08ed82aa895c5d274b39459505af065ac814474b7b864b95fa",
      "name": "ai_design_session_reset_receipts_expected_session_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_session_reset_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2,
        1
      ],
      "definition_sha256": "854ca237646c1cd1d6354fb3df8cd3bc83d931e1ed8b8919b7146698d68aea20",
      "name": "ai_design_session_reset_receipts_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_session_reset_receipts",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "7eb7db3837c562475d3f9f0ebb42a6ce202eaf9ed9afd8a3b07fd67f840d5185",
      "name": "ai_design_session_reset_receipts_previous_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_design_session_reset_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "b53cd02ba32a732b15186d9e6b715daea3194ba26fd999fcc0949b5356fc0cd3",
      "name": "ai_design_session_reset_receipts_request_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_session_reset_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "8a1efb374c4b45b2a224b11636dd78f0f38b009112d22118cd1b0862554db445",
      "name": "ai_design_session_reset_receipts_session_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_design_sessions",
      "relation": "ai_design_session_reset_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_design_session_reset_receipts_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_design_session_reset_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "ai_design_intent_transition_exact",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_sessions",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "ai_design_reset_transition_exact",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_sessions",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "ai_design_session_create_exact",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_sessions",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "ai_design_sessions_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_sessions",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "4291ccfb39357493142bfdfb917fb8265e2f1af641a4500aca9ae802840e194a",
      "name": "ai_design_sessions_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_sessions",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "ai_design_sessions_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_design_sessions",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "ai_design_strategies_transition_exact",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_sessions",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": [
        5,
        4
      ],
      "definition_sha256": "0779cd1e8c8701c82e0fb140bdfc31e9fd903f9887304a40b4958b275a5ed391",
      "name": "ai_design_strategy_receipts_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_strategy_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "0f1201e761873e08ed82aa895c5d274b39459505af065ac814474b7b864b95fa",
      "name": "ai_design_strategy_receipts_expected_session_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_strategy_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "4ab33e0429e7a5e50c4d47f6c99b28d682e7569f35fe05f8c8f248aed41e3062",
      "name": "ai_design_strategy_receipts_intent_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_strategy_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2,
        1
      ],
      "definition_sha256": "854ca237646c1cd1d6354fb3df8cd3bc83d931e1ed8b8919b7146698d68aea20",
      "name": "ai_design_strategy_receipts_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_strategy_receipts",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "b53cd02ba32a732b15186d9e6b715daea3194ba26fd999fcc0949b5356fc0cd3",
      "name": "ai_design_strategy_receipts_request_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_strategy_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "8828858e607b124d2decf0f4a9f0c6fc5f966a8daab74be0cfbd073ad62d691b",
      "name": "ai_design_strategy_receipts_result_intent_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_strategy_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "cf2ad98e8a01f1c0630656f251c47034803bf1155348a0cbff697b3bcb037dd4",
      "name": "ai_design_strategy_receipts_result_strategies_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_strategy_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3,
        4
      ],
      "definition_sha256": "53a25075b6fb3f63042ecfa6ac2486a93b925aaba931e2449ec2d5a2fcb4435a",
      "name": "ai_design_strategy_receipts_session_id_expected_session_ver_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_strategy_receipts",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "8a1efb374c4b45b2a224b11636dd78f0f38b009112d22118cd1b0862554db445",
      "name": "ai_design_strategy_receipts_session_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_design_sessions",
      "relation": "ai_design_strategy_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_design_strategy_receipts_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_design_strategy_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        10
      ],
      "definition_sha256": "baf365a0e6cd773cdf07436362c7f5404c7cc4b09a39db1a7c3bc2b606148151",
      "name": "ai_display_angle_admission_r_generation_input_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_angle_admission_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "0f1201e761873e08ed82aa895c5d274b39459505af065ac814474b7b864b95fa",
      "name": "ai_display_angle_admission_recei_expected_session_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_angle_admission_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2,
        3,
        4
      ],
      "definition_sha256": "bd26638e726868dcd2a8543fb6fb13eed1b7f703ab9bb1e7c1902b964ef75d38",
      "name": "ai_display_angle_admission_receipt_user_id_session_id_angle_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_angle_admission_receipts",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "fa026f6860f5858527e108d6c23b79fa5dee153c574f9cac68108122026a040c",
      "name": "ai_display_angle_admission_receipts_angle_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_angle_admission_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        11
      ],
      "definition_sha256": "067fb6b3a94a275bb5ded1d1dbd335c236df6a4fd19093d0b0b5843de821f0d8",
      "name": "ai_display_angle_admission_receipts_billing_price_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_angle_admission_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        7,
        6
      ],
      "definition_sha256": "0779cd1e8c8701c82e0fb140bdfc31e9fd903f9887304a40b4958b275a5ed391",
      "name": "ai_display_angle_admission_receipts_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_angle_admission_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        8,
        4,
        5
      ],
      "definition_sha256": "74b2886bde4c3a07e1e4ef6330e5758564c36d0625cd8915cb3c7a80b4f356fe",
      "name": "ai_display_angle_admission_receipts_check1",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_angle_admission_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        12,
        4
      ],
      "definition_sha256": "8b3062b7835bba0cb8afd9ebf9dcbb254c687756885c5650b29f320e4edc1f34",
      "name": "ai_display_angle_admission_receipts_check2",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_angle_admission_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "a7a18ec53e91a9e4995e8a5a236040c08f39a193810a7d3d5fe7c86eb78e60f5",
      "name": "ai_display_angle_admission_receipts_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_display_angle_admission_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2,
        1
      ],
      "definition_sha256": "854ca237646c1cd1d6354fb3df8cd3bc83d931e1ed8b8919b7146698d68aea20",
      "name": "ai_display_angle_admission_receipts_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_angle_admission_receipts",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        12
      ],
      "definition_sha256": "d89161791da29fb730603e5597f48d41a4c960a80a9a373847cc82df3013f573",
      "name": "ai_display_angle_admission_receipts_receipt_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_angle_admission_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "b53cd02ba32a732b15186d9e6b715daea3194ba26fd999fcc0949b5356fc0cd3",
      "name": "ai_display_angle_admission_receipts_request_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_angle_admission_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "4dfb6731cc27dfc81642383ec000791ec170224838ad2560b0f4a21781c4de67",
      "name": "ai_display_angle_admission_receipts_result_generation_ids_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_angle_admission_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "4f208883ecb3543ad990dbcff06b6425654ea7f51a9474bbfef62930fa7bf59b",
      "name": "ai_display_angle_admission_receipts_session_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_display_sessions",
      "relation": "ai_display_angle_admission_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_display_angle_admission_receipts_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_display_angle_admission_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2,
        5
      ],
      "definition_sha256": "3479a02c539ab43f93aaae5277468066ab88156801a746a369018b2f51b9d27c",
      "name": "ai_display_angle_admission_receipts_user_id_generation_id_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_angle_admission_receipts",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        3,
        4
      ],
      "definition_sha256": "53a25075b6fb3f63042ecfa6ac2486a93b925aaba931e2449ec2d5a2fcb4435a",
      "name": "ai_display_session_cancel_rec_session_id_expected_session_v_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_session_cancel_receipts",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "0f1201e761873e08ed82aa895c5d274b39459505af065ac814474b7b864b95fa",
      "name": "ai_display_session_cancel_receip_expected_session_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_session_cancel_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        5,
        4
      ],
      "definition_sha256": "0779cd1e8c8701c82e0fb140bdfc31e9fd903f9887304a40b4958b275a5ed391",
      "name": "ai_display_session_cancel_receipts_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_session_cancel_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "0548eef4eeaf6cdf57e3d39499b41d77c810508bc103ffae5dd1eb7dac498194",
      "name": "ai_display_session_cancel_receipts_generation_ids_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_session_cancel_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2,
        1
      ],
      "definition_sha256": "854ca237646c1cd1d6354fb3df8cd3bc83d931e1ed8b8919b7146698d68aea20",
      "name": "ai_display_session_cancel_receipts_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_session_cancel_receipts",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "b53cd02ba32a732b15186d9e6b715daea3194ba26fd999fcc0949b5356fc0cd3",
      "name": "ai_display_session_cancel_receipts_request_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_session_cancel_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "f23cd2b9c030d1e53396d6b13cb2ab8fdc505cc802a479673f2f878729a64515",
      "name": "ai_display_session_cancel_receipts_result_job_statuses_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_session_cancel_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "4f208883ecb3543ad990dbcff06b6425654ea7f51a9474bbfef62930fa7bf59b",
      "name": "ai_display_session_cancel_receipts_session_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_display_sessions",
      "relation": "ai_display_session_cancel_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_display_session_cancel_receipts_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_display_session_cancel_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "baf365a0e6cd773cdf07436362c7f5404c7cc4b09a39db1a7c3bc2b606148151",
      "name": "ai_display_session_create_re_generation_input_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_session_create_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "067fb6b3a94a275bb5ded1d1dbd335c236df6a4fd19093d0b0b5843de821f0d8",
      "name": "ai_display_session_create_receipts_billing_price_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_session_create_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "a7a18ec53e91a9e4995e8a5a236040c08f39a193810a7d3d5fe7c86eb78e60f5",
      "name": "ai_display_session_create_receipts_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_display_session_create_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2,
        1
      ],
      "definition_sha256": "854ca237646c1cd1d6354fb3df8cd3bc83d931e1ed8b8919b7146698d68aea20",
      "name": "ai_display_session_create_receipts_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_session_create_receipts",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "b53cd02ba32a732b15186d9e6b715daea3194ba26fd999fcc0949b5356fc0cd3",
      "name": "ai_display_session_create_receipts_request_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_session_create_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "aca42e67a84b22901ee56c7b1f04a2a3638c5ce82dda3c4df02241545d115dfa",
      "name": "ai_display_session_create_receipts_result_session_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_session_create_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "4f208883ecb3543ad990dbcff06b6425654ea7f51a9474bbfef62930fa7bf59b",
      "name": "ai_display_session_create_receipts_session_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_display_sessions",
      "relation": "ai_display_session_create_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_display_session_create_receipts_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_display_session_create_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2,
        4
      ],
      "definition_sha256": "3479a02c539ab43f93aaae5277468066ab88156801a746a369018b2f51b9d27c",
      "name": "ai_display_session_create_receipts_user_id_generation_id_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_session_create_receipts",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        2,
        3
      ],
      "definition_sha256": "4109bb3f815fc7b40cc25c7c1717b1e47f480bb31b8e526a2549ae13a6e911ba",
      "name": "ai_display_session_create_receipts_user_id_session_id_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_session_create_receipts",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "ai_display_angle_admission_receipt_required",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_sessions",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": [
        16
      ],
      "definition_sha256": "b53cd02ba32a732b15186d9e6b715daea3194ba26fd999fcc0949b5356fc0cd3",
      "name": "ai_display_request_fingerprint_shape",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_sessions",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "ai_display_session_cancel_exact",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_sessions",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "ai_display_session_create_receipt_required",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_sessions",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": [
        17
      ],
      "definition_sha256": "3d68fb756a2b833a7000f5c66086429afe13f7a681f92fa282e7fe289038a88c",
      "name": "ai_display_session_version_positive",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_sessions",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "ai_display_sessions_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_sessions",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "ca56ad37fc00e740721375fbfb39d5cf9eb9535f3a486a4de9a0767de06f8dfb",
      "name": "ai_display_sessions_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_sessions",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "ai_display_sessions_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_display_sessions",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        4,
        6
      ],
      "definition_sha256": "7f549d65d190c9c23301ef77209c7136a7ee1878fd7eebbc31b0325852d550a8",
      "name": "ai_generation_cancel_receipts_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_cancel_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "1e33982fab87f38d7fbc3b1943bdfafea1166367384690fe8a884ed62b6fbba1",
      "name": "ai_generation_cancel_receipts_expected_attempt_count_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_cancel_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "2563d6849ead6f62cf1d11e84f71bae1c8501511f993cb6b5b74dade716ac716",
      "name": "ai_generation_cancel_receipts_expected_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_cancel_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3,
        4,
        5
      ],
      "definition_sha256": "ef1bb2c55035005b0c470334488e6d38d6f37a7c5af9d8ae3338109c8170529d",
      "name": "ai_generation_cancel_receipts_generation_id_expected_status_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_cancel_receipts",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "a7a18ec53e91a9e4995e8a5a236040c08f39a193810a7d3d5fe7c86eb78e60f5",
      "name": "ai_generation_cancel_receipts_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_generation_cancel_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2,
        1
      ],
      "definition_sha256": "854ca237646c1cd1d6354fb3df8cd3bc83d931e1ed8b8919b7146698d68aea20",
      "name": "ai_generation_cancel_receipts_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_cancel_receipts",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "b53cd02ba32a732b15186d9e6b715daea3194ba26fd999fcc0949b5356fc0cd3",
      "name": "ai_generation_cancel_receipts_request_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_cancel_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "1322447dac57fdfadf982732750e7c885e5f535806c6d5321ebb3df9c963d9fe",
      "name": "ai_generation_cancel_receipts_result_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_cancel_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_generation_cancel_receipts_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_generation_cancel_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "agent_app_completion",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_jobs",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "agent_held_complete",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_jobs",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "ai_generation_cancel_exact",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_jobs",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": [
        5,
        15,
        16,
        18,
        19
      ],
      "definition_sha256": "74f684b533848158c80709f2cf029c8e49d9b6a3f672b98738ba3c4f3fc9aeb1",
      "name": "ai_generation_job_lease_shape",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_jobs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        5,
        18,
        19,
        20,
        21,
        22,
        23,
        24,
        25,
        27,
        26
      ],
      "definition_sha256": "8a0b20a50f0afbf1b5d8af21b6eedf556a4727c88b81a55ca3c4427d9c2e8a06",
      "name": "ai_generation_job_state_authority",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_jobs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        15
      ],
      "definition_sha256": "658e8ea2ab5fb0f9b6569cd093344e5a4159ee79224942c71bb3744294bc0eae",
      "name": "ai_generation_jobs_attempt_count_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_jobs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        13
      ],
      "definition_sha256": "78e9afd31f7453d6f8fb894ec1c064c2cfdf2a2d9092af17cc190f6fafbc66a6",
      "name": "ai_generation_jobs_estimated_credits_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_jobs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        11
      ],
      "definition_sha256": "335a2cde44af9e6d3aa3ca6b6c43c773d3be9192f56bc7d1346dd100d688ca8c",
      "name": "ai_generation_jobs_input_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_jobs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "aef473f461d500649a2e19f1904749e3c31b18b2f18bdfd03bf2d8b0a3ffd8e9",
      "name": "ai_generation_jobs_kind_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_jobs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        16
      ],
      "definition_sha256": "8cdfe9121cb767e4629fb82619215522e5e747ab956663c4c51a30c8c8eb5d0d",
      "name": "ai_generation_jobs_max_attempts_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_jobs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "950e05f3d3717dd95ecd1e437b347aa93c801ba47955c635ca7cb4be8369d760",
      "name": "ai_generation_jobs_mode_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_jobs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "ai_generation_jobs_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_jobs",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "4f97abcd4d34f45dc7af33a538bc43768f965d2e193df430dfcaa982af18d6d1",
      "name": "ai_generation_jobs_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_jobs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "ai_generation_jobs_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_generation_jobs",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        7,
        9
      ],
      "definition_sha256": "8427fd2dcd2b5f0f4955b738fc7351c818ed325f91373f6d1cf0d3b29fdac531",
      "name": "ai_template_usage_authority_count",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_template_usage",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1,
        2
      ],
      "definition_sha256": "b3ff105eef61479d7d756e5396bd72610b5d4f8d10224d801a7d98270e8c8adb",
      "name": "ai_template_usage_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_template_usage",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "ai_template_usage_projection_exact",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_template_usage",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "ai_template_usage_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_template_usage",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        12,
        14,
        15,
        13
      ],
      "definition_sha256": "cb793f92b61f41e2fc1e32caaa336f76eaa00d4fb50194e7ea7495bbe1f0eced",
      "name": "ai_template_usage_event_result_shape",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_template_usage_events",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "ccf47eeea837bbb1f3809c856f1e4a3a1175f8646a2eef832aa0b2c8cda75492",
      "name": "ai_template_usage_events_event_type_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_template_usage_events",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "a7a18ec53e91a9e4995e8a5a236040c08f39a193810a7d3d5fe7c86eb78e60f5",
      "name": "ai_template_usage_events_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_template_usage_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "433e3087df117d03f99b20b417a82fda4cf153c516df5c6a3ea97f366e4d5d55",
      "name": "ai_template_usage_events_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_template_usage_events",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "59d46fb8a3887a62312b4502b34682dfaaa16f69481d2531e9b23688903d6a92",
      "name": "ai_template_usage_events_product_type_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_template_usage_events",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        11
      ],
      "definition_sha256": "b53cd02ba32a732b15186d9e6b715daea3194ba26fd999fcc0949b5356fc0cd3",
      "name": "ai_template_usage_events_request_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_template_usage_events",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "afabac034c1df207842827b5e55f237569d6110c8c2ecd4ec15e11f2aac4b1ad",
      "name": "ai_template_usage_events_source_type_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_template_usage_events",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "94e7f5d41aafecddeb38474cf672fccac7a6a8a1ef214dbecb25b068b2d6dc82",
      "name": "ai_template_usage_events_template_key_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_template_usage_events",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "a476ad244920ba05abaf5dd822a6cd4f61b2e0ad733b240757c2f0f64b60381c",
      "name": "ai_template_usage_events_template_title_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_template_usage_events",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2,
        3,
        4
      ],
      "definition_sha256": "4a5c603c19c0a8f6de018044d2c290491e8ae92472a3333c213d00c224efdaa1",
      "name": "ai_template_usage_events_user_id_event_type_event_id_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_template_usage_events",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_template_usage_events_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_template_usage_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1,
        2
      ],
      "definition_sha256": "854ca237646c1cd1d6354fb3df8cd3bc83d931e1ed8b8919b7146698d68aea20",
      "name": "content_favorite_mutation_receipts_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_favorite_mutation_receipts",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "content_favorite_mutation_receipts_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "content_favorite_mutation_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        5,
        6,
        3,
        4
      ],
      "definition_sha256": "c206172718a2bc3906894ca94ff714b28e50ea29f50a43dde5bcc82a6106c32e",
      "name": "content_favorite_receipt_shape",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_favorite_mutation_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1,
        13
      ],
      "definition_sha256": "d85d25399eb1f613c5ffa941979aadfda53820c7c30fe18a52c4ff09d2d6e2e9",
      "name": "profile_account_domain_unique",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "profiles",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        13
      ],
      "definition_sha256": "cb786b837644feb5f482a4f01a966eb61f03edacab67a3eff16922c61d1d5f27",
      "name": "profiles_account_domain_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "profiles",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        11
      ],
      "definition_sha256": "095d7a397d0b0e74b440680f5a7aef511536ebc9cfcc81fbbf880614b157d22f",
      "name": "profiles_account_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "profiles",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        12
      ],
      "definition_sha256": "0e775865a654ae91937ff7d4f34be245d384b5236283026a58b0a7fb646895a6",
      "name": "profiles_management_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "profiles",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "profiles_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "profiles",
      "schema": "public",
      "type": "p",
      "validated": true
    }
  ],
  "triggers": [
    {
      "enabled": "O",
      "function": "validate_ai_design_generation_apply_receipt",
      "function_sha256": "cb6ab09116e512b6f53ac3e4479dc01a2cf20a226e634c6006e4a31f8e7a26b7",
      "name": "ai_design_generation_apply_receipt_exact",
      "relation": "ai_design_generation_apply_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "c8d42bda209ed4adf4c116538ac2cba3061d1d55cdabc531b9a2d82105c9d7a0"
    },
    {
      "enabled": "O",
      "function": "prevent_ai_evidence_delete",
      "function_sha256": "98596538e1772527975fe70f2c05b17185a28dbd01ad97711aede16da09a6c9f",
      "name": "ai_design_generation_apply_receipt_immutable",
      "relation": "ai_design_generation_apply_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "b5994ff7fd1d26b9fae95574765c5e05d0aa27081ffa825d7b90202c31544dcc"
    },
    {
      "enabled": "O",
      "function": "validate_ai_design_generation_cancel_receipt",
      "function_sha256": "7eaa7ec15c198b095ae7f8b43569ae82aff42489ce65455234146b732abfada5",
      "name": "ai_design_generation_cancel_receipt_exact",
      "relation": "ai_design_generation_cancel_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "b5d7c6cd04849143838311eaf82ba1c640b3be5ecc24901dc25aa51f3485e7a8"
    },
    {
      "enabled": "O",
      "function": "prevent_ai_evidence_delete",
      "function_sha256": "98596538e1772527975fe70f2c05b17185a28dbd01ad97711aede16da09a6c9f",
      "name": "ai_design_generation_cancel_receipt_immutable",
      "relation": "ai_design_generation_cancel_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "8f5815cb2ec7bf2e9a943a71a7942edf21d44990a1d78d8dd2214dcd60dff46c"
    },
    {
      "enabled": "O",
      "function": "validate_ai_design_generation_receipt",
      "function_sha256": "12bf7d789bcc21116074792482f5994edddd22ec8e4c37f4f107a2ef0e73e878",
      "name": "ai_design_generation_receipt_exact",
      "relation": "ai_design_generation_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "166b7181b46293471b3bde139d0c39154f49c61ebcce3d3a8a1cac7638cdfd34"
    },
    {
      "enabled": "O",
      "function": "prevent_ai_evidence_delete",
      "function_sha256": "98596538e1772527975fe70f2c05b17185a28dbd01ad97711aede16da09a6c9f",
      "name": "ai_design_generation_receipt_immutable",
      "relation": "ai_design_generation_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "b9184a6e3ea4ec99c57d88724a233bb9779e36140901b2018aca6654833ecd17"
    },
    {
      "enabled": "O",
      "function": "validate_ai_design_generation_retry_receipt",
      "function_sha256": "8e9e6b5595a4e22c981c2de39739503c6dba3bc9e45409d6ca5072f0b3bde8bd",
      "name": "ai_design_generation_retry_receipt_exact",
      "relation": "ai_design_generation_retry_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "f76aa8634721b405b0dadcd65f1cd7d870f0024d85cf65731741e1c044e494af"
    },
    {
      "enabled": "O",
      "function": "prevent_ai_evidence_delete",
      "function_sha256": "98596538e1772527975fe70f2c05b17185a28dbd01ad97711aede16da09a6c9f",
      "name": "ai_design_generation_retry_receipt_immutable",
      "relation": "ai_design_generation_retry_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "e090f411477a22d1ff3624a446e4c9a94d7df1264855bd4921b8945d9e0b6268"
    },
    {
      "enabled": "O",
      "function": "validate_ai_design_intent_receipt",
      "function_sha256": "7f9f9b144fbfb8191ca553f2064e6106f0801ed410cd71a9006605f90c897026",
      "name": "ai_design_intent_receipt_exact",
      "relation": "ai_design_intent_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "ae9c8d53862a4fe8eb873236a4fcc41b9ca09bdbc3845c7371601f9ef81a1b1e"
    },
    {
      "enabled": "O",
      "function": "prevent_ai_evidence_delete",
      "function_sha256": "98596538e1772527975fe70f2c05b17185a28dbd01ad97711aede16da09a6c9f",
      "name": "ai_design_intent_receipt_immutable",
      "relation": "ai_design_intent_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "c7fa0875a80c559e4ffd7c4142dc9e7a4a75a4a71cd2a7409f4f4e3897feb894"
    },
    {
      "enabled": "O",
      "function": "validate_ai_design_session_create_receipt",
      "function_sha256": "d9e208c9477eb0c769b5312be22ae09920d7021ff320d9e4292ea81c503a802a",
      "name": "ai_design_session_create_receipt_exact",
      "relation": "ai_design_session_create_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "3acfc99721535b98c5a7f122645e42c9aaa2901783d95b0b6e1c2d7c853b785f"
    },
    {
      "enabled": "O",
      "function": "prevent_ai_evidence_delete",
      "function_sha256": "98596538e1772527975fe70f2c05b17185a28dbd01ad97711aede16da09a6c9f",
      "name": "ai_design_session_create_receipt_immutable",
      "relation": "ai_design_session_create_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "dccefa71b6625634ac360c409c5c9dc32c91c475c68d855361432b5dd1857f53"
    },
    {
      "enabled": "O",
      "function": "validate_ai_design_session_reset_receipt",
      "function_sha256": "b6e8148ef07e96bd8d0cc0e80611f90169af17621685c866db24902bd1c498b1",
      "name": "ai_design_session_reset_receipt_exact",
      "relation": "ai_design_session_reset_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "c7578d0533cab953f0bd965f43c5175d6f440c50f0bde3574619ddd7d655f237"
    },
    {
      "enabled": "O",
      "function": "prevent_ai_evidence_delete",
      "function_sha256": "98596538e1772527975fe70f2c05b17185a28dbd01ad97711aede16da09a6c9f",
      "name": "ai_design_session_reset_receipt_immutable",
      "relation": "ai_design_session_reset_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "b8d272acd855c22adbfea653e8ab3e980aca34f48f28a8767ccbb7665b7b2460"
    },
    {
      "enabled": "O",
      "function": "validate_ai_design_apply_binding",
      "function_sha256": "c5e7f4bc22a3912944b55d238a318fee86de1e95c7cc2aefeddc32a6944e556e",
      "name": "ai_design_apply_binding_exact",
      "relation": "ai_design_sessions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "283f05b5784e38ef908a78b208b4e47f38ebdf0f938fcc0287d4b4912ee7b364"
    },
    {
      "enabled": "O",
      "function": "validate_ai_design_cancel_binding",
      "function_sha256": "8655b5c31c4d9c01efb06234710562a64303366bd7a198111148df1d66e819f4",
      "name": "ai_design_cancel_binding_exact",
      "relation": "ai_design_sessions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "0d75b2f4c36956ff896d893f9c0385e9bd9c078e94f93b9bd58411ad9ef8618e"
    },
    {
      "enabled": "O",
      "function": "validate_ai_design_generation_binding",
      "function_sha256": "445c3481ba1914ed4fe41a1ad8c9aea61b631b1c7e4077f5566eb0731762d5db",
      "name": "ai_design_generation_binding_exact",
      "relation": "ai_design_sessions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "fe8cd1fe15b2d88d9736a14e1a736379eea223985a5fd0f94530e1fffefad993"
    },
    {
      "enabled": "O",
      "function": "validate_ai_design_intent_transition",
      "function_sha256": "0b7f9f2f566c83f5e9c8e352e6038cd26b29fa8442c53afa94f1140f7b5bc2c2",
      "name": "ai_design_intent_transition_exact",
      "relation": "ai_design_sessions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "94838982cd165b2f7213acdb357fc33692e1b325a6240f048f2f9b7ed41685af"
    },
    {
      "enabled": "O",
      "function": "validate_ai_design_reset_transition",
      "function_sha256": "b305cbfb9316e42623859b3df19c187c2db15964f2abef3e5dd782f9345becec",
      "name": "ai_design_reset_transition_exact",
      "relation": "ai_design_sessions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "1fa78dcbce61d630f4ca72765fa017af604ae8c7ac9326164c836946f5b3ce15"
    },
    {
      "enabled": "O",
      "function": "validate_ai_design_session_create",
      "function_sha256": "746d014d14fb2d4c445110196ee919dedc497a9cabb676fc313e61ec7102e259",
      "name": "ai_design_session_create_exact",
      "relation": "ai_design_sessions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "509e335c4d6984fc1092a168f5c63fe62f07b602f27c7696d3913ce15194c6ba"
    },
    {
      "enabled": "O",
      "function": "validate_ai_design_strategies_transition",
      "function_sha256": "91b60834eb041ad44017d9f7da353d09d40f887886d9afec001cea82c9202248",
      "name": "ai_design_strategies_transition_exact",
      "relation": "ai_design_sessions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "0ac0e171d373907f8728bd1b9d4b1e69067167d8798882fa94064f5dd4fe9900"
    },
    {
      "enabled": "O",
      "function": "validate_ai_design_strategy_receipt",
      "function_sha256": "670db7b5e2635a0def80052dd61204e125b76c4efcfdbed08e2fd7b2223591c1",
      "name": "ai_design_strategy_receipt_exact",
      "relation": "ai_design_strategy_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "d5d7918c1b025c50d680a11d416e08484d7d94a7069eb808ed0cb3155205c4e0"
    },
    {
      "enabled": "O",
      "function": "prevent_ai_evidence_delete",
      "function_sha256": "98596538e1772527975fe70f2c05b17185a28dbd01ad97711aede16da09a6c9f",
      "name": "ai_design_strategy_receipt_immutable",
      "relation": "ai_design_strategy_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "43e9a0923f8f3a02e8ebcdc344492c39585b517773d1451900b08cfbb2bf996a"
    },
    {
      "enabled": "O",
      "function": "validate_ai_display_angle_admission_receipt",
      "function_sha256": "75244e83b002370d01ae0157d7ed2a394a0e79bbf485139e351e81de94b18cbf",
      "name": "ai_display_angle_admission_receipt_exact",
      "relation": "ai_display_angle_admission_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "63752af5163cee08f528b0a7d2c2cd35bc51d365fb6b88385ddf108c24cb2e8a"
    },
    {
      "enabled": "O",
      "function": "prevent_ai_evidence_delete",
      "function_sha256": "98596538e1772527975fe70f2c05b17185a28dbd01ad97711aede16da09a6c9f",
      "name": "ai_display_angle_admission_receipt_immutable",
      "relation": "ai_display_angle_admission_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "6b751a5e5e377a690a49928752eb27b4f7d1212339d5e0869cf6b5de5f570fdd"
    },
    {
      "enabled": "O",
      "function": "validate_ai_display_session_cancel_receipt",
      "function_sha256": "15f27a607e632a2be2cc894fe489aa61e06bb0389b27c4c28962e9babb36bf25",
      "name": "ai_display_session_cancel_receipt_exact",
      "relation": "ai_display_session_cancel_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "a36902004c73c4c4dc60eb871683b31a259c321a245ece6a4af152acf0945afc"
    },
    {
      "enabled": "O",
      "function": "prevent_ai_evidence_delete",
      "function_sha256": "98596538e1772527975fe70f2c05b17185a28dbd01ad97711aede16da09a6c9f",
      "name": "ai_display_session_cancel_receipt_immutable",
      "relation": "ai_display_session_cancel_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "eee13fc3837a2460377429efe18dcbf53119e270c30d5a4e79ead9e7e35fa4e8"
    },
    {
      "enabled": "O",
      "function": "validate_ai_display_session_create_receipt",
      "function_sha256": "73de62c7bc04378801f4057e5e751da882f31905c963cb647b7f0e9faf9b2b4d",
      "name": "ai_display_session_create_receipt_exact",
      "relation": "ai_display_session_create_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "5949f417d31de3f7bcce8701af2cf6066dbd4ae05a6295e2702374a3319135c6"
    },
    {
      "enabled": "O",
      "function": "prevent_ai_evidence_delete",
      "function_sha256": "98596538e1772527975fe70f2c05b17185a28dbd01ad97711aede16da09a6c9f",
      "name": "ai_display_session_create_receipt_immutable",
      "relation": "ai_display_session_create_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "973a804c30534ad235d8d933eeb106d4f065cceb4fc48b4213137921f12a7b44"
    },
    {
      "enabled": "O",
      "function": "require_ai_display_angle_admission_receipt",
      "function_sha256": "af7eddda4a36d4b438d900b4d6973d3de341aaeb9e17883d75760aca1ab5acd0",
      "name": "ai_display_angle_admission_receipt_required",
      "relation": "ai_display_sessions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "65b6278165e4023895eac525937bb381d6881ad29a9c4b42cac8eaf4be22b496"
    },
    {
      "enabled": "O",
      "function": "validate_ai_display_generation_bindings",
      "function_sha256": "49fe037f258c858461bc14e2751f810c9b2a750b88cc18db779a5717e64e682e",
      "name": "ai_display_generation_bindings_exact",
      "relation": "ai_display_sessions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "1548ec1e9b633550972580767133dd2bae1497cbbeb8a3617dc85d3fd4776768"
    },
    {
      "enabled": "O",
      "function": "validate_ai_display_session_cancel_transition",
      "function_sha256": "efb61581224e3230c916a05ab286c4a952b1c3f6867af1be1342193ae39d9ded",
      "name": "ai_display_session_cancel_exact",
      "relation": "ai_display_sessions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "492abdf821f08a0b1f46fd63deea33a6a69c037000cc47ba242e6a37fd1dde60"
    },
    {
      "enabled": "O",
      "function": "require_ai_display_session_create_receipt",
      "function_sha256": "3062a921b704efa404700f9da4f9521d2ea4f842970d212ff9b50213a2b70265",
      "name": "ai_display_session_create_receipt_required",
      "relation": "ai_display_sessions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "524e949d2043724698fc5f71095ef791c37e0c0e385ee6a596caab8669f6e6e9"
    },
    {
      "enabled": "O",
      "function": "guard_ai_display_session_identity",
      "function_sha256": "ede6a0b26e739e4289c13f7e40cd457a3a5e187056ac314668d5641ba905fed0",
      "name": "ai_display_session_identity_immutable",
      "relation": "ai_display_sessions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "a02c071dd2f23b5ce50e2dc033dc733150e1e2c4e99d2ae456862a20af2a3138"
    },
    {
      "enabled": "O",
      "function": "validate_ai_generation_cancel_receipt",
      "function_sha256": "ceed3e83cc5688b904ac1a470ad755cd0034672ace13eeebfd83e685c3b920dc",
      "name": "ai_generation_cancel_receipt_exact",
      "relation": "ai_generation_cancel_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "6b08f56268ed63e89fde457ad822d69496c3877432eb1ded0443ea987eadfe02"
    },
    {
      "enabled": "O",
      "function": "prevent_ai_evidence_delete",
      "function_sha256": "98596538e1772527975fe70f2c05b17185a28dbd01ad97711aede16da09a6c9f",
      "name": "ai_generation_cancel_receipt_immutable",
      "relation": "ai_generation_cancel_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "12cb3041f1b5dbca9924b95b55cfd1dabf84b80ecaf22f0aac18a82f877f64f4"
    },
    {
      "enabled": "O",
      "function": "check_agent_app_completion",
      "function_sha256": "250277db5a3d1e9e178be1db465ae1c6fc863e7be3abe8c77aa3953a4418da44",
      "name": "agent_app_completion",
      "relation": "ai_generation_jobs",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "448e5c417a18d717b80e85ec001dd1869751cd7dc7ed0668ae9aeddf85a3069e"
    },
    {
      "enabled": "O",
      "function": "check_agent_held_settlement",
      "function_sha256": "1282c9c4066fe31c16ee13898391b5ec941167ad878c6c431a3f0472340830fd",
      "name": "agent_held_complete",
      "relation": "ai_generation_jobs",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "0993ef00fb97bd691d7e32fb1514b1b8c4af058b9dcedbe11d58244b686e7f40"
    },
    {
      "enabled": "O",
      "function": "guard_agent_routed_generation",
      "function_sha256": "0f4ee7b09f42875053d45bd3fd1b2dae027a7de530e99c5f755288b061085cfc",
      "name": "agent_routed_generation_guard",
      "relation": "ai_generation_jobs",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "105bca02b3e0136a62cc2da78d00f9f12eddcd084730dabb782e7932cfaa02ed"
    },
    {
      "enabled": "O",
      "function": "validate_ai_generation_cancel_transition",
      "function_sha256": "5c8c81e22c1fd75ff8ba16d4371fc7fc83449690c0f74400d21058388b4d6598",
      "name": "ai_generation_cancel_exact",
      "relation": "ai_generation_jobs",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "57e5c696ce447d7ff2fbc0c1961a84ff79c7fdc9e1ee2d2864bd7f4d75a5bfa9"
    },
    {
      "enabled": "O",
      "function": "record_generation_conversion_fact",
      "function_sha256": "919bd1d306749b15b4c59383bb612e0ec0f28ed2936fba4827c5219ddae6fac7",
      "name": "ai_generation_conversion_fact",
      "relation": "ai_generation_jobs",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "7526c11352cb641787cfe4344ecd12b3da7c4c95da352d2d244db243f4873046"
    },
    {
      "enabled": "O",
      "function": "guard_display_generation_terminal",
      "function_sha256": "82fbd63769a4a3f7e8a3176cfd58dbfcb772e5b77175feacc586399f8cc332b1",
      "name": "display_generation_terminal_guard",
      "relation": "ai_generation_jobs",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "b85cec44c107f535a87db83b47b5431aef7ae004fbe12e6b5bf942640d6d6028"
    },
    {
      "enabled": "O",
      "function": "guard_display_review_completion",
      "function_sha256": "b01ff4f8ef65282581bfe8111c8c6bb0feed36c1ec7630516a18bccec22cd5cc",
      "name": "display_review_completion_guard",
      "relation": "ai_generation_jobs",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "c38f63c24c19cd2b8a73e5a0000c2bde6f70feef6e3d381fdac30289f998b9ab"
    },
    {
      "enabled": "O",
      "function": "enforce_platform_ai_admission",
      "function_sha256": "78f1ae79e68d928d163b2f097139bd9e454e36ebd13b85f5dc253cc5f1677ee2",
      "name": "platform_ai_admission_guard",
      "relation": "ai_generation_jobs",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "fe3a7c6e00d8f4f067f0aff65d21f6f4b1d49eeb638eacb8d8e7d2442aeb9136"
    },
    {
      "enabled": "O",
      "function": "guard_ai_template_usage_baseline",
      "function_sha256": "61b25f259aa517cfb60747a0f5fe384dd9017c39778995cce1c61354c91a00d2",
      "name": "ai_template_usage_baseline_guard",
      "relation": "ai_template_usage",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "2020e4267595686ea65197cca9403b19e92da1b1941492c84022b5286cfef1dc"
    },
    {
      "enabled": "O",
      "function": "validate_ai_template_usage_projection",
      "function_sha256": "6a77e56aa9ca4ac6623c7ef018dc191aeb24fa321f2f02e620b1b79f3fdbed4d",
      "name": "ai_template_usage_projection_exact",
      "relation": "ai_template_usage",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "81775e9d6d55a980f2814861c2083dec8aedc0e5029c38d74c14dccbb6c2bd3c"
    },
    {
      "enabled": "O",
      "function": "validate_ai_template_usage_event",
      "function_sha256": "d7e8f897d6ba4211682431d7f559e34754a2847b1ab6d98ce2656a9633247186",
      "name": "ai_template_usage_event_exact",
      "relation": "ai_template_usage_events",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "a3d3c97272993493a63f737b3ecf1593c913d6e86fef19bb42f7286fba01db4d"
    },
    {
      "enabled": "O",
      "function": "prevent_ai_evidence_delete",
      "function_sha256": "98596538e1772527975fe70f2c05b17185a28dbd01ad97711aede16da09a6c9f",
      "name": "ai_template_usage_event_immutable",
      "relation": "ai_template_usage_events",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "7552f81279173c8769b62ceb1ad797744b2143689b57c6ba13d74e52ece63b9b"
    },
    {
      "enabled": "O",
      "function": "prevent_content_favorite_receipt_mutation",
      "function_sha256": "c626cf45caac767b11ca52b2039733948f14652bb5f9c69d827891a43f5bc7f4",
      "name": "content_favorite_mutation_receipts_immutable",
      "relation": "content_favorite_mutation_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "3bcd92a55d1540605bc647fbe4ba1909a55ae8ae68f279a3be3c108091903f9b"
    },
    {
      "enabled": "O",
      "function": "protect_management_identity",
      "function_sha256": "19658db6f80d004d01f0e27ecddd48e3f7d4cf7081e9e887f50d42b865ea0af0",
      "name": "profiles_identity_domain_guard",
      "relation": "profiles",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "86f3d0c4c009347e1d4fdef679fcfc806567002c18628cf32b2c8de4108ce6a0"
    }
  ],
  "policies": [
    {
      "command": "*",
      "expression_sha256": "6e3bdfc040abb76d4960f5074fb149e9165d6675967e2e407a79bae81f6786a8",
      "name": "account_deletion_owner",
      "permissive": true,
      "relation": "account_deletion_requests",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "ai_design_generation_apply_receipts_owner",
      "permissive": true,
      "relation": "ai_design_generation_apply_receipts",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "ai_design_generation_cancel_receipts_owner",
      "permissive": true,
      "relation": "ai_design_generation_cancel_receipts",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "ai_design_generation_receipts_owner",
      "permissive": true,
      "relation": "ai_design_generation_receipts",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "ai_design_generation_retry_receipts_owner",
      "permissive": true,
      "relation": "ai_design_generation_retry_receipts",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "ai_design_intent_receipts_owner",
      "permissive": true,
      "relation": "ai_design_intent_receipts",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "ai_design_session_create_receipts_owner",
      "permissive": true,
      "relation": "ai_design_session_create_receipts",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "ai_design_session_reset_receipts_owner",
      "permissive": true,
      "relation": "ai_design_session_reset_receipts",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "ai_design_sessions_owner",
      "permissive": true,
      "relation": "ai_design_sessions",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "ai_design_strategy_receipts_owner",
      "permissive": true,
      "relation": "ai_design_strategy_receipts",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "ai_display_angle_admission_receipts_owner",
      "permissive": true,
      "relation": "ai_display_angle_admission_receipts",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "ai_display_session_cancel_receipts_owner",
      "permissive": true,
      "relation": "ai_display_session_cancel_receipts",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "ai_display_session_create_receipts_owner",
      "permissive": true,
      "relation": "ai_display_session_create_receipts",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "ai_display_sessions_owner",
      "permissive": true,
      "relation": "ai_display_sessions",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "ai_generation_cancel_receipts_owner",
      "permissive": true,
      "relation": "ai_generation_cancel_receipts",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "ai_generation_jobs_owner",
      "permissive": true,
      "relation": "ai_generation_jobs",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "ai_template_usage_owner",
      "permissive": true,
      "relation": "ai_template_usage",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "ai_template_usage_events_owner",
      "permissive": true,
      "relation": "ai_template_usage_events",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "content_favorite_mutation_receipts_owner",
      "permissive": true,
      "relation": "content_favorite_mutation_receipts",
      "roles": [
        "0"
      ],
      "schema": "public"
    }
  ],
  "incoming": [
    {
      "columns": [
        3
      ],
      "definition_sha256": "8a1efb374c4b45b2a224b11636dd78f0f38b009112d22118cd1b0862554db445",
      "name": "ai_design_generation_apply_receipts_session_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_design_sessions",
      "relation": "ai_design_generation_apply_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "8a1efb374c4b45b2a224b11636dd78f0f38b009112d22118cd1b0862554db445",
      "name": "ai_design_generation_cancel_receipts_session_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_design_sessions",
      "relation": "ai_design_generation_cancel_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "8a1efb374c4b45b2a224b11636dd78f0f38b009112d22118cd1b0862554db445",
      "name": "ai_design_generation_receipts_session_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_design_sessions",
      "relation": "ai_design_generation_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "8a1efb374c4b45b2a224b11636dd78f0f38b009112d22118cd1b0862554db445",
      "name": "ai_design_generation_retry_receipts_session_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_design_sessions",
      "relation": "ai_design_generation_retry_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "8a1efb374c4b45b2a224b11636dd78f0f38b009112d22118cd1b0862554db445",
      "name": "ai_design_intent_receipts_session_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_design_sessions",
      "relation": "ai_design_intent_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "8a1efb374c4b45b2a224b11636dd78f0f38b009112d22118cd1b0862554db445",
      "name": "ai_design_session_create_receipts_session_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_design_sessions",
      "relation": "ai_design_session_create_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "8a1efb374c4b45b2a224b11636dd78f0f38b009112d22118cd1b0862554db445",
      "name": "ai_design_session_reset_receipts_session_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_design_sessions",
      "relation": "ai_design_session_reset_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "8a1efb374c4b45b2a224b11636dd78f0f38b009112d22118cd1b0862554db445",
      "name": "ai_design_strategy_receipts_session_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_design_sessions",
      "relation": "ai_design_strategy_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "4f208883ecb3543ad990dbcff06b6425654ea7f51a9474bbfef62930fa7bf59b",
      "name": "ai_display_angle_admission_receipts_session_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_display_sessions",
      "relation": "ai_display_angle_admission_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "4f208883ecb3543ad990dbcff06b6425654ea7f51a9474bbfef62930fa7bf59b",
      "name": "ai_display_session_cancel_receipts_session_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_display_sessions",
      "relation": "ai_display_session_cancel_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "4f208883ecb3543ad990dbcff06b6425654ea7f51a9474bbfef62930fa7bf59b",
      "name": "ai_display_session_create_receipts_session_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_display_sessions",
      "relation": "ai_display_session_create_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    }
  ]
} as const;
