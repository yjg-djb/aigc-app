export const contentErasureTables=[
  "public.creation_projects",
  "public.creation_assets",
  "public.content_comments",
  "public.content_creation_events",
  "public.content_follows",
  "public.content_interaction_events",
  "public.content_publication_appeals",
  "public.content_publication_events",
  "public.content_reactions",
  "public.content_share_events",
  "public.display_scenes",
  "public.generation_jobs",
  "public.knowledge_items",
  "public.prompt_definitions",
  "public.prompt_versions",
  "content_mutation_receipts.receipts"
] as const;
export const contentErasureCatalog={
  "relations": [
    {
      "force_rls": false,
      "kind": "r",
      "name": "receipts",
      "rls": true,
      "schema": "content_mutation_receipts"
    },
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
      "name": "agent_runtime_tasks",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_designer_sessions",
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
      "name": "content_comments",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "content_creation_events",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "content_follows",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "content_interaction_events",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "content_moderation_appeals",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "content_moderation_events",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "content_publication_appeals",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "content_publication_events",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "content_reactions",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "content_reports",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "content_share_events",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "creation_assets",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "creation_projects",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "creative_materials",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "display_scenes",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "generation_jobs",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "knowledge_items",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "profiles",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "prompt_definitions",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "prompt_versions",
      "rls": false,
      "schema": "public"
    }
  ],
  "columns": [
    {
      "default_sha256": null,
      "name": "source_event_key",
      "position": 1,
      "relation": "receipts",
      "required": true,
      "schema": "content_mutation_receipts",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "owner_id",
      "position": 2,
      "relation": "receipts",
      "required": true,
      "schema": "content_mutation_receipts",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "creation_id",
      "position": 3,
      "relation": "receipts",
      "required": true,
      "schema": "content_mutation_receipts",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "action",
      "position": 4,
      "relation": "receipts",
      "required": true,
      "schema": "content_mutation_receipts",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "creation_event_id",
      "position": 5,
      "relation": "receipts",
      "required": false,
      "schema": "content_mutation_receipts",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "publication_event_id",
      "position": 6,
      "relation": "receipts",
      "required": false,
      "schema": "content_mutation_receipts",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "request_intent",
      "position": 7,
      "relation": "receipts",
      "required": true,
      "schema": "content_mutation_receipts",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 8,
      "relation": "receipts",
      "required": true,
      "schema": "content_mutation_receipts",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "event_fingerprint",
      "position": 9,
      "relation": "receipts",
      "required": true,
      "schema": "content_mutation_receipts",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "event_snapshot",
      "position": 10,
      "relation": "receipts",
      "required": true,
      "schema": "content_mutation_receipts",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "response_status",
      "position": 11,
      "relation": "receipts",
      "required": true,
      "schema": "content_mutation_receipts",
      "type": "smallint"
    },
    {
      "default_sha256": null,
      "name": "response_item",
      "position": 12,
      "relation": "receipts",
      "required": true,
      "schema": "content_mutation_receipts",
      "type": "jsonb"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 13,
      "relation": "receipts",
      "required": true,
      "schema": "content_mutation_receipts",
      "type": "timestamp with time zone"
    },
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
      "name": "id",
      "position": 1,
      "relation": "agent_runtime_tasks",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "agent_runtime_tasks",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "project_id",
      "position": 3,
      "relation": "agent_runtime_tasks",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "operation",
      "position": 4,
      "relation": "agent_runtime_tasks",
      "required": false,
      "schema": "public",
      "type": "character varying(120)"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 5,
      "relation": "agent_runtime_tasks",
      "required": false,
      "schema": "public",
      "type": "character varying(128)"
    },
    {
      "default_sha256": null,
      "name": "request_sha256",
      "position": 6,
      "relation": "agent_runtime_tasks",
      "required": false,
      "schema": "public",
      "type": "character varying(64)"
    },
    {
      "default_sha256": null,
      "name": "task_version",
      "position": 7,
      "relation": "agent_runtime_tasks",
      "required": true,
      "schema": "public",
      "type": "bigint"
    },
    {
      "default_sha256": null,
      "name": "status",
      "position": 8,
      "relation": "agent_runtime_tasks",
      "required": true,
      "schema": "public",
      "type": "character varying(16)"
    },
    {
      "default_sha256": null,
      "name": "snapshot",
      "position": 9,
      "relation": "agent_runtime_tasks",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9",
      "name": "trace_sequence",
      "position": 10,
      "relation": "agent_runtime_tasks",
      "required": true,
      "schema": "public",
      "type": "bigint"
    },
    {
      "default_sha256": null,
      "name": "id",
      "position": 1,
      "relation": "ai_designer_sessions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_designer_sessions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "create_fingerprint",
      "position": 3,
      "relation": "ai_designer_sessions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "template_id",
      "position": 4,
      "relation": "ai_designer_sessions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "template",
      "position": 5,
      "relation": "ai_designer_sessions",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "attributes",
      "position": 6,
      "relation": "ai_designer_sessions",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b",
      "name": "version",
      "position": 7,
      "relation": "ai_designer_sessions",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "design",
      "position": 8,
      "relation": "ai_designer_sessions",
      "required": false,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 9,
      "relation": "ai_designer_sessions",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "updated_at",
      "position": 10,
      "relation": "ai_designer_sessions",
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
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "content_comments",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "creation_id",
      "position": 2,
      "relation": "content_comments",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 3,
      "relation": "content_comments",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "parent_id",
      "position": 4,
      "relation": "content_comments",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "body",
      "position": 5,
      "relation": "content_comments",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "a5283bd345198576e29e0645a35c865cfd8e3dd6e2a89d771ded8f333467eca0",
      "name": "status",
      "position": 6,
      "relation": "content_comments",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "bc587d16fe04f2dc435392330ab3f1d862259110e3f739541615410e35793930",
      "name": "moderation_status",
      "position": 7,
      "relation": "content_comments",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "c5c426c07910d2f2421c346c957e2a77372524eea4784c01c13bc45f6f3322af",
      "name": "policy_decision",
      "position": 8,
      "relation": "content_comments",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "source_event_key",
      "position": 9,
      "relation": "content_comments",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 10,
      "relation": "content_comments",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 11,
      "relation": "content_comments",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "deleted_at",
      "position": 12,
      "relation": "content_comments",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "content_creation_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "content_creation_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "creation_id",
      "position": 3,
      "relation": "content_creation_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "action",
      "position": 4,
      "relation": "content_creation_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "source_event_key",
      "position": 5,
      "relation": "content_creation_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 6,
      "relation": "content_creation_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 7,
      "relation": "content_creation_events",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "follower_id",
      "position": 1,
      "relation": "content_follows",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "creator_id",
      "position": 2,
      "relation": "content_follows",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 3,
      "relation": "content_follows",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "content_interaction_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "content_interaction_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "creation_id",
      "position": 3,
      "relation": "content_interaction_events",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "target_user_id",
      "position": 4,
      "relation": "content_interaction_events",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "action",
      "position": 5,
      "relation": "content_interaction_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 6,
      "relation": "content_interaction_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "source_event_key",
      "position": 7,
      "relation": "content_interaction_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "response_payload",
      "position": 8,
      "relation": "content_interaction_events",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 9,
      "relation": "content_interaction_events",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "content_moderation_appeals",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "resource_type",
      "position": 2,
      "relation": "content_moderation_appeals",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "resource_id",
      "position": 3,
      "relation": "content_moderation_appeals",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "submitted_by",
      "position": 4,
      "relation": "content_moderation_appeals",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "reason",
      "position": 5,
      "relation": "content_moderation_appeals",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "a89df8d14a00b7bd2ead7e86414dcd5232bff306786856171b38584e153bb73f",
      "name": "status",
      "position": 6,
      "relation": "content_moderation_appeals",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "reviewed_by",
      "position": 7,
      "relation": "content_moderation_appeals",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "reviewed_at",
      "position": 8,
      "relation": "content_moderation_appeals",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "resolution_note",
      "position": 9,
      "relation": "content_moderation_appeals",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "source_event_key",
      "position": 10,
      "relation": "content_moderation_appeals",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 11,
      "relation": "content_moderation_appeals",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 12,
      "relation": "content_moderation_appeals",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "content_moderation_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "resource_type",
      "position": 2,
      "relation": "content_moderation_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "resource_id",
      "position": 3,
      "relation": "content_moderation_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "actor_id",
      "position": 4,
      "relation": "content_moderation_events",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "actor_role",
      "position": 5,
      "relation": "content_moderation_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "action",
      "position": 6,
      "relation": "content_moderation_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "from_status",
      "position": 7,
      "relation": "content_moderation_events",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "to_status",
      "position": 8,
      "relation": "content_moderation_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "reason",
      "position": 9,
      "relation": "content_moderation_events",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "report_id",
      "position": 10,
      "relation": "content_moderation_events",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "appeal_id",
      "position": 11,
      "relation": "content_moderation_events",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "source_event_key",
      "position": 12,
      "relation": "content_moderation_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "8001f2ba79d7ee0ed7c18f82705408c75c1e6f9ac6859477febdad7f5599c099",
      "name": "metadata",
      "position": 13,
      "relation": "content_moderation_events",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 14,
      "relation": "content_moderation_events",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "content_publication_appeals",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "creation_id",
      "position": 2,
      "relation": "content_publication_appeals",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "publication_version",
      "position": 3,
      "relation": "content_publication_appeals",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "submitted_by",
      "position": 4,
      "relation": "content_publication_appeals",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "reason",
      "position": 5,
      "relation": "content_publication_appeals",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "a89df8d14a00b7bd2ead7e86414dcd5232bff306786856171b38584e153bb73f",
      "name": "status",
      "position": 6,
      "relation": "content_publication_appeals",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "reviewed_by",
      "position": 7,
      "relation": "content_publication_appeals",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "reviewed_at",
      "position": 8,
      "relation": "content_publication_appeals",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "resolution_note",
      "position": 9,
      "relation": "content_publication_appeals",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 10,
      "relation": "content_publication_appeals",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "source_event_key",
      "position": 11,
      "relation": "content_publication_appeals",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 12,
      "relation": "content_publication_appeals",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 13,
      "relation": "content_publication_appeals",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "content_publication_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "creation_id",
      "position": 2,
      "relation": "content_publication_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "actor_id",
      "position": 3,
      "relation": "content_publication_events",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "actor_role",
      "position": 4,
      "relation": "content_publication_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "action",
      "position": 5,
      "relation": "content_publication_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "from_status",
      "position": 6,
      "relation": "content_publication_events",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "to_status",
      "position": 7,
      "relation": "content_publication_events",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "from_version",
      "position": 8,
      "relation": "content_publication_events",
      "required": false,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "to_version",
      "position": 9,
      "relation": "content_publication_events",
      "required": false,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "reason",
      "position": 10,
      "relation": "content_publication_events",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "policy_decision",
      "position": 11,
      "relation": "content_publication_events",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "de9b902a0abb75d50771c319ee6d6a50d3963e3d28ce30e76b96e3c382b0c4ab",
      "name": "policy_rule_ids",
      "position": 12,
      "relation": "content_publication_events",
      "required": true,
      "schema": "public",
      "type": "text[]"
    },
    {
      "default_sha256": null,
      "name": "source_event_key",
      "position": 13,
      "relation": "content_publication_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 14,
      "relation": "content_publication_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "8001f2ba79d7ee0ed7c18f82705408c75c1e6f9ac6859477febdad7f5599c099",
      "name": "metadata",
      "position": 15,
      "relation": "content_publication_events",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 16,
      "relation": "content_publication_events",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 1,
      "relation": "content_reactions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "creation_id",
      "position": 2,
      "relation": "content_reactions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "reaction_kind",
      "position": 3,
      "relation": "content_reactions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 4,
      "relation": "content_reactions",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "content_reports",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "reporter_id",
      "position": 2,
      "relation": "content_reports",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "resource_type",
      "position": 3,
      "relation": "content_reports",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "resource_id",
      "position": 4,
      "relation": "content_reports",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "category",
      "position": 5,
      "relation": "content_reports",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "676219f025870b893c0df8670464cfdae5f5cc073c6c44841e35f1805c6b81ce",
      "name": "details",
      "position": 6,
      "relation": "content_reports",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "a89df8d14a00b7bd2ead7e86414dcd5232bff306786856171b38584e153bb73f",
      "name": "status",
      "position": 7,
      "relation": "content_reports",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "assigned_to",
      "position": 8,
      "relation": "content_reports",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "resolution",
      "position": 9,
      "relation": "content_reports",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 10,
      "relation": "content_reports",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "source_event_key",
      "position": 11,
      "relation": "content_reports",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 12,
      "relation": "content_reports",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 13,
      "relation": "content_reports",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "resolved_at",
      "position": 14,
      "relation": "content_reports",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "content_share_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "creation_id",
      "position": 2,
      "relation": "content_share_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 3,
      "relation": "content_share_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "channel",
      "position": 4,
      "relation": "content_share_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "source_event_key",
      "position": 5,
      "relation": "content_share_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 6,
      "relation": "content_share_events",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "id",
      "position": 1,
      "relation": "creation_assets",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "project_id",
      "position": 2,
      "relation": "creation_assets",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "asset_type",
      "position": 3,
      "relation": "creation_assets",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "url",
      "position": 4,
      "relation": "creation_assets",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "8001f2ba79d7ee0ed7c18f82705408c75c1e6f9ac6859477febdad7f5599c099",
      "name": "metadata",
      "position": 5,
      "relation": "creation_assets",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 6,
      "relation": "creation_assets",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "creation_projects",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "creation_projects",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "676219f025870b893c0df8670464cfdae5f5cc073c6c44841e35f1805c6b81ce",
      "name": "public_title",
      "position": 3,
      "relation": "creation_projects",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "676219f025870b893c0df8670464cfdae5f5cc073c6c44841e35f1805c6b81ce",
      "name": "public_body",
      "position": 4,
      "relation": "creation_projects",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "cover_asset_ref",
      "position": 5,
      "relation": "creation_projects",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "a0fec2476b80baa8bf5fa2b353c44447020ea0c136bbac41e49046e4e5d82ade",
      "name": "content_kind",
      "position": 6,
      "relation": "creation_projects",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "465e7ba2b7715e69c0e0b45f365d8767283687aef1e384664e15d3b028e2e1db",
      "name": "publication_status",
      "position": 7,
      "relation": "creation_projects",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "bc587d16fe04f2dc435392330ab3f1d862259110e3f739541615410e35793930",
      "name": "moderation_status",
      "position": 8,
      "relation": "creation_projects",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "04d5f74e946c7bcc8b60e757ad7d8e4ee99b1b82fde213012320dd8a850cd2cc",
      "name": "visibility",
      "position": 9,
      "relation": "creation_projects",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "published_at",
      "position": 10,
      "relation": "creation_projects",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 11,
      "relation": "creation_projects",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 12,
      "relation": "creation_projects",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "product_id",
      "position": 13,
      "relation": "creation_projects",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "title",
      "position": 14,
      "relation": "creation_projects",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "8001f2ba79d7ee0ed7c18f82705408c75c1e6f9ac6859477febdad7f5599c099",
      "name": "payload",
      "position": 15,
      "relation": "creation_projects",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "465e7ba2b7715e69c0e0b45f365d8767283687aef1e384664e15d3b028e2e1db",
      "name": "status",
      "position": 16,
      "relation": "creation_projects",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9",
      "name": "publication_version",
      "position": 17,
      "relation": "creation_projects",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "video_asset_ref",
      "position": 18,
      "relation": "creation_projects",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "874697a460d59a5bc7ecf858321317e676d3ccefb76042f5832f72ad71e9b223",
      "name": "related_product_ids",
      "position": 19,
      "relation": "creation_projects",
      "required": true,
      "schema": "public",
      "type": "uuid[]"
    },
    {
      "default_sha256": "c5c426c07910d2f2421c346c957e2a77372524eea4784c01c13bc45f6f3322af",
      "name": "publication_policy_decision",
      "position": 20,
      "relation": "creation_projects",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "de9b902a0abb75d50771c319ee6d6a50d3963e3d28ce30e76b96e3c382b0c4ab",
      "name": "publication_policy_rule_ids",
      "position": 21,
      "relation": "creation_projects",
      "required": true,
      "schema": "public",
      "type": "text[]"
    },
    {
      "default_sha256": null,
      "name": "publication_review_note",
      "position": 22,
      "relation": "creation_projects",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "publication_reviewed_by",
      "position": 23,
      "relation": "creation_projects",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "publication_reviewed_at",
      "position": 24,
      "relation": "creation_projects",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "moderation_reason",
      "position": 25,
      "relation": "creation_projects",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "deleted_at",
      "position": 26,
      "relation": "creation_projects",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9",
      "name": "like_count",
      "position": 27,
      "relation": "creation_projects",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": "5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9",
      "name": "comment_count",
      "position": 28,
      "relation": "creation_projects",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": "5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9",
      "name": "share_count",
      "position": 29,
      "relation": "creation_projects",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "id",
      "position": 1,
      "relation": "creative_materials",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "owner_id",
      "position": 2,
      "relation": "creative_materials",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "name",
      "position": 3,
      "relation": "creative_materials",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "content_type",
      "position": 4,
      "relation": "creative_materials",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "byte_length",
      "position": 5,
      "relation": "creative_materials",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "md5",
      "position": 6,
      "relation": "creative_materials",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "sha256",
      "position": 7,
      "relation": "creative_materials",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "object_key",
      "position": 8,
      "relation": "creative_materials",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "public_url",
      "position": 9,
      "relation": "creative_materials",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "1f0571c0a13f8ed9af629fc7ea6495efbb10d6df29d0dd62d3e8e840480a967f",
      "name": "state",
      "position": 10,
      "relation": "creative_materials",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 11,
      "relation": "creative_materials",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "fingerprint",
      "position": 12,
      "relation": "creative_materials",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 13,
      "relation": "creative_materials",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "id",
      "position": 1,
      "relation": "display_scenes",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "project_id",
      "position": 2,
      "relation": "display_scenes",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 3,
      "relation": "display_scenes",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "title",
      "position": 4,
      "relation": "display_scenes",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "b04b484300d11d3a48b1b2d30d213ad05e4db20df6bb98b7cf228698713c50dc",
      "name": "status",
      "position": 5,
      "relation": "display_scenes",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "351ca840fea905084eb0f175e006bde56849e02563f440fbd0168e8c5a0e55a5",
      "name": "mode",
      "position": 6,
      "relation": "display_scenes",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "model",
      "position": 7,
      "relation": "display_scenes",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "prompt",
      "position": 8,
      "relation": "display_scenes",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "8001f2ba79d7ee0ed7c18f82705408c75c1e6f9ac6859477febdad7f5599c099",
      "name": "input",
      "position": 9,
      "relation": "display_scenes",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "image_url",
      "position": 10,
      "relation": "display_scenes",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 11,
      "relation": "display_scenes",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "id",
      "position": 1,
      "relation": "generation_jobs",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "project_id",
      "position": 2,
      "relation": "generation_jobs",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 3,
      "relation": "generation_jobs",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "920ca217af670763272ef2a643e7baedb0cb3d49984e3c8d1a1bd4c24732bfa0",
      "name": "status",
      "position": 4,
      "relation": "generation_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "351ca840fea905084eb0f175e006bde56849e02563f440fbd0168e8c5a0e55a5",
      "name": "mode",
      "position": 5,
      "relation": "generation_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "model",
      "position": 6,
      "relation": "generation_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "prompt",
      "position": 7,
      "relation": "generation_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "8001f2ba79d7ee0ed7c18f82705408c75c1e6f9ac6859477febdad7f5599c099",
      "name": "input",
      "position": 8,
      "relation": "generation_jobs",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "image_url",
      "position": 9,
      "relation": "generation_jobs",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "error_message",
      "position": 10,
      "relation": "generation_jobs",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 11,
      "relation": "generation_jobs",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "completed_at",
      "position": 12,
      "relation": "generation_jobs",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "id",
      "position": 1,
      "relation": "knowledge_items",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "project_id",
      "position": 2,
      "relation": "knowledge_items",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "category",
      "position": 3,
      "relation": "knowledge_items",
      "required": true,
      "schema": "public",
      "type": "character varying(40)"
    },
    {
      "default_sha256": null,
      "name": "title",
      "position": 4,
      "relation": "knowledge_items",
      "required": true,
      "schema": "public",
      "type": "character varying(200)"
    },
    {
      "default_sha256": null,
      "name": "content",
      "position": 5,
      "relation": "knowledge_items",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "3fad7390b7bffb3cf2f50703d5e74be1cd9c8738608b6702cfea68f9d98e02bb",
      "name": "tags",
      "position": 6,
      "relation": "knowledge_items",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "8001f2ba79d7ee0ed7c18f82705408c75c1e6f9ac6859477febdad7f5599c099",
      "name": "metadata",
      "position": 7,
      "relation": "knowledge_items",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b",
      "name": "version",
      "position": 8,
      "relation": "knowledge_items",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "embedding",
      "position": 9,
      "relation": "knowledge_items",
      "required": true,
      "schema": "public",
      "type": "public.vector(256)"
    },
    {
      "default_sha256": null,
      "name": "created_at",
      "position": 10,
      "relation": "knowledge_items",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "updated_at",
      "position": 11,
      "relation": "knowledge_items",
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
    },
    {
      "default_sha256": null,
      "name": "id",
      "position": 1,
      "relation": "prompt_definitions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "project_id",
      "position": 2,
      "relation": "prompt_definitions",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "prompt_key",
      "position": 3,
      "relation": "prompt_definitions",
      "required": true,
      "schema": "public",
      "type": "character varying(80)"
    },
    {
      "default_sha256": null,
      "name": "name",
      "position": 4,
      "relation": "prompt_definitions",
      "required": true,
      "schema": "public",
      "type": "character varying(160)"
    },
    {
      "default_sha256": "676219f025870b893c0df8670464cfdae5f5cc073c6c44841e35f1805c6b81ce",
      "name": "description",
      "position": 5,
      "relation": "prompt_definitions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "3fad7390b7bffb3cf2f50703d5e74be1cd9c8738608b6702cfea68f9d98e02bb",
      "name": "tags",
      "position": 6,
      "relation": "prompt_definitions",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "active_version",
      "position": 7,
      "relation": "prompt_definitions",
      "required": false,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "created_at",
      "position": 8,
      "relation": "prompt_definitions",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "updated_at",
      "position": 9,
      "relation": "prompt_definitions",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "prompt_id",
      "position": 1,
      "relation": "prompt_versions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "version",
      "position": 2,
      "relation": "prompt_versions",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "template",
      "position": 3,
      "relation": "prompt_versions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "3fad7390b7bffb3cf2f50703d5e74be1cd9c8738608b6702cfea68f9d98e02bb",
      "name": "variables",
      "position": 4,
      "relation": "prompt_versions",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "status",
      "position": 5,
      "relation": "prompt_versions",
      "required": true,
      "schema": "public",
      "type": "character varying(20)"
    },
    {
      "default_sha256": "676219f025870b893c0df8670464cfdae5f5cc073c6c44841e35f1805c6b81ce",
      "name": "change_note",
      "position": 6,
      "relation": "prompt_versions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "created_at",
      "position": 7,
      "relation": "prompt_versions",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    }
  ],
  "constraints": [
    {
      "columns": [
        4
      ],
      "definition_sha256": "4d1e94976172e9e7674b8676efb5de07112a67877eedb9dff7877960b5cfece6",
      "name": "receipt_action_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "receipts",
      "schema": "content_mutation_receipts",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4,
        5,
        6,
        11
      ],
      "definition_sha256": "c0ba2af4c2bbafbbb2ac2745c18e31f4e2c4a348289788062172ea7518d8f325",
      "name": "receipt_event_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "receipts",
      "schema": "content_mutation_receipts",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        10
      ],
      "definition_sha256": "09cfc1d1e710d7745a8594a48de7421e04e13183b54faae6348a59bc42221ef9",
      "name": "receipt_event_snapshot_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "receipts",
      "schema": "content_mutation_receipts",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        8,
        9
      ],
      "definition_sha256": "787aa3ea5f2965037e6335db622e57d54579b7b999fe7b9a012b4bf9591d16bb",
      "name": "receipt_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "receipts",
      "schema": "content_mutation_receipts",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "81aef67cf26de371626b827e9a0f87fe688ecb9f5708e13ef7259a4a904b2368",
      "name": "receipt_intent_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "receipts",
      "schema": "content_mutation_receipts",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        12
      ],
      "definition_sha256": "35170a676243fa707d23cf015e4ae713c48941f1c7ef0ca86fce74eee3c05ad4",
      "name": "receipt_response_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "receipts",
      "schema": "content_mutation_receipts",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "57a465ce00b31acd6632d097ef747d44f32a3eec42b1dfbc7d9733d5934065f6",
      "name": "receipts_creation_event_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.content_creation_events",
      "relation": "receipts",
      "schema": "content_mutation_receipts",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "341b8190eeeb4486b343c0b0632d75d06bbcbb8741c1c2d59988fd7a8203e64d",
      "name": "receipts_creation_event_id_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "receipts",
      "schema": "content_mutation_receipts",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "8dce04c9e7910b4d10033ab88321dbec364af341a4a6e85b37b9d49780e89999",
      "name": "receipts_creation_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "receipts",
      "schema": "content_mutation_receipts",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "d7aaa0168f198832132546c728ba9d2ac462b74fc1cfa5aa2b3536f8abebb08e",
      "name": "receipts_owner_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "receipts",
      "schema": "content_mutation_receipts",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "26f27208639e888c7bac9def8be6773ef57b377b3dc6d1c127938d911803446d",
      "name": "receipts_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "receipts",
      "schema": "content_mutation_receipts",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "1ec105eb9bb19d56c48327620b3dae39ab0cdea54e816a0c6f27a79a088f4e8d",
      "name": "receipts_publication_event_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.content_publication_events",
      "relation": "receipts",
      "schema": "content_mutation_receipts",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "14a2828c4b87c8477212902a599793f9100403547dc09710d9c37c73f80eb669",
      "name": "receipts_publication_event_id_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "receipts",
      "schema": "content_mutation_receipts",
      "type": "u",
      "validated": true
    },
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
        4,
        5,
        6
      ],
      "definition_sha256": "d927340f757d9742d04b2a2f765e9763b4d3147400c0e0107bb0853e84954974",
      "name": "agent_runtime_tasks_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "agent_runtime_tasks",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        9,
        1
      ],
      "definition_sha256": "e8b91b1af82ca61b71afbb280b252b126f69cc7159f91a5834bb924bd1cc6f96",
      "name": "agent_runtime_tasks_check1",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "agent_runtime_tasks",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        9,
        7
      ],
      "definition_sha256": "a57a0c282cbae3a50275822976c241b6eeb2a7c1d7b1d132b09c7e9d1a42a7a1",
      "name": "agent_runtime_tasks_check2",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "agent_runtime_tasks",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        9,
        8
      ],
      "definition_sha256": "4e98604254475085ec8ae3107cb4622cc73495f8dbaafa4954a842d7cc43bec9",
      "name": "agent_runtime_tasks_check3",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "agent_runtime_tasks",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        9,
        2
      ],
      "definition_sha256": "76c3c4d77842541c7acfd7548a6e570cc5b7dddf5452b21dcc06bfa79556d02e",
      "name": "agent_runtime_tasks_check4",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "agent_runtime_tasks",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        9,
        3
      ],
      "definition_sha256": "302447e2c31619299ec3c8e9bdc223cc38fb0e4d7cb829777a4746ecadf97a89",
      "name": "agent_runtime_tasks_check5",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "agent_runtime_tasks",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "agent_runtime_tasks_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "agent_runtime_tasks",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "d403a659743c5637d7ede3d5f8ad35401aca26c37f9c1de8630dd898a0b27aca",
      "name": "agent_runtime_tasks_snapshot_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "agent_runtime_tasks",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "886259d755e9cb4b16b1477a7d4f2fa99e37bf3faeac854a81c0998f9ceba967",
      "name": "agent_runtime_tasks_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "agent_runtime_tasks",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "2df0d1dc7ddb88615103f1c7076a77a92f4a26eb7f48795b3fc1f8bf28cd8c02",
      "name": "agent_runtime_tasks_task_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "agent_runtime_tasks",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        10
      ],
      "definition_sha256": "04d893e9e0f8a0ca9e6a56a3e3dc6e2c869cfe67cbcf0dd5bed31f9ca3a22d71",
      "name": "agent_runtime_tasks_trace_sequence_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "agent_runtime_tasks",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2,
        4,
        5
      ],
      "definition_sha256": "5f8a9c1a706d00ecf695faea6c95b0236c7c4f73b08f1885b8ccc1dd3f10d3c2",
      "name": "agent_runtime_tasks_user_id_operation_idempotency_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "agent_runtime_tasks",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "1f7c7fde0ff2243fa914e45107cae50a6f96c36d431c15f8eb674cb1810c4f15",
      "name": "ai_designer_sessions_create_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_designer_sessions",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1,
        2
      ],
      "definition_sha256": "77bca1c8487ccbed1f58b6fbacda73df23f923852d402ce21ca067555d9b58b8",
      "name": "ai_designer_sessions_id_user_id_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_designer_sessions",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "ai_designer_sessions_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_designer_sessions",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "ai_designer_sessions_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_designer_sessions",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "29d215f37b0fcb43b2a02bde67b84e6ee4eacaeab054cd4c3e5f2a7110cfe1c7",
      "name": "ai_designer_sessions_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_designer_sessions",
      "schema": "public",
      "type": "c",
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
        2
      ],
      "definition_sha256": "8dce04c9e7910b4d10033ab88321dbec364af341a4a6e85b37b9d49780e89999",
      "name": "content_comments_creation_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "content_comments",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "038579a8830e9d4da15d312b6f253b7c89229af42ef1a33f99c713e3854bbe9d",
      "name": "content_comments_moderation_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_comments",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "946528a0a94c8f917e7fb05eff32ab5028f32437d01e0ae299fd4d7d02a319b6",
      "name": "content_comments_parent_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.content_comments",
      "relation": "content_comments",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "content_comments_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_comments",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "90f4c9bfda6c0c9b3e04b4de9a35baf82973cd3fef9772f242eeb920ade739f9",
      "name": "content_comments_source_event_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_comments",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "66f7cc39b2bf82b9839b4fb41538c37aff7d732d6fd72a07a273b50ccd0fef28",
      "name": "content_comments_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_comments",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "content_comments_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "content_comments",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "983a7f2060b3159bd93fdc495d8ac03dc41f80d906a835bb6023bbe12a13d4cf",
      "name": "content_creation_events_action_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_creation_events",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "8dce04c9e7910b4d10033ab88321dbec364af341a4a6e85b37b9d49780e89999",
      "name": "content_creation_events_creation_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "content_creation_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "content_creation_events_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_creation_events",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "90f4c9bfda6c0c9b3e04b4de9a35baf82973cd3fef9772f242eeb920ade739f9",
      "name": "content_creation_events_source_event_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_creation_events",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "content_creation_events_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "content_creation_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1,
        2
      ],
      "definition_sha256": "8b5def152b9729cbc8eb262108a380f783adaf1e5afacd6943a80b1633b6f9e1",
      "name": "content_follows_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_follows",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "ed7dd4cf5c56d135675b39281b20cbb53641bf8714c09ea474c3469e40491024",
      "name": "content_follows_creator_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "content_follows",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "28d3797209c6d7802e39d1aa2e213945cd4e15f4c26ee247a617167da9a70c0b",
      "name": "content_follows_follower_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "content_follows",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1,
        2
      ],
      "definition_sha256": "2eb3cab0527c634f62a5acb34eff8d449cc24d6afcb914a16be3dd42e80587a5",
      "name": "content_follows_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_follows",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "8dce04c9e7910b4d10033ab88321dbec364af341a4a6e85b37b9d49780e89999",
      "name": "content_interaction_events_creation_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "content_interaction_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "content_interaction_events_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_interaction_events",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "90f4c9bfda6c0c9b3e04b4de9a35baf82973cd3fef9772f242eeb920ade739f9",
      "name": "content_interaction_events_source_event_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_interaction_events",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "a87aacb1bf74193133ab2a3c83654f0c36124e1fff1a021479607530f5093bf6",
      "name": "content_interaction_events_target_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "content_interaction_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "content_interaction_events_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "content_interaction_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "content_moderation_appeals_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_moderation_appeals",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "aa59df584a6d4b903c3882fe1171e8e68185ea6b7e4eaca5b8ea7c3bb09a8d43",
      "name": "content_moderation_appeals_resource_type_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_moderation_appeals",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "35da3b6e8aefc1617b315e2dd9f23a68cd38510545ab941546ce852982e75da4",
      "name": "content_moderation_appeals_reviewed_by_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "content_moderation_appeals",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        10
      ],
      "definition_sha256": "90f4c9bfda6c0c9b3e04b4de9a35baf82973cd3fef9772f242eeb920ade739f9",
      "name": "content_moderation_appeals_source_event_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_moderation_appeals",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "257bf799185a3f39ac12db983d0f2ae33ac112e6bad9ea9b9a2ffd2fe3211ce4",
      "name": "content_moderation_appeals_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_moderation_appeals",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "58dd7c15210663a69f8b822e893a5b82d035d9071c28ab1d06e20717d9fa57e9",
      "name": "content_moderation_appeals_submitted_by_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "content_moderation_appeals",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "ff0d431457208086713876af7b1fc1bc1a12a1c36268df0904d307f7e5af6e5f",
      "name": "content_moderation_events_actor_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "content_moderation_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        11
      ],
      "definition_sha256": "176667f919d35e105c75418547aec9e747bca5ae0050e790c18e5c5a043262b9",
      "name": "content_moderation_events_appeal_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.content_moderation_appeals",
      "relation": "content_moderation_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "content_moderation_events_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_moderation_events",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        10
      ],
      "definition_sha256": "a6f9b13e3820e08c66a6af402ee0125b25c47efd641d2b73a44269b4a8a02e21",
      "name": "content_moderation_events_report_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.content_reports",
      "relation": "content_moderation_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "aa59df584a6d4b903c3882fe1171e8e68185ea6b7e4eaca5b8ea7c3bb09a8d43",
      "name": "content_moderation_events_resource_type_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_moderation_events",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        12
      ],
      "definition_sha256": "90f4c9bfda6c0c9b3e04b4de9a35baf82973cd3fef9772f242eeb920ade739f9",
      "name": "content_moderation_events_source_event_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_moderation_events",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "content_moderation_platform_audit_required",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_moderation_events",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "8dce04c9e7910b4d10033ab88321dbec364af341a4a6e85b37b9d49780e89999",
      "name": "content_publication_appeals_creation_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "content_publication_appeals",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2,
        3
      ],
      "definition_sha256": "85ffeb86f1f40b7e0541356fa5607f8280aa5445f4edaf883c4e0144dba495bf",
      "name": "content_publication_appeals_creation_id_publication_version_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_publication_appeals",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "content_publication_appeals_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_publication_appeals",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "35da3b6e8aefc1617b315e2dd9f23a68cd38510545ab941546ce852982e75da4",
      "name": "content_publication_appeals_reviewed_by_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "content_publication_appeals",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        11
      ],
      "definition_sha256": "90f4c9bfda6c0c9b3e04b4de9a35baf82973cd3fef9772f242eeb920ade739f9",
      "name": "content_publication_appeals_source_event_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_publication_appeals",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "b3454899d4486505444ef9883c4835f491263758a73753bd68590fbcc0e87380",
      "name": "content_publication_appeals_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_publication_appeals",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "58dd7c15210663a69f8b822e893a5b82d035d9071c28ab1d06e20717d9fa57e9",
      "name": "content_publication_appeals_submitted_by_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "content_publication_appeals",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "ff0d431457208086713876af7b1fc1bc1a12a1c36268df0904d307f7e5af6e5f",
      "name": "content_publication_events_actor_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "content_publication_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "8dce04c9e7910b4d10033ab88321dbec364af341a4a6e85b37b9d49780e89999",
      "name": "content_publication_events_creation_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "content_publication_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "content_publication_events_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_publication_events",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        13
      ],
      "definition_sha256": "90f4c9bfda6c0c9b3e04b4de9a35baf82973cd3fef9772f242eeb920ade739f9",
      "name": "content_publication_events_source_event_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_publication_events",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "content_publication_platform_audit_required",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_publication_events",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "8dce04c9e7910b4d10033ab88321dbec364af341a4a6e85b37b9d49780e89999",
      "name": "content_reactions_creation_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "content_reactions",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1,
        2,
        3
      ],
      "definition_sha256": "89540261a53bfc9cbaab165f7a0a0daa6086cb1c7b9f7d053cb8f4ef27ed477d",
      "name": "content_reactions_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_reactions",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "305156263f254e9c3af151923dd197406117de0c66982d081eebeb3c389730b2",
      "name": "content_reactions_reaction_kind_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_reactions",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "content_reactions_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "content_reactions",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "30ce5af7419210bb476b397642f6a8b8cbbf68b9fc227b077d207987a351696b",
      "name": "content_reports_assigned_to_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "content_reports",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "content_reports_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_reports",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "9734d52b291a19c33445da3399c67e8698861ede64d71678840652575d6ab142",
      "name": "content_reports_reporter_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "content_reports",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "aa59df584a6d4b903c3882fe1171e8e68185ea6b7e4eaca5b8ea7c3bb09a8d43",
      "name": "content_reports_resource_type_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_reports",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        11
      ],
      "definition_sha256": "90f4c9bfda6c0c9b3e04b4de9a35baf82973cd3fef9772f242eeb920ade739f9",
      "name": "content_reports_source_event_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_reports",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "558798692aa977a86368743e7f2128684dcca4fb702742bc53ec2ce26907af32",
      "name": "content_reports_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_reports",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "8dce04c9e7910b4d10033ab88321dbec364af341a4a6e85b37b9d49780e89999",
      "name": "content_share_events_creation_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "content_share_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "content_share_events_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_share_events",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "90f4c9bfda6c0c9b3e04b4de9a35baf82973cd3fef9772f242eeb920ade739f9",
      "name": "content_share_events_source_event_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_share_events",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "content_share_events_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "content_share_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "creation_assets_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "creation_assets",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "f7ad2dc39870f0b1b31e654e11dad72718b087939202c05f6d2afa0f2787560e",
      "name": "creation_assets_project_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "creation_assets",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "creation_projects_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "creation_projects",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        15,
        14
      ],
      "definition_sha256": "bbf46968666ef0b3d72a056b7f722676cda770200de5df8eaaca36be455b9ee0",
      "name": "creation_projects_private_payload_bounds",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "creation_projects",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        13
      ],
      "definition_sha256": "2eb14d03694738d7777075b2b26f86ee56457e6ce9f86e4d183f6466cbf586e4",
      "name": "creation_projects_product_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.products",
      "relation": "creation_projects",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        23
      ],
      "definition_sha256": "cb9af2db4aedf769789882e76c6b1aca3e9dd155159276c4d972989cecde5c3a",
      "name": "creation_projects_publication_reviewed_by_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "creation_projects",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "creation_projects_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "creation_projects",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "04281a4e118234c0782a71168b1cd76eb8045f3c981cb63bad03798c81af48d0",
      "name": "creative_materials_byte_length_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "creative_materials",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        10,
        7
      ],
      "definition_sha256": "9a832f79b75aeab5fb7a853867d863ad6294be33bc1ae46a4085f87d7686e59e",
      "name": "creative_materials_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "creative_materials",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4,
        5
      ],
      "definition_sha256": "9bd182301ece595f064bd72c0b814256ee8db893bb7133d0e5d98bd5d6961244",
      "name": "creative_materials_check1",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "creative_materials",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "ae22760c117f4aee417f67c6aefc56dc55eed7093dbfdfd95c924ad2bfd25c10",
      "name": "creative_materials_content_type_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "creative_materials",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "e7cf6a692a01a4d740351fead4475af97171b306ecb8a681bafcc01fbcc0ae99",
      "name": "creative_materials_md5_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "creative_materials",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "fcf4d65bf2bff4100d4c2f3237cb146d949a1ed45516aaadabacbb9d1459990c",
      "name": "creative_materials_name_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "creative_materials",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "d519c83844986274784d22965de76311e2c0cd8870ae820456b81ddbed1762db",
      "name": "creative_materials_object_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "creative_materials",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "0954a4d73614fdd66b2be9c8e30756a942e0436914cc84bd2efd2c941cf0560a",
      "name": "creative_materials_owner_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "creative_materials",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2,
        11
      ],
      "definition_sha256": "8589e724b7988386bdecb595318b2400262b2b682b844568c235de6fae311955",
      "name": "creative_materials_owner_id_idempotency_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "creative_materials",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "creative_materials_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "creative_materials",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "7704badb96a07ce51a166b00287c4eae51035d4daf7ea15743114f78addef29e",
      "name": "creative_materials_public_url_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "creative_materials",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "cf973724e7b571c66240231f068d692ad86588a8e5cddb2ea82819d0374b4b1f",
      "name": "creative_materials_public_url_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "creative_materials",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "072ff6bcbf697dc93ef0d362a286cccfc46598be721006b47d434b2cf757324c",
      "name": "creative_materials_sha256_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "creative_materials",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        10
      ],
      "definition_sha256": "d5038345557f6ce71fdb02771db5da4908c984c6044a39bc5bd757706100a755",
      "name": "creative_materials_state_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "creative_materials",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "display_scenes_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "display_scenes",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "d47449e925a4b85e87ffe9bd035eeae20e4d3680b35bf71c82495dc80170ba1d",
      "name": "display_scenes_project_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "display_scenes",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "df1a69021779bcc67957056f03ffe853b563c83c1c1d24c58ff556cf0e913d5f",
      "name": "display_scenes_user_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "display_scenes",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "generation_jobs_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "generation_jobs",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "d47449e925a4b85e87ffe9bd035eeae20e4d3680b35bf71c82495dc80170ba1d",
      "name": "generation_jobs_project_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "generation_jobs",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "df1a69021779bcc67957056f03ffe853b563c83c1c1d24c58ff556cf0e913d5f",
      "name": "generation_jobs_user_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "generation_jobs",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "knowledge_items_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "knowledge_items",
      "schema": "public",
      "type": "p",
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
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "prompt_definitions_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "prompt_definitions",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        2,
        3
      ],
      "definition_sha256": "549c612db28cb500fa50d8e392d3e182bb80cd99b38a0c33ab95b851a76cbfa5",
      "name": "prompt_definitions_project_id_prompt_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "prompt_definitions",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        1,
        2
      ],
      "definition_sha256": "4d7cc3e1dd4082f4ad334a36af8f4bae9c61d3695c5d718c9370f24bed16d917",
      "name": "prompt_versions_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "prompt_versions",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "d2fa3a3061993b6c5e2a5f3a80ce199e0659710d7d13e50cdf7dcc40ab44027f",
      "name": "prompt_versions_prompt_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.prompt_definitions",
      "relation": "prompt_versions",
      "schema": "public",
      "type": "f",
      "validated": true
    }
  ],
  "triggers": [
    {
      "enabled": "O",
      "function": "guard_receipt",
      "function_sha256": "6d0d5824bc862509f30ed1219af5911df8b16a22969b91c75d80818e068277da",
      "name": "receipt_guard",
      "relation": "receipts",
      "schema": "content_mutation_receipts",
      "security_definer": true,
      "trigger_sha256": "ad22c851dcde2f4f178bc3b1a326c35ad0e85d502c5a56af23019c7d61769966"
    },
    {
      "enabled": "O",
      "function": "guard_agent_runtime_task",
      "function_sha256": "9898920a963432adae334997c46c8583ac9a0693874d1ebbcc7a9be269790313",
      "name": "agent_runtime_task_guard",
      "relation": "agent_runtime_tasks",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "7b62c097632c1afe7cb2825e4031eaa328324f75e07a6dd1804614b26035b6e7"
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
      "function": "require_content_moderation_platform_audit",
      "function_sha256": "9fe82b8c0555cb84282aae1cb3dc84cba3b2041b814cca5a4cdf01998d6f23bc",
      "name": "content_moderation_platform_audit_required",
      "relation": "content_moderation_events",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "d9f6f894ade656ecaedff7a5678602a532619105014c318c3d4aa50e57843816"
    },
    {
      "enabled": "O",
      "function": "require_content_publication_platform_audit",
      "function_sha256": "862eb4bffd9a41b5b3b9cbe15ef50d7cfe37f370082998681c7f9991ff2c7177",
      "name": "content_publication_platform_audit_required",
      "relation": "content_publication_events",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "76301eda843f77b7499dee366b8a9fe76b34cd502d092dc8a65bdb2bbed8fb69"
    },
    {
      "enabled": "O",
      "function": "enforce_platform_publication_admission",
      "function_sha256": "7bd9076f7947614662ca510a69535882fd59dd563ea3d37adf82f5da5c932b7a",
      "name": "platform_publication_admission_guard",
      "relation": "creation_projects",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "f8f14d70d01b8816a4489f49ac1a37d704a86a4d83d547c50d35d35ac70ac915"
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
      "expression_sha256": "74025cf698b6aeae081f9ad478189bb4ae7d8d083241e50702f1ebf6bcb17333",
      "name": "receipt_owner",
      "permissive": true,
      "relation": "receipts",
      "roles": [
        "0"
      ],
      "schema": "content_mutation_receipts"
    },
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
      "name": "ai_designer_session_owner",
      "permissive": true,
      "relation": "ai_designer_sessions",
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
      "name": "content_comments_owner",
      "permissive": true,
      "relation": "content_comments",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "content_creation_events_owner",
      "permissive": true,
      "relation": "content_creation_events",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "69e1435ede78cfa5adbb45886bdcd1eb8b7b4c758bf5b063bfc35572a6756ef7",
      "name": "content_follows_owner",
      "permissive": true,
      "relation": "content_follows",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "c391804f8e7db7483e8f5bf9b6c14c2aba8a1b005f9e708353cda7e887c99ab9",
      "name": "content_publication_appeals_owner",
      "permissive": true,
      "relation": "content_publication_appeals",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "content_reactions_owner",
      "permissive": true,
      "relation": "content_reactions",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "creation_projects_owner",
      "permissive": true,
      "relation": "creation_projects",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "74025cf698b6aeae081f9ad478189bb4ae7d8d083241e50702f1ebf6bcb17333",
      "name": "creative_material_owner",
      "permissive": true,
      "relation": "creative_materials",
      "roles": [
        "0"
      ],
      "schema": "public"
    }
  ],
  "incoming": [
    {
      "columns": [
        5
      ],
      "definition_sha256": "57a465ce00b31acd6632d097ef747d44f32a3eec42b1dfbc7d9733d5934065f6",
      "name": "receipts_creation_event_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.content_creation_events",
      "relation": "receipts",
      "schema": "content_mutation_receipts",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "8dce04c9e7910b4d10033ab88321dbec364af341a4a6e85b37b9d49780e89999",
      "name": "receipts_creation_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "receipts",
      "schema": "content_mutation_receipts",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "1ec105eb9bb19d56c48327620b3dae39ab0cdea54e816a0c6f27a79a088f4e8d",
      "name": "receipts_publication_event_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.content_publication_events",
      "relation": "receipts",
      "schema": "content_mutation_receipts",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "8dce04c9e7910b4d10033ab88321dbec364af341a4a6e85b37b9d49780e89999",
      "name": "content_comments_creation_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "content_comments",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "946528a0a94c8f917e7fb05eff32ab5028f32437d01e0ae299fd4d7d02a319b6",
      "name": "content_comments_parent_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.content_comments",
      "relation": "content_comments",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "8dce04c9e7910b4d10033ab88321dbec364af341a4a6e85b37b9d49780e89999",
      "name": "content_creation_events_creation_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "content_creation_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "8dce04c9e7910b4d10033ab88321dbec364af341a4a6e85b37b9d49780e89999",
      "name": "content_interaction_events_creation_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "content_interaction_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "8dce04c9e7910b4d10033ab88321dbec364af341a4a6e85b37b9d49780e89999",
      "name": "content_publication_appeals_creation_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "content_publication_appeals",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "8dce04c9e7910b4d10033ab88321dbec364af341a4a6e85b37b9d49780e89999",
      "name": "content_publication_events_creation_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "content_publication_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "8dce04c9e7910b4d10033ab88321dbec364af341a4a6e85b37b9d49780e89999",
      "name": "content_reactions_creation_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "content_reactions",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "8dce04c9e7910b4d10033ab88321dbec364af341a4a6e85b37b9d49780e89999",
      "name": "content_recommendation_dismissals_creation_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "content_recommendation_dismissals",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "8dce04c9e7910b4d10033ab88321dbec364af341a4a6e85b37b9d49780e89999",
      "name": "content_recommendation_items_creation_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "content_recommendation_items",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "8dce04c9e7910b4d10033ab88321dbec364af341a4a6e85b37b9d49780e89999",
      "name": "content_share_events_creation_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "content_share_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "f7ad2dc39870f0b1b31e654e11dad72718b087939202c05f6d2afa0f2787560e",
      "name": "creation_assets_project_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "creation_assets",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "d47449e925a4b85e87ffe9bd035eeae20e4d3680b35bf71c82495dc80170ba1d",
      "name": "display_scenes_project_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "display_scenes",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "d47449e925a4b85e87ffe9bd035eeae20e4d3680b35bf71c82495dc80170ba1d",
      "name": "generation_jobs_project_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.creation_projects",
      "relation": "generation_jobs",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "d2fa3a3061993b6c5e2a5f3a80ce199e0659710d7d13e50cdf7dcc40ab44027f",
      "name": "prompt_versions_prompt_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.prompt_definitions",
      "relation": "prompt_versions",
      "schema": "public",
      "type": "f",
      "validated": true
    }
  ]
} as const;
