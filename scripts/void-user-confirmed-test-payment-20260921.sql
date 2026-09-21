-- One explicitly user-confirmed historical test attempt. Not a provider fact.
-- Run only after verifying the staging database/runtime binding.
BEGIN;
SET LOCAL statement_timeout='8s';
SET LOCAL lock_timeout='2s';
SET LOCAL idle_in_transaction_session_timeout='10s';
SET LOCAL search_path=pg_catalog,public;
DO $cleanup$
DECLARE
  p public.payments%ROWTYPE;
  o public.orders%ROWTYPE;
  j public.payment_query_jobs%ROWTYPE;
  changed integer;
  audit_key constant text := 'user_test_void_20260921_v1';
BEGIN
  SELECT * INTO STRICT p FROM public.payments
    WHERE md5(id::text)='54f663c73ef9c3734391ac38e5006816' FOR UPDATE;
  SELECT * INTO STRICT o FROM public.orders WHERE id=p.order_id FOR UPDATE;
  SELECT * INTO STRICT j FROM public.payment_query_jobs WHERE payment_id=p.id FOR UPDATE;
  IF p.provider IS DISTINCT FROM 'alipay' OR p.status IS DISTINCT FROM 'pending'
    OR p.created_at IS DISTINCT FROM '2026-09-12T11:16:37.439606Z'::timestamptz
    OR p.updated_at IS DISTINCT FROM '2026-09-12T11:16:37.445664Z'::timestamptz
    OR p.provider_payment_id IS NULL OR p.completed_at IS NOT NULL
    OR p.provider_expires_at IS DISTINCT FROM '2026-09-12T11:39:00Z'::timestamptz
    OR jsonb_typeof(p.metadata) IS DISTINCT FROM 'object' OR p.metadata ? audit_key
    OR o.status IS DISTINCT FROM 'cancelled' OR o.payment_status IS DISTINCT FROM 'unpaid'
    OR o.payment_anomaly IS NOT NULL OR o.payment_due_at IS NULL OR o.payment_due_at>=now()
    OR j.status IS DISTINCT FROM 'dead_letter' OR j.attempt_count IS DISTINCT FROM 8
    OR j.max_attempts IS DISTINCT FROM 8 OR j.last_outcome IS NOT NULL
    OR j.last_error_code IS DISTINCT FROM 'ALIPAY_ORDER_QUERY_UNCONFIRMED'
    OR j.updated_at IS DISTINCT FROM '2026-09-12T12:18:13.273401Z'::timestamptz
    OR EXISTS(SELECT 1 FROM public.payment_refunds WHERE payment_id=p.id)
    OR EXISTS(SELECT 1 FROM public.payment_provider_events WHERE payment_id=p.id)
  THEN RAISE EXCEPTION 'TEST_VOID_TARGET_CHANGED'; END IF;
  UPDATE public.payments SET status='failed',failure_code='USER_CONFIRMED_TEST_VOID',
    completed_at=transaction_timestamp(),updated_at=transaction_timestamp(),
    metadata=metadata || jsonb_build_object(audit_key,jsonb_build_object(
      'operation','user-confirmed-test-void-20260921-v1',
      'reason','User explicitly confirmed this historical Alipay record was their test and requested cleanup.',
      'providerOutcome','not_asserted','recordedAt',transaction_timestamp(),
      'before',jsonb_build_object('status',p.status,'failure_code',p.failure_code,
        'completed_at',p.completed_at,'updated_at',p.updated_at),
      'beforeMetadataMd5',md5(p.metadata::text)))
    WHERE id=p.id;
  GET DIAGNOSTICS changed=ROW_COUNT;
  IF changed<>1 THEN RAISE EXCEPTION 'TEST_VOID_COUNT_INVALID'; END IF;
END $cleanup$;
COMMIT;
-- This output is after COMMIT. If the connection is lost, inspect; do not replay.
SELECT json_build_object('operation','user-confirmed-test-void-20260921-v1',
  'status',p.status,'failureCode',p.failure_code,'auditSaved',p.metadata ? 'user_test_void_20260921_v1',
  'orderStatus',o.status,'orderPaymentStatus',o.payment_status,
  'pendingPayments',(SELECT count(*) FROM public.payments WHERE status='pending'))
FROM public.payments p JOIN public.orders o ON o.id=p.order_id
WHERE md5(p.id::text)='54f663c73ef9c3734391ac38e5006816';
