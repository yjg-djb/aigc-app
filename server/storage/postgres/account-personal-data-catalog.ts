/** Reviewed metadata from the read-only server report. Not whole-account coverage.
 * Catalog SQL uses search_path=pg_catalog so regclass/default/function hashes are stable.
 * New columns, constraints, triggers or policies require review, not automatic adoption. */
export const personalDataReportSha256 = "a23c4d40bfd1359e275ca5e2ae8e909ba7de4177c3238eb104e7cd3a0c88f1f2";
export const personalDataSourceCatalog = {
  "relations": [
    {
      "force_rls": false,
      "kind": "r",
      "name": "items",
      "rls": true,
      "schema": "designer_cart"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "receipts",
      "rls": true,
      "schema": "designer_cart"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "drafts",
      "rls": true,
      "schema": "designer_workspace"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "account_action_idempotency",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "account_data_export_jobs",
      "rls": true,
      "schema": "public"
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
      "name": "account_preferences",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "account_roles",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "addresses",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "cart_items",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "commerce_cart_states",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "content_recommendation_dismissals",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "content_recommendation_items",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "content_recommendation_sessions",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "creative_user_profiles",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "notification_preferences",
      "rls": true,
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
      "name": "orders",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "product_favorites",
      "rls": true,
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
      "name": "viewing_history",
      "rls": true,
      "schema": "public"
    }
  ],
  "columns": [
    {
      "default_sha256": null,
      "name": "id",
      "position": 1,
      "relation": "items",
      "required": true,
      "schema": "designer_cart",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "items",
      "required": true,
      "schema": "designer_cart",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "design_version_id",
      "position": 3,
      "relation": "items",
      "required": true,
      "schema": "designer_cart",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "variant_id",
      "position": 4,
      "relation": "items",
      "required": false,
      "schema": "designer_cart",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "quantity",
      "position": 5,
      "relation": "items",
      "required": true,
      "schema": "designer_cart",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "revision",
      "position": 6,
      "relation": "items",
      "required": true,
      "schema": "designer_cart",
      "type": "uuid"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 7,
      "relation": "items",
      "required": true,
      "schema": "designer_cart",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 1,
      "relation": "receipts",
      "required": true,
      "schema": "designer_cart",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 2,
      "relation": "receipts",
      "required": true,
      "schema": "designer_cart",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "fingerprint",
      "position": 3,
      "relation": "receipts",
      "required": true,
      "schema": "designer_cart",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "result",
      "position": 4,
      "relation": "receipts",
      "required": true,
      "schema": "designer_cart",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "session_id",
      "position": 1,
      "relation": "drafts",
      "required": true,
      "schema": "designer_workspace",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "drafts",
      "required": true,
      "schema": "designer_workspace",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "text",
      "position": 3,
      "relation": "drafts",
      "required": true,
      "schema": "designer_workspace",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "attributes",
      "position": 4,
      "relation": "drafts",
      "required": true,
      "schema": "designer_workspace",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "pending_turn_id",
      "position": 5,
      "relation": "drafts",
      "required": false,
      "schema": "designer_workspace",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "revision",
      "position": 6,
      "relation": "drafts",
      "required": true,
      "schema": "designer_workspace",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "operation_id",
      "position": 7,
      "relation": "drafts",
      "required": true,
      "schema": "designer_workspace",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "fingerprint",
      "position": 8,
      "relation": "drafts",
      "required": true,
      "schema": "designer_workspace",
      "type": "text"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "updated_at",
      "position": 9,
      "relation": "drafts",
      "required": true,
      "schema": "designer_workspace",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 1,
      "relation": "account_action_idempotency",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "action",
      "position": 2,
      "relation": "account_action_idempotency",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 3,
      "relation": "account_action_idempotency",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 4,
      "relation": "account_action_idempotency",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "response_payload",
      "position": 5,
      "relation": "account_action_idempotency",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 6,
      "relation": "account_action_idempotency",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "account_data_export_jobs",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "account_data_export_jobs",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "a89df8d14a00b7bd2ead7e86414dcd5232bff306786856171b38584e153bb73f",
      "name": "status",
      "position": 3,
      "relation": "account_data_export_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "79000770f37835998aae7038aec627698cdd09c8e38b8b49d5526179b908bcb6",
      "name": "format",
      "position": 4,
      "relation": "account_data_export_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "export_payload",
      "position": 5,
      "relation": "account_data_export_jobs",
      "required": false,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "requested_at",
      "position": 6,
      "relation": "account_data_export_jobs",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "completed_at",
      "position": 7,
      "relation": "account_data_export_jobs",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "expires_at",
      "position": 8,
      "relation": "account_data_export_jobs",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "size_bytes",
      "position": 9,
      "relation": "account_data_export_jobs",
      "required": false,
      "schema": "public",
      "type": "bigint"
    },
    {
      "default_sha256": null,
      "name": "error_code",
      "position": 10,
      "relation": "account_data_export_jobs",
      "required": false,
      "schema": "public",
      "type": "text"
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
      "name": "user_id",
      "position": 1,
      "relation": "account_preferences",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "b5bea41b6c623f7c09f1bf24dcae58ebab3c0cdd90ad966bc43a45b44867e12b",
      "name": "auto_save_creations",
      "position": 2,
      "relation": "account_preferences",
      "required": true,
      "schema": "public",
      "type": "boolean"
    },
    {
      "default_sha256": "fcbcf165908dd18a9e49f7ff27810176db8e9f63b4352213741664245224f8aa",
      "name": "publish_public_by_default",
      "position": 3,
      "relation": "account_preferences",
      "required": true,
      "schema": "public",
      "type": "boolean"
    },
    {
      "default_sha256": "b5bea41b6c623f7c09f1bf24dcae58ebab3c0cdd90ad966bc43a45b44867e12b",
      "name": "personalized_recommendations",
      "position": 4,
      "relation": "account_preferences",
      "required": true,
      "schema": "public",
      "type": "boolean"
    },
    {
      "default_sha256": "fcbcf165908dd18a9e49f7ff27810176db8e9f63b4352213741664245224f8aa",
      "name": "analytics_consent",
      "position": 5,
      "relation": "account_preferences",
      "required": true,
      "schema": "public",
      "type": "boolean"
    },
    {
      "default_sha256": "b5bea41b6c623f7c09f1bf24dcae58ebab3c0cdd90ad966bc43a45b44867e12b",
      "name": "discoverable_profile",
      "position": 6,
      "relation": "account_preferences",
      "required": true,
      "schema": "public",
      "type": "boolean"
    },
    {
      "default_sha256": "6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b",
      "name": "version",
      "position": 7,
      "relation": "account_preferences",
      "required": true,
      "schema": "public",
      "type": "bigint"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 8,
      "relation": "account_preferences",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 9,
      "relation": "account_preferences",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 1,
      "relation": "account_roles",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "role",
      "position": 2,
      "relation": "account_roles",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "b5bea41b6c623f7c09f1bf24dcae58ebab3c0cdd90ad966bc43a45b44867e12b",
      "name": "active",
      "position": 3,
      "relation": "account_roles",
      "required": true,
      "schema": "public",
      "type": "boolean"
    },
    {
      "default_sha256": "49f6528d541ee9a85b6ee3a9b6e482702a68287dcf1de6e20c5ebb43c0cc1e21",
      "name": "source",
      "position": 4,
      "relation": "account_roles",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "assigned_at",
      "position": 5,
      "relation": "account_roles",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 6,
      "relation": "account_roles",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "addresses",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "addresses",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "recipient",
      "position": 3,
      "relation": "addresses",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "phone",
      "position": 4,
      "relation": "addresses",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "676219f025870b893c0df8670464cfdae5f5cc073c6c44841e35f1805c6b81ce",
      "name": "province",
      "position": 5,
      "relation": "addresses",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "676219f025870b893c0df8670464cfdae5f5cc073c6c44841e35f1805c6b81ce",
      "name": "city",
      "position": 6,
      "relation": "addresses",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "676219f025870b893c0df8670464cfdae5f5cc073c6c44841e35f1805c6b81ce",
      "name": "district",
      "position": 7,
      "relation": "addresses",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "detail",
      "position": 8,
      "relation": "addresses",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "fcbcf165908dd18a9e49f7ff27810176db8e9f63b4352213741664245224f8aa",
      "name": "is_default",
      "position": 9,
      "relation": "addresses",
      "required": true,
      "schema": "public",
      "type": "boolean"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 10,
      "relation": "addresses",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 11,
      "relation": "addresses",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "cart_items",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "cart_items",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "product_id",
      "position": 3,
      "relation": "cart_items",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "variant_id",
      "position": 4,
      "relation": "cart_items",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "quantity",
      "position": 5,
      "relation": "cart_items",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": "8001f2ba79d7ee0ed7c18f82705408c75c1e6f9ac6859477febdad7f5599c099",
      "name": "customization",
      "position": 6,
      "relation": "cart_items",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 7,
      "relation": "cart_items",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 8,
      "relation": "cart_items",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 1,
      "relation": "commerce_cart_states",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "version",
      "position": 2,
      "relation": "commerce_cart_states",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 3,
      "relation": "commerce_cart_states",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 1,
      "relation": "content_recommendation_dismissals",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "creation_id",
      "position": 2,
      "relation": "content_recommendation_dismissals",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 3,
      "relation": "content_recommendation_dismissals",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "session_id",
      "position": 1,
      "relation": "content_recommendation_items",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "creation_id",
      "position": 2,
      "relation": "content_recommendation_items",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "publication_version",
      "position": 3,
      "relation": "content_recommendation_items",
      "required": true,
      "schema": "public",
      "type": "bigint"
    },
    {
      "default_sha256": null,
      "name": "position",
      "position": 4,
      "relation": "content_recommendation_items",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "served_at",
      "position": 5,
      "relation": "content_recommendation_items",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9",
      "name": "watch_ms",
      "position": 6,
      "relation": "content_recommendation_items",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": "fcbcf165908dd18a9e49f7ff27810176db8e9f63b4352213741664245224f8aa",
      "name": "product_opened",
      "position": 7,
      "relation": "content_recommendation_items",
      "required": true,
      "schema": "public",
      "type": "boolean"
    },
    {
      "default_sha256": null,
      "name": "id",
      "position": 1,
      "relation": "content_recommendation_sessions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "viewer_id",
      "position": 2,
      "relation": "content_recommendation_sessions",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "personalized",
      "position": 3,
      "relation": "content_recommendation_sessions",
      "required": true,
      "schema": "public",
      "type": "boolean"
    },
    {
      "default_sha256": null,
      "name": "analytics",
      "position": 4,
      "relation": "content_recommendation_sessions",
      "required": true,
      "schema": "public",
      "type": "boolean"
    },
    {
      "default_sha256": null,
      "name": "preference_version",
      "position": 5,
      "relation": "content_recommendation_sessions",
      "required": true,
      "schema": "public",
      "type": "bigint"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 6,
      "relation": "content_recommendation_sessions",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "3edd25b75f291d88d840a03cb48e92a7fdd0c36827de0d760d24201cf81132b3",
      "name": "expires_at",
      "position": 7,
      "relation": "content_recommendation_sessions",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 1,
      "relation": "creative_user_profiles",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "8001f2ba79d7ee0ed7c18f82705408c75c1e6f9ac6859477febdad7f5599c099",
      "name": "profile",
      "position": 2,
      "relation": "creative_user_profiles",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9",
      "name": "creation_count",
      "position": 3,
      "relation": "creative_user_profiles",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": "5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9",
      "name": "revision_count",
      "position": 4,
      "relation": "creative_user_profiles",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "updated_at",
      "position": 5,
      "relation": "creative_user_profiles",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 1,
      "relation": "notification_preferences",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "b5bea41b6c623f7c09f1bf24dcae58ebab3c0cdd90ad966bc43a45b44867e12b",
      "name": "follow_enabled",
      "position": 2,
      "relation": "notification_preferences",
      "required": true,
      "schema": "public",
      "type": "boolean"
    },
    {
      "default_sha256": "b5bea41b6c623f7c09f1bf24dcae58ebab3c0cdd90ad966bc43a45b44867e12b",
      "name": "interaction_enabled",
      "position": 3,
      "relation": "notification_preferences",
      "required": true,
      "schema": "public",
      "type": "boolean"
    },
    {
      "default_sha256": "b5bea41b6c623f7c09f1bf24dcae58ebab3c0cdd90ad966bc43a45b44867e12b",
      "name": "include_message_preview",
      "position": 4,
      "relation": "notification_preferences",
      "required": true,
      "schema": "public",
      "type": "boolean"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 5,
      "relation": "notification_preferences",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 6,
      "relation": "notification_preferences",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b",
      "name": "version",
      "position": 7,
      "relation": "notification_preferences",
      "required": true,
      "schema": "public",
      "type": "bigint"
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
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "orders",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "order_no",
      "position": 2,
      "relation": "orders",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 3,
      "relation": "orders",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "address_id",
      "position": 4,
      "relation": "orders",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "address_snapshot",
      "position": 5,
      "relation": "orders",
      "required": false,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "e69106068585c609d789afaf71118a433398cea3f16ab16e090c653e558a1982",
      "name": "status",
      "position": 6,
      "relation": "orders",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "09baa5322fefcae86963adaa9625bc55e0cc61a48e8850b892f0d80a2d9b0c00",
      "name": "payment_status",
      "position": 7,
      "relation": "orders",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "subtotal",
      "position": 8,
      "relation": "orders",
      "required": true,
      "schema": "public",
      "type": "numeric(12,2)"
    },
    {
      "default_sha256": "5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9",
      "name": "shipping_fee",
      "position": 9,
      "relation": "orders",
      "required": true,
      "schema": "public",
      "type": "numeric(12,2)"
    },
    {
      "default_sha256": "5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9",
      "name": "discount",
      "position": 10,
      "relation": "orders",
      "required": true,
      "schema": "public",
      "type": "numeric(12,2)"
    },
    {
      "default_sha256": null,
      "name": "total",
      "position": 11,
      "relation": "orders",
      "required": true,
      "schema": "public",
      "type": "numeric(12,2)"
    },
    {
      "default_sha256": "d3b157a6fecdb0c5053c7558d26a411971bee09df9175f7c5df4c5598b4e7268",
      "name": "currency",
      "position": 12,
      "relation": "orders",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "676219f025870b893c0df8670464cfdae5f5cc073c6c44841e35f1805c6b81ce",
      "name": "note",
      "position": 13,
      "relation": "orders",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "8001f2ba79d7ee0ed7c18f82705408c75c1e6f9ac6859477febdad7f5599c099",
      "name": "metadata",
      "position": 14,
      "relation": "orders",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 15,
      "relation": "orders",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "checkout_request_fingerprint",
      "position": 16,
      "relation": "orders",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b",
      "name": "version",
      "position": 17,
      "relation": "orders",
      "required": true,
      "schema": "public",
      "type": "bigint"
    },
    {
      "default_sha256": null,
      "name": "paid_at",
      "position": 18,
      "relation": "orders",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "processing_at",
      "position": 19,
      "relation": "orders",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "shipped_at",
      "position": 20,
      "relation": "orders",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "completed_at",
      "position": 21,
      "relation": "orders",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "cancelled_at",
      "position": 22,
      "relation": "orders",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "refunded_at",
      "position": 23,
      "relation": "orders",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "tracking_carrier",
      "position": 24,
      "relation": "orders",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "tracking_no",
      "position": 25,
      "relation": "orders",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "admin_note",
      "position": 26,
      "relation": "orders",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "status_updated_by",
      "position": 27,
      "relation": "orders",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 28,
      "relation": "orders",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 29,
      "relation": "orders",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "checkout_cart_version",
      "position": 30,
      "relation": "orders",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "payment_due_at",
      "position": 31,
      "relation": "orders",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "expired_at",
      "position": 32,
      "relation": "orders",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "payment_anomaly",
      "position": 33,
      "relation": "orders",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 1,
      "relation": "product_favorites",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "product_id",
      "position": 2,
      "relation": "product_favorites",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 3,
      "relation": "product_favorites",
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
      "name": "user_id",
      "position": 1,
      "relation": "viewing_history",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "resource_type",
      "position": 2,
      "relation": "viewing_history",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "resource_id",
      "position": 3,
      "relation": "viewing_history",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "viewed_at",
      "position": 4,
      "relation": "viewing_history",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    }
  ],
  "constraints": [
    {
      "columns": [
        3
      ],
      "definition_sha256": "f4478d21e9fc1171932a2d01131c82d947a009aa65822f8a54abd088df8e6b59",
      "name": "items_design_version_id_fkey",
      "on_delete": "a",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.designer_purchase_versions",
      "relation": "items",
      "schema": "designer_cart",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "items_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "items",
      "schema": "designer_cart",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "67ec8fc325ae09219c6be52382ac53a721c0777c29870f97a0267c4adfc096ae",
      "name": "items_quantity_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "items",
      "schema": "designer_cart",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "5d589607ab48f28eedc7058d8171778a81abd8f7c7b500f267e45614948db7b6",
      "name": "items_user_id_fkey",
      "on_delete": "a",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "items",
      "schema": "designer_cart",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "0f082c4e0bcf297694dcef481720d386d4db864fb98a4ad7c1494ae08510802a",
      "name": "items_variant_id_fkey",
      "on_delete": "a",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.product_variants",
      "relation": "items",
      "schema": "designer_cart",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "4011783ee6951800e3284570994e36085f68cbf8917e7859f96e6a11fdeb9584",
      "name": "receipts_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "receipts",
      "schema": "designer_cart",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1,
        2
      ],
      "definition_sha256": "854ca237646c1cd1d6354fb3df8cd3bc83d931e1ed8b8919b7146698d68aea20",
      "name": "receipts_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "receipts",
      "schema": "designer_cart",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "5d589607ab48f28eedc7058d8171778a81abd8f7c7b500f267e45614948db7b6",
      "name": "receipts_user_id_fkey",
      "on_delete": "a",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "receipts",
      "schema": "designer_cart",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "4011783ee6951800e3284570994e36085f68cbf8917e7859f96e6a11fdeb9584",
      "name": "drafts_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "drafts",
      "schema": "designer_workspace",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "fa57ddb4a88770a478bd64d3fa0349ab19058261f1e0f890b951f3d11c17b18a",
      "name": "drafts_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "drafts",
      "schema": "designer_workspace",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "6e1b5de774e1e089aaa7ec71bc7230076978638860c68fb8a5ca3d3745130265",
      "name": "drafts_revision_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "drafts",
      "schema": "designer_workspace",
      "type": "c",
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
        3
      ],
      "definition_sha256": "8add97299cc0a02b97297d5c90af6a22a195db7f26f655375f9b3b9315b9aa1d",
      "name": "drafts_text_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "drafts",
      "schema": "designer_workspace",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1,
        2,
        3
      ],
      "definition_sha256": "611ad8c6e19d2a886dfe21de6e058b207356a527c3c5cda3a82b6c7d4a5c4e9f",
      "name": "account_action_idempotency_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "account_action_idempotency",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "account_action_idempotency_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "account_action_idempotency",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "d44bcef4610cab50d9219760330124be2194486ba2a141964b685ab6d3bdcd9c",
      "name": "account_data_export_jobs_format_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "account_data_export_jobs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "account_data_export_jobs_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "account_data_export_jobs",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "0e244971d04a84741ae9563b0a6baa62d351f944d061c50f51c7f51263550b8d",
      "name": "account_data_export_jobs_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "account_data_export_jobs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "account_data_export_jobs_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "account_data_export_jobs",
      "schema": "public",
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
      "definition_sha256": "44756d887704fc88d8d0adc5c0c431103c555b4f8e6a4ddef6f7a7f6b4110606",
      "name": "account_preferences_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "account_preferences",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "account_preferences_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "account_preferences",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1,
        2
      ],
      "definition_sha256": "58cd4f5f63fcddbe66c40ce01a52e7cbdde05cfd706c117362cb2f080f44a13e",
      "name": "account_roles_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "account_roles",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "8162b8a927b24665de1918a6fb7b0bb833a21a0b482b1590568082640e9f4100",
      "name": "account_roles_role_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "account_roles",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "account_roles_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "account_roles",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3,
        4,
        5,
        6,
        7,
        8
      ],
      "definition_sha256": "bf45d4a9fdf4fcde0d9b54264fa329f43321f22a326ca5578170ddfbe6282611",
      "name": "addresses_checkout_field_bounds",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "addresses",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "addresses_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "addresses",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "addresses_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "addresses",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "a298b620f9b9c091afe11c42bd678fe8b383b1f8e3d9e296a8d62dbadd04e6cb",
      "name": "cart_items_checkout_customization_bounds",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "cart_items",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "cart_items_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "cart_items",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "c97034569cfa9dbcb77427f898de528d0f0fc9eeb34bb43a3db5c9f98c2ca74b",
      "name": "cart_items_product_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.products",
      "relation": "cart_items",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "67ec8fc325ae09219c6be52382ac53a721c0777c29870f97a0267c4adfc096ae",
      "name": "cart_items_quantity_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "cart_items",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "cart_items_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "cart_items",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "4ee310589deccc37dc22cd55a21532a13f9e397291eb348d2b33a50f05de93db",
      "name": "cart_items_variant_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.product_variants",
      "relation": "cart_items",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "44756d887704fc88d8d0adc5c0c431103c555b4f8e6a4ddef6f7a7f6b4110606",
      "name": "commerce_cart_states_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "commerce_cart_states",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "commerce_cart_states_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "commerce_cart_states",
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
        1,
        2
      ],
      "definition_sha256": "6633d5bbe885684576aca345891f7b11efd6e6c58393c1107d7fa92266f2aab3",
      "name": "content_recommendation_dismissals_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_recommendation_dismissals",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "content_recommendation_dismissals_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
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
        1,
        2
      ],
      "definition_sha256": "9c51284586290847cc187c52c3058b11e222f827dfdaa7ef2e86d9a4b1971c65",
      "name": "content_recommendation_items_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_recommendation_items",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "5a99f3c725ecc3b8e5cd358d92195ad14d466e5864a9d9fb012f3e3982a88282",
      "name": "content_recommendation_items_position_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_recommendation_items",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "629f1f64022102a0d23ac31bfd1e9f663841a673c3e5d83d3eced5b5858f0893",
      "name": "content_recommendation_items_session_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.content_recommendation_sessions",
      "relation": "content_recommendation_items",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1,
        4
      ],
      "definition_sha256": "c16e0cab2cdbf2ab3e292143aa3438972660c4ea95b20f24342ea9d2088fbfa9",
      "name": "content_recommendation_items_session_id_position_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_recommendation_items",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "25dae9b002c34aacb386755f00954fde513d2e3164020e4e0bf179f2ad77c0a6",
      "name": "content_recommendation_items_watch_ms_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_recommendation_items",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "content_recommendation_sessions_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "content_recommendation_sessions",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "f33cfe37644b0ffb0cd268abf6456f70a5a3cbeaba8165e6df07928d01f25f0c",
      "name": "content_recommendation_sessions_viewer_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "content_recommendation_sessions",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "44756d887704fc88d8d0adc5c0c431103c555b4f8e6a4ddef6f7a7f6b4110606",
      "name": "creative_user_profiles_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "creative_user_profiles",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "44756d887704fc88d8d0adc5c0c431103c555b4f8e6a4ddef6f7a7f6b4110606",
      "name": "notification_preferences_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "notification_preferences",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "notification_preferences_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "notification_preferences",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "3d68fb756a2b833a7000f5c66086429afe13f7a681f92fa282e7fe289038a88c",
      "name": "notification_preferences_version_positive",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "notification_preferences",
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
        4
      ],
      "definition_sha256": "d9d60f06a1bd4e56919cac9f23ccc80e114c8be9a0b239e6b1d3d6307dccd238",
      "name": "orders_address_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.addresses",
      "relation": "orders",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        16
      ],
      "definition_sha256": "9986a39cbb0559cb43b0da8f050411dcbe79ab4a406b9a9747d475bbab3df3da",
      "name": "orders_checkout_request_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "orders",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        10
      ],
      "definition_sha256": "9e27211b9222c6509b989cd21b01dcb19f79672ebc0f9c284b41efa74be5899b",
      "name": "orders_discount_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "orders",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "230f44aac20c91ead40b5d1f186902bab1828648cdfea5d1065a4c56ac48d583",
      "name": "orders_order_no_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "orders",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        33
      ],
      "definition_sha256": "126d24747ac3e8f0578b42715455f1f11f61402796522db307e683a62a76ad02",
      "name": "orders_payment_anomaly_allowed",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "orders",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "2e83b3738e9ffc225e294e74f07c667c4fe0e37a1b11d614e65f3a101a3af6e6",
      "name": "orders_payment_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "orders",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "orders_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "orders",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "2b2a9e9bc68d4a7d56a96fa2280357477fa5b5906b5b00268914729b49d5e651",
      "name": "orders_shipping_fee_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "orders",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "0b08dbb40b6aa0d65804f724048ff39f889c704b307123adfd78219b7ee956d0",
      "name": "orders_status_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "orders",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        27
      ],
      "definition_sha256": "5017b2d767d6c807bf64e53b49c855a213bf53a02027afae7d3daead640bbb54",
      "name": "orders_status_updated_by_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "orders",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "2e151ff43ab9c29e9842d776e81c09d69de48c005525d75066843c7402379844",
      "name": "orders_subtotal_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "orders",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        11
      ],
      "definition_sha256": "c398ced2f4ee8efc3832baf0186bd75ab8656f486fac4deb719d675b0e582ee3",
      "name": "orders_total_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "orders",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "orders_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "orders",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3,
        15
      ],
      "definition_sha256": "3b6ec401d46061610f14f0a3753027169baf9c583649f7e1efed97235100124b",
      "name": "orders_user_id_idempotency_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "orders",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        1,
        2
      ],
      "definition_sha256": "ecdeae57e44cacc7128b5b97426bd3bd53dc21f415a21f3dcfa60f0e06f58647",
      "name": "product_favorites_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "product_favorites",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "c97034569cfa9dbcb77427f898de528d0f0fc9eeb34bb43a3db5c9f98c2ca74b",
      "name": "product_favorites_product_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.products",
      "relation": "product_favorites",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "product_favorites_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "product_favorites",
      "schema": "public",
      "type": "f",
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
        1,
        2,
        3
      ],
      "definition_sha256": "fdf06ef46ed5ed19a0e710b20d5bbd8a66ddaac0514d645b9ab1f20370a74e40",
      "name": "viewing_history_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "viewing_history",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "4c51e8c1d877607de363663d7a5187ef127200deb2d47123b0f39bb498b09df6",
      "name": "viewing_history_resource_type_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "viewing_history",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "viewing_history_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "viewing_history",
      "schema": "public",
      "type": "f",
      "validated": true
    }
  ],
  "triggers": [
    {
      "enabled": "O",
      "function": "enforce_address_collection_limit",
      "function_sha256": "869c019d78dd25f9577993867a4aaf2d7f0cc06da8e6e322c5cc847b29147bdd",
      "name": "addresses_collection_limit",
      "relation": "addresses",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "f9572b9af3a7d66a09d8a7760a1ad8b5d7640de7b2d718efb5864f430973bd62"
    },
    {
      "enabled": "O",
      "function": "enforce_cart_collection_limit",
      "function_sha256": "77d482ba18c06032d87cc92493751fa33313406bb45fc22bc6223e568ecd60f1",
      "name": "cart_items_collection_limit",
      "relation": "cart_items",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "a99559b1ea835c500e503f26f9d96f10d40e84d30730402b2411c556815b9b3b"
    },
    {
      "enabled": "O",
      "function": "rotate_commerce_cart_version",
      "function_sha256": "4023dc367d518114521ba682e1f3056cd98ccc088eb2808a43c977f10dc7b571",
      "name": "cart_items_rotate_cart_version",
      "relation": "cart_items",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "42d2a6ae0427afc8e3f0a7d8d8dac03e6a5735978310c2eaac7ca352fda65fcd"
    },
    {
      "enabled": "O",
      "function": "guard_bound_designer_order",
      "function_sha256": "46537eef68cf0a77ec3d1ee07a29d218499071406f6b970237d056f3a0b48443",
      "name": "designer_bound_order_guard",
      "relation": "orders",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "5ea42827156c9502699ce151bec7ea616dfd92ae681fa77093774f1b3a7cbc3e"
    },
    {
      "enabled": "O",
      "function": "guard_order",
      "function_sha256": "90cff2f126cfa95530a1d9ec95ce5fa6de03f6c0a20f178b1f7f8acd1e2dde2a",
      "name": "designer_order_invalidation_guard",
      "relation": "orders",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "0b49c231d4ce8773737c1e888cf717a9b6f0b837805ff66e71bf7639cbdb056d"
    },
    {
      "enabled": "O",
      "function": "record_order_conversion_fact",
      "function_sha256": "386e83dd4661d98c72a2b971ee99394780714ad6897121dcc3fecd3aa506c7a4",
      "name": "orders_conversion_fact",
      "relation": "orders",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "1c852eb159932da666c812b47c43ca6f0187cb844f3faceca85332f7fb7587d4"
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
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "designer_cart_owner",
      "permissive": true,
      "relation": "items",
      "roles": [
        "0"
      ],
      "schema": "designer_cart"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "designer_cart_receipt_owner",
      "permissive": true,
      "relation": "receipts",
      "roles": [
        "0"
      ],
      "schema": "designer_cart"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "designer_workspace_owner",
      "permissive": true,
      "relation": "drafts",
      "roles": [
        "0"
      ],
      "schema": "designer_workspace"
    },
    {
      "command": "*",
      "expression_sha256": "6e3bdfc040abb76d4960f5074fb149e9165d6675967e2e407a79bae81f6786a8",
      "name": "account_export_owner",
      "permissive": true,
      "relation": "account_data_export_jobs",
      "roles": [
        "0"
      ],
      "schema": "public"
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
      "expression_sha256": "6e3bdfc040abb76d4960f5074fb149e9165d6675967e2e407a79bae81f6786a8",
      "name": "account_preferences_owner",
      "permissive": true,
      "relation": "account_preferences",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "addresses_owner",
      "permissive": true,
      "relation": "addresses",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "cart_items_owner",
      "permissive": true,
      "relation": "cart_items",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "commerce_cart_states_owner",
      "permissive": true,
      "relation": "commerce_cart_states",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "notification_preferences_owner",
      "permissive": true,
      "relation": "notification_preferences",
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
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "orders_owner",
      "permissive": true,
      "relation": "orders",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "product_favorites_owner",
      "permissive": true,
      "relation": "product_favorites",
      "roles": [
        "0"
      ],
      "schema": "public"
    }
  ],
  "incoming": [
    {
      "columns": [
        1
      ],
      "definition_sha256": "629f1f64022102a0d23ac31bfd1e9f663841a673c3e5d83d3eced5b5858f0893",
      "name": "content_recommendation_items_session_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.content_recommendation_sessions",
      "relation": "content_recommendation_items",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "d9d60f06a1bd4e56919cac9f23ccc80e114c8be9a0b239e6b1d3d6307dccd238",
      "name": "orders_address_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.addresses",
      "relation": "orders",
      "schema": "public",
      "type": "f",
      "validated": true
    }
  ]
} as const;
