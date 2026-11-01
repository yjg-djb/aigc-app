import { createHash } from "node:crypto";
/** Exact declared ownership/FK bindings, never private-JSON text search. */
export const databaseOwnerSpec = [
  {
    "relation": "designer_generation.intents",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "output_review.recoveries",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.agent_model_invocations",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.agent_runtime_task_traces",
    "owner": {
      "kind": "parent",
      "column": "task_id",
      "parent": "public.agent_runtime_tasks",
      "parentKey": "id",
      "ownerColumn": "user_id"
    }
  },
  {
    "relation": "public.agent_runtime_tasks",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_agent_app_adjudications",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_agent_app_drafts",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_agent_app_failures",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_agent_app_tasks",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_agent_app_terminations",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_agent_held_grants",
    "owner": {
      "kind": "parent",
      "column": "generation_id",
      "parent": "public.ai_agent_app_failures",
      "parentKey": "generation_id",
      "ownerColumn": "user_id"
    }
  },
  {
    "relation": "public.ai_agent_media_grants",
    "owner": {
      "kind": "anyColumn",
      "columns": [
        "viewer_id",
        "source_user_id"
      ]
    }
  },
  {
    "relation": "public.ai_agent_observations",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_agent_private_receipts",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_agent_submissions",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_confirmed_design_sources",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_credit_accounts",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_credit_reservations",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_design_confirmations",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_designer_generations",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_designer_reference_grants",
    "owner": {
      "kind": "column",
      "column": "owner_id"
    }
  },
  {
    "relation": "public.ai_designer_sessions",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_designer_turns",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_display_agent_submissions",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_display_cleanup_jobs",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_display_publications",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_display_result_reviews",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_generation_cost_events",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_generation_jobs",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_generation_safety_events",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_guide_commands",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_manual_task_events",
    "owner": {
      "kind": "parent",
      "column": "task_id",
      "parent": "public.ai_manual_tasks",
      "parentKey": "id",
      "ownerColumn": "user_id"
    }
  },
  {
    "relation": "public.ai_manual_tasks",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_private_cleanup_jobs",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_private_publications",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_private_recovery_jobs",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_private_recovery_reviews",
    "owner": {
      "kind": "parent",
      "column": "generation_id",
      "parent": "public.ai_agent_submissions",
      "parentKey": "generation_id",
      "ownerColumn": "user_id"
    }
  },
  {
    "relation": "public.ai_private_results",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_try_on_items",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "saved_work.assets",
    "owner": {
      "kind": "column",
      "column": "user_id"
    }
  },
  {
    "relation": "public.ai_try_on_source_grants",
    "owner": {
      "kind": "column",
      "column": "owner_id"
    }
  }
] as const;
export const databaseDeletionOrder = [
  "designer_generation.intents",
  "output_review.recoveries",
  "public.agent_model_invocations",
  "public.agent_runtime_task_traces",
  "public.ai_agent_app_adjudications",
  "public.ai_agent_app_drafts",
  "public.ai_agent_app_terminations",
  "public.ai_agent_media_grants",
  "public.ai_agent_observations",
  "public.ai_credit_accounts",
  "public.ai_credit_reservations",
  "public.ai_designer_reference_grants",
  "public.ai_display_cleanup_jobs",
  "public.ai_display_result_reviews",
  "public.ai_generation_cost_events",
  "public.ai_generation_safety_events",
  "public.ai_guide_commands",
  "public.ai_manual_task_events",
  "public.ai_private_cleanup_jobs",
  "public.ai_private_recovery_jobs",
  "public.ai_private_recovery_reviews",
  "public.ai_try_on_items",
  "public.ai_try_on_source_grants",
  "saved_work.assets",
  "public.agent_runtime_tasks",
  "public.ai_agent_held_grants",
  "public.ai_agent_submissions",
  "public.ai_designer_generations",
  "public.ai_designer_turns",
  "public.ai_display_publications",
  "public.ai_manual_tasks",
  "public.ai_private_results",
  "public.ai_agent_app_failures",
  "public.ai_designer_sessions",
  "public.ai_display_agent_submissions",
  "public.ai_agent_app_tasks",
  "public.ai_design_confirmations",
  "public.ai_confirmed_design_sources",
  "public.ai_agent_private_receipts",
  "public.ai_private_publications",
  "public.ai_generation_jobs"
] as const;
export const databaseSourceCatalog = {
  "relations": [
    {
      "force_rls": false,
      "kind": "r",
      "name": "intents",
      "rls": true,
      "schema": "designer_generation"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "recoveries",
      "rls": false,
      "schema": "output_review"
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
      "name": "agent_model_invocations",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "agent_runtime_task_traces",
      "rls": false,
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
      "name": "ai_agent_app_adjudications",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_agent_app_drafts",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_agent_app_failures",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_agent_app_tasks",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_agent_app_terminations",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_agent_held_grants",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_agent_media_grants",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_agent_observations",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_agent_private_receipts",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_agent_submissions",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_agent_system_models",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_confirmed_design_sources",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_credit_accounts",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_credit_reservations",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_design_confirmations",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_designer_generations",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_designer_reference_grants",
      "rls": true,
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
      "name": "ai_designer_turns",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_display_agent_submissions",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_display_cleanup_jobs",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_display_publications",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_display_result_reviews",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_generation_cost_events",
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
      "name": "ai_generation_safety_events",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_guide_commands",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_manual_task_events",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_manual_tasks",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_private_cleanup_jobs",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_private_publications",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_private_recovery_jobs",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_private_recovery_reviews",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_private_results",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_try_on_items",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "ai_try_on_source_grants",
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
      "name": "assets",
      "rls": true,
      "schema": "saved_work"
    }
  ],
  "columns": [
    {
      "default_sha256": null,
      "name": "id",
      "position": 1,
      "relation": "intents",
      "required": true,
      "schema": "designer_generation",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "intents",
      "required": true,
      "schema": "designer_generation",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "session_id",
      "position": 3,
      "relation": "intents",
      "required": true,
      "schema": "designer_generation",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "expected_version",
      "position": 4,
      "relation": "intents",
      "required": true,
      "schema": "designer_generation",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "expected_price_version",
      "position": 5,
      "relation": "intents",
      "required": true,
      "schema": "designer_generation",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "scope_hash",
      "position": 6,
      "relation": "intents",
      "required": true,
      "schema": "designer_generation",
      "type": "text"
    },
    {
      "default_sha256": "a89df8d14a00b7bd2ead7e86414dcd5232bff306786856171b38584e153bb73f",
      "name": "state",
      "position": 7,
      "relation": "intents",
      "required": true,
      "schema": "designer_generation",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "task_id",
      "position": 8,
      "relation": "intents",
      "required": false,
      "schema": "designer_generation",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "failure_code",
      "position": 9,
      "relation": "intents",
      "required": false,
      "schema": "designer_generation",
      "type": "text"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 10,
      "relation": "intents",
      "required": true,
      "schema": "designer_generation",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "updated_at",
      "position": 11,
      "relation": "intents",
      "required": true,
      "schema": "designer_generation",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 1,
      "relation": "recoveries",
      "required": true,
      "schema": "output_review",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "recoveries",
      "required": true,
      "schema": "output_review",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 3,
      "relation": "recoveries",
      "required": true,
      "schema": "output_review",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "authorization_ref",
      "position": 4,
      "relation": "recoveries",
      "required": true,
      "schema": "output_review",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "evidence_sha256",
      "position": 5,
      "relation": "recoveries",
      "required": true,
      "schema": "output_review",
      "type": "text"
    },
    {
      "default_sha256": "856b3d5a885e783511bdade4a4d6363fbfba8d655e33be02300f943782681760",
      "name": "database_role",
      "position": 6,
      "relation": "recoveries",
      "required": true,
      "schema": "output_review",
      "type": "name"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 7,
      "relation": "recoveries",
      "required": true,
      "schema": "output_review",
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
      "name": "allowance_id",
      "position": 1,
      "relation": "agent_model_invocations",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "invocation_sha256",
      "position": 2,
      "relation": "agent_model_invocations",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "task_id",
      "position": 3,
      "relation": "agent_model_invocations",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 4,
      "relation": "agent_model_invocations",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "project_id",
      "position": 5,
      "relation": "agent_model_invocations",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "capability",
      "position": 6,
      "relation": "agent_model_invocations",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "request_sha256",
      "position": 7,
      "relation": "agent_model_invocations",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "claim_token",
      "position": 8,
      "relation": "agent_model_invocations",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "started_at",
      "position": 9,
      "relation": "agent_model_invocations",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "completed_at",
      "position": 10,
      "relation": "agent_model_invocations",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "receipt",
      "position": 11,
      "relation": "agent_model_invocations",
      "required": false,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "receipt_sha256",
      "position": 12,
      "relation": "agent_model_invocations",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "task_id",
      "position": 1,
      "relation": "agent_runtime_task_traces",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "sequence",
      "position": 2,
      "relation": "agent_runtime_task_traces",
      "required": true,
      "schema": "public",
      "type": "bigint"
    },
    {
      "default_sha256": null,
      "name": "event",
      "position": 3,
      "relation": "agent_runtime_task_traces",
      "required": true,
      "schema": "public",
      "type": "jsonb"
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
      "name": "generation_id",
      "position": 1,
      "relation": "ai_agent_app_adjudications",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "actor_id",
      "position": 2,
      "relation": "ai_agent_app_adjudications",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 3,
      "relation": "ai_agent_app_adjudications",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "decision",
      "position": 4,
      "relation": "ai_agent_app_adjudications",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "failure_sha256",
      "position": 5,
      "relation": "ai_agent_app_adjudications",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "original_failure",
      "position": 6,
      "relation": "ai_agent_app_adjudications",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "task_id",
      "position": 7,
      "relation": "ai_agent_app_adjudications",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 8,
      "relation": "ai_agent_app_adjudications",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "credits",
      "position": 9,
      "relation": "ai_agent_app_adjudications",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "before_available",
      "position": 10,
      "relation": "ai_agent_app_adjudications",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "before_reserved",
      "position": 11,
      "relation": "ai_agent_app_adjudications",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "before_charged",
      "position": 12,
      "relation": "ai_agent_app_adjudications",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "after_available",
      "position": 13,
      "relation": "ai_agent_app_adjudications",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "after_reserved",
      "position": 14,
      "relation": "ai_agent_app_adjudications",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "after_charged",
      "position": 15,
      "relation": "ai_agent_app_adjudications",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "authorization_ref",
      "position": 16,
      "relation": "ai_agent_app_adjudications",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "resolved_at",
      "position": 17,
      "relation": "ai_agent_app_adjudications",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "id",
      "position": 1,
      "relation": "ai_agent_app_drafts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_agent_app_drafts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "fingerprint",
      "position": 3,
      "relation": "ai_agent_app_drafts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "command_json",
      "position": 4,
      "relation": "ai_agent_app_drafts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 5,
      "relation": "ai_agent_app_drafts",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "fc29f412a8b80738811cc10ad100972f29d13f44039608888e2e9eebcd1d4197",
      "name": "expires_at",
      "position": 6,
      "relation": "ai_agent_app_drafts",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 1,
      "relation": "ai_agent_app_failures",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_agent_app_failures",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "attempt_count",
      "position": 3,
      "relation": "ai_agent_app_failures",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "worker_id",
      "position": 4,
      "relation": "ai_agent_app_failures",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "task_id",
      "position": 5,
      "relation": "ai_agent_app_failures",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "task_version",
      "position": 6,
      "relation": "ai_agent_app_failures",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "scope_hash",
      "position": 7,
      "relation": "ai_agent_app_failures",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 8,
      "relation": "ai_agent_app_failures",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "reason",
      "position": 9,
      "relation": "ai_agent_app_failures",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "proof_json",
      "position": 10,
      "relation": "ai_agent_app_failures",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "evidence_sha256",
      "position": 11,
      "relation": "ai_agent_app_failures",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "undelivered_policy",
      "position": 12,
      "relation": "ai_agent_app_failures",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "credits",
      "position": 13,
      "relation": "ai_agent_app_failures",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "price_version",
      "position": 14,
      "relation": "ai_agent_app_failures",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "recorded_at",
      "position": 15,
      "relation": "ai_agent_app_failures",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 1,
      "relation": "ai_agent_app_tasks",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_agent_app_tasks",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "project_id",
      "position": 3,
      "relation": "ai_agent_app_tasks",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "agent",
      "position": 4,
      "relation": "ai_agent_app_tasks",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "scope_hash",
      "position": 5,
      "relation": "ai_agent_app_tasks",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 6,
      "relation": "ai_agent_app_tasks",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "claim_worker",
      "position": 7,
      "relation": "ai_agent_app_tasks",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "next_check_at",
      "position": 8,
      "relation": "ai_agent_app_tasks",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "reason",
      "position": 9,
      "relation": "ai_agent_app_tasks",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 10,
      "relation": "ai_agent_app_tasks",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "dispatch_expires_at",
      "position": 11,
      "relation": "ai_agent_app_tasks",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "undelivered_policy",
      "position": 12,
      "relation": "ai_agent_app_tasks",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 1,
      "relation": "ai_agent_app_terminations",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_agent_app_terminations",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 3,
      "relation": "ai_agent_app_terminations",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "reason",
      "position": 4,
      "relation": "ai_agent_app_terminations",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "attempt_count",
      "position": 5,
      "relation": "ai_agent_app_terminations",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "credits",
      "position": 6,
      "relation": "ai_agent_app_terminations",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "price_version",
      "position": 7,
      "relation": "ai_agent_app_terminations",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "resolved_at",
      "position": 8,
      "relation": "ai_agent_app_terminations",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "worker_id",
      "position": 9,
      "relation": "ai_agent_app_terminations",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "failure_code",
      "position": 10,
      "relation": "ai_agent_app_terminations",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 1,
      "relation": "ai_agent_held_grants",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "actor_id",
      "position": 2,
      "relation": "ai_agent_held_grants",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "database_role",
      "position": 3,
      "relation": "ai_agent_held_grants",
      "required": true,
      "schema": "public",
      "type": "name"
    },
    {
      "default_sha256": null,
      "name": "authority_kind",
      "position": 4,
      "relation": "ai_agent_held_grants",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 5,
      "relation": "ai_agent_held_grants",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "failure_sha256",
      "position": 6,
      "relation": "ai_agent_held_grants",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "authorization_ref",
      "position": 7,
      "relation": "ai_agent_held_grants",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "expires_at",
      "position": 8,
      "relation": "ai_agent_held_grants",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "token_sha256",
      "position": 1,
      "relation": "ai_agent_media_grants",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "viewer_id",
      "position": 2,
      "relation": "ai_agent_media_grants",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "source_user_id",
      "position": 3,
      "relation": "ai_agent_media_grants",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 4,
      "relation": "ai_agent_media_grants",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "source_json",
      "position": 5,
      "relation": "ai_agent_media_grants",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "model_id",
      "position": 6,
      "relation": "ai_agent_media_grants",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "expires_at",
      "position": 7,
      "relation": "ai_agent_media_grants",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 8,
      "relation": "ai_agent_media_grants",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "company_asset_id",
      "position": 9,
      "relation": "ai_agent_media_grants",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 1,
      "relation": "ai_agent_observations",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_agent_observations",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "scope_hash",
      "position": 3,
      "relation": "ai_agent_observations",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "task_id",
      "position": 4,
      "relation": "ai_agent_observations",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "status",
      "position": 5,
      "relation": "ai_agent_observations",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "attempt_count",
      "position": 6,
      "relation": "ai_agent_observations",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "worker_id",
      "position": 7,
      "relation": "ai_agent_observations",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b",
      "name": "version",
      "position": 8,
      "relation": "ai_agent_observations",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 9,
      "relation": "ai_agent_observations",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "observed_at",
      "position": 10,
      "relation": "ai_agent_observations",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 1,
      "relation": "ai_agent_private_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_agent_private_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "attempt_count",
      "position": 3,
      "relation": "ai_agent_private_receipts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "receipt",
      "position": 4,
      "relation": "ai_agent_private_receipts",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 5,
      "relation": "ai_agent_private_receipts",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 1,
      "relation": "ai_agent_submissions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_agent_submissions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "project_id",
      "position": 3,
      "relation": "ai_agent_submissions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "scope_hash",
      "position": 4,
      "relation": "ai_agent_submissions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 5,
      "relation": "ai_agent_submissions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "request_body",
      "position": 6,
      "relation": "ai_agent_submissions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 7,
      "relation": "ai_agent_submissions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "state",
      "position": 8,
      "relation": "ai_agent_submissions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "dispatch_token",
      "position": 9,
      "relation": "ai_agent_submissions",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "dispatch_attempt",
      "position": 10,
      "relation": "ai_agent_submissions",
      "required": false,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "dispatch_worker",
      "position": 11,
      "relation": "ai_agent_submissions",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "task_id",
      "position": 12,
      "relation": "ai_agent_submissions",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 13,
      "relation": "ai_agent_submissions",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 14,
      "relation": "ai_agent_submissions",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "id",
      "position": 1,
      "relation": "ai_agent_system_models",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "title",
      "position": 2,
      "relation": "ai_agent_system_models",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "approval_ref",
      "position": 3,
      "relation": "ai_agent_system_models",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "source_user_id",
      "position": 4,
      "relation": "ai_agent_system_models",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 5,
      "relation": "ai_agent_system_models",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "source_json",
      "position": 6,
      "relation": "ai_agent_system_models",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "state",
      "position": 7,
      "relation": "ai_agent_system_models",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 8,
      "relation": "ai_agent_system_models",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "company_asset_id",
      "position": 9,
      "relation": "ai_agent_system_models",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 1,
      "relation": "ai_confirmed_design_sources",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_confirmed_design_sources",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "project_id",
      "position": 3,
      "relation": "ai_confirmed_design_sources",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "task_id",
      "position": 4,
      "relation": "ai_confirmed_design_sources",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "task_version",
      "position": 5,
      "relation": "ai_confirmed_design_sources",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "brief_json",
      "position": 6,
      "relation": "ai_confirmed_design_sources",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "identity_json",
      "position": 7,
      "relation": "ai_confirmed_design_sources",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "identity_sha256",
      "position": 8,
      "relation": "ai_confirmed_design_sources",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "asset_sha256",
      "position": 9,
      "relation": "ai_confirmed_design_sources",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "quality_review_id",
      "position": 10,
      "relation": "ai_confirmed_design_sources",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 11,
      "relation": "ai_confirmed_design_sources",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 1,
      "relation": "ai_credit_accounts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "ad57366865126e55649ecb23ae1d48887544976efea46a48eb5d85a6eeb4d306",
      "name": "available_credits",
      "position": 2,
      "relation": "ai_credit_accounts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": "5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9",
      "name": "reserved_credits",
      "position": 3,
      "relation": "ai_credit_accounts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": "5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9",
      "name": "lifetime_charged_credits",
      "position": 4,
      "relation": "ai_credit_accounts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": "d1685043c54a2cbe79fca5802b188e2155a2eff70bb854a486ab5c3cc009000a",
      "name": "plan_key",
      "position": 5,
      "relation": "ai_credit_accounts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "4007b835ca6df155f51afa5512633babc79be18839fb158d7beb3af9e726707b",
      "name": "cycle_ends_at",
      "position": 6,
      "relation": "ai_credit_accounts",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 7,
      "relation": "ai_credit_accounts",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "f5ca38f748a1d6eaf726b8a42fb575c3c71f1864a8143301782de13da2d9202b",
      "name": "daily_limit",
      "position": 8,
      "relation": "ai_credit_accounts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": "4e07408562bedb8b60ce05c1decfe3ad16b72230967de01f640b7e4729b49fce",
      "name": "active_limit",
      "position": 9,
      "relation": "ai_credit_accounts",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": "6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b",
      "name": "quota_version",
      "position": 10,
      "relation": "ai_credit_accounts",
      "required": true,
      "schema": "public",
      "type": "bigint"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "ai_credit_reservations",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 2,
      "relation": "ai_credit_reservations",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 3,
      "relation": "ai_credit_reservations",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "attempt_count",
      "position": 4,
      "relation": "ai_credit_reservations",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "credits",
      "position": 5,
      "relation": "ai_credit_reservations",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "price_version",
      "position": 6,
      "relation": "ai_credit_reservations",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "status",
      "position": 7,
      "relation": "ai_credit_reservations",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "fcbcf165908dd18a9e49f7ff27810176db8e9f63b4352213741664245224f8aa",
      "name": "provider_invoked",
      "position": 8,
      "relation": "ai_credit_reservations",
      "required": true,
      "schema": "public",
      "type": "boolean"
    },
    {
      "default_sha256": null,
      "name": "final_status",
      "position": 9,
      "relation": "ai_credit_reservations",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 10,
      "relation": "ai_credit_reservations",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "settled_at",
      "position": 11,
      "relation": "ai_credit_reservations",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "id",
      "position": 1,
      "relation": "ai_design_confirmations",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_design_confirmations",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 3,
      "relation": "ai_design_confirmations",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 4,
      "relation": "ai_design_confirmations",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 5,
      "relation": "ai_design_confirmations",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "confirmed_at",
      "position": 6,
      "relation": "ai_design_confirmations",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "id",
      "position": 1,
      "relation": "ai_designer_generations",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_designer_generations",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "session_id",
      "position": 3,
      "relation": "ai_designer_generations",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "session_version",
      "position": 4,
      "relation": "ai_designer_generations",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "fingerprint",
      "position": 5,
      "relation": "ai_designer_generations",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "snapshot",
      "position": 6,
      "relation": "ai_designer_generations",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 7,
      "relation": "ai_designer_generations",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "token_sha256",
      "position": 1,
      "relation": "ai_designer_reference_grants",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "owner_id",
      "position": 2,
      "relation": "ai_designer_reference_grants",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 3,
      "relation": "ai_designer_reference_grants",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "source_json",
      "position": 4,
      "relation": "ai_designer_reference_grants",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "sha256",
      "position": 5,
      "relation": "ai_designer_reference_grants",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "content_type",
      "position": 6,
      "relation": "ai_designer_reference_grants",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "byte_length",
      "position": 7,
      "relation": "ai_designer_reference_grants",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "url_prefix",
      "position": 8,
      "relation": "ai_designer_reference_grants",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 9,
      "relation": "ai_designer_reference_grants",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "expires_at",
      "position": 10,
      "relation": "ai_designer_reference_grants",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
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
      "relation": "ai_designer_turns",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_designer_turns",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "session_id",
      "position": 3,
      "relation": "ai_designer_turns",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "expected_version",
      "position": 4,
      "relation": "ai_designer_turns",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "fingerprint",
      "position": 5,
      "relation": "ai_designer_turns",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "message",
      "position": 6,
      "relation": "ai_designer_turns",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "attributes",
      "position": 7,
      "relation": "ai_designer_turns",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "input",
      "position": 8,
      "relation": "ai_designer_turns",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "allowance_id",
      "position": 9,
      "relation": "ai_designer_turns",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "provider",
      "position": 10,
      "relation": "ai_designer_turns",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "model",
      "position": 11,
      "relation": "ai_designer_turns",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "state",
      "position": 12,
      "relation": "ai_designer_turns",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "result",
      "position": 13,
      "relation": "ai_designer_turns",
      "required": false,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "failure_code",
      "position": 14,
      "relation": "ai_designer_turns",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "claim_token",
      "position": 15,
      "relation": "ai_designer_turns",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 16,
      "relation": "ai_designer_turns",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "started_at",
      "position": 17,
      "relation": "ai_designer_turns",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "finished_at",
      "position": 18,
      "relation": "ai_designer_turns",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 1,
      "relation": "ai_display_agent_submissions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_display_agent_submissions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "project_id",
      "position": 3,
      "relation": "ai_display_agent_submissions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "confirmation_id",
      "position": 4,
      "relation": "ai_display_agent_submissions",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "scope_hash",
      "position": 5,
      "relation": "ai_display_agent_submissions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 6,
      "relation": "ai_display_agent_submissions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "intent_json",
      "position": 7,
      "relation": "ai_display_agent_submissions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "request_body",
      "position": 8,
      "relation": "ai_display_agent_submissions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 9,
      "relation": "ai_display_agent_submissions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "design_reference_expires_at",
      "position": 10,
      "relation": "ai_display_agent_submissions",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "state",
      "position": 11,
      "relation": "ai_display_agent_submissions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "dispatch_token",
      "position": 12,
      "relation": "ai_display_agent_submissions",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "dispatch_attempt",
      "position": 13,
      "relation": "ai_display_agent_submissions",
      "required": false,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "dispatch_worker",
      "position": 14,
      "relation": "ai_display_agent_submissions",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "task_id",
      "position": 15,
      "relation": "ai_display_agent_submissions",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "object_key",
      "position": 1,
      "relation": "ai_display_cleanup_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 2,
      "relation": "ai_display_cleanup_jobs",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 3,
      "relation": "ai_display_cleanup_jobs",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "storage_identity",
      "position": 4,
      "relation": "ai_display_cleanup_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "state",
      "position": 5,
      "relation": "ai_display_cleanup_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "token",
      "position": 6,
      "relation": "ai_display_cleanup_jobs",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "worker_id",
      "position": 7,
      "relation": "ai_display_cleanup_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "lease_until",
      "position": 8,
      "relation": "ai_display_cleanup_jobs",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "attempts",
      "position": 9,
      "relation": "ai_display_cleanup_jobs",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "next_at",
      "position": 10,
      "relation": "ai_display_cleanup_jobs",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "absent_observed_at",
      "position": 11,
      "relation": "ai_display_cleanup_jobs",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 12,
      "relation": "ai_display_cleanup_jobs",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 1,
      "relation": "ai_display_publications",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_display_publications",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "manifest_json",
      "position": 3,
      "relation": "ai_display_publications",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "state",
      "position": 4,
      "relation": "ai_display_publications",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 5,
      "relation": "ai_display_publications",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 1,
      "relation": "ai_display_result_reviews",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_display_result_reviews",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "task_id",
      "position": 3,
      "relation": "ai_display_result_reviews",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "attempt_count",
      "position": 4,
      "relation": "ai_display_result_reviews",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "worker_id",
      "position": 5,
      "relation": "ai_display_result_reviews",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "reason",
      "position": 6,
      "relation": "ai_display_result_reviews",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "884fa82894148c519bfdc4eb1d55e283b272b919323905e6b251b29a769ea754",
      "name": "state",
      "position": 7,
      "relation": "ai_display_result_reviews",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 8,
      "relation": "ai_display_result_reviews",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "ai_generation_cost_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 2,
      "relation": "ai_generation_cost_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 3,
      "relation": "ai_generation_cost_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "attempt_count",
      "position": 4,
      "relation": "ai_generation_cost_events",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "provider",
      "position": 5,
      "relation": "ai_generation_cost_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "model",
      "position": 6,
      "relation": "ai_generation_cost_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "status",
      "position": 7,
      "relation": "ai_generation_cost_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9",
      "name": "estimated_cost_micros",
      "position": 8,
      "relation": "ai_generation_cost_events",
      "required": true,
      "schema": "public",
      "type": "bigint"
    },
    {
      "default_sha256": "fcbcf165908dd18a9e49f7ff27810176db8e9f63b4352213741664245224f8aa",
      "name": "provider_invoked",
      "position": 9,
      "relation": "ai_generation_cost_events",
      "required": true,
      "schema": "public",
      "type": "boolean"
    },
    {
      "default_sha256": null,
      "name": "provider_request_id",
      "position": 10,
      "relation": "ai_generation_cost_events",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "error_code",
      "position": 11,
      "relation": "ai_generation_cost_events",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "started_at",
      "position": 12,
      "relation": "ai_generation_cost_events",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "finished_at",
      "position": 13,
      "relation": "ai_generation_cost_events",
      "required": false,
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
      "relation": "ai_generation_safety_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 2,
      "relation": "ai_generation_safety_events",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 3,
      "relation": "ai_generation_safety_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "request_type",
      "position": 4,
      "relation": "ai_generation_safety_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "stage",
      "position": 5,
      "relation": "ai_generation_safety_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "decision",
      "position": 6,
      "relation": "ai_generation_safety_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "policy_version",
      "position": 7,
      "relation": "ai_generation_safety_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "de9b902a0abb75d50771c319ee6d6a50d3963e3d28ce30e76b96e3c382b0c4ab",
      "name": "categories",
      "position": 8,
      "relation": "ai_generation_safety_events",
      "required": true,
      "schema": "public",
      "type": "text[]"
    },
    {
      "default_sha256": "de9b902a0abb75d50771c319ee6d6a50d3963e3d28ce30e76b96e3c382b0c4ab",
      "name": "rule_ids",
      "position": 9,
      "relation": "ai_generation_safety_events",
      "required": true,
      "schema": "public",
      "type": "text[]"
    },
    {
      "default_sha256": null,
      "name": "input_fingerprint",
      "position": 10,
      "relation": "ai_generation_safety_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 11,
      "relation": "ai_generation_safety_events",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 1,
      "relation": "ai_guide_commands",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_guide_commands",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 3,
      "relation": "ai_guide_commands",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "02eadf85fb3a4ac5a2118f214b1db7a60731eac071e4ec6d62668b89f94bfa1c",
      "name": "status",
      "position": 4,
      "relation": "ai_guide_commands",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "provider",
      "position": 5,
      "relation": "ai_guide_commands",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "model",
      "position": 6,
      "relation": "ai_guide_commands",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "fcbcf165908dd18a9e49f7ff27810176db8e9f63b4352213741664245224f8aa",
      "name": "provider_invoked",
      "position": 7,
      "relation": "ai_guide_commands",
      "required": true,
      "schema": "public",
      "type": "boolean"
    },
    {
      "default_sha256": null,
      "name": "result",
      "position": 8,
      "relation": "ai_guide_commands",
      "required": false,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "failure_code",
      "position": 9,
      "relation": "ai_guide_commands",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 10,
      "relation": "ai_guide_commands",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "completed_at",
      "position": 11,
      "relation": "ai_guide_commands",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 12,
      "relation": "ai_guide_commands",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "ai_manual_task_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "task_id",
      "position": 2,
      "relation": "ai_manual_task_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "actor_id",
      "position": 3,
      "relation": "ai_manual_task_events",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "action",
      "position": 4,
      "relation": "ai_manual_task_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "from_status",
      "position": 5,
      "relation": "ai_manual_task_events",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "to_status",
      "position": 6,
      "relation": "ai_manual_task_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "reason",
      "position": 7,
      "relation": "ai_manual_task_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 8,
      "relation": "ai_manual_task_events",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 9,
      "relation": "ai_manual_task_events",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "expected_task_version",
      "position": 10,
      "relation": "ai_manual_task_events",
      "required": false,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "result_task_version",
      "position": 11,
      "relation": "ai_manual_task_events",
      "required": false,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "expected_generation_status",
      "position": 12,
      "relation": "ai_manual_task_events",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "expected_generation_attempt_count",
      "position": 13,
      "relation": "ai_manual_task_events",
      "required": false,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "result_generation_status",
      "position": 14,
      "relation": "ai_manual_task_events",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 15,
      "relation": "ai_manual_task_events",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b",
      "name": "receipt_version",
      "position": 16,
      "relation": "ai_manual_task_events",
      "required": true,
      "schema": "public",
      "type": "smallint"
    },
    {
      "default_sha256": null,
      "name": "result_generation_attempt_count",
      "position": 17,
      "relation": "ai_manual_task_events",
      "required": false,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "result_generation_updated_at",
      "position": 18,
      "relation": "ai_manual_task_events",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "ai_manual_tasks",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 2,
      "relation": "ai_manual_tasks",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 3,
      "relation": "ai_manual_tasks",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "task_type",
      "position": 4,
      "relation": "ai_manual_tasks",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "source_type",
      "position": 5,
      "relation": "ai_manual_tasks",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "source_id",
      "position": 6,
      "relation": "ai_manual_tasks",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "title",
      "position": 7,
      "relation": "ai_manual_tasks",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "priority",
      "position": 8,
      "relation": "ai_manual_tasks",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "9da22162de51a4b8d5f3c7d1020c962580d830df9faac491a083d7a143ff9bec",
      "name": "status",
      "position": 9,
      "relation": "ai_manual_tasks",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "assigned_to",
      "position": 10,
      "relation": "ai_manual_tasks",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "reason",
      "position": 11,
      "relation": "ai_manual_tasks",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "resolution",
      "position": 12,
      "relation": "ai_manual_tasks",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 13,
      "relation": "ai_manual_tasks",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 14,
      "relation": "ai_manual_tasks",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "resolved_at",
      "position": 15,
      "relation": "ai_manual_tasks",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b",
      "name": "version",
      "position": 16,
      "relation": "ai_manual_tasks",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 1,
      "relation": "ai_private_cleanup_jobs",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_private_cleanup_jobs",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "object_key",
      "position": 3,
      "relation": "ai_private_cleanup_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "state",
      "position": 4,
      "relation": "ai_private_cleanup_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "token",
      "position": 5,
      "relation": "ai_private_cleanup_jobs",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "worker_id",
      "position": 6,
      "relation": "ai_private_cleanup_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "lease_until",
      "position": 7,
      "relation": "ai_private_cleanup_jobs",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "attempts",
      "position": 8,
      "relation": "ai_private_cleanup_jobs",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "next_at",
      "position": 9,
      "relation": "ai_private_cleanup_jobs",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "absent_observed_at",
      "position": 10,
      "relation": "ai_private_cleanup_jobs",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 11,
      "relation": "ai_private_cleanup_jobs",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "updated_at",
      "position": 12,
      "relation": "ai_private_cleanup_jobs",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "storage_identity",
      "position": 13,
      "relation": "ai_private_cleanup_jobs",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 1,
      "relation": "ai_private_publications",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_private_publications",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "attempt_count",
      "position": 3,
      "relation": "ai_private_publications",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "provider",
      "position": 4,
      "relation": "ai_private_publications",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "model",
      "position": 5,
      "relation": "ai_private_publications",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "sha256",
      "position": 6,
      "relation": "ai_private_publications",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "byte_length",
      "position": 7,
      "relation": "ai_private_publications",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "content_type",
      "position": 8,
      "relation": "ai_private_publications",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "expires_at",
      "position": 9,
      "relation": "ai_private_publications",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 10,
      "relation": "ai_private_publications",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "storage_identity",
      "position": 11,
      "relation": "ai_private_publications",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 1,
      "relation": "ai_private_recovery_jobs",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_private_recovery_jobs",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "scope_hash",
      "position": 3,
      "relation": "ai_private_recovery_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "attempt_count",
      "position": 4,
      "relation": "ai_private_recovery_jobs",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "state",
      "position": 5,
      "relation": "ai_private_recovery_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "token",
      "position": 6,
      "relation": "ai_private_recovery_jobs",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "worker_id",
      "position": 7,
      "relation": "ai_private_recovery_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "lease_until",
      "position": 8,
      "relation": "ai_private_recovery_jobs",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "attempts",
      "position": 9,
      "relation": "ai_private_recovery_jobs",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "next_at",
      "position": 10,
      "relation": "ai_private_recovery_jobs",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 11,
      "relation": "ai_private_recovery_jobs",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "updated_at",
      "position": 12,
      "relation": "ai_private_recovery_jobs",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "id",
      "position": 1,
      "relation": "ai_private_recovery_reviews",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 2,
      "relation": "ai_private_recovery_reviews",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "actor_id",
      "position": 3,
      "relation": "ai_private_recovery_reviews",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "scope_hash",
      "position": 4,
      "relation": "ai_private_recovery_reviews",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 5,
      "relation": "ai_private_recovery_reviews",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 6,
      "relation": "ai_private_recovery_reviews",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "snapshot_hash",
      "position": 7,
      "relation": "ai_private_recovery_reviews",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "snapshot",
      "position": 8,
      "relation": "ai_private_recovery_reviews",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "note",
      "position": 9,
      "relation": "ai_private_recovery_reviews",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 10,
      "relation": "ai_private_recovery_reviews",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 1,
      "relation": "ai_private_results",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_private_results",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "state",
      "position": 3,
      "relation": "ai_private_results",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "object_key",
      "position": 4,
      "relation": "ai_private_results",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "sha256",
      "position": 5,
      "relation": "ai_private_results",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "byte_length",
      "position": 6,
      "relation": "ai_private_results",
      "required": false,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "content_type",
      "position": 7,
      "relation": "ai_private_results",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "expires_at",
      "position": 8,
      "relation": "ai_private_results",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 9,
      "relation": "ai_private_results",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "revoked_at",
      "position": 10,
      "relation": "ai_private_results",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "storage_identity",
      "position": 11,
      "relation": "ai_private_results",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 1,
      "relation": "ai_try_on_items",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "ai_try_on_items",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "position",
      "position": 3,
      "relation": "ai_try_on_items",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "source",
      "position": 4,
      "relation": "ai_try_on_items",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "source_id",
      "position": 5,
      "relation": "ai_try_on_items",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "slot",
      "position": 6,
      "relation": "ai_try_on_items",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "garment_key",
      "position": 7,
      "relation": "ai_try_on_items",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "snapshot_json",
      "position": 8,
      "relation": "ai_try_on_items",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "token_sha256",
      "position": 1,
      "relation": "ai_try_on_source_grants",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "owner_id",
      "position": 2,
      "relation": "ai_try_on_source_grants",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "source",
      "position": 3,
      "relation": "ai_try_on_source_grants",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "source_id",
      "position": 4,
      "relation": "ai_try_on_source_grants",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "snapshot_json",
      "position": 5,
      "relation": "ai_try_on_source_grants",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "sha256",
      "position": 6,
      "relation": "ai_try_on_source_grants",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "content_type",
      "position": 7,
      "relation": "ai_try_on_source_grants",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 8,
      "relation": "ai_try_on_source_grants",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "expires_at",
      "position": 9,
      "relation": "ai_try_on_source_grants",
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
      "name": "generation_id",
      "position": 1,
      "relation": "assets",
      "required": true,
      "schema": "saved_work",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "assets",
      "required": true,
      "schema": "saved_work",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "confirmation_id",
      "position": 3,
      "relation": "assets",
      "required": true,
      "schema": "saved_work",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "object_key",
      "position": 4,
      "relation": "assets",
      "required": true,
      "schema": "saved_work",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "storage_identity",
      "position": 5,
      "relation": "assets",
      "required": true,
      "schema": "saved_work",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "sha256",
      "position": 6,
      "relation": "assets",
      "required": true,
      "schema": "saved_work",
      "type": "text"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 7,
      "relation": "assets",
      "required": true,
      "schema": "saved_work",
      "type": "timestamp with time zone"
    }
  ],
  "constraints": [
    {
      "columns": [
        7,
        8,
        9,
        1
      ],
      "definition_sha256": "719b54e4ee34bb29f1b876401a5f54a07241fd260f2630c1b4d0862d5310eefd",
      "name": "intents_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "intents",
      "schema": "designer_generation",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "8e1cd065f1802992ef020d3e4e65d4ee0371f4d9e43b7f1c07a1f45e914ce248",
      "name": "intents_expected_price_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "intents",
      "schema": "designer_generation",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "6144fa1f0ddd97b87d078ccdb43841c1e1ac7f4e8a9b1adcd09967f86b739ee8",
      "name": "intents_expected_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "intents",
      "schema": "designer_generation",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "4529de7d8a3a3346959d02ccb49b33c8f9f5bb88993cd8c87497727f5a3d24f7",
      "name": "intents_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_designer_turns",
      "relation": "intents",
      "schema": "designer_generation",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "intents_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "intents",
      "schema": "designer_generation",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "ec4c5445a70ac40cf6dea9850183282c70df75cbee598e5566ac0e8a470b1b82",
      "name": "intents_scope_hash_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "intents",
      "schema": "designer_generation",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3,
        2
      ],
      "definition_sha256": "b143785280b61818fe63cb0ef325f6f14bd3324485342de8a1d566e108782049",
      "name": "intents_session_id_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1,
        2
      ],
      "referenced_relation": "public.ai_designer_sessions",
      "relation": "intents",
      "schema": "designer_generation",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "4090dd593010c26e67f2e2f837218bc060326a0976f88e2f4238265bb59a1c97",
      "name": "intents_state_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "intents",
      "schema": "designer_generation",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "aef8f8015b6e0b6c4a359a4b0340322a32bd09d5f051f44b06624da0e2d34128",
      "name": "intents_task_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_designer_generations",
      "relation": "intents",
      "schema": "designer_generation",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "7318a88d450106ce6e2a13d78ddde9c94e14a0c3d8fc2a4665f83519ca087696",
      "name": "recoveries_authorization_ref_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "recoveries",
      "schema": "output_review",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "6fbff6c12febf62bff93fe13e682bf267f8cbc627f32b65d94693d0f0ebaad7f",
      "name": "recoveries_generation_id_fkey",
      "on_delete": "a",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_agent_app_failures",
      "relation": "recoveries",
      "schema": "output_review",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "92b0a4457b8879bcbf935d684d96606abe8ab79b5a20ce1c2a98f3086c5c900b",
      "name": "recoveries_idempotency_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "recoveries",
      "schema": "output_review",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "79bbf29172770b91a3dc61c1a668279ddf220b290a39a20edc76f6f09cc0b706",
      "name": "recoveries_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "recoveries",
      "schema": "output_review",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "5d589607ab48f28eedc7058d8171778a81abd8f7c7b500f267e45614948db7b6",
      "name": "recoveries_user_id_fkey",
      "on_delete": "a",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "recoveries",
      "schema": "output_review",
      "type": "f",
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
        1
      ],
      "definition_sha256": "076f7b5ac2601ea88fe1bd486cd39d5960a63f4fb0247749e9334d511c448ed3",
      "name": "agent_model_invocations_allowance_id_fkey",
      "on_delete": "a",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.agent_model_allowances",
      "relation": "agent_model_invocations",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "c1fe732c5db6c1d348c095f597f9a7e7cb3b62b4823d25700e1c3be640302d4a",
      "name": "agent_model_invocations_capability_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "agent_model_invocations",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        11,
        12,
        10
      ],
      "definition_sha256": "68934bec411d22d34c6cc26318454affbbd3a9edf6755643c64c43ffd02a750d",
      "name": "agent_model_invocations_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "agent_model_invocations",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "1ae42a88f58818fde0bb52fffef7af3de3516c1f4bb3bda4accb0e4f0e62f694",
      "name": "agent_model_invocations_invocation_sha256_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "agent_model_invocations",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1,
        2
      ],
      "definition_sha256": "7df26feb8b1ad8159ca07f5dc15a34c4cff1f8b348f88988dda6ab463d56ecbf",
      "name": "agent_model_invocations_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "agent_model_invocations",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        11
      ],
      "definition_sha256": "4e09d8031018f5cee72a8c78558f30fdea6c6cf648c19582a548434aa9de47dd",
      "name": "agent_model_invocations_receipt_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "agent_model_invocations",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        12
      ],
      "definition_sha256": "9528421f001fcc2ab5f416ebfe1ddfd6e3711bf4627b855b626036abc4869e81",
      "name": "agent_model_invocations_receipt_sha256_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "agent_model_invocations",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "45da73fc29d17ee6b476690960855a1d467111706d8d070c996b6277644d472e",
      "name": "agent_model_invocations_request_sha256_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "agent_model_invocations",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3,
        2
      ],
      "definition_sha256": "ca59402cf65ece2303d0b00a9d77230c285b890fadceee4a4f2a6d59231ac16d",
      "name": "agent_runtime_task_traces_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "agent_runtime_task_traces",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "a6395a4c5f81a77f14d4a362330f700746c4639829b60d98a9c972eeae351d76",
      "name": "agent_runtime_task_traces_event_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "agent_runtime_task_traces",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1,
        2
      ],
      "definition_sha256": "8bee019fd96f837b93eedc3f141c5dae98a7b6315595c2340d70132a723b04be",
      "name": "agent_runtime_task_traces_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "agent_runtime_task_traces",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "641186ef854cf60e998c9ea4b8393ceca7cf9b350c6b22b9fd193fe320567dcb",
      "name": "agent_runtime_task_traces_sequence_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "agent_runtime_task_traces",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "280d4cb1c79885de633409761fa80379293a63d54ad3e18d3cc377b25a35628f",
      "name": "agent_runtime_task_traces_task_id_fkey",
      "on_delete": "a",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.agent_runtime_tasks",
      "relation": "agent_runtime_task_traces",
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
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "agent_held_complete",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_adjudications",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "102dfde464befe853f318ed52da82670ef6d3fbac672219652e808525f15ab03",
      "name": "ai_agent_app_adjudications_actor_id_fkey",
      "on_delete": "a",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_agent_app_adjudications",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2,
        3
      ],
      "definition_sha256": "fbfd122d6e9a12646a50a63553e51fdbe40e1731bb9c979319298e5dda2a5099",
      "name": "ai_agent_app_adjudications_actor_id_idempotency_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_adjudications",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        13,
        10,
        9,
        14,
        11,
        15,
        12
      ],
      "definition_sha256": "781414c780c31cbeab176708c5b889ea0a1f14b2831444891e36520d23947dae",
      "name": "ai_agent_app_adjudications_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_adjudications",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "9d7dae2d12888808d38425c4878baf5d7bebb894bf325fec4ab022de6b81fdd3",
      "name": "ai_agent_app_adjudications_credits_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_adjudications",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "2e2acb4d2ab8698dd75e3159afd5c96ba8776ad56eb93a4c8222816f54b731ee",
      "name": "ai_agent_app_adjudications_decision_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_adjudications",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "4c56a2f266f6859de464066db4548ee6dd3c30418b783cfdbd3f865b480ba81b",
      "name": "ai_agent_app_adjudications_generation_id_fkey",
      "on_delete": "a",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_agent_held_grants",
      "relation": "ai_agent_app_adjudications",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "79bbf29172770b91a3dc61c1a668279ddf220b290a39a20edc76f6f09cc0b706",
      "name": "ai_agent_app_adjudications_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_adjudications",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "ca1bc1c5966d664aecbf9413d696e92bca6a0f9457fd5eebd369eb7c1ce60f16",
      "name": "ai_agent_app_adjudications_task_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.agent_runtime_tasks",
      "relation": "ai_agent_app_adjudications",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "5d589607ab48f28eedc7058d8171778a81abd8f7c7b500f267e45614948db7b6",
      "name": "ai_agent_app_adjudications_user_id_fkey",
      "on_delete": "a",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_agent_app_adjudications",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "64574a754307cff1f7f71ce5c4b87ca30882b5d5c2fc5708be2da447c8ae7c4c",
      "name": "ai_agent_app_drafts_command_json_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_drafts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "4011783ee6951800e3284570994e36085f68cbf8917e7859f96e6a11fdeb9584",
      "name": "ai_agent_app_drafts_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_drafts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "ai_agent_app_drafts_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_drafts",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "ai_agent_app_drafts_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_agent_app_drafts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "agent_app_failure_complete",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_failures",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "003ab44452b83f5e4e1b47d6b6eee189cb96adf49892d6bd6378740c4404c109",
      "name": "ai_agent_app_failures_attempt_count_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_failures",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        11
      ],
      "definition_sha256": "900c3bddcd31410da1da19f805a77f2cb253faa66a6b1647f2727c389f10cc14",
      "name": "ai_agent_app_failures_evidence_sha256_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_failures",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "1c2b413bea2035211290ee3a84f172cfcbaf06f2b8afa366acd83424418916a2",
      "name": "ai_agent_app_failures_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_agent_app_tasks",
      "relation": "ai_agent_app_failures",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "79bbf29172770b91a3dc61c1a668279ddf220b290a39a20edc76f6f09cc0b706",
      "name": "ai_agent_app_failures_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_failures",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        10
      ],
      "definition_sha256": "d4926d289137474aad4b5875bbb21dfefd755dda17e9d477baf5d2b2aacae74f",
      "name": "ai_agent_app_failures_proof_json_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_failures",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "c3fad9f088f2bfc93a1a6e248dc5d7ee7de2783eab52664c1ea9486b83bf2c75",
      "name": "ai_agent_app_failures_reason_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_failures",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "61dd245cfc706716611df88fccfb2d7b19fb394be45006e94e0b1964dc0ca83a",
      "name": "ai_agent_app_failures_task_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_failures",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_agent_app_failures_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_agent_app_failures",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "c8446370db15a59e20f50416940758fbe920a64f2bc0dee83a620bd2c4833a31",
      "name": "ai_agent_app_tasks_agent_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_tasks",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "a7a18ec53e91a9e4995e8a5a236040c08f39a193810a7d3d5fe7c86eb78e60f5",
      "name": "ai_agent_app_tasks_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_agent_app_tasks",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "79bbf29172770b91a3dc61c1a668279ddf220b290a39a20edc76f6f09cc0b706",
      "name": "ai_agent_app_tasks_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_tasks",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "fb49335ea2613a76f867186b06d13263ed3a4c79301ab14601b469aa2350048e",
      "name": "ai_agent_app_tasks_reason_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_tasks",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "c2b60a2148388b7ebf680745151827c600864f3b95593a17b268f5b4826ce50b",
      "name": "ai_agent_app_tasks_request_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_tasks",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "ec4c5445a70ac40cf6dea9850183282c70df75cbee598e5566ac0e8a470b1b82",
      "name": "ai_agent_app_tasks_scope_hash_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_tasks",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        12
      ],
      "definition_sha256": "04632ec4a4534ca68e42ea1e76a3716767438c7563957212a9ac311bccd9c036",
      "name": "ai_agent_app_tasks_undelivered_policy_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_tasks",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_agent_app_tasks_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_agent_app_tasks",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "try_on_admission_complete",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_tasks",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "try_on_v2_admission_complete",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_tasks",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "agent_app_termination_complete",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_terminations",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "833d44df7c04a11cbb458e837fabf29d4f25d7ed2a4eb6a6af5456a45c5a220c",
      "name": "ai_agent_app_terminations_attempt_count_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_terminations",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "9d7dae2d12888808d38425c4878baf5d7bebb894bf325fec4ab022de6b81fdd3",
      "name": "ai_agent_app_terminations_credits_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_terminations",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "1c2b413bea2035211290ee3a84f172cfcbaf06f2b8afa366acd83424418916a2",
      "name": "ai_agent_app_terminations_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_agent_app_tasks",
      "relation": "ai_agent_app_terminations",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "79bbf29172770b91a3dc61c1a668279ddf220b290a39a20edc76f6f09cc0b706",
      "name": "ai_agent_app_terminations_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_terminations",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "6f3b4dc3ae37bf767651fef963d246cb6e124d620c3c2d8d240fec6b31db4e6c",
      "name": "ai_agent_app_terminations_reason_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_terminations",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_agent_app_terminations_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_agent_app_terminations",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2,
        4,
        3
      ],
      "definition_sha256": "fd4bceb18aefd80fcb1d6e0e82e443ebfeb0bbe8f2458a0c62143320db2a7f43",
      "name": "ai_agent_app_terminations_user_id_reason_idempotency_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_terminations",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        4,
        9,
        10
      ],
      "definition_sha256": "3472e118f904f5154fadc523d39d48f6590ffd488ac1b57381e56afc300eefcb",
      "name": "designer_input_failure_binding",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_app_terminations",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "102dfde464befe853f318ed52da82670ef6d3fbac672219652e808525f15ab03",
      "name": "ai_agent_held_grants_actor_id_fkey",
      "on_delete": "a",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_agent_held_grants",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2,
        5
      ],
      "definition_sha256": "fbfd122d6e9a12646a50a63553e51fdbe40e1731bb9c979319298e5dda2a5099",
      "name": "ai_agent_held_grants_actor_id_idempotency_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_held_grants",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "adc160536e8a14acb33b2e8eca6f8958fb6718f8b33bc112bc051bbf2dfe5c4a",
      "name": "ai_agent_held_grants_authority_kind_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_held_grants",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "7318a88d450106ce6e2a13d78ddde9c94e14a0c3d8fc2a4665f83519ca087696",
      "name": "ai_agent_held_grants_authorization_ref_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_held_grants",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "fb99b1e85938e559599fdd51d4e20592ea61e68e519b4ec1d4b1528be0595ff9",
      "name": "ai_agent_held_grants_failure_sha256_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_held_grants",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "6fbff6c12febf62bff93fe13e682bf267f8cbc627f32b65d94693d0f0ebaad7f",
      "name": "ai_agent_held_grants_generation_id_fkey",
      "on_delete": "a",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_agent_app_failures",
      "relation": "ai_agent_held_grants",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "79bbf29172770b91a3dc61c1a668279ddf220b290a39a20edc76f6f09cc0b706",
      "name": "ai_agent_held_grants_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_held_grants",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        4,
        9,
        6
      ],
      "definition_sha256": "d55270646cf8fdbfd24f08668110369169910ad91fa02b58071d42e314782eab",
      "name": "agent_grant_source_kind",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_media_grants",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6,
        2,
        3
      ],
      "definition_sha256": "fa472752617a4f57c6d4e2ba55b8f5b402b0b8bf591e6e1c8f75bb4fba61dd57",
      "name": "ai_agent_media_grants_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_media_grants",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "e35cfd9e61cfac0aa9f92a67e0bd9e56c7630680953258af2b61a87c2abe63e6",
      "name": "ai_agent_media_grants_company_asset_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_agent_company_assets",
      "relation": "ai_agent_media_grants",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "5f2ce4ce0a45bb9ba22b294c580b61a9773f8cced6c3c1827285f1a89ef4bcbe",
      "name": "ai_agent_media_grants_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_private_results",
      "relation": "ai_agent_media_grants",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "9ce1fae83c74ffaaec38cf27f91c460b9e38cad581bed87c20851a0b4ed7c3a0",
      "name": "ai_agent_media_grants_model_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_agent_system_models",
      "relation": "ai_agent_media_grants",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "b425040b8b958d222684994ce821e7e9915f96398490121cd6c32db1ac311789",
      "name": "ai_agent_media_grants_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_media_grants",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "99259312dec6c3582886dae52b00d63eae50e9eea2b0537d84b1177aa9e58266",
      "name": "ai_agent_media_grants_source_json_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_media_grants",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "9e76cf86faad994d05755bd3a20c61a5b7d5d06695e32395716e8ef455f69d1c",
      "name": "ai_agent_media_grants_source_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_agent_media_grants",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "d6437e60c22fce5d325e4cabb7f9f10ec7926e8050f22eaa5a1f470b68a50036",
      "name": "ai_agent_media_grants_token_sha256_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_media_grants",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "088cd9368abb5de4ce0aa9b1fecb8141efb4548b11f529860762d7399be17575",
      "name": "ai_agent_media_grants_viewer_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_agent_media_grants",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "d92d3b5203dc188713d6650204e6beff580254846a88701e2d62ffe75ed052cf",
      "name": "ai_agent_observations_attempt_count_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_observations",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "b01e006be474e5646980da1be7cf07d65c348d568149b5d1b1df9a2ab8b665cb",
      "name": "ai_agent_observations_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_agent_submissions",
      "relation": "ai_agent_observations",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "79bbf29172770b91a3dc61c1a668279ddf220b290a39a20edc76f6f09cc0b706",
      "name": "ai_agent_observations_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_observations",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "ca3bc2d0805f04c88df95c5c4b698e49175a0c6e1d7a2654ec028c8e6f5a61b2",
      "name": "ai_agent_observations_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_observations",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "29d215f37b0fcb43b2a02bde67b84e6ee4eacaeab054cd4c3e5f2a7110cfe1c7",
      "name": "ai_agent_observations_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_observations",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "de1aeb95bd3dd9175710f98b1b5897e998796837b831ca71aa29b517e854d3cf",
      "name": "ai_agent_observations_worker_id_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_observations",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "agent_held_complete",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_private_receipts",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "d92d3b5203dc188713d6650204e6beff580254846a88701e2d62ffe75ed052cf",
      "name": "ai_agent_private_receipts_attempt_count_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_private_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "f477afd08569a5c991af48d53a3bb75b85f62277af3d54d3b9ca07057c018e44",
      "name": "ai_agent_private_receipts_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_private_publications",
      "relation": "ai_agent_private_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "79bbf29172770b91a3dc61c1a668279ddf220b290a39a20edc76f6f09cc0b706",
      "name": "ai_agent_private_receipts_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_private_receipts",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "a75adcf0bf81e89cf212aa236e7fda870836208ed62d79554716773fc13de96b",
      "name": "ai_agent_private_receipts_receipt_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_private_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_agent_private_receipts_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_agent_private_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "agent_app_creative_invocation",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_submissions",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": [
        7,
        6
      ],
      "definition_sha256": "326adc6e6a0cb342fb53f154442afa9fa82bf6618b1172f05b956725ebf5ea37",
      "name": "ai_agent_submissions_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_submissions",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6,
        2,
        3
      ],
      "definition_sha256": "b4da0b3fe481f6925887033e59c37e1b88afd695d6dfbb593bd12928c21aed57",
      "name": "ai_agent_submissions_check1",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_submissions",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        8,
        9,
        10,
        11,
        12
      ],
      "definition_sha256": "99f71fa4e963cebd014c502e2cfdd14004c2385e95cbc221688595d37a9dc1de",
      "name": "ai_agent_submissions_check2",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_submissions",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "b4a6db661e151983f9988ca494e5cde4fcadef9f4bd5bb1df5df50cb463aeda3",
      "name": "ai_agent_submissions_dispatch_token_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_submissions",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "a7a18ec53e91a9e4995e8a5a236040c08f39a193810a7d3d5fe7c86eb78e60f5",
      "name": "ai_agent_submissions_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_agent_submissions",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "79bbf29172770b91a3dc61c1a668279ddf220b290a39a20edc76f6f09cc0b706",
      "name": "ai_agent_submissions_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_submissions",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "02c53c31ef27ca75d221b31cedc8b4c938c888a8bb74e1f77a2c50e1da5555d1",
      "name": "ai_agent_submissions_request_body_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_submissions",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "ec4c5445a70ac40cf6dea9850183282c70df75cbee598e5566ac0e8a470b1b82",
      "name": "ai_agent_submissions_scope_hash_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_submissions",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4,
        5
      ],
      "definition_sha256": "5a73f73ab7dbe5f826a06e8d4e9b3676aa6218d9a01e3d572c68195ba3b137b3",
      "name": "ai_agent_submissions_scope_hash_idempotency_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_submissions",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        4,
        12
      ],
      "definition_sha256": "60ebb658b07c90f282ce6d0689f1ea2e4f573ce507530f564e50af3aee85d99f",
      "name": "ai_agent_submissions_scope_hash_task_id_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_submissions",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "b3a6e0a472812f8c575c2a9da3a8eae7730d544afab40f9027ef7b57283eb3b5",
      "name": "ai_agent_submissions_state_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_submissions",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_agent_submissions_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_agent_submissions",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        5,
        9
      ],
      "definition_sha256": "d31a18d16f4c70be51c6ce00746fc0ab20e1a28cc4d10cdaeb77d611526aa195",
      "name": "agent_model_source_kind",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_system_models",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "a7011a28b2bb5a90ef4e02f4b8719f1079617b9c54fd9ba610e187aecb4f8b6e",
      "name": "ai_agent_system_models_approval_ref_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_system_models",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "e35cfd9e61cfac0aa9f92a67e0bd9e56c7630680953258af2b61a87c2abe63e6",
      "name": "ai_agent_system_models_company_asset_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_agent_company_assets",
      "relation": "ai_agent_system_models",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "5f2ce4ce0a45bb9ba22b294c580b61a9773f8cced6c3c1827285f1a89ef4bcbe",
      "name": "ai_agent_system_models_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_private_results",
      "relation": "ai_agent_system_models",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "ai_agent_system_models_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_system_models",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "99259312dec6c3582886dae52b00d63eae50e9eea2b0537d84b1177aa9e58266",
      "name": "ai_agent_system_models_source_json_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_system_models",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "9e76cf86faad994d05755bd3a20c61a5b7d5d06695e32395716e8ef455f69d1c",
      "name": "ai_agent_system_models_source_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_agent_system_models",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "dc9014c3c683f986735a13353237ebf2391840c7b1f018df751420f6c08e032e",
      "name": "ai_agent_system_models_state_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_system_models",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "6acd4932592be48c085b0de28a55981455b49f0deffc25c178647c8b9b5d9052",
      "name": "ai_agent_system_models_title_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_agent_system_models",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "2cf7627be253f1e731bd50f7b42c50013d0c91491111227a782c52b9d175bfb0",
      "name": "ai_confirmed_design_sources_asset_sha256_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_confirmed_design_sources",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "6f64a5eebc3c33c6e529c7da04ede24e96956ec9509ca4fd98d1c3b2c38c720c",
      "name": "ai_confirmed_design_sources_brief_json_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_confirmed_design_sources",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6,
        7
      ],
      "definition_sha256": "a49d0bc42d41592edc965cc0c85829d3af0db79ae84e9ec634f405e7bd7cb4f5",
      "name": "ai_confirmed_design_sources_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_confirmed_design_sources",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "98a8be04215711151441760f99946b57e8a741b677c4d35156bf888eacb012f5",
      "name": "ai_confirmed_design_sources_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_agent_private_receipts",
      "relation": "ai_confirmed_design_sources",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "87a6f8ba2aa9ee4bae20c3a52e260d10ad6a99ba763594a7332014697277748c",
      "name": "ai_confirmed_design_sources_identity_json_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_confirmed_design_sources",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "9c994ee26741ddbe97df2df09238265af657ab79014c15b176846e120218c81d",
      "name": "ai_confirmed_design_sources_identity_sha256_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_confirmed_design_sources",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "79bbf29172770b91a3dc61c1a668279ddf220b290a39a20edc76f6f09cc0b706",
      "name": "ai_confirmed_design_sources_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_confirmed_design_sources",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        10
      ],
      "definition_sha256": "a1c498387b3c64e6b80a918de1ebf8996eef2c67cd641bdcfdd7fb42795c5521",
      "name": "ai_confirmed_design_sources_quality_review_id_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_confirmed_design_sources",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "61dd245cfc706716611df88fccfb2d7b19fb394be45006e94e0b1964dc0ca83a",
      "name": "ai_confirmed_design_sources_task_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_confirmed_design_sources",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_confirmed_design_sources_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_confirmed_design_sources",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "8cf646ac380a8ba45f1619f03952f73e127107444f64ee400322f53f9cc98bcb",
      "name": "ai_credit_accounts_active_limit_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_credit_accounts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "9c1ab153a64115489d373b8aaa10fad9c7b9ba17d058807b43a45b8a4baf5d73",
      "name": "ai_credit_accounts_available_credits_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_credit_accounts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "9bc800bda63c9df27aa062e972ea0db260559edc52cdf35fea36fb50c9814c08",
      "name": "ai_credit_accounts_daily_limit_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_credit_accounts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "91f9c9546c160293d77987d739bdb20973a6f21d94f8860fdd2db2913fefb782",
      "name": "ai_credit_accounts_lifetime_charged_credits_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_credit_accounts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "44756d887704fc88d8d0adc5c0c431103c555b4f8e6a4ddef6f7a7f6b4110606",
      "name": "ai_credit_accounts_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_credit_accounts",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        10
      ],
      "definition_sha256": "3252894383d9b3818cd05c08e314473f2c41ab83b7799edccee7578312b04482",
      "name": "ai_credit_accounts_quota_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_credit_accounts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "9edfd599207c43a0a5e3f0962f193be5173a3e85a2086a3fcb8ca82ea9f32165",
      "name": "ai_credit_accounts_reserved_credits_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_credit_accounts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "ai_credit_accounts_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_credit_accounts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "agent_app_failure_credit",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_credit_reservations",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "agent_app_termination_credit",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_credit_reservations",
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
      "relation": "ai_credit_reservations",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "9d7dae2d12888808d38425c4878baf5d7bebb894bf325fec4ab022de6b81fdd3",
      "name": "ai_credit_reservations_credits_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_credit_reservations",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2,
        4
      ],
      "definition_sha256": "ad6e45c0688f10b1ade7102da5c7b208d772454f2f5ad9dfaee213f4ea7bdd60",
      "name": "ai_credit_reservations_generation_id_attempt_count_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_credit_reservations",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "a7a18ec53e91a9e4995e8a5a236040c08f39a193810a7d3d5fe7c86eb78e60f5",
      "name": "ai_credit_reservations_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_credit_reservations",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "ai_credit_reservations_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_credit_reservations",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "5983b12b9d389cb0f5d771b39fa760ee0d089f392ec2cee95e0fe9f76f9245e7",
      "name": "ai_credit_reservations_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_credit_reservations",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_credit_reservations_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_credit_reservations",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "e78839f928b2eb3a2117b748f541056471c82fbac383f1328a36ce3adbb9c8c1",
      "name": "ai_design_confirmations_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_confirmed_design_sources",
      "relation": "ai_design_confirmations",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "ai_design_confirmations_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_confirmations",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "c2b60a2148388b7ebf680745151827c600864f3b95593a17b268f5b4826ce50b",
      "name": "ai_design_confirmations_request_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_confirmations",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_design_confirmations_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_design_confirmations",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2,
        4
      ],
      "definition_sha256": "3b6ec401d46061610f14f0a3753027169baf9c583649f7e1efed97235100124b",
      "name": "ai_design_confirmations_user_id_idempotency_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_design_confirmations",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "4011783ee6951800e3284570994e36085f68cbf8917e7859f96e6a11fdeb9584",
      "name": "ai_designer_generations_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_designer_generations",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "5d4cdc6274a0331e0341dd07c04d1efdace0d603e9df05c1c195221273cb5c80",
      "name": "ai_designer_generations_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_designer_generations",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "ai_designer_generations_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_designer_generations",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        3,
        2
      ],
      "definition_sha256": "b143785280b61818fe63cb0ef325f6f14bd3324485342de8a1d566e108782049",
      "name": "ai_designer_generations_session_id_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1,
        2
      ],
      "referenced_relation": "public.ai_designer_sessions",
      "relation": "ai_designer_generations",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "b328df4f366be532c550baeb7504e5d0eaca116eef77c82eecbaca5254fc0f89",
      "name": "ai_designer_reference_grants_byte_length_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_designer_reference_grants",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "ce9eeed024c8300ad111d89eff18302adcd614bb77e5e167e0eb4df8fe911a16",
      "name": "ai_designer_reference_grants_content_type_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_designer_reference_grants",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "afb6c65c698399cc886be3ccb3545eb1ff5c3fa746947067b32fb3fe64c3ea16",
      "name": "ai_designer_reference_grants_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_designer_generations",
      "relation": "ai_designer_reference_grants",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "0954a4d73614fdd66b2be9c8e30756a942e0436914cc84bd2efd2c941cf0560a",
      "name": "ai_designer_reference_grants_owner_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_designer_reference_grants",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "b425040b8b958d222684994ce821e7e9915f96398490121cd6c32db1ac311789",
      "name": "ai_designer_reference_grants_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_designer_reference_grants",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "072ff6bcbf697dc93ef0d362a286cccfc46598be721006b47d434b2cf757324c",
      "name": "ai_designer_reference_grants_sha256_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_designer_reference_grants",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "081a6ff8f0d4c7970cf1c0f36e7c83284c516b6a6c39bfb716a9d1a571f48ed1",
      "name": "ai_designer_reference_grants_source_json_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_designer_reference_grants",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "d6437e60c22fce5d325e4cabb7f9f10ec7926e8050f22eaa5a1f470b68a50036",
      "name": "ai_designer_reference_grants_token_sha256_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_designer_reference_grants",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "cd0e6ba1b150d6c809675e8df8ea035c42db994483667993e94ce0b2b69910b4",
      "name": "ai_designer_reference_grants_url_prefix_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_designer_reference_grants",
      "schema": "public",
      "type": "c",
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
      "columns": [
        9
      ],
      "definition_sha256": "b9836de0a57e3a28bbdf9d1279f22892cc314a2e0c3863a69fddf5feab880681",
      "name": "ai_designer_turns_allowance_id_fkey",
      "on_delete": "a",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_designer_allowances",
      "relation": "ai_designer_turns",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        12,
        15,
        17,
        13,
        18,
        14
      ],
      "definition_sha256": "9581c59d81049d2fd155a94a9a96e5b36d517a31c0f70cffcb1695a1def1e1f3",
      "name": "ai_designer_turns_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_designer_turns",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "6144fa1f0ddd97b87d078ccdb43841c1e1ac7f4e8a9b1adcd09967f86b739ee8",
      "name": "ai_designer_turns_expected_version_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_designer_turns",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "4011783ee6951800e3284570994e36085f68cbf8917e7859f96e6a11fdeb9584",
      "name": "ai_designer_turns_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_designer_turns",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "f32c339bafd2babfd3362334f7d88abbba5b4a7517c0be00189bd800ad72f16e",
      "name": "ai_designer_turns_message_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_designer_turns",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "ai_designer_turns_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_designer_turns",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        3,
        2
      ],
      "definition_sha256": "0934448314e2bdbebad6a11aae999a9503ac3b82c06553b70b15b606d9f9df49",
      "name": "ai_designer_turns_session_id_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1,
        2
      ],
      "referenced_relation": "public.ai_designer_sessions",
      "relation": "ai_designer_turns",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        12
      ],
      "definition_sha256": "a442f396c4dbe5cdc6900b1c238a3d05a05d2c98a07f07f2d4c109639289275a",
      "name": "ai_designer_turns_state_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_designer_turns",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "agent_app_display_invocation",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": [
        9,
        8
      ],
      "definition_sha256": "326adc6e6a0cb342fb53f154442afa9fa82bf6618b1172f05b956725ebf5ea37",
      "name": "ai_display_agent_submissions_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        11,
        12,
        13,
        14,
        15
      ],
      "definition_sha256": "ab96977082c0fac6fc7709233853b92eed770f5a0c389e7eb433758cad8b64ea",
      "name": "ai_display_agent_submissions_check2",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "e8657ef059c3316f714b17aee9d64c14631632c4ff2025f9a7f2a67c81d347d3",
      "name": "ai_display_agent_submissions_confirmation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_design_confirmations",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        12
      ],
      "definition_sha256": "b4a6db661e151983f9988ca494e5cde4fcadef9f4bd5bb1df5df50cb463aeda3",
      "name": "ai_display_agent_submissions_dispatch_token_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "a7a18ec53e91a9e4995e8a5a236040c08f39a193810a7d3d5fe7c86eb78e60f5",
      "name": "ai_display_agent_submissions_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "c382784256624fa5dae500e3b67dccd8027f4675794141c29771be4c068c3b9a",
      "name": "ai_display_agent_submissions_intent_json_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "79bbf29172770b91a3dc61c1a668279ddf220b290a39a20edc76f6f09cc0b706",
      "name": "ai_display_agent_submissions_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "8549d50d7c9eaecfdb235c87c9b0cfd801a7a6e113040bed523389e0e16b1764",
      "name": "ai_display_agent_submissions_request_body_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "ec4c5445a70ac40cf6dea9850183282c70df75cbee598e5566ac0e8a470b1b82",
      "name": "ai_display_agent_submissions_scope_hash_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        5,
        6
      ],
      "definition_sha256": "5a73f73ab7dbe5f826a06e8d4e9b3676aa6218d9a01e3d572c68195ba3b137b3",
      "name": "ai_display_agent_submissions_scope_hash_idempotency_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        5,
        15
      ],
      "definition_sha256": "60ebb658b07c90f282ce6d0689f1ea2e4f573ce507530f564e50af3aee85d99f",
      "name": "ai_display_agent_submissions_scope_hash_task_id_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        11
      ],
      "definition_sha256": "b3a6e0a472812f8c575c2a9da3a8eae7730d544afab40f9027ef7b57283eb3b5",
      "name": "ai_display_agent_submissions_state_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_display_agent_submissions_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        8,
        2,
        3,
        7,
        4
      ],
      "definition_sha256": "0128f4d6f3c945149b5148fb86d80454fe8e7bf1977f6c68edd94912ca3dcdff",
      "name": "display_source_kind_binding",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "b8eaa04837fbadd6cc1783ba995c7a7dac1fb147a51f68fdeb0475dbc5986683",
      "name": "ai_display_cleanup_jobs_attempts_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_cleanup_jobs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "2cf0b314a56b8896936bd968092623d96f3fce9f41c3b1909c70c73ba8422c2c",
      "name": "ai_display_cleanup_jobs_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_display_publications",
      "relation": "ai_display_cleanup_jobs",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "f1b2680121334851993732ea74c9e5505b3ccb6c80ede1caa6952c92bf4eac61",
      "name": "ai_display_cleanup_jobs_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_cleanup_jobs",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "6ea6e3699800849325ae91155f4e90054c2b74d17df86ff7ef10b3c59b772a5f",
      "name": "ai_display_cleanup_jobs_state_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_cleanup_jobs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "deb3f3629960ab3be72daf063fcd7c682a5ce9ae8eeaba4dc4d53d8170a958f2",
      "name": "ai_display_cleanup_jobs_storage_identity_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_cleanup_jobs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "a8420b878df4ffc6be2b861b570edcec86d44e6f5123aabb66cc6c78d0a0fc03",
      "name": "ai_display_cleanup_jobs_token_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_cleanup_jobs",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_display_cleanup_jobs_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_display_cleanup_jobs",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "agent_held_complete",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_publications",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "d14293b6323fd49ff1ec7217d05aa872704418741d9d597e36b5a6bfb7229b1a",
      "name": "ai_display_publications_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_display_agent_submissions",
      "relation": "ai_display_publications",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "064d82e62029f282e04b0623d264d72bbf6bc7b86a62be3815834f1a8c56be7f",
      "name": "ai_display_publications_manifest_json_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_publications",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "79bbf29172770b91a3dc61c1a668279ddf220b290a39a20edc76f6f09cc0b706",
      "name": "ai_display_publications_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_publications",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "1adc69ddaa5b3ba6cf8a9c007055fa06f0a4dbe595ef18a5ba968be78cff9e6b",
      "name": "ai_display_publications_state_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_publications",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_display_publications_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_display_publications",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "display_publication_commit",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_publications",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "d92d3b5203dc188713d6650204e6beff580254846a88701e2d62ffe75ed052cf",
      "name": "ai_display_result_reviews_attempt_count_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_result_reviews",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "d14293b6323fd49ff1ec7217d05aa872704418741d9d597e36b5a6bfb7229b1a",
      "name": "ai_display_result_reviews_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_display_agent_submissions",
      "relation": "ai_display_result_reviews",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "79bbf29172770b91a3dc61c1a668279ddf220b290a39a20edc76f6f09cc0b706",
      "name": "ai_display_result_reviews_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_result_reviews",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "98d13b4edc7db58e097f5b02359c5075d61e6d3194a99b2ca2ab75bd4cbe3e46",
      "name": "ai_display_result_reviews_reason_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_result_reviews",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "f4bd59d5ec3ecb6e4eef9af4c62b7182055ee75c1a172c4c6c6f90e44cbcee92",
      "name": "ai_display_result_reviews_state_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_display_result_reviews",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_display_result_reviews_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_display_result_reviews",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "agent_held_complete",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_cost_events",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "3060950338466f6f5651957464a335db1d99d1e3cda2acd180c7f64a7744e771",
      "name": "ai_generation_cost_events_estimated_cost_micros_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_cost_events",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2,
        4
      ],
      "definition_sha256": "ad6e45c0688f10b1ade7102da5c7b208d772454f2f5ad9dfaee213f4ea7bdd60",
      "name": "ai_generation_cost_events_generation_id_attempt_count_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_cost_events",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "a7a18ec53e91a9e4995e8a5a236040c08f39a193810a7d3d5fe7c86eb78e60f5",
      "name": "ai_generation_cost_events_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_generation_cost_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "ai_generation_cost_events_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_cost_events",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "f68f46aae5461b4eb8881a43f232b32e1615ba791b0a552e070c90624b86e7d3",
      "name": "ai_generation_cost_events_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_cost_events",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_generation_cost_events_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_generation_cost_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        4,
        7,
        13,
        10,
        11,
        12
      ],
      "definition_sha256": "3bfa5472ec887c8d34401fb08ae1bab386535d3f873ec5d6acff2503a95646af",
      "name": "ai_generation_cost_evidence_shape",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_cost_events",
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
        6
      ],
      "definition_sha256": "abe54355d2d925fb7171e2c907e3d1f36b8db344b1aaea5a4a8f7ea988f19e3c",
      "name": "ai_generation_safety_events_decision_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_safety_events",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "ai_generation_safety_events_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_generation_safety_events",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_generation_safety_events_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_generation_safety_events",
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
      "name": "ai_guide_commands_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_guide_commands",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_guide_commands_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_guide_commands",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "c7acf2fdb039cfc5b7e80b9cf96f74459137057772fb9f6af298f5ac1af32a47",
      "name": "ai_guide_model_shape",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_guide_commands",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "c0af83c5c7c963912f16fb68f5d2b1b5aef43336443607306cd5fecb5da0f179",
      "name": "ai_guide_provider_shape",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_guide_commands",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "b53cd02ba32a732b15186d9e6b715daea3194ba26fd999fcc0949b5356fc0cd3",
      "name": "ai_guide_request_fingerprint_shape",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_guide_commands",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "416259bc176c14b2176e369eeabba1ebb7119a2e476aa4b3fb0b71310cacd3d9",
      "name": "ai_guide_status_shape",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_guide_commands",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4,
        8,
        9,
        11,
        5,
        7
      ],
      "definition_sha256": "b035d69eb17edbb9e6545b88695acc7ed9b3c652868b5d4f301c449935252d78",
      "name": "ai_guide_terminal_shape",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_guide_commands",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        12,
        10,
        11
      ],
      "definition_sha256": "b4182fe21050fb403c0d94d5f8ff3dd0002b1f78047701a8bec4223c7f305b4a",
      "name": "ai_guide_time_shape",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_guide_commands",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        15,
        16,
        10,
        11,
        12,
        13,
        14,
        17,
        18,
        3,
        4
      ],
      "definition_sha256": "c73e486c14d75d90813817984547fa2ad40ebf9bb0cf1952d8d7022f2e2b6a3b",
      "name": "ai_manual_task_event_authority_shape",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_manual_task_events",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "ff0d431457208086713876af7b1fc1bc1a12a1c36268df0904d307f7e5af6e5f",
      "name": "ai_manual_task_events_actor_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_manual_task_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "ai_manual_task_events_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_manual_task_events",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "d4207a8c59fba6d327c06b6cceb24b552e877b2f7c046ea321dd4911742a7886",
      "name": "ai_manual_task_events_task_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_manual_tasks",
      "relation": "ai_manual_task_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2,
        8
      ],
      "definition_sha256": "d12e930760b6fc9606e211768f3babf4e3e8be17b3ad74e1355b22e615544f08",
      "name": "ai_manual_task_events_task_id_idempotency_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_manual_task_events",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        4,
        11
      ],
      "definition_sha256": "b00c8e5d89fa473c411b488c06c1c954546bb1980d8816390bc45c8a847124a6",
      "name": "ai_manual_task_generation_failure_reason_shape",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_manual_tasks",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "ai_manual_task_operation_transition_exact",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_manual_tasks",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "842c7dab459d91139e9a99ca582dda4a3c94e7d83346df1fb14e9d8189c70d91",
      "name": "ai_manual_task_type_shape",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_manual_tasks",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        16
      ],
      "definition_sha256": "3d68fb756a2b833a7000f5c66086429afe13f7a681f92fa282e7fe289038a88c",
      "name": "ai_manual_task_version_positive",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_manual_tasks",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        10
      ],
      "definition_sha256": "30ce5af7419210bb476b397642f6a8b8cbbf68b9fc227b077d207987a351696b",
      "name": "ai_manual_tasks_assigned_to_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_manual_tasks",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "bdde506a249154e441daf40e741dc4ca645677349dd4dd14d328da43a1d4d2c1",
      "name": "ai_manual_tasks_generation_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_manual_tasks",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "ai_manual_tasks_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_manual_tasks",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "1ca27106047eccb3ef1f4d15da80e4e4d543284220cf7592e67946dade9f91c2",
      "name": "ai_manual_tasks_priority_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_manual_tasks",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "ea1b9541d9d42e38059bf423eb82ab8660b3a0ce80903435582e63beab971756",
      "name": "ai_manual_tasks_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_manual_tasks",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4,
        5,
        6
      ],
      "definition_sha256": "f7813d296f9b153b2ac21c6b89a8f66abc4f55934e7746bcb13e8c437aa8eead",
      "name": "ai_manual_tasks_task_type_source_type_source_id_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_manual_tasks",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_manual_tasks_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_manual_tasks",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "b8eaa04837fbadd6cc1783ba995c7a7dac1fb147a51f68fdeb0475dbc5986683",
      "name": "ai_private_cleanup_jobs_attempts_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_cleanup_jobs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "a7a18ec53e91a9e4995e8a5a236040c08f39a193810a7d3d5fe7c86eb78e60f5",
      "name": "ai_private_cleanup_jobs_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_private_cleanup_jobs",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "d519c83844986274784d22965de76311e2c0cd8870ae820456b81ddbed1762db",
      "name": "ai_private_cleanup_jobs_object_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_cleanup_jobs",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "79bbf29172770b91a3dc61c1a668279ddf220b290a39a20edc76f6f09cc0b706",
      "name": "ai_private_cleanup_jobs_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_cleanup_jobs",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "6ea6e3699800849325ae91155f4e90054c2b74d17df86ff7ef10b3c59b772a5f",
      "name": "ai_private_cleanup_jobs_state_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_cleanup_jobs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        13
      ],
      "definition_sha256": "deb3f3629960ab3be72daf063fcd7c682a5ce9ae8eeaba4dc4d53d8170a958f2",
      "name": "ai_private_cleanup_jobs_storage_identity_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_cleanup_jobs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_private_cleanup_jobs_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_private_cleanup_jobs",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "agent_held_complete",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_publications",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "d92d3b5203dc188713d6650204e6beff580254846a88701e2d62ffe75ed052cf",
      "name": "ai_private_publications_attempt_count_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_publications",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "80cdcaf9014d0917d5cb0e942a66e35d89c73dad64b5c1e686a09f83848c3442",
      "name": "ai_private_publications_byte_length_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_publications",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "ce9eeed024c8300ad111d89eff18302adcd614bb77e5e167e0eb4df8fe911a16",
      "name": "ai_private_publications_content_type_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_publications",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "a7a18ec53e91a9e4995e8a5a236040c08f39a193810a7d3d5fe7c86eb78e60f5",
      "name": "ai_private_publications_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_private_publications",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "79bbf29172770b91a3dc61c1a668279ddf220b290a39a20edc76f6f09cc0b706",
      "name": "ai_private_publications_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_publications",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "072ff6bcbf697dc93ef0d362a286cccfc46598be721006b47d434b2cf757324c",
      "name": "ai_private_publications_sha256_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_publications",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        11
      ],
      "definition_sha256": "deb3f3629960ab3be72daf063fcd7c682a5ce9ae8eeaba4dc4d53d8170a958f2",
      "name": "ai_private_publications_storage_identity_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_publications",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_private_publications_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_private_publications",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "d92d3b5203dc188713d6650204e6beff580254846a88701e2d62ffe75ed052cf",
      "name": "ai_private_recovery_jobs_attempt_count_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_recovery_jobs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "b8eaa04837fbadd6cc1783ba995c7a7dac1fb147a51f68fdeb0475dbc5986683",
      "name": "ai_private_recovery_jobs_attempts_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_recovery_jobs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "b01e006be474e5646980da1be7cf07d65c348d568149b5d1b1df9a2ab8b665cb",
      "name": "ai_private_recovery_jobs_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_agent_submissions",
      "relation": "ai_private_recovery_jobs",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "79bbf29172770b91a3dc61c1a668279ddf220b290a39a20edc76f6f09cc0b706",
      "name": "ai_private_recovery_jobs_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_recovery_jobs",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "e2efd0da71ed68a7b8ffef4f4303920a75b3dd9449a432e20f99ebabc01f7d7f",
      "name": "ai_private_recovery_jobs_state_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_recovery_jobs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_private_recovery_jobs_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_private_recovery_jobs",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "dc1afeacd0c8a785190fb00c5ee41b842f99399669b5ffd3c710df0ebf7c2774",
      "name": "ai_private_recovery_reviews_actor_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_private_recovery_reviews",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3,
        5
      ],
      "definition_sha256": "fbfd122d6e9a12646a50a63553e51fdbe40e1731bb9c979319298e5dda2a5099",
      "name": "ai_private_recovery_reviews_actor_id_idempotency_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_recovery_reviews",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "b01e006be474e5646980da1be7cf07d65c348d568149b5d1b1df9a2ab8b665cb",
      "name": "ai_private_recovery_reviews_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_agent_submissions",
      "relation": "ai_private_recovery_reviews",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2,
        7
      ],
      "definition_sha256": "612778eb3d5e349da37e3ed3f688d44a328e30ca86127d362624f69665799a1c",
      "name": "ai_private_recovery_reviews_generation_id_snapshot_hash_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_recovery_reviews",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "5372e9fa6372a6254c2be8b4cd8ea08d268cf16cff0be2d1b1c6e49b98f5a3b0",
      "name": "ai_private_recovery_reviews_note_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_recovery_reviews",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "ai_private_recovery_reviews_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_recovery_reviews",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "c2b60a2148388b7ebf680745151827c600864f3b95593a17b268f5b4826ce50b",
      "name": "ai_private_recovery_reviews_request_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_recovery_reviews",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "06c0e6c1096694a438b44ab5c607e823b1cc27d272bc638755ce8d004fb3db23",
      "name": "ai_private_recovery_reviews_snapshot_hash_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_recovery_reviews",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": null,
      "definition_sha256": "698fc09045e7267eeb19c5b09473ec8c40f237145be8c1cbd97b9dde2451ddc1",
      "name": "agent_held_complete",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_results",
      "schema": "public",
      "type": "t",
      "validated": true
    },
    {
      "columns": [
        3,
        10
      ],
      "definition_sha256": "224260db0cae91cad6ebef1aa32d175d0a13c05616ad7aad531f1b7445edc9f6",
      "name": "ai_private_results_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_results",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4,
        5,
        6,
        7,
        8,
        3,
        2,
        1
      ],
      "definition_sha256": "66a699746a805dd20142ccb6adc0db3b88ec5b4475ba7e2ca86f17a1bbcdd540",
      "name": "ai_private_results_check1",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_results",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "a7a18ec53e91a9e4995e8a5a236040c08f39a193810a7d3d5fe7c86eb78e60f5",
      "name": "ai_private_results_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_private_results",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "d519c83844986274784d22965de76311e2c0cd8870ae820456b81ddbed1762db",
      "name": "ai_private_results_object_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_results",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "79bbf29172770b91a3dc61c1a668279ddf220b290a39a20edc76f6f09cc0b706",
      "name": "ai_private_results_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_results",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "2e661acb0ba684bb3a6196de8fb8d084fea23e0a8895bd1d2aef33b7e00593cf",
      "name": "ai_private_results_state_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_results",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        11
      ],
      "definition_sha256": "deb3f3629960ab3be72daf063fcd7c682a5ce9ae8eeaba4dc4d53d8170a958f2",
      "name": "ai_private_results_storage_identity_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_private_results",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_private_results_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_private_results",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        8,
        4,
        5,
        6,
        7
      ],
      "definition_sha256": "3238e2bea95aa23486ac5c9fad61f7c34e520d824d81781f11fc11d32e34ca5e",
      "name": "ai_try_on_items_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_try_on_items",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "1c2b413bea2035211290ee3a84f172cfcbaf06f2b8afa366acd83424418916a2",
      "name": "ai_try_on_items_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_agent_app_tasks",
      "relation": "ai_try_on_items",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1,
        7
      ],
      "definition_sha256": "22e51b166776e8fb61990a82bf611d284208d7418f785c95834879f0a9ac641a",
      "name": "ai_try_on_items_generation_id_garment_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_try_on_items",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        1,
        6
      ],
      "definition_sha256": "c8c99e822148e38fafd80f133efdaa18229ad89d8ac8dc90eeb4cc8083fcab69",
      "name": "ai_try_on_items_generation_id_slot_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_try_on_items",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        1,
        4,
        5
      ],
      "definition_sha256": "93544b729fb0d3796ee3da1691c65fc69b495da1a4c81556ccb8b4378bd26980",
      "name": "ai_try_on_items_generation_id_source_source_id_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_try_on_items",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        1,
        3
      ],
      "definition_sha256": "e486a0c1fdd015b4a9461b4cbafc24a1297a25cc87ae99f067e54e6e003f6f78",
      "name": "ai_try_on_items_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_try_on_items",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "bd82720eb96f5d5d0e6c5a64b0559410c0ba62d2c159f1d2eeab2d07480a4965",
      "name": "ai_try_on_items_position_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_try_on_items",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "8428a8923356eb2fad8d7a5be2a64435d8647dc910de69a30e6a1d072145870d",
      "name": "ai_try_on_items_slot_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_try_on_items",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "efe961611ba68edc3806e8669eaad0d9edac6b9f6bad1488acb83fe36fbf2e7a",
      "name": "ai_try_on_items_snapshot_json_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_try_on_items",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "01291ef7b7bf13571940734aae66647b745bb1ce9f3586bf710f278fe0abdc80",
      "name": "ai_try_on_items_source_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_try_on_items",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "ai_try_on_items_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_try_on_items",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        5,
        3,
        4
      ],
      "definition_sha256": "1cc58863098e61d6fcf3ea8a214b0b639b1132073cf355a431cd1b851ff46e46",
      "name": "ai_try_on_source_grants_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_try_on_source_grants",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "ce9eeed024c8300ad111d89eff18302adcd614bb77e5e167e0eb4df8fe911a16",
      "name": "ai_try_on_source_grants_content_type_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_try_on_source_grants",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "0954a4d73614fdd66b2be9c8e30756a942e0436914cc84bd2efd2c941cf0560a",
      "name": "ai_try_on_source_grants_owner_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "ai_try_on_source_grants",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "b425040b8b958d222684994ce821e7e9915f96398490121cd6c32db1ac311789",
      "name": "ai_try_on_source_grants_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_try_on_source_grants",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "072ff6bcbf697dc93ef0d362a286cccfc46598be721006b47d434b2cf757324c",
      "name": "ai_try_on_source_grants_sha256_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_try_on_source_grants",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "9a74dc8c437d03e63bdeaee303e880bc1aca58c97f2f6394cc5c2bf0224b3848",
      "name": "ai_try_on_source_grants_snapshot_json_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_try_on_source_grants",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "01291ef7b7bf13571940734aae66647b745bb1ce9f3586bf710f278fe0abdc80",
      "name": "ai_try_on_source_grants_source_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_try_on_source_grants",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "d6437e60c22fce5d325e4cabb7f9f10ec7926e8050f22eaa5a1f470b68a50036",
      "name": "ai_try_on_source_grants_token_sha256_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "ai_try_on_source_grants",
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
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "e8657ef059c3316f714b17aee9d64c14631632c4ff2025f9a7f2a67c81d347d3",
      "name": "assets_confirmation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_design_confirmations",
      "relation": "assets",
      "schema": "saved_work",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "5f2ce4ce0a45bb9ba22b294c580b61a9773f8cced6c3c1827285f1a89ef4bcbe",
      "name": "assets_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_private_results",
      "relation": "assets",
      "schema": "saved_work",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "79bbf29172770b91a3dc61c1a668279ddf220b290a39a20edc76f6f09cc0b706",
      "name": "assets_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "assets",
      "schema": "saved_work",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "assets_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "assets",
      "schema": "saved_work",
      "type": "f",
      "validated": true
    }
  ],
  "triggers": [
    {
      "enabled": "O",
      "function": "guard_intent",
      "function_sha256": "17c3e9c6a5eefe70a802dbc50c4f589a61af4936559528a5cd0e13c7803d5d27",
      "name": "designer_generation_intent_guard",
      "relation": "intents",
      "schema": "designer_generation",
      "security_definer": false,
      "trigger_sha256": "3edba09226dd00ab3c8e577838479757a77d7657072d75ed509904d55d541c33"
    },
    {
      "enabled": "O",
      "function": "immutable",
      "function_sha256": "be13730115306cbba4af3857c97a7df197e58c493c445bb81deabdf7ee8f6b0a",
      "name": "output_review_recovery_immutable",
      "relation": "recoveries",
      "schema": "output_review",
      "security_definer": false,
      "trigger_sha256": "63cf510add3e123265d30d2f3731e8a78896c8379da531e8c4eaef44179c33b1"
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
      "function": "check_agent_held_settlement",
      "function_sha256": "1282c9c4066fe31c16ee13898391b5ec941167ad878c6c431a3f0472340830fd",
      "name": "agent_held_complete",
      "relation": "ai_agent_app_adjudications",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "2f614396da405a897263c53547cf5a9144efa104b23dfd16533159a4e2d14f63"
    },
    {
      "enabled": "O",
      "function": "guard_agent_held_immutable",
      "function_sha256": "d1c217dbd33d2bd4e63e3146ce9fc5018f1c69af2d3eb8299e1ec8eb27596037",
      "name": "agent_held_receipt_immutable",
      "relation": "ai_agent_app_adjudications",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "00b56f74d125a56e3364db5a7c6782323492a8b1f39afddd51e34180dc50e327"
    },
    {
      "enabled": "O",
      "function": "settle_agent_held_adjudication",
      "function_sha256": "394b7475c8d456415e33f55dfc93f66ddfc588450a148897fa3483a8c5698c9d",
      "name": "agent_held_settle",
      "relation": "ai_agent_app_adjudications",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "34f6f4e0a0ac238d7c614a69506b2d7ea7376fec1dd774f62d9eac72f363ddf3"
    },
    {
      "enabled": "O",
      "function": "guard_agent_held_adjudication",
      "function_sha256": "7c4c3ccced5abb1cabc746298bb96ba9a3295cbd5ff0507ca850d444fea7ee22",
      "name": "agent_held_validate",
      "relation": "ai_agent_app_adjudications",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "358972d4fd31de7657806a007b8a6b3db58633eb9abcbab0bac9884c48c11055"
    },
    {
      "enabled": "O",
      "function": "check_agent_app_failure",
      "function_sha256": "e74b692ec1aa8708b99a17ac6a3497e0b2410950036ff1690ee554dcaab00016",
      "name": "agent_app_failure_complete",
      "relation": "ai_agent_app_failures",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "3d1506f2f9add75abd817e63f16b674b2e839211d9d298a2c60de754ec0f23ca"
    },
    {
      "enabled": "O",
      "function": "guard_agent_app_failure",
      "function_sha256": "b9d5209d2dae26af07de30c11f98830104d28d13428ef2bde59c0121cdb6affd",
      "name": "agent_app_failure_guard",
      "relation": "ai_agent_app_failures",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "d7ba87814d238ef0015f26a1bb57423c2b287913b626f7ac0180ee24059fdd35"
    },
    {
      "enabled": "O",
      "function": "settle_agent_app_failure",
      "function_sha256": "22c778f62e14ff2993bd369f1e44314531f636b59aa87d1deef76d33656e8808",
      "name": "agent_app_failure_settle",
      "relation": "ai_agent_app_failures",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "9236512dc4cdecb72ae868db8bf07409f280bec28705edcd80e8298d7c877fdf"
    },
    {
      "enabled": "O",
      "function": "guard_agent_app_deadline",
      "function_sha256": "7ec31f17a6c22390277aae6b9a2fbbfffaa28501c9eb9e9b38e8c59d280bd2fe",
      "name": "agent_app_deadline_guard",
      "relation": "ai_agent_app_tasks",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "399b9030eb4d05c80f69a2042f75809c11085b4ca52f6ada6f5540bee2660dfc"
    },
    {
      "enabled": "O",
      "function": "guard_agent_app_failure_policy",
      "function_sha256": "e848c7f1981e828e8bfd0529f229fa17d5d0c5b2370af16c3a7223c6fba52712",
      "name": "agent_app_failure_policy_guard",
      "relation": "ai_agent_app_tasks",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "546e88aa465be966bd6586a9e71beb01685cc4967e01f7bf8d2f7cac42980828"
    },
    {
      "enabled": "O",
      "function": "guard_agent_app_task",
      "function_sha256": "9800ec201b6d08ac8b2ba197b6083f0349bc8bad4e2f0d33d89a2126cebc98bb",
      "name": "agent_app_task_guard",
      "relation": "ai_agent_app_tasks",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "0efe645ac2a08674c1bf7b2fcc6f7fe4c749cb39c61fb47fe3c7c55eed235314"
    },
    {
      "enabled": "O",
      "function": "check_try_on_admission",
      "function_sha256": "84d09b7437a25ec841cf5d472d5e3fa9edced8631773491b3acc22293cd887ce",
      "name": "try_on_admission_complete",
      "relation": "ai_agent_app_tasks",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "3155285ec1d6695a2038ffd11612a6fd101ccc7d88a2b98160b0d758b0d7c917"
    },
    {
      "enabled": "O",
      "function": "check_try_on_v2_admission",
      "function_sha256": "9553da8f331cecea540eef225ee016f87e9a957476662eef2a039cb60fbf2d86",
      "name": "try_on_v2_admission_complete",
      "relation": "ai_agent_app_tasks",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "1b0d675bc16c2ebb6297d67cb0c97d06f847050627cf79a531b7ebf7f8b06d44"
    },
    {
      "enabled": "O",
      "function": "check_agent_app_termination",
      "function_sha256": "8bf4a9d42c51754b15c367b0dd0d5dd4bb85018a312c6db5b33d8e5335837ef2",
      "name": "agent_app_termination_complete",
      "relation": "ai_agent_app_terminations",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "bdadc58a58fe7a3eee437bdadad21be7c74a039d843f19ec422622955be5755a"
    },
    {
      "enabled": "O",
      "function": "guard_agent_app_termination",
      "function_sha256": "63191274475b1f1602f8c2c7d29c1995dc0781f331614138a3bd52d5aae03fad",
      "name": "agent_app_termination_guard",
      "relation": "ai_agent_app_terminations",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "fbf904fc4dca73430c72b48f84179a26e5b2388be55b5c97235bfb1b59a84efa"
    },
    {
      "enabled": "O",
      "function": "settle_agent_app_termination",
      "function_sha256": "cf02fb5707a7726f90b9eeacbe74a0035c4137bf95216c43da1029300e25b2ca",
      "name": "agent_app_termination_settle",
      "relation": "ai_agent_app_terminations",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "bff08cec948ab9506cc5f47a0a3ce741da0f0d567ffd39d155b3e08c48467447"
    },
    {
      "enabled": "O",
      "function": "guard_agent_held_immutable",
      "function_sha256": "d1c217dbd33d2bd4e63e3146ce9fc5018f1c69af2d3eb8299e1ec8eb27596037",
      "name": "agent_held_grant_immutable",
      "relation": "ai_agent_held_grants",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "a9ae23b334250b894659c5317833c47b92f55f7a8834c338d13578b603165607"
    },
    {
      "enabled": "O",
      "function": "guard_agent_media_grant",
      "function_sha256": "89ffa67d25516523a8b6b5846b81e857a3b06153c1acb0accb84b615620ae0ad",
      "name": "agent_media_grant_guard",
      "relation": "ai_agent_media_grants",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "c32a0e5fff67a839439ea5501f6f6bfe4d2476a39c102e4027a4c0441917df70"
    },
    {
      "enabled": "O",
      "function": "guard_ai_agent_observation",
      "function_sha256": "0498b87061260a791b6dbca7fe141404a513e5db9f36c94addb8841b6ab0aa6e",
      "name": "ai_agent_observation_guard",
      "relation": "ai_agent_observations",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "baa2d03ce522204c3cd0de0595c35b613397afa90b145fd92b63b0e84e7b66dd"
    },
    {
      "enabled": "O",
      "function": "guard_agent_failed_publication",
      "function_sha256": "9809a5fad79bc41e18f8924d20c9a3d5823c87ae973ae9d2aafd34c024b7721d",
      "name": "agent_failed_private_receipt",
      "relation": "ai_agent_private_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "1b14aa4166000ab15dee804287e58e3812592a2621a8097f9bf846a998751e1d"
    },
    {
      "enabled": "O",
      "function": "check_agent_held_settlement",
      "function_sha256": "1282c9c4066fe31c16ee13898391b5ec941167ad878c6c431a3f0472340830fd",
      "name": "agent_held_complete",
      "relation": "ai_agent_private_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "6574a70fca7f6da86a4121491e2d9cc8dda02a44fdf92c8bed410da2fe3eb2f4"
    },
    {
      "enabled": "O",
      "function": "guard_ai_agent_private_receipt",
      "function_sha256": "31defd2e6fa2466f5ad01da732f65ae7d29bbc0a236f314765aaa1490947a162",
      "name": "ai_agent_private_receipt_guard",
      "relation": "ai_agent_private_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "c38631dc6a4f7904bb2c0d2825741edb1181966bbb7abd406ee67d7b3872efdf"
    },
    {
      "enabled": "O",
      "function": "guard_agent_app_dispatch_deadline",
      "function_sha256": "bfb81c94552466b5c6fb5c760dc1d393b8185f7a03f64e6dd2c1ac8e125df290",
      "name": "agent_app_creative_deadline",
      "relation": "ai_agent_submissions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "c4d720c08517377d96b5cac0d4f1ca23730fd8621a62f87a25ae19f898fa1792"
    },
    {
      "enabled": "O",
      "function": "check_agent_app_dispatch_invocation",
      "function_sha256": "dc081d5ad2d68affec0cb992bec68277db2a74b1fe836a9d23720c1106f5cd44",
      "name": "agent_app_creative_invocation",
      "relation": "ai_agent_submissions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "6b29168a627c2573fd42b8045de6714d009352e243114a66e42ca96ee85a848d"
    },
    {
      "enabled": "O",
      "function": "guard_agent_routed_submission",
      "function_sha256": "05b23bf576c8c556ab01cd41193770d30822df7ed1b4a6be259ba46206e7d3b7",
      "name": "agent_routed_creative_submission_guard",
      "relation": "ai_agent_submissions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "a98650821877ffec0ed87b7a3e77720276e8730e91f6d51f828a4c772d5a4f44"
    },
    {
      "enabled": "O",
      "function": "guard_ai_agent_submission",
      "function_sha256": "cec2139d14b59152ba63c08a4e84784bcdf07ebcf4c317c49811f96217581b6a",
      "name": "ai_agent_submission_guard",
      "relation": "ai_agent_submissions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "6f3235020d66105d648b626247c559198d412fdbbb780dc94768fe9d360fdeff"
    },
    {
      "enabled": "O",
      "function": "guard_agent_system_model",
      "function_sha256": "6bf74d67f4aa74b5c3797dd1bb4415ab3f0f60e694aec8f19cc85fd83daaa135",
      "name": "agent_system_model_guard",
      "relation": "ai_agent_system_models",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "49e74e04d7e3e06df2085bdc0a7ad21e24c516e27d9ce67e58d3e5e798538335"
    },
    {
      "enabled": "O",
      "function": "guard_confirmed_design_source",
      "function_sha256": "e968ba6cd36217a78e7844fe2029d89730c78afff9e3e46e1ee38d965e4f41ee",
      "name": "confirmed_design_source_guard",
      "relation": "ai_confirmed_design_sources",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "ccc49d0968bf23a86d70cf622bd5d891cd42a6ed6fbdd6483751025a5e376375"
    },
    {
      "enabled": "O",
      "function": "check_agent_app_failure",
      "function_sha256": "e74b692ec1aa8708b99a17ac6a3497e0b2410950036ff1690ee554dcaab00016",
      "name": "agent_app_failure_credit",
      "relation": "ai_credit_reservations",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "1c527a9b93abcbc384d34cd1f51053463040a3b93195e15d801137089087000c"
    },
    {
      "enabled": "O",
      "function": "check_agent_app_termination",
      "function_sha256": "8bf4a9d42c51754b15c367b0dd0d5dd4bb85018a312c6db5b33d8e5335837ef2",
      "name": "agent_app_termination_credit",
      "relation": "ai_credit_reservations",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "bfd02690f7424ae1862e07acd359b70d835a7a2eef28528c3bf8d55ab145eb99"
    },
    {
      "enabled": "O",
      "function": "check_agent_held_settlement",
      "function_sha256": "1282c9c4066fe31c16ee13898391b5ec941167ad878c6c431a3f0472340830fd",
      "name": "agent_held_complete",
      "relation": "ai_credit_reservations",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "73ebcfeae8df141eb681313ee34b298c3aca633c2a6dab098979bcb16af8746b"
    },
    {
      "enabled": "O",
      "function": "guard_design_confirmation",
      "function_sha256": "3ab21f57f52e9835c9f5c0e38fdfb2b8abc23c82d2d3e499c3093c2e4e6094bf",
      "name": "design_confirmation_guard",
      "relation": "ai_design_confirmations",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "a1c0d8f8c1cc9b56f6e267e1b2cd4c143a5d8a335bfad8898a57747f81324689"
    },
    {
      "enabled": "O",
      "function": "preserve_confirmation",
      "function_sha256": "72a8e5015709c8254411294f2734a0fe3777718067dc5384187fb280dd70ea20",
      "name": "saved_work_confirmation",
      "relation": "ai_design_confirmations",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "721ed9976dc3bf97595ffee4eb496d7c4ba0b6d15785f9f7d928b7b49923036c"
    },
    {
      "enabled": "O",
      "function": "prevent_ai_evidence_delete",
      "function_sha256": "98596538e1772527975fe70f2c05b17185a28dbd01ad97711aede16da09a6c9f",
      "name": "ai_designer_generation_immutable",
      "relation": "ai_designer_generations",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "0e9e3a4de71f5667a769af2562af57e69e9dac61bd12d0544948dc35a015311b"
    },
    {
      "enabled": "O",
      "function": "guard_designer_reference_grant",
      "function_sha256": "57edc1abfeab61858290bd921c0754e0af43a7a07324f946b7c15f5ab5615466",
      "name": "designer_reference_grant_guard",
      "relation": "ai_designer_reference_grants",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "44eaa39abcd4ae7beeb7a53e138a0a1058028379eb4b88f52d82be95b777b683"
    },
    {
      "enabled": "O",
      "function": "guard_agent_app_dispatch_deadline",
      "function_sha256": "bfb81c94552466b5c6fb5c760dc1d393b8185f7a03f64e6dd2c1ac8e125df290",
      "name": "agent_app_display_deadline",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "d7ec63f7174b06d09b069df0918340eac20860841a8cffbd7223ac953f215ffa"
    },
    {
      "enabled": "O",
      "function": "check_agent_app_dispatch_invocation",
      "function_sha256": "dc081d5ad2d68affec0cb992bec68277db2a74b1fe836a9d23720c1106f5cd44",
      "name": "agent_app_display_invocation",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "1818683ce368d26258e1b8a64f6f59a8c0aa33317fe95095ff2e8d54ec7fd734"
    },
    {
      "enabled": "O",
      "function": "guard_agent_routed_submission",
      "function_sha256": "05b23bf576c8c556ab01cd41193770d30822df7ed1b4a6be259ba46206e7d3b7",
      "name": "agent_routed_display_submission_guard",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "9c9530adcc9227df755a68edb316356e15f83759800c7045e6831cb1957def3a"
    },
    {
      "enabled": "O",
      "function": "guard_display_agent_submission",
      "function_sha256": "d40a1f44d9b2d95952d0b1d0cfdd0c8c549e900672e21ed7da9d70e5145b6bba",
      "name": "display_agent_submission_delete_guard",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "48b9a38cbb385bd6eadd06a0ad7d2cd9ae268c4b3c7f4ca26258bd927697d3ef"
    },
    {
      "enabled": "O",
      "function": "guard_display_agent_submission",
      "function_sha256": "d40a1f44d9b2d95952d0b1d0cfdd0c8c549e900672e21ed7da9d70e5145b6bba",
      "name": "display_agent_submission_legacy_guard",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "b65450fc2d32cd80dd5ec4b15ef3980a3733b2a2c1b88a5544f3e6ff605e6c95"
    },
    {
      "enabled": "O",
      "function": "guard_try_on_submission",
      "function_sha256": "4a7225026313015c2ba7a89438e2b390ef1b5c0118813129f875c075e280f0a8",
      "name": "display_agent_submission_try_on_guard",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "2de1dc2e79f0e22eedf30e4263d383cf0d54b32b491de25d125ea18da8248222"
    },
    {
      "enabled": "O",
      "function": "guard_try_on_v2_submission",
      "function_sha256": "938b130f47389d9a843f0c8320f871489847ba2b5d4e302542e411583c6d41ec",
      "name": "display_agent_submission_v2_guard",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "4ea6714df5f3523cc2a59520d8b55c44dd38b4a11fc982b61aaa505383d29a3a"
    },
    {
      "enabled": "O",
      "function": "guard_display_cleanup",
      "function_sha256": "323481d14e5bd306c027792aebac6201d5f7fa1b77fcf1f832806932883414a5",
      "name": "display_cleanup_guard",
      "relation": "ai_display_cleanup_jobs",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "b8839a844a7aa197cf1114b88ed953e38daefe796cd988755035e274b6ad8a37"
    },
    {
      "enabled": "O",
      "function": "guard_agent_failed_publication",
      "function_sha256": "9809a5fad79bc41e18f8924d20c9a3d5823c87ae973ae9d2aafd34c024b7721d",
      "name": "agent_failed_display_publication",
      "relation": "ai_display_publications",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "0c3f29fd5a614521a5de22bc4be4002b82f9277db4a9449ea5a442a7d301aa87"
    },
    {
      "enabled": "O",
      "function": "check_agent_held_settlement",
      "function_sha256": "1282c9c4066fe31c16ee13898391b5ec941167ad878c6c431a3f0472340830fd",
      "name": "agent_held_complete",
      "relation": "ai_display_publications",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "f2f9c93caa6ed28d36dcb99bb1c44cff9546ac544cbe1dfff6748e7260a15c38"
    },
    {
      "enabled": "O",
      "function": "check_display_publication_commit",
      "function_sha256": "ee595218448ad4c0c83ad44c4ff5b9f27d89ffa9327ec3f100f48668281e6c1c",
      "name": "display_publication_commit",
      "relation": "ai_display_publications",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "d0fbf0ee172b408544471f97d8d42f080200349e5d96f556d00a60072d85d6ae"
    },
    {
      "enabled": "O",
      "function": "guard_display_publication",
      "function_sha256": "4f0f1b85b545123b69d9904817b0d929e16840cceef2a26a15cd8181abdb1001",
      "name": "display_publication_guard",
      "relation": "ai_display_publications",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "0fa06b5ecd8d8ee2446b2b168798affdb2324acc0b014e2ada75c0c73f92b93f"
    },
    {
      "enabled": "O",
      "function": "guard_display_result_review",
      "function_sha256": "c0411de0a6b2aae877b40b81bd47186a89496072b5029de8d3c4a2fecea03e45",
      "name": "display_result_review_guard",
      "relation": "ai_display_result_reviews",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "94d795437fa4684cae7fcb3e4a2c5430bd016b7e3453333649fc74bc079f56b6"
    },
    {
      "enabled": "O",
      "function": "check_agent_held_settlement",
      "function_sha256": "1282c9c4066fe31c16ee13898391b5ec941167ad878c6c431a3f0472340830fd",
      "name": "agent_held_complete",
      "relation": "ai_generation_cost_events",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "f500c3e6c8a02a89cee06a3f95f6afc150a8420e14fdf78351437bdf282a3679"
    },
    {
      "enabled": "O",
      "function": "guard_ai_generation_cost_evidence",
      "function_sha256": "517ee85784082fa2823ddc199c5720e5f728ca4baadea72eb648275fefbcdb59",
      "name": "ai_generation_cost_evidence_guard",
      "relation": "ai_generation_cost_events",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "3ce2e8e90cbf3fdb535718abb13325d1dc7319736bd865186798d0fb06d84c61"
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
      "function": "prevent_ai_evidence_delete",
      "function_sha256": "98596538e1772527975fe70f2c05b17185a28dbd01ad97711aede16da09a6c9f",
      "name": "ai_safety_evidence_immutable",
      "relation": "ai_generation_safety_events",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "6297fd49a3b22175cc3df591a527644c4d1ebe9ce57f3da298cb3820ce9006e0"
    },
    {
      "enabled": "O",
      "function": "guard_ai_guide_command",
      "function_sha256": "b9610108e19d21d9d6bb243319044ba29cf0da17f93c16348ba6660f7fbdaffa",
      "name": "ai_guide_command_guard",
      "relation": "ai_guide_commands",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "6527fa0e5ef9c2289143ccfc4a885b0d994f06b1a151a9a89a577b07aec9c349"
    },
    {
      "enabled": "O",
      "function": "prevent_ai_evidence_delete",
      "function_sha256": "98596538e1772527975fe70f2c05b17185a28dbd01ad97711aede16da09a6c9f",
      "name": "ai_manual_event_immutable",
      "relation": "ai_manual_task_events",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "ca02dc578c6c65f7d53d1f6addcff820eacf2c2aa34d1a916a770ed25c624520"
    },
    {
      "enabled": "O",
      "function": "validate_ai_manual_task_operation_event",
      "function_sha256": "28bc9bbf19577d3f7821f62bb4b22d4696937737b9281b4052ba461e990822af",
      "name": "ai_manual_task_operation_event_exact",
      "relation": "ai_manual_task_events",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "01b5dcf82586ca8c9871ca434fa61fa14411ce6fa7deff8da25506fff81a48fd"
    },
    {
      "enabled": "O",
      "function": "guard_ai_guide_incident_task",
      "function_sha256": "9ca777b16f526c36b2e8f9cd892082ca12e03b234f6e577ceaf83b860fe1c5d8",
      "name": "ai_guide_incident_task_guard",
      "relation": "ai_manual_tasks",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "42f65b28fb2441b6d6e0c33508b7821aaaf45c08bb291d824b707f6204623deb"
    },
    {
      "enabled": "O",
      "function": "validate_ai_manual_task_operation_transition",
      "function_sha256": "ae2851b2d602f510eb16e6f5aaffadfc2c569635b1d5a458c2a6daae3bfd7bd4",
      "name": "ai_manual_task_operation_transition_exact",
      "relation": "ai_manual_tasks",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "241698a9a100660808f00401c08345aa05bdeb0ff0c84070bbaaf0544a9c09c6"
    },
    {
      "enabled": "O",
      "function": "guard_ai_manual_task_source_authority",
      "function_sha256": "49b548c28cc2464397a8c2e513bb3611b1ae2ed34fe8a2639729c858af441535",
      "name": "ai_manual_task_source_authority_guard",
      "relation": "ai_manual_tasks",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "7baf77e693a24db3c0897ac21da060f13a34ea5c4039f8186ce4f94a0a485170"
    },
    {
      "enabled": "O",
      "function": "guard_ai_private_cleanup_job",
      "function_sha256": "69e7f27c5cbaad3d34367775a4bfdf6c9141abd67a02fda9dd9320f90af23a7e",
      "name": "ai_private_cleanup_guard",
      "relation": "ai_private_cleanup_jobs",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "95c2ff378da8cbd1cdb43789ad60a97507fa0b99c438656c53740bdc48be7416"
    },
    {
      "enabled": "O",
      "function": "guard_ai_private_storage_identity",
      "function_sha256": "1b0cb9798ab06b24c353a781bebe3bc9683beff1c8111a70311f11127e485db8",
      "name": "ai_private_cleanup_storage_guard",
      "relation": "ai_private_cleanup_jobs",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "6fab4209d0951d458ad10e9b8371f2357ef35d777450065efe86235b9de4a5ed"
    },
    {
      "enabled": "O",
      "function": "guard_agent_failed_publication",
      "function_sha256": "9809a5fad79bc41e18f8924d20c9a3d5823c87ae973ae9d2aafd34c024b7721d",
      "name": "agent_failed_private_publication",
      "relation": "ai_private_publications",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "16d7c77be774f61dbf862f5193547b5d783686b4922e19b297b50d43b87f054e"
    },
    {
      "enabled": "O",
      "function": "check_agent_held_settlement",
      "function_sha256": "1282c9c4066fe31c16ee13898391b5ec941167ad878c6c431a3f0472340830fd",
      "name": "agent_held_complete",
      "relation": "ai_private_publications",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "f193c007f0d41cfab7fd43fa014cc97a1f8d4947f3a03505dea12a9030ff420d"
    },
    {
      "enabled": "O",
      "function": "guard_ai_private_publication",
      "function_sha256": "56edfdbff3c008e2f70de8d4001e862148f09021bb99663642118424ba3242ee",
      "name": "ai_private_publication_guard",
      "relation": "ai_private_publications",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "c6621d98ed0acda41ee5d5d9aa77a958a3a12b1bd07d8d1b411c7a5b9e34e7d9"
    },
    {
      "enabled": "O",
      "function": "guard_ai_private_storage_identity",
      "function_sha256": "1b0cb9798ab06b24c353a781bebe3bc9683beff1c8111a70311f11127e485db8",
      "name": "ai_private_publication_storage_guard",
      "relation": "ai_private_publications",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "61f733644c7cf80562aa7c8260d249d8d08bfcc3b43a24ad60eadfa212742aef"
    },
    {
      "enabled": "O",
      "function": "guard_ai_private_recovery_job",
      "function_sha256": "e34b6847dcf99706f33db9152b6572accd4574f074c66b527f3acd7d40d3e4c9",
      "name": "ai_private_recovery_guard",
      "relation": "ai_private_recovery_jobs",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "fe54334a9e15f8a787a96397dfa1ab1a160b4303d196a76f1daaef9bddd41559"
    },
    {
      "enabled": "O",
      "function": "guard_ai_private_recovery_review",
      "function_sha256": "a3d2592421525e2e4a7924ebdf8fca6b6436714bfd3a9f30e843b6182958ca5b",
      "name": "ai_private_recovery_review_guard",
      "relation": "ai_private_recovery_reviews",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "48d84c18ce5338fdd292a882b118c3ecab53856774ac726a2882757d17d2c414"
    },
    {
      "enabled": "O",
      "function": "check_agent_held_settlement",
      "function_sha256": "1282c9c4066fe31c16ee13898391b5ec941167ad878c6c431a3f0472340830fd",
      "name": "agent_held_complete",
      "relation": "ai_private_results",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "4379286903200dff820acd6c4d0b00a7f9ffb507f51f27f3b3c630fdb97a1ed9"
    },
    {
      "enabled": "O",
      "function": "guard_ai_private_result",
      "function_sha256": "fdccff1580f3d87cbfa95ecd8dfd7afe314be11bb76d7be9f5cdc2623fd67ed7",
      "name": "ai_private_result_guard",
      "relation": "ai_private_results",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "7edc99f54358b74942f8e08bddb6c928f7ff070389a93d4b907dffffaeb4f3df"
    },
    {
      "enabled": "O",
      "function": "guard_ai_private_storage_identity",
      "function_sha256": "1b0cb9798ab06b24c353a781bebe3bc9683beff1c8111a70311f11127e485db8",
      "name": "ai_private_result_storage_guard",
      "relation": "ai_private_results",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "e70454f5fe4171d6404f9782298325896ffa74311787c82ac7500e95f230f52e"
    },
    {
      "enabled": "O",
      "function": "guard_try_on_item",
      "function_sha256": "59a56b382f35add9c4b878e580b15cc341c444ff8f64052516f7be530df77ad5",
      "name": "try_on_item_guard",
      "relation": "ai_try_on_items",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "5a98af9c9da2f0aeb7044f357ef2ffb8a3d396e0f2862fc39f9c306b4852d8d8"
    },
    {
      "enabled": "O",
      "function": "guard_try_on_source_grant",
      "function_sha256": "6d58aa98530ad46be55e104320bae775bee20446be6fe5999be4a9e7674379eb",
      "name": "try_on_source_grant_guard",
      "relation": "ai_try_on_source_grants",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "e48ba6ab6207883fc79b4f09b05f81ec1dbf74d977e16e7d8b303085ac916770"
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
    },
    {
      "enabled": "O",
      "function": "guard_asset",
      "function_sha256": "811b5a8dff7db462d6c3707d0adfbe06736038fceca999bef2a58fe4a37f06e0",
      "name": "saved_work_asset_guard",
      "relation": "assets",
      "schema": "saved_work",
      "security_definer": false,
      "trigger_sha256": "3a8105aa7caca5d72d1f7105dd67a0d45e0a8f6613a2eea2ced93e1c6d1b123d"
    }
  ],
  "policies": [
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "designer_generation_intent_owner",
      "permissive": true,
      "relation": "intents",
      "roles": [
        "0"
      ],
      "schema": "designer_generation"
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
      "name": "ai_credit_accounts_owner",
      "permissive": true,
      "relation": "ai_credit_accounts",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "ai_credit_reservations_owner",
      "permissive": true,
      "relation": "ai_credit_reservations",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "ai_designer_generation_owner",
      "permissive": true,
      "relation": "ai_designer_generations",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "74025cf698b6aeae081f9ad478189bb4ae7d8d083241e50702f1ebf6bcb17333",
      "name": "designer_reference_owner",
      "permissive": true,
      "relation": "ai_designer_reference_grants",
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
      "name": "ai_designer_turn_owner",
      "permissive": true,
      "relation": "ai_designer_turns",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "ai_generation_cost_events_owner",
      "permissive": true,
      "relation": "ai_generation_cost_events",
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
      "name": "ai_generation_safety_events_owner",
      "permissive": true,
      "relation": "ai_generation_safety_events",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "f78e234038aa1648e8ac905ef3487e0b3fe87659522911ec94895790661c4cdc",
      "name": "ai_guide_commands_owner_policy",
      "permissive": true,
      "relation": "ai_guide_commands",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "saved_work_owner",
      "permissive": true,
      "relation": "assets",
      "roles": [
        "0"
      ],
      "schema": "saved_work"
    }
  ],
  "incoming": [
    {
      "columns": [
        1
      ],
      "definition_sha256": "4529de7d8a3a3346959d02ccb49b33c8f9f5bb88993cd8c87497727f5a3d24f7",
      "name": "intents_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_designer_turns",
      "relation": "intents",
      "schema": "designer_generation",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3,
        2
      ],
      "definition_sha256": "b143785280b61818fe63cb0ef325f6f14bd3324485342de8a1d566e108782049",
      "name": "intents_session_id_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1,
        2
      ],
      "referenced_relation": "public.ai_designer_sessions",
      "relation": "intents",
      "schema": "designer_generation",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "aef8f8015b6e0b6c4a359a4b0340322a32bd09d5f051f44b06624da0e2d34128",
      "name": "intents_task_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_designer_generations",
      "relation": "intents",
      "schema": "designer_generation",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1,
        2
      ],
      "definition_sha256": "0934448314e2bdbebad6a11aae999a9503ac3b82c06553b70b15b606d9f9df49",
      "name": "drafts_session_id_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1,
        2
      ],
      "referenced_relation": "public.ai_designer_sessions",
      "relation": "drafts",
      "schema": "designer_workspace",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "6fbff6c12febf62bff93fe13e682bf267f8cbc627f32b65d94693d0f0ebaad7f",
      "name": "recoveries_generation_id_fkey",
      "on_delete": "a",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_agent_app_failures",
      "relation": "recoveries",
      "schema": "output_review",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "280d4cb1c79885de633409761fa80379293a63d54ad3e18d3cc377b25a35628f",
      "name": "agent_runtime_task_traces_task_id_fkey",
      "on_delete": "a",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.agent_runtime_tasks",
      "relation": "agent_runtime_task_traces",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "4c56a2f266f6859de464066db4548ee6dd3c30418b783cfdbd3f865b480ba81b",
      "name": "ai_agent_app_adjudications_generation_id_fkey",
      "on_delete": "a",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_agent_held_grants",
      "relation": "ai_agent_app_adjudications",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "ca1bc1c5966d664aecbf9413d696e92bca6a0f9457fd5eebd369eb7c1ce60f16",
      "name": "ai_agent_app_adjudications_task_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.agent_runtime_tasks",
      "relation": "ai_agent_app_adjudications",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "1c2b413bea2035211290ee3a84f172cfcbaf06f2b8afa366acd83424418916a2",
      "name": "ai_agent_app_failures_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_agent_app_tasks",
      "relation": "ai_agent_app_failures",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "a7a18ec53e91a9e4995e8a5a236040c08f39a193810a7d3d5fe7c86eb78e60f5",
      "name": "ai_agent_app_tasks_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_agent_app_tasks",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "1c2b413bea2035211290ee3a84f172cfcbaf06f2b8afa366acd83424418916a2",
      "name": "ai_agent_app_terminations_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_agent_app_tasks",
      "relation": "ai_agent_app_terminations",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "6fbff6c12febf62bff93fe13e682bf267f8cbc627f32b65d94693d0f0ebaad7f",
      "name": "ai_agent_held_grants_generation_id_fkey",
      "on_delete": "a",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_agent_app_failures",
      "relation": "ai_agent_held_grants",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "5f2ce4ce0a45bb9ba22b294c580b61a9773f8cced6c3c1827285f1a89ef4bcbe",
      "name": "ai_agent_media_grants_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_private_results",
      "relation": "ai_agent_media_grants",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "b01e006be474e5646980da1be7cf07d65c348d568149b5d1b1df9a2ab8b665cb",
      "name": "ai_agent_observations_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_agent_submissions",
      "relation": "ai_agent_observations",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "f477afd08569a5c991af48d53a3bb75b85f62277af3d54d3b9ca07057c018e44",
      "name": "ai_agent_private_receipts_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_private_publications",
      "relation": "ai_agent_private_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "a7a18ec53e91a9e4995e8a5a236040c08f39a193810a7d3d5fe7c86eb78e60f5",
      "name": "ai_agent_submissions_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_agent_submissions",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "5f2ce4ce0a45bb9ba22b294c580b61a9773f8cced6c3c1827285f1a89ef4bcbe",
      "name": "ai_agent_system_models_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_private_results",
      "relation": "ai_agent_system_models",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "98a8be04215711151441760f99946b57e8a741b677c4d35156bf888eacb012f5",
      "name": "ai_confirmed_design_sources_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_agent_private_receipts",
      "relation": "ai_confirmed_design_sources",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "a7a18ec53e91a9e4995e8a5a236040c08f39a193810a7d3d5fe7c86eb78e60f5",
      "name": "ai_credit_reservations_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_credit_reservations",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "e78839f928b2eb3a2117b748f541056471c82fbac383f1328a36ce3adbb9c8c1",
      "name": "ai_design_confirmations_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_confirmed_design_sources",
      "relation": "ai_design_confirmations",
      "schema": "public",
      "type": "f",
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
        1
      ],
      "definition_sha256": "5d4cdc6274a0331e0341dd07c04d1efdace0d603e9df05c1c195221273cb5c80",
      "name": "ai_designer_generations_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_designer_generations",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3,
        2
      ],
      "definition_sha256": "b143785280b61818fe63cb0ef325f6f14bd3324485342de8a1d566e108782049",
      "name": "ai_designer_generations_session_id_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1,
        2
      ],
      "referenced_relation": "public.ai_designer_sessions",
      "relation": "ai_designer_generations",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "afb6c65c698399cc886be3ccb3545eb1ff5c3fa746947067b32fb3fe64c3ea16",
      "name": "ai_designer_reference_grants_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_designer_generations",
      "relation": "ai_designer_reference_grants",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3,
        2
      ],
      "definition_sha256": "0934448314e2bdbebad6a11aae999a9503ac3b82c06553b70b15b606d9f9df49",
      "name": "ai_designer_turns_session_id_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1,
        2
      ],
      "referenced_relation": "public.ai_designer_sessions",
      "relation": "ai_designer_turns",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "e8657ef059c3316f714b17aee9d64c14631632c4ff2025f9a7f2a67c81d347d3",
      "name": "ai_display_agent_submissions_confirmation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_design_confirmations",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "a7a18ec53e91a9e4995e8a5a236040c08f39a193810a7d3d5fe7c86eb78e60f5",
      "name": "ai_display_agent_submissions_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_display_agent_submissions",
      "schema": "public",
      "type": "f",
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
        2
      ],
      "definition_sha256": "2cf0b314a56b8896936bd968092623d96f3fce9f41c3b1909c70c73ba8422c2c",
      "name": "ai_display_cleanup_jobs_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_display_publications",
      "relation": "ai_display_cleanup_jobs",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "d14293b6323fd49ff1ec7217d05aa872704418741d9d597e36b5a6bfb7229b1a",
      "name": "ai_display_publications_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_display_agent_submissions",
      "relation": "ai_display_publications",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "d14293b6323fd49ff1ec7217d05aa872704418741d9d597e36b5a6bfb7229b1a",
      "name": "ai_display_result_reviews_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_display_agent_submissions",
      "relation": "ai_display_result_reviews",
      "schema": "public",
      "type": "f",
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
        2
      ],
      "definition_sha256": "a7a18ec53e91a9e4995e8a5a236040c08f39a193810a7d3d5fe7c86eb78e60f5",
      "name": "ai_generation_cost_events_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_generation_cost_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "d4207a8c59fba6d327c06b6cceb24b552e877b2f7c046ea321dd4911742a7886",
      "name": "ai_manual_task_events_task_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_manual_tasks",
      "relation": "ai_manual_task_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "bdde506a249154e441daf40e741dc4ca645677349dd4dd14d328da43a1d4d2c1",
      "name": "ai_manual_tasks_generation_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_manual_tasks",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "a7a18ec53e91a9e4995e8a5a236040c08f39a193810a7d3d5fe7c86eb78e60f5",
      "name": "ai_private_cleanup_jobs_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_private_cleanup_jobs",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "a7a18ec53e91a9e4995e8a5a236040c08f39a193810a7d3d5fe7c86eb78e60f5",
      "name": "ai_private_publications_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_private_publications",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "b01e006be474e5646980da1be7cf07d65c348d568149b5d1b1df9a2ab8b665cb",
      "name": "ai_private_recovery_jobs_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_agent_submissions",
      "relation": "ai_private_recovery_jobs",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "b01e006be474e5646980da1be7cf07d65c348d568149b5d1b1df9a2ab8b665cb",
      "name": "ai_private_recovery_reviews_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_agent_submissions",
      "relation": "ai_private_recovery_reviews",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "a7a18ec53e91a9e4995e8a5a236040c08f39a193810a7d3d5fe7c86eb78e60f5",
      "name": "ai_private_results_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_generation_jobs",
      "relation": "ai_private_results",
      "schema": "public",
      "type": "f",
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
      "definition_sha256": "1c2b413bea2035211290ee3a84f172cfcbaf06f2b8afa366acd83424418916a2",
      "name": "ai_try_on_items_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_agent_app_tasks",
      "relation": "ai_try_on_items",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "e8657ef059c3316f714b17aee9d64c14631632c4ff2025f9a7f2a67c81d347d3",
      "name": "designer_purchase_versions_confirmation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_design_confirmations",
      "relation": "designer_purchase_versions",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "afb6c65c698399cc886be3ccb3545eb1ff5c3fa746947067b32fb3fe64c3ea16",
      "name": "designer_purchase_versions_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_designer_generations",
      "relation": "designer_purchase_versions",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "e8657ef059c3316f714b17aee9d64c14631632c4ff2025f9a7f2a67c81d347d3",
      "name": "assets_confirmation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_design_confirmations",
      "relation": "assets",
      "schema": "saved_work",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "5f2ce4ce0a45bb9ba22b294c580b61a9773f8cced6c3c1827285f1a89ef4bcbe",
      "name": "assets_generation_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.ai_private_results",
      "relation": "assets",
      "schema": "saved_work",
      "type": "f",
      "validated": true
    }
  ]
} as const;
export const databaseForeignKeys = [
  {
    "name": "intents_id_fkey",
    "child": "designer_generation.intents",
    "parent": "public.ai_designer_turns",
    "pairs": [
      {
        "child": "id",
        "parent": "id"
      }
    ],
    "internal": true
  },
  {
    "name": "intents_session_id_user_id_fkey",
    "child": "designer_generation.intents",
    "parent": "public.ai_designer_sessions",
    "pairs": [
      {
        "child": "session_id",
        "parent": "id"
      },
      {
        "child": "user_id",
        "parent": "user_id"
      }
    ],
    "internal": true
  },
  {
    "name": "intents_task_id_fkey",
    "child": "designer_generation.intents",
    "parent": "public.ai_designer_generations",
    "pairs": [
      {
        "child": "task_id",
        "parent": "id"
      }
    ],
    "internal": true
  },
  {
    "name": "drafts_session_id_user_id_fkey",
    "child": "designer_workspace.drafts",
    "parent": "public.ai_designer_sessions",
    "pairs": [
      {
        "child": "session_id",
        "parent": "id"
      },
      {
        "child": "user_id",
        "parent": "user_id"
      }
    ],
    "internal": false
  },
  {
    "name": "recoveries_generation_id_fkey",
    "child": "output_review.recoveries",
    "parent": "public.ai_agent_app_failures",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "generation_id"
      }
    ],
    "internal": true
  },
  {
    "name": "agent_runtime_task_traces_task_id_fkey",
    "child": "public.agent_runtime_task_traces",
    "parent": "public.agent_runtime_tasks",
    "pairs": [
      {
        "child": "task_id",
        "parent": "id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_agent_app_adjudications_generation_id_fkey",
    "child": "public.ai_agent_app_adjudications",
    "parent": "public.ai_agent_held_grants",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "generation_id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_agent_app_adjudications_task_id_fkey",
    "child": "public.ai_agent_app_adjudications",
    "parent": "public.agent_runtime_tasks",
    "pairs": [
      {
        "child": "task_id",
        "parent": "id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_agent_app_failures_generation_id_fkey",
    "child": "public.ai_agent_app_failures",
    "parent": "public.ai_agent_app_tasks",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "generation_id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_agent_app_tasks_generation_id_fkey",
    "child": "public.ai_agent_app_tasks",
    "parent": "public.ai_generation_jobs",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_agent_app_terminations_generation_id_fkey",
    "child": "public.ai_agent_app_terminations",
    "parent": "public.ai_agent_app_tasks",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "generation_id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_agent_held_grants_generation_id_fkey",
    "child": "public.ai_agent_held_grants",
    "parent": "public.ai_agent_app_failures",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "generation_id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_agent_media_grants_generation_id_fkey",
    "child": "public.ai_agent_media_grants",
    "parent": "public.ai_private_results",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "generation_id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_agent_observations_generation_id_fkey",
    "child": "public.ai_agent_observations",
    "parent": "public.ai_agent_submissions",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "generation_id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_agent_private_receipts_generation_id_fkey",
    "child": "public.ai_agent_private_receipts",
    "parent": "public.ai_private_publications",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "generation_id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_agent_submissions_generation_id_fkey",
    "child": "public.ai_agent_submissions",
    "parent": "public.ai_generation_jobs",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_agent_system_models_generation_id_fkey",
    "child": "public.ai_agent_system_models",
    "parent": "public.ai_private_results",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "generation_id"
      }
    ],
    "internal": false
  },
  {
    "name": "ai_confirmed_design_sources_generation_id_fkey",
    "child": "public.ai_confirmed_design_sources",
    "parent": "public.ai_agent_private_receipts",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "generation_id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_credit_reservations_generation_id_fkey",
    "child": "public.ai_credit_reservations",
    "parent": "public.ai_generation_jobs",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_design_confirmations_generation_id_fkey",
    "child": "public.ai_design_confirmations",
    "parent": "public.ai_confirmed_design_sources",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "generation_id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_design_generation_apply_receipts_generation_id_fkey",
    "child": "public.ai_design_generation_apply_receipts",
    "parent": "public.ai_generation_jobs",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "id"
      }
    ],
    "internal": false
  },
  {
    "name": "ai_design_generation_cancel_receipts_generation_id_fkey",
    "child": "public.ai_design_generation_cancel_receipts",
    "parent": "public.ai_generation_jobs",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "id"
      }
    ],
    "internal": false
  },
  {
    "name": "ai_design_generation_retry_receipts_generation_id_fkey",
    "child": "public.ai_design_generation_retry_receipts",
    "parent": "public.ai_generation_jobs",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "id"
      }
    ],
    "internal": false
  },
  {
    "name": "ai_design_session_reset_receipts_previous_generation_id_fkey",
    "child": "public.ai_design_session_reset_receipts",
    "parent": "public.ai_generation_jobs",
    "pairs": [
      {
        "child": "previous_generation_id",
        "parent": "id"
      }
    ],
    "internal": false
  },
  {
    "name": "ai_designer_generations_id_fkey",
    "child": "public.ai_designer_generations",
    "parent": "public.ai_generation_jobs",
    "pairs": [
      {
        "child": "id",
        "parent": "id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_designer_generations_session_id_user_id_fkey",
    "child": "public.ai_designer_generations",
    "parent": "public.ai_designer_sessions",
    "pairs": [
      {
        "child": "session_id",
        "parent": "id"
      },
      {
        "child": "user_id",
        "parent": "user_id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_designer_reference_grants_generation_id_fkey",
    "child": "public.ai_designer_reference_grants",
    "parent": "public.ai_designer_generations",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_designer_turns_session_id_user_id_fkey",
    "child": "public.ai_designer_turns",
    "parent": "public.ai_designer_sessions",
    "pairs": [
      {
        "child": "session_id",
        "parent": "id"
      },
      {
        "child": "user_id",
        "parent": "user_id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_display_agent_submissions_confirmation_id_fkey",
    "child": "public.ai_display_agent_submissions",
    "parent": "public.ai_design_confirmations",
    "pairs": [
      {
        "child": "confirmation_id",
        "parent": "id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_display_agent_submissions_generation_id_fkey",
    "child": "public.ai_display_agent_submissions",
    "parent": "public.ai_generation_jobs",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_display_angle_admission_receipts_generation_id_fkey",
    "child": "public.ai_display_angle_admission_receipts",
    "parent": "public.ai_generation_jobs",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "id"
      }
    ],
    "internal": false
  },
  {
    "name": "ai_display_cleanup_jobs_generation_id_fkey",
    "child": "public.ai_display_cleanup_jobs",
    "parent": "public.ai_display_publications",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "generation_id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_display_publications_generation_id_fkey",
    "child": "public.ai_display_publications",
    "parent": "public.ai_display_agent_submissions",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "generation_id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_display_result_reviews_generation_id_fkey",
    "child": "public.ai_display_result_reviews",
    "parent": "public.ai_display_agent_submissions",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "generation_id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_display_session_create_receipts_generation_id_fkey",
    "child": "public.ai_display_session_create_receipts",
    "parent": "public.ai_generation_jobs",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "id"
      }
    ],
    "internal": false
  },
  {
    "name": "ai_generation_cancel_receipts_generation_id_fkey",
    "child": "public.ai_generation_cancel_receipts",
    "parent": "public.ai_generation_jobs",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "id"
      }
    ],
    "internal": false
  },
  {
    "name": "ai_generation_cost_events_generation_id_fkey",
    "child": "public.ai_generation_cost_events",
    "parent": "public.ai_generation_jobs",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_manual_task_events_task_id_fkey",
    "child": "public.ai_manual_task_events",
    "parent": "public.ai_manual_tasks",
    "pairs": [
      {
        "child": "task_id",
        "parent": "id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_manual_tasks_generation_id_fkey",
    "child": "public.ai_manual_tasks",
    "parent": "public.ai_generation_jobs",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_private_cleanup_jobs_generation_id_fkey",
    "child": "public.ai_private_cleanup_jobs",
    "parent": "public.ai_generation_jobs",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_private_publications_generation_id_fkey",
    "child": "public.ai_private_publications",
    "parent": "public.ai_generation_jobs",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_private_recovery_jobs_generation_id_fkey",
    "child": "public.ai_private_recovery_jobs",
    "parent": "public.ai_agent_submissions",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "generation_id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_private_recovery_reviews_generation_id_fkey",
    "child": "public.ai_private_recovery_reviews",
    "parent": "public.ai_agent_submissions",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "generation_id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_private_results_generation_id_fkey",
    "child": "public.ai_private_results",
    "parent": "public.ai_generation_jobs",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "id"
      }
    ],
    "internal": true
  },
  {
    "name": "ai_template_usage_events_generation_id_fkey",
    "child": "public.ai_template_usage_events",
    "parent": "public.ai_generation_jobs",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "id"
      }
    ],
    "internal": false
  },
  {
    "name": "ai_try_on_items_generation_id_fkey",
    "child": "public.ai_try_on_items",
    "parent": "public.ai_agent_app_tasks",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "generation_id"
      }
    ],
    "internal": true
  },
  {
    "name": "designer_purchase_versions_confirmation_id_fkey",
    "child": "public.designer_purchase_versions",
    "parent": "public.ai_design_confirmations",
    "pairs": [
      {
        "child": "confirmation_id",
        "parent": "id"
      }
    ],
    "internal": false
  },
  {
    "name": "designer_purchase_versions_generation_id_fkey",
    "child": "public.designer_purchase_versions",
    "parent": "public.ai_designer_generations",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "id"
      }
    ],
    "internal": false
  },
  {
    "name": "assets_confirmation_id_fkey",
    "child": "saved_work.assets",
    "parent": "public.ai_design_confirmations",
    "pairs": [
      {
        "child": "confirmation_id",
        "parent": "id"
      }
    ],
    "internal": true
  },
  {
    "name": "assets_generation_id_fkey",
    "child": "saved_work.assets",
    "parent": "public.ai_private_results",
    "pairs": [
      {
        "child": "generation_id",
        "parent": "generation_id"
      }
    ],
    "internal": true
  }
] as const;
export const databasePurgeSpecSha256 = createHash("sha256").update(JSON.stringify({owners:databaseOwnerSpec,order:databaseDeletionOrder,catalog:databaseSourceCatalog,foreignKeys:databaseForeignKeys})).digest("hex");
export const databaseErasureRole = "ido_account_database_erasure_worker";
