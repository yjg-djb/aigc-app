SELECT json_build_object(
 'pending',(SELECT count(*) FROM public.payments WHERE status='pending'),
 'matchesPriorExpiryFilter',(SELECT count(*) FROM public.payments p JOIN public.orders o ON o.id=p.order_id
  WHERE p.status='pending' AND o.status='cancelled' AND o.payment_status='unpaid'
  AND p.provider_expires_at IS NOT NULL AND p.provider_expires_at < current_timestamp - interval '1 hour'
  AND o.payment_due_at IS NOT NULL AND o.payment_due_at < current_timestamp - interval '1 hour'
  AND NOT EXISTS(SELECT 1 FROM public.payment_query_jobs j WHERE j.payment_id=p.id
   AND j.status IN('scheduled','leased','retry_wait','processing','running'))));
