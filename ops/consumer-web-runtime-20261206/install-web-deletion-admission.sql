\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.admission_web', :'web_role', true),set_config('ido.admission_db', :'expected_db', true) \gset
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(hashtextextended('ido-web-deletion-admission-v1',0));
DO $guard$
DECLARE target_role text:=current_setting('ido.admission_web'); marker text:='ido-deletion-admission-v1:'||target_role;
BEGIN
  IF current_database()<>current_setting('ido.admission_db') OR NOT EXISTS (
    SELECT 1 FROM account_deletion_runtime.binding b JOIN pg_roles r ON r.rolname=b.web
      WHERE b.web=target_role::name AND r.rolcanlogin AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
      AND NOT EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=r.oid))
  THEN RAISE EXCEPTION 'Validated, database-bound Web login required'; END IF;
  IF EXISTS (SELECT 1 FROM pg_class c WHERE c.oid IN ('public.account_action_idempotency'::regclass,'public.account_security_events'::regclass,
    'public.profiles'::regclass,'public.account_deletion_requests'::regclass)
    AND (has_any_column_privilege(target_role,c.oid,'INSERT,UPDATE') OR has_table_privilege(target_role,c.oid,'DELETE,TRUNCATE,TRIGGER'))) OR
    EXISTS (SELECT 1 FROM pg_class c WHERE c.oid IN ('public.account_action_idempotency'::regclass,'public.account_security_events'::regclass)
      AND has_any_column_privilege(target_role,c.oid,'SELECT'))
  THEN RAISE EXCEPTION 'Raw Web privileges conflict with deletion admission'; END IF;
  IF to_regnamespace('ido_web_deletion') IS NULL THEN
    CREATE SCHEMA ido_web_deletion;
    EXECUTE format('COMMENT ON SCHEMA ido_web_deletion IS %L',marker);
  ELSIF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname='ido_web_deletion'
    AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')=marker) THEN
    RAISE EXCEPTION 'Unexpected existing deletion admission schema';
  END IF;
END
$guard$;
REVOKE ALL ON SCHEMA ido_web_deletion FROM PUBLIC;

