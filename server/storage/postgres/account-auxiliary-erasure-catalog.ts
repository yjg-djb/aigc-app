/* Reviewed structure only; no business rows. */
export const auxiliaryErasureTables=["public.notifications", "public.commerce_outbox", "public.legacy_import_records", "public.checkout_order_submission_intents", "public.checkout_order_submission_intent_events", "public.commerce_action_idempotency", "public.observability_ingest_receipts"] as const;
export const auxiliaryErasureCatalog={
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
      "name": "checkout_order_submission_intent_events",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "checkout_order_submission_intents",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "commerce_action_idempotency",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "commerce_outbox",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "legacy_import_records",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "legacy_import_runs",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "notifications",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "observability_ingest_receipts",
      "rls": false,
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
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "checkout_order_submission_intent_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "checkout_order_submission_intent_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 3,
      "relation": "checkout_order_submission_intent_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "event_type",
      "position": 4,
      "relation": "checkout_order_submission_intent_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "order_id",
      "position": 5,
      "relation": "checkout_order_submission_intent_events",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "failure_code",
      "position": 6,
      "relation": "checkout_order_submission_intent_events",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 7,
      "relation": "checkout_order_submission_intent_events",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 1,
      "relation": "checkout_order_submission_intents",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 2,
      "relation": "checkout_order_submission_intents",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "session_binding_id",
      "position": 3,
      "relation": "checkout_order_submission_intents",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "4492c64b3b009ba0543ded102a5181cb570a29037f4a78826d1e1d702fbef994",
      "name": "status",
      "position": 4,
      "relation": "checkout_order_submission_intents",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "checkout_payload",
      "position": 5,
      "relation": "checkout_order_submission_intents",
      "required": false,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 6,
      "relation": "checkout_order_submission_intents",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "order_id",
      "position": 7,
      "relation": "checkout_order_submission_intents",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "failure_code",
      "position": 8,
      "relation": "checkout_order_submission_intents",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "3edd25b75f291d88d840a03cb48e92a7fdd0c36827de0d760d24201cf81132b3",
      "name": "expires_at",
      "position": 9,
      "relation": "checkout_order_submission_intents",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 10,
      "relation": "checkout_order_submission_intents",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 11,
      "relation": "checkout_order_submission_intents",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "actor_id",
      "position": 1,
      "relation": "commerce_action_idempotency",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "scope",
      "position": 2,
      "relation": "commerce_action_idempotency",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "target_id",
      "position": 3,
      "relation": "commerce_action_idempotency",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 4,
      "relation": "commerce_action_idempotency",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 5,
      "relation": "commerce_action_idempotency",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "response_payload",
      "position": 6,
      "relation": "commerce_action_idempotency",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 7,
      "relation": "commerce_action_idempotency",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "commerce_outbox",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "event_key",
      "position": 2,
      "relation": "commerce_outbox",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "event_type",
      "position": 3,
      "relation": "commerce_outbox",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "aggregate_type",
      "position": 4,
      "relation": "commerce_outbox",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "aggregate_id",
      "position": 5,
      "relation": "commerce_outbox",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 6,
      "relation": "commerce_outbox",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "payload",
      "position": 7,
      "relation": "commerce_outbox",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "a89df8d14a00b7bd2ead7e86414dcd5232bff306786856171b38584e153bb73f",
      "name": "status",
      "position": 8,
      "relation": "commerce_outbox",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9",
      "name": "attempt_count",
      "position": 9,
      "relation": "commerce_outbox",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "available_at",
      "position": 10,
      "relation": "commerce_outbox",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "lease_owner",
      "position": 11,
      "relation": "commerce_outbox",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "lease_until",
      "position": 12,
      "relation": "commerce_outbox",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "last_error",
      "position": 13,
      "relation": "commerce_outbox",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 14,
      "relation": "commerce_outbox",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "sent_at",
      "position": 15,
      "relation": "commerce_outbox",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "delivery_outcome",
      "position": 16,
      "relation": "commerce_outbox",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "delivery_worker",
      "position": 17,
      "relation": "commerce_outbox",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "dead_at",
      "position": 18,
      "relation": "commerce_outbox",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "run_id",
      "position": 1,
      "relation": "legacy_import_records",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "source_table",
      "position": 2,
      "relation": "legacy_import_records",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "source_id",
      "position": 3,
      "relation": "legacy_import_records",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "payload",
      "position": 4,
      "relation": "legacy_import_records",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "imported_at",
      "position": 5,
      "relation": "legacy_import_records",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "id",
      "position": 1,
      "relation": "legacy_import_runs",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "source",
      "position": 2,
      "relation": "legacy_import_runs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "source_manifest_sha256",
      "position": 3,
      "relation": "legacy_import_runs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "started_at",
      "position": 4,
      "relation": "legacy_import_runs",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "completed_at",
      "position": 5,
      "relation": "legacy_import_runs",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "status",
      "position": 6,
      "relation": "legacy_import_runs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "8001f2ba79d7ee0ed7c18f82705408c75c1e6f9ac6859477febdad7f5599c099",
      "name": "row_counts",
      "position": 7,
      "relation": "legacy_import_runs",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "8001f2ba79d7ee0ed7c18f82705408c75c1e6f9ac6859477febdad7f5599c099",
      "name": "storage_counts",
      "position": 8,
      "relation": "legacy_import_runs",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "notifications",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "notifications",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "type",
      "position": 3,
      "relation": "notifications",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "title",
      "position": 4,
      "relation": "notifications",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "676219f025870b893c0df8670464cfdae5f5cc073c6c44841e35f1805c6b81ce",
      "name": "body",
      "position": 5,
      "relation": "notifications",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "8001f2ba79d7ee0ed7c18f82705408c75c1e6f9ac6859477febdad7f5599c099",
      "name": "data",
      "position": 6,
      "relation": "notifications",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "fcbcf165908dd18a9e49f7ff27810176db8e9f63b4352213741664245224f8aa",
      "name": "is_read",
      "position": 7,
      "relation": "notifications",
      "required": true,
      "schema": "public",
      "type": "boolean"
    },
    {
      "default_sha256": null,
      "name": "read_at",
      "position": 8,
      "relation": "notifications",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "source_event_key",
      "position": 9,
      "relation": "notifications",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 10,
      "relation": "notifications",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 1,
      "relation": "observability_ingest_receipts",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "ingest_kind",
      "position": 2,
      "relation": "observability_ingest_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "deployment_scope",
      "position": 3,
      "relation": "observability_ingest_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "actor_id",
      "position": 4,
      "relation": "observability_ingest_receipts",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 5,
      "relation": "observability_ingest_receipts",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "accepted_count",
      "position": 6,
      "relation": "observability_ingest_receipts",
      "required": true,
      "schema": "public",
      "type": "smallint"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 7,
      "relation": "observability_ingest_receipts",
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
        2,
        3,
        4
      ],
      "definition_sha256": "3473bcf5619c243fec6ed2d783a18ac01f48eb3de6bf3580ed109c5ce2658295",
      "name": "checkout_order_submission_int_user_id_idempotency_key_event_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "checkout_order_submission_intent_events",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        2,
        3
      ],
      "definition_sha256": "fb10542c2a21dc609af907decb5e85d5604242fa4836d698ac35a5c5285682f8",
      "name": "checkout_order_submission_intent_e_user_id_idempotency_key_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1,
        2
      ],
      "referenced_relation": "public.checkout_order_submission_intents",
      "relation": "checkout_order_submission_intent_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "53f1cec337c4d45d9f44a02b66b6a22a9c6a83bf11605be054529e9d7ee9f16b",
      "name": "checkout_order_submission_intent_events_event_type_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "checkout_order_submission_intent_events",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        5,
        2
      ],
      "definition_sha256": "ebd68dc68ed97b77d268c4c8ecf0d3074a4d8519203a2a87969ed6978b34c859",
      "name": "checkout_order_submission_intent_events_order_id_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1,
        3
      ],
      "referenced_relation": "public.orders",
      "relation": "checkout_order_submission_intent_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "checkout_order_submission_intent_events_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "checkout_order_submission_intent_events",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "8346fc05231f504780d44ed2dd45bb648791975f76b4bc7f3dc8b8e76daa0e30",
      "name": "checkout_order_submission_intents_checkout_payload_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "checkout_order_submission_intents",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        7,
        1
      ],
      "definition_sha256": "ebd68dc68ed97b77d268c4c8ecf0d3074a4d8519203a2a87969ed6978b34c859",
      "name": "checkout_order_submission_intents_order_id_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1,
        3
      ],
      "referenced_relation": "public.orders",
      "relation": "checkout_order_submission_intents",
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
      "name": "checkout_order_submission_intents_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "checkout_order_submission_intents",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "b53cd02ba32a732b15186d9e6b715daea3194ba26fd999fcc0949b5356fc0cd3",
      "name": "checkout_order_submission_intents_request_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "checkout_order_submission_intents",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "8d09f8d6faa3ad439925ce2aa9642af4cc09998651d11b1bedb2bfd7d9b124f3",
      "name": "checkout_order_submission_intents_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "checkout_order_submission_intents",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "checkout_order_submission_intents_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "checkout_order_submission_intents",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "dc1afeacd0c8a785190fb00c5ee41b842f99399669b5ffd3c710df0ebf7c2774",
      "name": "commerce_action_idempotency_actor_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "commerce_action_idempotency",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1,
        2,
        4
      ],
      "definition_sha256": "f3ca3017506bdd0c01029a142f1a4bd29318b5e49f56fb6a84ee86a5fb84e174",
      "name": "commerce_action_idempotency_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "commerce_action_idempotency",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "b53cd02ba32a732b15186d9e6b715daea3194ba26fd999fcc0949b5356fc0cd3",
      "name": "commerce_action_idempotency_request_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "commerce_action_idempotency",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "cf0ad7b5f13ea9704417a620cb07bdf9a420fbd1e21c4f86b3955be371d9dc16",
      "name": "commerce_action_idempotency_response_object",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "commerce_action_idempotency",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        16
      ],
      "definition_sha256": "60a13bdca1c25d18a6a31dcc4ddab9efc028847fb665b0d5dc3aeed2840eccb5",
      "name": "commerce_outbox_delivery_outcome",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "commerce_outbox",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        8,
        11,
        12,
        17,
        15,
        18,
        16,
        13
      ],
      "definition_sha256": "8436552eba5a6cf8a0b963cac20c4bb779fc63daf23d3eb284ffcb24eb24fc38",
      "name": "commerce_outbox_delivery_state",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "commerce_outbox",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "96818bf74af19658dce005903f563aeec610cbf42de43ecf062431a31826b85d",
      "name": "commerce_outbox_event_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "commerce_outbox",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        2,
        3,
        4,
        7,
        9,
        11,
        17,
        13
      ],
      "definition_sha256": "cdf599ef1c1df961d7f58c0bd2797e46b8b0336693838f38969172466c858192",
      "name": "commerce_outbox_payload_bounds",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "commerce_outbox",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "commerce_outbox_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "commerce_outbox",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "c5812e88d43ab2c09fb4608d32b37c769584c8e68d3cd75983fafa44868f051e",
      "name": "commerce_outbox_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "commerce_outbox",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "commerce_outbox_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "commerce_outbox",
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
      "definition_sha256": "e26848446d93dd3fff068dba7b20c46fa0bb448602c4c7d7a5e7e8233f520f2a",
      "name": "legacy_import_records_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "legacy_import_records",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "5c7eaa98589c72b312ce7b10934387df6c02dbce2f5d5ac3a0f2e5b9578b84ee",
      "name": "legacy_import_records_run_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.legacy_import_runs",
      "relation": "legacy_import_records",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "legacy_import_runs_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "legacy_import_runs",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "ad1f78226dbfe73025a993437b655f918b930541bf86970b5d21df029cae69aa",
      "name": "legacy_import_runs_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "legacy_import_runs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3,
        4,
        5,
        6
      ],
      "definition_sha256": "adcdffd2d7726ccb4293b0d28d3554bea3472960ae7f630a49f0e8a7f89dcef8",
      "name": "notifications_display_shape",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "notifications",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "notifications_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "notifications",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        7,
        8
      ],
      "definition_sha256": "9ca1cd9461704b2e9c5ad076928fbe8220a2b9080e78f1c375625546fc2aad41",
      "name": "notifications_read_state",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "notifications",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "90f4c9bfda6c0c9b3e04b4de9a35baf82973cd3fef9772f242eeb920ade739f9",
      "name": "notifications_source_event_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "notifications",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "notifications_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "notifications",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2,
        4
      ],
      "definition_sha256": "b2ae023622f9cd402385870fac538ac6b0266561072f9128bab35f3a18c9d1b0",
      "name": "observability_ingest_receipt_actor_shape",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "observability_ingest_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "0f550fab308a97cd4d1760a0cec77a261132afc2fa28877b52748fd4fcd7317f",
      "name": "observability_ingest_receipts_accepted_count_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "observability_ingest_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "dc1afeacd0c8a785190fb00c5ee41b842f99399669b5ffd3c710df0ebf7c2774",
      "name": "observability_ingest_receipts_actor_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "observability_ingest_receipts",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "eba9f37d36414dfdffdaf114be2de79e189c780d94f91c1a993d83c24e1bb68a",
      "name": "observability_ingest_receipts_deployment_scope_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "observability_ingest_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "c02f1c4dfa4f043b7e036dfd6a9f25731c16f5ef10f0646b5f64053413acc7bb",
      "name": "observability_ingest_receipts_ingest_kind_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "observability_ingest_receipts",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "c142d9ecdb4f524f256b43c8d0a228a63ba178fb082774a6bc5e358c004e10cc",
      "name": "observability_ingest_receipts_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "observability_ingest_receipts",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "b53cd02ba32a732b15186d9e6b715daea3194ba26fd999fcc0949b5356fc0cd3",
      "name": "observability_ingest_receipts_request_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "observability_ingest_receipts",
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
      "function": "prevent_financial_evidence_mutation",
      "function_sha256": "d5f7f595a401c29a2b4c663ae4daf119b3170fcfab1b449123c9fe45d4fcf33c",
      "name": "checkout_order_submission_intent_events_immutable",
      "relation": "checkout_order_submission_intent_events",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "7d51ca5ffd1ae7fdd57b4ae401f2fda3ccaeedc5b1d34d7de7d39825835c2c99"
    },
    {
      "enabled": "O",
      "function": "prevent_commerce_action_receipt_mutation",
      "function_sha256": "0fc071f87bf3acb7ee7c0473a01cbc5f8191f49ce8e281496a58b77430360c08",
      "name": "commerce_action_idempotency_immutable",
      "relation": "commerce_action_idempotency",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "6b973082acfd7e7f35229dec63b6becf00332ab1a241f00d4edfacdb8c93f743"
    },
    {
      "enabled": "O",
      "function": "prevent_observability_ingest_receipt_update",
      "function_sha256": "7b8eaa0ffede89014e2e2f21c26aaec92b246e8f1044d2f7cfd6b323230a862e",
      "name": "observability_ingest_receipts_immutable",
      "relation": "observability_ingest_receipts",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "0598a6c0d226cb1a8e7cf5a8b4edbda70c0980aed8a4a393f577dc669a787b58"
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
      "name": "checkout_order_submission_intent_events_owner",
      "permissive": true,
      "relation": "checkout_order_submission_intent_events",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "checkout_order_submission_intents_owner",
      "permissive": true,
      "relation": "checkout_order_submission_intents",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "notifications_owner",
      "permissive": true,
      "relation": "notifications",
      "roles": [
        "0"
      ],
      "schema": "public"
    }
  ],
  "incoming": [
    {
      "columns": [
        2,
        3
      ],
      "definition_sha256": "fb10542c2a21dc609af907decb5e85d5604242fa4836d698ac35a5c5285682f8",
      "name": "checkout_order_submission_intent_e_user_id_idempotency_key_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1,
        2
      ],
      "referenced_relation": "public.checkout_order_submission_intents",
      "relation": "checkout_order_submission_intent_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        11
      ],
      "definition_sha256": "d60d6270d2d4680d0bfb23e0171c7bf4027c523496f6a6d2b5cddd56562778fe",
      "name": "conversion_funnel_events_ingest_idempotency_key_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.observability_ingest_receipts",
      "relation": "conversion_funnel_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        12
      ],
      "definition_sha256": "d60d6270d2d4680d0bfb23e0171c7bf4027c523496f6a6d2b5cddd56562778fe",
      "name": "experience_metrics_ingest_idempotency_key_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.observability_ingest_receipts",
      "relation": "experience_metrics",
      "schema": "public",
      "type": "f",
      "validated": true
    }
  ]
} as const;
