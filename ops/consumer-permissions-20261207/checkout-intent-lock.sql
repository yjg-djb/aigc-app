-- Run after installing the designer invalidation trigger and the consumer checkout role.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
    WHERE p.oid = 'ido_consumer_checkout.place(jsonb,uuid,text)'::regprocedure
      AND p.prosecdef AND r.rolname = 'ido_consumer_checkout_owner'
      AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls)
      AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE roleid = r.oid OR member = r.oid)
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = 'public.designer_order_intents'::regclass
    WHERE t.tgrelid = 'public.orders'::regclass AND t.tgenabled = 'O'
      AND t.tgfoid = 'designer_order_invalidation.guard_order()'::regprocedure
      AND c.relrowsecurity AND c.relowner <> 'ido_consumer_checkout_owner'::regrole
  ) THEN RAISE EXCEPTION 'Checkout guard prerequisites differ'; END IF;
END $$;

-- The existing guard uses SELECT ... FOR UPDATE. PostgreSQL requires UPDATE on
-- one column to lock a row. The identity column is immutable and WITH CHECK
-- prevents this role from writing even its original value.
GRANT SELECT (user_id, idempotency_key, state), UPDATE (user_id)
  ON public.designer_order_intents TO ido_consumer_checkout_owner;
DROP POLICY IF EXISTS ido_checkout_guard_read ON public.designer_order_intents;
CREATE POLICY ido_checkout_guard_read ON public.designer_order_intents
  FOR SELECT TO ido_consumer_checkout_owner
  USING (user_id = nullif(current_setting('app.account_id', true), '')::uuid);
DROP POLICY IF EXISTS ido_checkout_guard_lock ON public.designer_order_intents;
CREATE POLICY ido_checkout_guard_lock ON public.designer_order_intents
  FOR UPDATE TO ido_consumer_checkout_owner
  USING (user_id = nullif(current_setting('app.account_id', true), '')::uuid)
  WITH CHECK (false);
COMMIT;