CREATE OR REPLACE FUNCTION ido_web_deletion.transition(p_action text,p_key uuid,p_request uuid,p_version bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET row_security=off SET lock_timeout='3s' AS $operation$
DECLARE
  account uuid:=nullif(current_setting('app.account_id',true),'')::uuid;
  expected_issuer text:=nullif(current_setting('app.identity_issuer',true),'');
  expected_subject text:=nullif(current_setting('app.identity_subject',true),'');
  state text; receipt jsonb; previous record; changed record; fingerprint text;
  subject_digest text; signed_input text; event_type text; event_body jsonb;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM account_deletion_runtime.binding b WHERE b.web=session_user::name)
    OR account IS NULL OR expected_issuer IS NULL OR expected_subject IS NULL OR p_key IS NULL THEN RAISE EXCEPTION 'ACCOUNT_IDENTITY_CONFLICT'; END IF;
  IF p_action='deletion.request' AND p_request IS NULL AND p_version IS NULL THEN
    signed_input:='{"cooling_off_days":7}';
  ELSIF p_action='deletion.cancel' AND p_request IS NOT NULL AND p_version>=1 THEN
    signed_input:='{"request_id":'||to_json(p_request)::text||',"expected_version":'||p_version::text||'}';
  ELSE RAISE EXCEPTION 'ACCOUNT_DELETION_INVALID_ACTION'; END IF;
  fingerprint:=encode(sha256(convert_to(signed_input,'UTF8')),'hex');
  subject_digest:=encode(sha256(convert_to(account::text,'UTF8')),'hex');

  PERFORM pg_advisory_xact_lock(hashtextextended(account::text||':'||p_action||':'||p_key::text,0));
  SELECT p.account_status INTO state FROM public.profiles p WHERE p.id=account AND p.account_domain='consumer'
    AND p.identity_issuer=expected_issuer AND p.identity_subject=expected_subject FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_IDENTITY_CONFLICT'; END IF;
  SELECT r.request_fingerprint,r.response_payload INTO previous FROM public.account_action_idempotency r
    WHERE r.user_id=account AND r.action=p_action AND r.idempotency_key=p_key;
  IF FOUND THEN
    IF previous.request_fingerprint<>fingerprint THEN RAISE EXCEPTION 'ACCOUNT_IDEMPOTENCY_CONFLICT'; END IF;
    -- Only the six public receipt fields are returned, including for pre-existing idempotency records.
    SELECT jsonb_object_agg(k,previous.response_payload->k) INTO receipt FROM unnest(ARRAY['id','status','version','requested_at','scheduled_for','cancelled_at']) k;
    IF receipt->>'id' IS NULL OR receipt->>'status' NOT IN ('scheduled','cancelled') OR
       NOT EXISTS(SELECT 1 FROM public.account_deletion_requests d WHERE d.user_id=account AND d.id=(receipt->>'id')::uuid)
    THEN RAISE EXCEPTION 'ACCOUNT_DELETION_RECEIPT_INVALID'; END IF;
    RETURN receipt;
  END IF;

  IF p_action='deletion.request' THEN
    IF NOT EXISTS(SELECT 1 FROM account_deletion_runtime.health() h WHERE h.healthy AND h.issuer=expected_issuer AND
      h.release_sha=current_setting('app.deletion_release',true) AND h.checked_at BETWEEN clock_timestamp()-interval '45 seconds' AND clock_timestamp())
    THEN RAISE EXCEPTION 'ACCOUNT_DELETION_UNAVAILABLE'; END IF;
    IF EXISTS(SELECT 1 FROM public.account_roles WHERE user_id=account AND role='admin' AND active)
      OR EXISTS(SELECT 1 FROM public.platform_admin_role_assignments WHERE user_id=account) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_PRIVILEGED_ACCOUNT'; END IF;
    IF EXISTS(SELECT 1 FROM public.stores WHERE owner_id=account AND status IN ('active','approved')) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_STORE_OWNER'; END IF;
    IF EXISTS(SELECT 1 FROM public.orders WHERE user_id=account AND (status IN ('pending_payment','paid','processing','shipped') OR payment_status='refunding'))
      OR EXISTS(SELECT 1 FROM public.after_sale_requests WHERE user_id=account AND status NOT IN ('refund_confirmed','resolved','rejected','withdrawn'))
      OR EXISTS(SELECT 1 FROM public.payment_refunds f JOIN public.orders o ON o.id=f.order_id WHERE o.user_id=account AND f.status IN ('pending','processing'))
      THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OPEN_TRANSACTIONS'; END IF;
    IF state<>'active' OR EXISTS(SELECT 1 FROM public.account_deletion_requests WHERE user_id=account AND status IN ('scheduled','executing'))
      THEN RAISE EXCEPTION 'ACCOUNT_DELETION_NOT_REQUESTABLE'; END IF;
    INSERT INTO public.account_deletion_requests(user_id,subject_hash,scheduled_for) VALUES(account,subject_digest,now()+interval '7 days')
      RETURNING id,status,version,requested_at,scheduled_for,cancelled_at INTO STRICT changed;
    UPDATE public.profiles SET account_status='deletion_scheduled',updated_at=now() WHERE id=account;
    event_type:='deletion.scheduled';
  ELSE
    IF state<>'deletion_scheduled' THEN RAISE EXCEPTION 'ACCOUNT_DELETION_NOT_CANCELLABLE'; END IF;
    UPDATE public.account_deletion_requests SET status='cancelled',version=version+1,cancelled_at=now(),updated_at=now()
      WHERE id=p_request AND user_id=account AND status='scheduled' AND version=p_version
      RETURNING id,status,version,requested_at,scheduled_for,cancelled_at INTO changed;
    IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_DELETION_NOT_CANCELLABLE'; END IF;
    UPDATE public.profiles SET account_status='active',updated_at=now() WHERE id=account;
    event_type:='deletion.cancelled';
  END IF;
  receipt:=jsonb_build_object('id',changed.id,'status',changed.status,'version',changed.version,
    'requested_at',to_char(changed.requested_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'scheduled_for',to_char(changed.scheduled_for AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'cancelled_at',to_char(changed.cancelled_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  event_body:=jsonb_build_object('request_id',changed.id);
  IF p_action='deletion.request' THEN event_body:=event_body||jsonb_build_object('scheduled_for',receipt->>'scheduled_for'); END IF;
  INSERT INTO public.account_security_events(user_id,subject_hash,event_type,summary) VALUES(account,subject_digest,event_type,event_body);
  INSERT INTO public.account_action_idempotency(user_id,action,idempotency_key,request_fingerprint,response_payload)
    VALUES(account,p_action,p_key,fingerprint,receipt);
  RETURN receipt;
END
$operation$;
CREATE OR REPLACE FUNCTION ido_web_deletion.request_account_deletion(idempotency_key uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $request$
  SELECT ido_web_deletion.transition('deletion.request',idempotency_key,NULL,NULL)
$request$;
CREATE OR REPLACE FUNCTION ido_web_deletion.cancel_request(request_id uuid,expected_version bigint,idempotency_key uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $cancel$
  SELECT ido_web_deletion.transition('deletion.cancel',idempotency_key,request_id,expected_version)
$cancel$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ido_web_deletion FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_web_deletion TO :"web_role";
GRANT EXECUTE ON FUNCTION ido_web_deletion.request_account_deletion(uuid),ido_web_deletion.cancel_request(uuid,bigint,uuid) TO :"web_role";
DO $audit$
DECLARE target oid:=current_setting('ido.admission_web')::regrole;
BEGIN
  IF EXISTS(SELECT 1 FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) a WHERE n.nspname='ido_web_deletion'
    AND a.grantee<>n.nspowner AND (a.grantee<>target OR a.privilege_type<>'USAGE' OR a.is_grantable)) OR
    (SELECT count(*) FROM pg_proc WHERE pronamespace='ido_web_deletion'::regnamespace)<>3 OR
    EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE p.pronamespace='ido_web_deletion'::regnamespace AND (p.proowner<>current_user::regrole OR
        (a.grantee<>p.proowner AND (a.grantee<>target OR a.is_grantable OR a.privilege_type<>'EXECUTE' OR
          p.oid NOT IN('ido_web_deletion.request_account_deletion(uuid)'::regprocedure,'ido_web_deletion.cancel_request(uuid,bigint,uuid)'::regprocedure)))))
  THEN RAISE EXCEPTION 'Unexpected Web deletion admission grants'; END IF;
END
$audit$;
COMMIT;
