// Fixed subset of the supplied 2026-11-01 read-only, zero-business-row observation.
export const accountCaseRelations=[
  "public.after_sale_requests",
  "public.after_sale_events",
  "public.after_sale_idempotency",
  "public.after_sale_messages",
  "public.after_sale_message_reads",
  "public.after_sale_message_read_authority",
  "public.content_reports",
  "public.content_moderation_appeals",
  "public.content_moderation_events"
] as const;
export const accountCaseSourceCatalog={
  "relations": [
    {
      "force_rls": false,
      "kind": "r",
      "name": "after_sale_events",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "after_sale_idempotency",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "after_sale_message_read_authority",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "after_sale_message_reads",
      "rls": false,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "after_sale_messages",
      "rls": true,
      "schema": "public"
    },
    {
      "force_rls": false,
      "kind": "r",
      "name": "after_sale_requests",
      "rls": true,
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
      "name": "content_reports",
      "rls": false,
      "schema": "public"
    }
  ],
  "columns": [
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "after_sale_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "request_id",
      "position": 2,
      "relation": "after_sale_events",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "actor_id",
      "position": 3,
      "relation": "after_sale_events",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "actor_role",
      "position": 4,
      "relation": "after_sale_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "action",
      "position": 5,
      "relation": "after_sale_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "from_status",
      "position": 6,
      "relation": "after_sale_events",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "to_status",
      "position": 7,
      "relation": "after_sale_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "676219f025870b893c0df8670464cfdae5f5cc073c6c44841e35f1805c6b81ce",
      "name": "note",
      "position": 8,
      "relation": "after_sale_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "8001f2ba79d7ee0ed7c18f82705408c75c1e6f9ac6859477febdad7f5599c099",
      "name": "evidence",
      "position": 9,
      "relation": "after_sale_events",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "source_event_key",
      "position": 10,
      "relation": "after_sale_events",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 11,
      "relation": "after_sale_events",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "actor_id",
      "position": 1,
      "relation": "after_sale_idempotency",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "scope",
      "position": 2,
      "relation": "after_sale_idempotency",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "idempotency_key",
      "position": 3,
      "relation": "after_sale_idempotency",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "request_fingerprint",
      "position": 4,
      "relation": "after_sale_idempotency",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "response_id",
      "position": 5,
      "relation": "after_sale_idempotency",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "response_payload",
      "position": 6,
      "relation": "after_sale_idempotency",
      "required": false,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 7,
      "relation": "after_sale_idempotency",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "request_id",
      "position": 1,
      "relation": "after_sale_message_read_authority",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "after_sale_message_read_authority",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "reader_role",
      "position": 3,
      "relation": "after_sale_message_read_authority",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "last_read_message_id",
      "position": 4,
      "relation": "after_sale_message_read_authority",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "last_read_message_created_at",
      "position": 5,
      "relation": "after_sale_message_read_authority",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 6,
      "relation": "after_sale_message_read_authority",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "request_id",
      "position": 1,
      "relation": "after_sale_message_reads",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 2,
      "relation": "after_sale_message_reads",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "last_read_at",
      "position": 3,
      "relation": "after_sale_message_reads",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "after_sale_messages",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "request_id",
      "position": 2,
      "relation": "after_sale_messages",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "sender_id",
      "position": 3,
      "relation": "after_sale_messages",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "sender_role",
      "position": 4,
      "relation": "after_sale_messages",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "audience",
      "position": 5,
      "relation": "after_sale_messages",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "body",
      "position": 6,
      "relation": "after_sale_messages",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "3fad7390b7bffb3cf2f50703d5e74be1cd9c8738608b6702cfea68f9d98e02bb",
      "name": "attachments",
      "position": 7,
      "relation": "after_sale_messages",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "source_event_key",
      "position": 8,
      "relation": "after_sale_messages",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 9,
      "relation": "after_sale_messages",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "eea9a3e7c2abe43835e2a6fdf92a7d1e6f145ad6dfbfd243fc5d395e5b390a33",
      "name": "id",
      "position": 1,
      "relation": "after_sale_requests",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "request_no",
      "position": 2,
      "relation": "after_sale_requests",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "order_id",
      "position": 3,
      "relation": "after_sale_requests",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "fulfillment_id",
      "position": 4,
      "relation": "after_sale_requests",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "order_item_id",
      "position": 5,
      "relation": "after_sale_requests",
      "required": false,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "user_id",
      "position": 6,
      "relation": "after_sale_requests",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "store_id",
      "position": 7,
      "relation": "after_sale_requests",
      "required": true,
      "schema": "public",
      "type": "uuid"
    },
    {
      "default_sha256": null,
      "name": "request_type",
      "position": 8,
      "relation": "after_sale_requests",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "4110ad009b9b1b0b2181f1b6405eaddb8051d84bb5f28ec183dfc910ec2f5bde",
      "name": "status",
      "position": 9,
      "relation": "after_sale_requests",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "reason_code",
      "position": 10,
      "relation": "after_sale_requests",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "reason",
      "position": 11,
      "relation": "after_sale_requests",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "requested_amount",
      "position": 12,
      "relation": "after_sale_requests",
      "required": true,
      "schema": "public",
      "type": "numeric(12,2)"
    },
    {
      "default_sha256": null,
      "name": "approved_amount",
      "position": 13,
      "relation": "after_sale_requests",
      "required": false,
      "schema": "public",
      "type": "numeric(12,2)"
    },
    {
      "default_sha256": "8001f2ba79d7ee0ed7c18f82705408c75c1e6f9ac6859477febdad7f5599c099",
      "name": "consumer_evidence",
      "position": 14,
      "relation": "after_sale_requests",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": "676219f025870b893c0df8670464cfdae5f5cc073c6c44841e35f1805c6b81ce",
      "name": "merchant_response",
      "position": 15,
      "relation": "after_sale_requests",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "676219f025870b893c0df8670464cfdae5f5cc073c6c44841e35f1805c6b81ce",
      "name": "platform_decision",
      "position": 16,
      "relation": "after_sale_requests",
      "required": true,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": "8001f2ba79d7ee0ed7c18f82705408c75c1e6f9ac6859477febdad7f5599c099",
      "name": "return_address",
      "position": 17,
      "relation": "after_sale_requests",
      "required": true,
      "schema": "public",
      "type": "jsonb"
    },
    {
      "default_sha256": null,
      "name": "return_tracking_carrier",
      "position": 18,
      "relation": "after_sale_requests",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "return_tracking_no",
      "position": 19,
      "relation": "after_sale_requests",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "return_shipped_at",
      "position": 20,
      "relation": "after_sale_requests",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "return_received_at",
      "position": 21,
      "relation": "after_sale_requests",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "inspection_note",
      "position": 22,
      "relation": "after_sale_requests",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "inspected_at",
      "position": 23,
      "relation": "after_sale_requests",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "replacement_tracking_carrier",
      "position": 24,
      "relation": "after_sale_requests",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "replacement_tracking_no",
      "position": 25,
      "relation": "after_sale_requests",
      "required": false,
      "schema": "public",
      "type": "text"
    },
    {
      "default_sha256": null,
      "name": "replacement_shipped_at",
      "position": 26,
      "relation": "after_sale_requests",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "response_due_at",
      "position": 27,
      "relation": "after_sale_requests",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "return_due_at",
      "position": 28,
      "relation": "after_sale_requests",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "refund_due_at",
      "position": 29,
      "relation": "after_sale_requests",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "refund_requested_at",
      "position": 30,
      "relation": "after_sale_requests",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "refund_confirmed_at",
      "position": 31,
      "relation": "after_sale_requests",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": null,
      "name": "resolved_at",
      "position": 32,
      "relation": "after_sale_requests",
      "required": false,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b",
      "name": "version",
      "position": 33,
      "relation": "after_sale_requests",
      "required": true,
      "schema": "public",
      "type": "bigint"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "created_at",
      "position": 34,
      "relation": "after_sale_requests",
      "required": true,
      "schema": "public",
      "type": "timestamp with time zone"
    },
    {
      "default_sha256": "28a4dae0461e17af56e979c2095abfbe0bfc45fe9ca8abf3144338a518a1bb8f",
      "name": "updated_at",
      "position": 35,
      "relation": "after_sale_requests",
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
    }
  ],
  "constraints": [
    {
      "columns": [
        3
      ],
      "definition_sha256": "ff0d431457208086713876af7b1fc1bc1a12a1c36268df0904d307f7e5af6e5f",
      "name": "after_sale_events_actor_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "after_sale_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "after_sale_events_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "after_sale_events",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "bd2512b46105917bf4bebacb77e18cc35f6dfae7efffcfcd0957d4b6cd15ff8f",
      "name": "after_sale_events_request_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.after_sale_requests",
      "relation": "after_sale_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        10
      ],
      "definition_sha256": "90f4c9bfda6c0c9b3e04b4de9a35baf82973cd3fef9772f242eeb920ade739f9",
      "name": "after_sale_events_source_event_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "after_sale_events",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "dc1afeacd0c8a785190fb00c5ee41b842f99399669b5ffd3c710df0ebf7c2774",
      "name": "after_sale_idempotency_actor_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "after_sale_idempotency",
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
      "definition_sha256": "f3ca3017506bdd0c01029a142f1a4bd29318b5e49f56fb6a84ee86a5fb84e174",
      "name": "after_sale_idempotency_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "after_sale_idempotency",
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
      "definition_sha256": "a9bc23736cf5cf8a7468ac9593791874214d7f5ea20120d45d9f25981160dc8f",
      "name": "after_sale_message_read_authority_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "after_sale_message_read_authority",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "e067390ff6b86bed8e4a14c022bdcdc689ee10f8ab01798a6ceceb71b382acb7",
      "name": "after_sale_message_read_authority_reader_role_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "after_sale_message_read_authority",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "f12557cc320af2a3890fecdd09a211d69652c5361c0027fbd01e7a30f37f3827",
      "name": "after_sale_message_read_authority_request_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.after_sale_requests",
      "relation": "after_sale_message_read_authority",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "after_sale_message_read_authority_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "after_sale_message_read_authority",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1,
        2
      ],
      "definition_sha256": "bb2edbcc3a39d5b6ace9bb48a668e8feadcf9f474a95c7e07d80f4219a62a6b0",
      "name": "after_sale_message_reads_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "after_sale_message_reads",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "f12557cc320af2a3890fecdd09a211d69652c5361c0027fbd01e7a30f37f3827",
      "name": "after_sale_message_reads_request_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.after_sale_requests",
      "relation": "after_sale_message_reads",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "21eb596b9dd135cc0b56bdc60802a5246083afb8676e0c0badc9bc7f51a10393",
      "name": "after_sale_message_reads_user_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "after_sale_message_reads",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "fea751ced1b13fbbbf49e58cbf723286855f202ad39ba6370dd636473445f3d7",
      "name": "after_sale_messages_audience_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "after_sale_messages",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "after_sale_messages_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "after_sale_messages",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "bd2512b46105917bf4bebacb77e18cc35f6dfae7efffcfcd0957d4b6cd15ff8f",
      "name": "after_sale_messages_request_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.after_sale_requests",
      "relation": "after_sale_messages",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "4a83190d812a97dc0ce9b2f0da60456a47a48623eedcf1e250fb90781798f085",
      "name": "after_sale_messages_sender_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "after_sale_messages",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "90f4c9bfda6c0c9b3e04b4de9a35baf82973cd3fef9772f242eeb920ade739f9",
      "name": "after_sale_messages_source_event_key_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "after_sale_messages",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        4
      ],
      "definition_sha256": "25c0c3507d5ed9f5b31bf0a94a573cf55404fb91ae110a01cee04daeb4ba7a90",
      "name": "after_sale_requests_fulfillment_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.order_fulfillments",
      "relation": "after_sale_requests",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "2451920c8c992c5be8c7bc966436007d098c6754fcdf85a51d246d376734a8f8",
      "name": "after_sale_requests_order_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.orders",
      "relation": "after_sale_requests",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        5
      ],
      "definition_sha256": "cffa939350e923ee5bf644fae84929ade1841a49b0593e70271295197abe704f",
      "name": "after_sale_requests_order_item_id_fkey",
      "on_delete": "n",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.order_items",
      "relation": "after_sale_requests",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",
      "name": "after_sale_requests_pkey",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "after_sale_requests",
      "schema": "public",
      "type": "p",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "be9edcddbc6fd0f8a4a3e12358e1db1185917365215351e5528fa0f169d1f805",
      "name": "after_sale_requests_request_no_key",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "after_sale_requests",
      "schema": "public",
      "type": "u",
      "validated": true
    },
    {
      "columns": [
        8
      ],
      "definition_sha256": "0ba14cde72a2465f519aca2ab64640a843d6abe52f212cad7243dabe64d06ba1",
      "name": "after_sale_requests_request_type_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "after_sale_requests",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        12
      ],
      "definition_sha256": "43c7aeaf39d100476d54e384ecd93a7455e018e7757e04d6e4f9eb58bde145f9",
      "name": "after_sale_requests_requested_amount_check",
      "on_delete": " ",
      "referenced_columns": null,
      "referenced_relation": "-",
      "relation": "after_sale_requests",
      "schema": "public",
      "type": "c",
      "validated": true
    },
    {
      "columns": [
        7
      ],
      "definition_sha256": "943e4f857fc6cf378afe87a8b4437a23253cdd3c810673fcb970e95a009361b4",
      "name": "after_sale_requests_store_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.stores",
      "relation": "after_sale_requests",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        6
      ],
      "definition_sha256": "e0418749fe62ef3bb3d2c4be194b3e7a39b5875ed81405246b8faa575cc69483",
      "name": "after_sale_requests_user_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.profiles",
      "relation": "after_sale_requests",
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
    }
  ],
  "triggers": [
    {
      "enabled": "O",
      "function": "prevent_financial_evidence_mutation",
      "function_sha256": "d5f7f595a401c29a2b4c663ae4daf119b3170fcfab1b449123c9fe45d4fcf33c",
      "name": "after_sale_events_immutable",
      "relation": "after_sale_events",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "8921bf03942960906b50ba34f3d3d6381b4fe61cabe992f6bcb39b30ac804501"
    },
    {
      "enabled": "O",
      "function": "validate_after_sale_message_read_target",
      "function_sha256": "2ad4ad7fb7471578cc025fc48ac0cc0ee1dcb9041118cc61af932e824393681b",
      "name": "after_sale_message_read_authority_exact_target",
      "relation": "after_sale_message_read_authority",
      "schema": "public",
      "security_definer": false,
      "trigger_sha256": "500ae7de5b4badf6507895538ad903d092f3cc93605faa6de254f9d6a8bf0c9c"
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
    }
  ],
  "policies": [
    {
      "command": "*",
      "expression_sha256": "0a69bc003b64230eb02353c114ea4c71360fe44531c49af7ec9c56ce40b26e65",
      "name": "after_sale_messages_participant",
      "permissive": true,
      "relation": "after_sale_messages",
      "roles": [
        "0"
      ],
      "schema": "public"
    },
    {
      "command": "*",
      "expression_sha256": "20525ddaf45a0ad5ef751a07da3068702e0dbc99bec33b414d0bf107547a7b06",
      "name": "after_sale_requests_owner",
      "permissive": true,
      "relation": "after_sale_requests",
      "roles": [
        "0"
      ],
      "schema": "public"
    }
  ],
  "incoming": [
    {
      "columns": [
        2
      ],
      "definition_sha256": "bd2512b46105917bf4bebacb77e18cc35f6dfae7efffcfcd0957d4b6cd15ff8f",
      "name": "after_sale_events_request_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.after_sale_requests",
      "relation": "after_sale_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "f12557cc320af2a3890fecdd09a211d69652c5361c0027fbd01e7a30f37f3827",
      "name": "after_sale_message_read_authority_request_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.after_sale_requests",
      "relation": "after_sale_message_read_authority",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        1
      ],
      "definition_sha256": "f12557cc320af2a3890fecdd09a211d69652c5361c0027fbd01e7a30f37f3827",
      "name": "after_sale_message_reads_request_id_fkey",
      "on_delete": "c",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.after_sale_requests",
      "relation": "after_sale_message_reads",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "bd2512b46105917bf4bebacb77e18cc35f6dfae7efffcfcd0957d4b6cd15ff8f",
      "name": "after_sale_messages_request_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.after_sale_requests",
      "relation": "after_sale_messages",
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
        3
      ],
      "definition_sha256": "c96a02fadaebe29025571b95b94a5003368f4df97cc8fbe32d62640539fa2e8a",
      "name": "payment_refund_events_after_sale_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.after_sale_requests",
      "relation": "payment_refund_events",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        2
      ],
      "definition_sha256": "c96a02fadaebe29025571b95b94a5003368f4df97cc8fbe32d62640539fa2e8a",
      "name": "payment_refund_inventory_effects_after_sale_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.after_sale_requests",
      "relation": "payment_refund_inventory_effects",
      "schema": "public",
      "type": "f",
      "validated": true
    },
    {
      "columns": [
        3
      ],
      "definition_sha256": "c96a02fadaebe29025571b95b94a5003368f4df97cc8fbe32d62640539fa2e8a",
      "name": "payment_refunds_after_sale_id_fkey",
      "on_delete": "r",
      "referenced_columns": [
        1
      ],
      "referenced_relation": "public.after_sale_requests",
      "relation": "payment_refunds",
      "schema": "public",
      "type": "f",
      "validated": true
    }
  ]
} as const;
