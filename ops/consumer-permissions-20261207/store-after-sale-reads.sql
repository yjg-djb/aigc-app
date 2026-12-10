\set ON_ERROR_STOP on
BEGIN;
-- The existing store order view already checks the active registered account, realm and store.
CREATE OR REPLACE VIEW ido_store_book.after_sale_cases WITH (security_barrier=true) AS
SELECT a.id, a.request_no, a.order_id, a.fulfillment_id, a.request_type, a.status, a.reason, a.reason_code,
       a.requested_amount::double precision AS requested_amount,
       a.approved_amount::double precision AS approved_amount,
       a.version, a.created_at, a.updated_at, a.response_due_at, a.return_due_at, a.refund_due_at,
       a.refund_confirmed_at, a.resolved_at, f.store_name, f.status AS fulfillment_status,
       o.order_no, bp.display_name AS buyer_name,
       (SELECT oi.product_name FROM public.order_items oi WHERE oi.fulfillment_id = f.id ORDER BY oi.id LIMIT 1) AS product_name,
       (SELECT oi.product_image FROM public.order_items oi WHERE oi.fulfillment_id = f.id ORDER BY oi.id LIMIT 1) AS product_image,
       a.return_tracking_carrier, a.return_tracking_no, a.merchant_response, a.platform_decision, a.return_address,
       EXISTS(SELECT 1 FROM public.store_settlement_entries se WHERE se.source_event_key = 'sale:' || a.fulfillment_id::text) AS is_settled,
       a.inspection_note, a.replacement_tracking_carrier, a.replacement_tracking_no
FROM public.after_sale_requests a
JOIN ido_store_book.order_fulfillments f
  ON f.id = a.fulfillment_id AND f.order_id = a.order_id AND f.store_id = a.store_id
JOIN public.orders o ON o.id = a.order_id
LEFT JOIN public.profiles bp ON bp.id = a.user_id
WHERE coalesce(a.consumer_evidence->>'_awaiting_initial_evidence', 'false') <> 'true';
REVOKE ALL ON ido_store_book.after_sale_cases FROM PUBLIC;
GRANT SELECT ON ido_store_book.after_sale_cases TO :"management_role";
COMMIT;
