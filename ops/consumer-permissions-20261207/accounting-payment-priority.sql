-- The payment repository checks the priority window even for ordinary products.
-- Keep active windows visible so a missing reservation always denies priority.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '20s';

DO $preflight$
DECLARE
  worker oid := 'ido_alipay_accounting'::regrole;
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_roles WHERE oid=worker AND rolcanlogin
      AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)
  ) OR EXISTS (SELECT FROM pg_auth_members WHERE member=worker)
    OR EXISTS (
      SELECT FROM pg_class WHERE oid IN ('public.crowdfunding_campaigns'::regclass,
        'public.crowdfunding_reservations'::regclass)
        AND (NOT relrowsecurity OR relowner=worker OR has_table_privilege(worker,oid,'SELECT,DELETE,TRUNCATE')
          OR has_any_column_privilege(worker,oid,'INSERT,UPDATE,REFERENCES'))
    ) OR EXISTS (
      SELECT FROM pg_policy WHERE polrelid IN ('public.crowdfunding_campaigns'::regclass,
        'public.crowdfunding_reservations'::regclass) AND polroles && ARRAY[0::oid,worker]
        AND polname NOT IN ('ido_accounting_active_priority','ido_accounting_order_reservation')
    )
  THEN RAISE EXCEPTION 'Unexpected accounting role or crowdfunding access'; END IF;
END
$preflight$;

DROP POLICY IF EXISTS ido_accounting_active_priority ON public.crowdfunding_campaigns;
CREATE POLICY ido_accounting_active_priority ON public.crowdfunding_campaigns
  FOR SELECT TO ido_alipay_accounting
  USING (status='priced' AND priority_until>statement_timestamp());

DROP POLICY IF EXISTS ido_accounting_order_reservation ON public.crowdfunding_reservations;
CREATE POLICY ido_accounting_order_reservation ON public.crowdfunding_reservations
  FOR SELECT TO ido_alipay_accounting
  USING (user_id=nullif(current_setting('app.account_id',true),'')::uuid AND quantity>0
    AND EXISTS (
      SELECT 1 FROM public.crowdfunding_campaigns c
      JOIN public.order_items i ON i.product_id=c.product_id
      JOIN public.orders o ON o.id=i.order_id
      WHERE c.id=crowdfunding_reservations.campaign_id AND o.user_id=crowdfunding_reservations.user_id
        AND o.status='pending_payment' AND o.payment_status='unpaid' AND o.payment_due_at>statement_timestamp()
    ));

GRANT SELECT (id,product_id,status,priority_until) ON public.crowdfunding_campaigns TO ido_alipay_accounting;
GRANT SELECT (campaign_id,user_id,quantity) ON public.crowdfunding_reservations TO ido_alipay_accounting;
COMMIT;
