/** Exact server metadata; this is not whole-account coverage. */
export const purchaseErasureSourceCatalog = {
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
      "name": "account_deletion_requests",
      "rls": true,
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
      "name": "designer_delivery_jobs",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "designer_order_deliveries",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "designer_order_intents",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "designer_purchase_versions",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "order_items",
      "rls": false,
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
    },
    {
      "force_rls": false,
      "kind": "v",
      "name": "private_results",
      "rls": false,
      "schema": "saved_work"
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
      "name": "design_version_id",
      "position": 1,
      "relation": "designer_delivery_jobs",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "designer_delivery_jobs",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "copy_json",
      "position": 3,
      "relation": "designer_delivery_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "state",
      "position": 4,
      "relation": "designer_delivery_jobs",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "attempt",
      "position": 5,
      "relation": "designer_delivery_jobs",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "token",
      "position": 6,
      "relation": "designer_delivery_jobs",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "lease_until",
      "position": 7,
      "relation": "designer_delivery_jobs",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 8,
      "relation": "designer_delivery_jobs",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "updated_at",
      "position": 9,
      "relation": "designer_delivery_jobs",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "order_item_id",
      "position": 1,
      "relation": "designer_order_deliveries",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "order_id",
      "position": 2,
      "relation": "designer_order_deliveries",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 3,
      "relation": "designer_order_deliveries",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "design_version_id",
      "position": 4,
      "relation": "designer_order_deliveries",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "snapshot_json",
      "position": 5,
      "relation": "designer_order_deliveries",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "snapshot_sha256",
      "position": 6,
      "relation": "designer_order_deliveries",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 7,
      "relation": "designer_order_deliveries",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 1,
      "relation": "designer_order_intents",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 2,
      "relation": "designer_order_intents",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 3,
      "relation": "designer_order_intents",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "payload",
      "position": 4,
      "relation": "designer_order_intents",
      "required": false,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "4492c64b3b009ba0543ded102a5181cb570a29037f4a78826d1e1d702fbef994",
      "name": "state",
      "position": 5,
      "relation": "designer_order_intents",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "order_id",
      "position": 6,
      "relation": "designer_order_intents",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 7,
      "relation": "designer_order_intents",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "9f82bc0f521f59ca4f361fceae12a8d05d5b518cc4982565088698f10419992b",
      "name": "expires_at",
      "position": 8,
      "relation": "designer_order_intents",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "invalidation_code",
      "position": 9,
      "relation": "designer_order_intents",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "invalidated_at",
      "position": 10,
      "relation": "designer_order_intents",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "id",
      "position": 1,
      "relation": "designer_purchase_versions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "designer_purchase_versions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "confirmation_id",
      "position": 3,
      "relation": "designer_purchase_versions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 4,
      "relation": "designer_purchase_versions",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "source_json",
      "position": 5,
      "relation": "designer_purchase_versions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "source_sha256",
      "position": 6,
      "relation": "designer_purchase_versions",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "4b1d66350efe3913ebc4851cda50bbd44dd30a5f59bafb1c24c2edec4301816e",
      "name": "created_at",
      "position": 7,
      "relation": "designer_purchase_versions",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "order_items",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "order_id",
      "position": 2,
      "relation": "order_items",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "fulfillment_id",
      "position": 3,
      "relation": "order_items",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "product_id",
      "position": 4,
      "relation": "order_items",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "variant_id",
      "position": 5,
      "relation": "order_items",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "store_id",
      "position": 6,
      "relation": "order_items",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "product_name",
      "position": 7,
      "relation": "order_items",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "product_image",
      "position": 8,
      "relation": "order_items",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "sku",
      "position": 9,
      "relation": "order_items",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "unit_price",
      "position": 10,
      "relation": "order_items",
      "required": true,
      "schema": "public",
      "type": "numeric(12,2)"
    },
    {
      "default_sha256": null,
      "name": "quantity",
      "position": 11,
      "relation": "order_items",
      "required": true,
      "schema": "public",
      "type": "integer"
    },
    {
      "default_sha256": "8001f2ba79d7ee0ed7c18f82705408c75c1e6f9ac6859477febdad7f5599c099",
      "name": "customization",
      "position": 12,
      "relation": "order_items",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "line_total",
      "position": 13,
      "relation": "order_items",
      "required": true,
      "schema": "public",
      "type": "numeric(12,2)"
    },
    {
      "default_sha256": null,
      "name": "price_version",
      "position": 14,
      "relation": "order_items",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "inventory_restored_at",
      "position": 15,
      "relation": "order_items",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "inventory_restore_reason",
      "position": 16,
      "relation": "order_items",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 17,
      "relation": "order_items",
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
    },
    {
      "default_sha256": null,
      "name": "generation_id",
      "position": 1,
      "relation": "private_results",
      "required": false,
      "schema": "saved_work",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "private_results",
      "required": false,
      "schema": "saved_work",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "state",
      "position": 3,
      "relation": "private_results",
      "required": false,
      "schema": "saved_work",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "object_key",
      "position": 4,
      "relation": "private_results",
      "required": false,
      "schema": "saved_work",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "sha256",
      "position": 5,
      "relation": "private_results",
      "required": false,
      "schema": "saved_work",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "byte_length",
      "position": 6,
      "relation": "private_results",
      "required": false,
      "schema": "saved_work",
      "type": "integer"
    },
    {
      "default_sha256": null,
      "name": "content_type",
      "position": 7,
      "relation": "private_results",
      "required": false,
      "schema": "saved_work",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "expires_at",
      "position": 8,
      "relation": "private_results",
      "required": false,
      "schema": "saved_work",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "created_at",
      "position": 9,
      "relation": "private_results",
      "required": false,
      "schema": "saved_work",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "revoked_at",
      "position": 10,
      "relation": "private_results",
      "required": false,
      "schema": "saved_work",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "storage_identity",
      "position": 11,
      "relation": "private_results",
      "required": false,
      "schema": "saved_work",
      "type": "text"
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
        5
      ],
      "definition_sha256": "712d466667dcf630145eed59d16bd28f0f9935d50cb280929ed629b007325233",
      "name": "designer_delivery_jobs_attempt_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "designer_delivery_jobs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "6de2fee4d2f01470486f82839923a2d19857645508b00426a1843e41da6d5a53",
      "name": "designer_delivery_jobs_copy_json_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "designer_delivery_jobs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "e90afb6441c3b6309d6f4c69ccc579f58de8425eedd7e9d73f05881400ec5487",
      "name": "designer_delivery_jobs_design_version_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.designer_purchase_versions",
      "relation": "designer_delivery_jobs",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8f43d815901f92145bc80152291020ee68f352264ba1b09851ec29ce3dc20a17",
      "name": "designer_delivery_jobs_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "designer_delivery_jobs",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "e05f3025112a573ca6334bcdb8c927b252025aa5dbe3af03875f40fed432ad4d",
      "name": "designer_delivery_jobs_state_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "designer_delivery_jobs",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "designer_delivery_jobs_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "designer_delivery_jobs",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        6,
        5
      ],
      "definition_sha256": "3b9294e2d357952d1d05c5088231fe8441445193946c89e85171dfab9f78e82e",
      "name": "designer_order_deliveries_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "designer_order_deliveries",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "2451920c8c992c5be8c7bc966436007d098c6754fcdf85a51d246d376734a8f8",
      "name": "designer_order_deliveries_order_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.orders",
      "relation": "designer_order_deliveries",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "0c0a29cc5694be13280383154291d78e1e6a2f4bf36064a1b1fa59469f389ed9",
      "name": "designer_order_deliveries_order_item_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.order_items",
      "relation": "designer_order_deliveries",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "a31b30f65a9910add0d838af079377cd65c962de8c62d852a99c4d2814fa3da8",
      "name": "designer_order_deliveries_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "designer_order_deliveries",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "83e9f5892d92022bdcc33e8639c85378fa29bc380a70267e84e34ffde0cb395c",
      "name": "designer_order_deliveries_snapshot_json_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "designer_order_deliveries",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        5,
        4,
        6
      ],
      "definition_sha256": "f0d9c0ef4190e60a73cde38d8766484f29c12e4a636b40040ce036ed02581a06",
      "name": "designer_order_intents_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "designer_order_intents",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6,
        1
      ],
      "definition_sha256": "ebd68dc68ed97b77d268c4c8ecf0d3074a4d8519203a2a87969ed6978b34c859",
      "name": "designer_order_intents_order_id_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1,
        3
      ],
      "referenced_relation": "public.orders",
      "relation": "designer_order_intents",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "3b4c3f271d3cc6ccfb2eba6f751016d303efbb080673ac83e42c0202bfd7ab08",
      "name": "designer_order_intents_payload_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "designer_order_intents",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1,
        2
      ],
      "definition_sha256": "854ca237646c1cd1d6354fb3df8cd3bc83d931e1ed8b8919b7146698d68aea20",
      "name": "designer_order_intents_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "designer_order_intents",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "c2b60a2148388b7ebf680745151827c600864f3b95593a17b268f5b4826ce50b",
      "name": "designer_order_intents_request_fingerprint_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "designer_order_intents",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "ce708c3802cfcb500c5a980b38f5fc108999ea132b4edf064302125f1e2d8b89",
      "name": "designer_order_intents_state_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "designer_order_intents",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "designer_order_intents_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "designer_order_intents",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        9
      ],
      "definition_sha256": "5354403a7fcc0d2efee7468490e36c8e1026916ab4618f644c5f7933d4b03b1c",
      "name": "designer_order_invalidation_code_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "designer_order_intents",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        5,
        9,
        10
      ],
      "definition_sha256": "6344f8bbcc2c209dcb5ef797ae5571968f43072ebbf5cac7b36b51ff6c6702b0",
      "name": "designer_order_invalidation_evidence_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "designer_order_intents",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6,
        5
      ],
      "definition_sha256": "7e3d515054ffc7784ca8d4d1f3c387384c5549f017995d54697ad572f9dec99a",
      "name": "designer_purchase_versions_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "designer_purchase_versions",
      "schema": "public",
      "type": "c",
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
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "designer_purchase_versions_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "designer_purchase_versions",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "2ece9166981f0251faa9fd41029ca5d586b2782c16d376c30a8dbe896d741c0f",
      "name": "designer_purchase_versions_source_json_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "designer_purchase_versions",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2,
        3
      ],
      "definition_sha256": "1c708493ae0b2fcb32ee25de7ac31ed5e1fd1deae601a565581005477403ad3a",
      "name": "designer_purchase_versions_user_id_confirmation_id_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "designer_purchase_versions",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "designer_purchase_versions_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "designer_purchase_versions",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3,
        2,
        6
      ],
      "definition_sha256": "9c15a5f23e6a620563d2351813caafa1dacbbd2db652728a11786136f475420b",
      "name": "designer_item_fulfillment_identity",
      "on_delete": "c",
      "referenced_columns": [
        1,
        2,
        3
      ],
      "referenced_relation": "public.order_fulfillments",
      "relation": "order_items",
      "schema": "public",
      "type": "f",
      "validated": false
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "3aa84302b5677bc76191b672028b8db57cc7e4cef9ed1b8e9afcfce148f13d5b",
      "name": "order_items_fulfillment_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.order_fulfillments",
      "relation": "order_items",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        13
      ],
      "definition_sha256": "e643dd32664a1fab57f4ec8d4769ac572f51c08d3ba459fbf2e7fee3e591c588",
      "name": "order_items_line_total_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "order_items",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "9692199d3eaeca1126a50a6c3c49f8d52bb248062457e654c9a3a291d08c66e5",
      "name": "order_items_order_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.orders",
      "relation": "order_items",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "order_items_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "order_items",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "2eb14d03694738d7777075b2b26f86ee56457e6ce9f86e4d183f6466cbf586e4",
      "name": "order_items_product_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.products",
      "relation": "order_items",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        11
      ],
      "definition_sha256": "67ec8fc325ae09219c6be52382ac53a721c0777c29870f97a0267c4adfc096ae",
      "name": "order_items_quantity_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "order_items",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "943e4f857fc6cf378afe87a8b4437a23253cdd3c810673fcb970e95a009361b4",
      "name": "order_items_store_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.stores",
      "relation": "order_items",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        10
      ],
      "definition_sha256": "96b4e160c10c852eaa9a63fb085720978db43a425d5c62c94cd77d06bd4ee0a1",
      "name": "order_items_unit_price_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "order_items",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "d72d880c265fd20f217ea2ac26321698ec111a87d91cc8a7e0e30490d9ce0089",
      "name": "order_items_variant_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.product_variants",
      "relation": "order_items",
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
      "function": "guard_designer_delivery_job",
      "function_sha256": "b1d5ffdaa409dd15fd8bbd384e64f3c380f1a0b752c0fbe07a467c3fd31d0afa",
      "name": "designer_delivery_job_guard",
      "relation": "designer_delivery_jobs",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "8652c83d83cfc54057f1bb19e8995aafc0a5d9396f17869a9288312999a3d59b"
    },
    {
      "enabled": "O",
      "function": "guard_designer_order_delivery",
      "function_sha256": "2bc9effab15b9c11cf798a910561d58052f7277fcc0650a051f00335491ef19d",
      "name": "designer_order_delivery_guard",
      "relation": "designer_order_deliveries",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "c26c98921fd7d8d94274636e68d08c9012ea6b6a5b21d931a6e8b09d1d461599"
    },
    {
      "enabled": "O",
      "function": "guard_designer_order_intent",
      "function_sha256": "498e8284d00f71f5c89d6c4d29946d2cf4e662ac37727b35050ed9c3ebc2b29c",
      "name": "designer_order_intent_guard",
      "relation": "designer_order_intents",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "8c04d47608fbf62090e69b5b26802baaa359e21512a86fc30eac3fc598a8b052"
    },
    {
      "enabled": "O",
      "function": "guard_designer_purchase_version",
      "function_sha256": "2125b544380870510ab6262a6b51e65da3553c76c189274e56b8ce57ddec6414",
      "name": "designer_purchase_version_guard",
      "relation": "designer_purchase_versions",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "22359789d24d39bf182e78a46060964beb2e918cc457fccacecd4c82f88dfe23"
    },
    {
      "enabled": "O",
      "function": "guard_bound_designer_order_item",
      "function_sha256": "bf219918e9e4d6439f7f8854bebdfacb5ec1ce473c7191adb86161eb537216a8",
      "name": "designer_bound_order_item_guard",
      "relation": "order_items",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "7966a5e10e7785b131ce94792b4d94196ad28933f19ab6603769854c8f5d5ab6"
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
      "name": "designer_delivery_job_owner",
      "permissive": true,
      "relation": "designer_delivery_jobs",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "dd8b7adf2dae618a22ced26fc75f6828e8881e3aebec7a28ce6dbc8cca791a3f",
      "name": "designer_purchase_version_owner",
      "permissive": true,
      "relation": "designer_purchase_versions",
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
      "definition_sha256": "e90afb6441c3b6309d6f4c69ccc579f58de8425eedd7e9d73f05881400ec5487",
      "name": "designer_delivery_jobs_design_version_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.designer_purchase_versions",
      "relation": "designer_delivery_jobs",
      "schema": "public",
      "type": "f",
      "validated": true
    }
  ]
} as const;
