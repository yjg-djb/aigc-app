\set ON_ERROR_STOP on
BEGIN;
-- The existing store order view already checks the active registered account, realm and store.
CREATE OR REPLACE VIEW ido_store_book.after_sale_cases WITH (security_barrier=true) AS
SELECT a.id, a.request_no, a.order_id, a.fulfillment_id, a.request_type, a.status, a.reason, a.reason_code,
       a.requested_amount::double precision AS requested_amount,
       a.approved_amount::double precision AS approved_amount,
       a.version, a.created_at, a.updated_at, a.response_due_at, a.return_due_at, a.refund_due_at,
       a.refund_confirmed_at, a.resolved_at, f.store_name, f.status AS fulfillment_status
FROM public.after_sale_requests a
JOIN ido_store_book.order_fulfillments f
  ON f.id = a.fulfillment_id AND f.order_id = a.order_id AND f.store_id = a.store_id;
REVOKE ALL ON ido_store_book.after_sale_cases FROM PUBLIC;
GRANT SELECT ON ido_store_book.after_sale_cases TO :"management_role";
COMMIT;
