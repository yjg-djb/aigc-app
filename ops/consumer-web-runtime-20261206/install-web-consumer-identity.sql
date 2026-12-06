\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.install_web_role', :'web_role', true),
       set_config('ido.install_database', :'expected_db', true) \gset
DO $install$
DECLARE target pg_roles%ROWTYPE;
BEGIN
  IF current_database() <> current_setting('ido.install_database') THEN RAISE EXCEPTION 'Wrong database'; END IF;
  SELECT * INTO STRICT target FROM pg_roles WHERE rolname=current_setting('ido.install_web_role');
  IF NOT target.rolcanlogin OR target.rolsuper OR target.rolbypassrls OR target.rolcreaterole
     OR target.rolcreatedb OR target.rolreplication
     OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=target.oid)
     OR EXISTS(SELECT 1 FROM pg_class WHERE relowner=target.oid AND relkind IN ('r','p','v','m','S','f'))
     OR has_schema_privilege(target.oid,'public','CREATE')
     OR has_database_privilege(target.oid,current_database(),'CREATE') THEN
    RAISE EXCEPTION 'Expected a dedicated ordinary Web login';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ido_consumer_sync_owner') THEN
    IF to_regnamespace('ido_consumer_identity') IS NOT NULL THEN
      RAISE EXCEPTION 'Consumer identity schema already exists outside this installation';
    END IF;
    CREATE ROLE ido_consumer_sync_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  ELSIF NOT EXISTS (SELECT 1 FROM pg_namespace n JOIN pg_roles r ON r.rolname='ido_consumer_sync_owner'
    WHERE n.nspname='ido_consumer_identity' AND NOT r.rolcanlogin AND NOT r.rolsuper AND NOT r.rolcreatedb AND NOT r.rolcreaterole
    AND NOT r.rolreplication AND NOT r.rolbypassrls AND NOT r.rolinherit AND NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid)
    AND n.nspowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)
    AND obj_description(n.oid,'pg_namespace')='ido-consumer-sync-v1') THEN
    RAISE EXCEPTION 'Fixed consumer sync role exists outside this installation';
  END IF;
END
$install$;
CREATE SCHEMA IF NOT EXISTS ido_consumer_identity;
REVOKE ALL ON SCHEMA ido_consumer_identity FROM PUBLIC;
COMMENT ON SCHEMA ido_consumer_identity IS 'ido-consumer-sync-v1';
GRANT USAGE,CREATE ON SCHEMA ido_consumer_identity TO ido_consumer_sync_owner;
GRANT USAGE ON SCHEMA public TO ido_consumer_sync_owner;
GRANT SELECT(id,identity_issuer,identity_subject,account_domain,account_status,email,display_name,avatar_url),
      INSERT(id,identity_issuer,identity_subject,email,display_name,avatar_url),
      UPDATE(email,display_name,avatar_url,updated_at) ON public.profiles TO ido_consumer_sync_owner;
GRANT SELECT(user_id,role,active),INSERT(user_id,role,active,source),UPDATE(active,updated_at)
      ON public.account_roles TO ido_consumer_sync_owner;
GRANT SELECT(user_id),INSERT(user_id,available_credits) ON public.ai_credit_accounts TO ido_consumer_sync_owner;
GRANT INSERT(user_id),SELECT(user_id) ON public.account_preferences TO ido_consumer_sync_owner;
DO $policy$
BEGIN
  IF to_regnamespace('ai_experience_runtime') IS NOT NULL THEN
    IF to_regclass('ai_experience_policy.releases') IS NULL THEN RAISE EXCEPTION 'Incomplete installed AI runtime'; END IF;
    GRANT USAGE ON SCHEMA ai_experience_policy TO ido_consumer_sync_owner;
    GRANT SELECT(version,policy,cancelled_at,effective_at) ON ai_experience_policy.releases TO ido_consumer_sync_owner;
  END IF;
END
$policy$;
-- The Web backend has verified the OIDC token before populating transaction-local account,
-- issuer and subject. The application role is a trusted service, never an end-user SQL login.
CREATE OR REPLACE FUNCTION ido_consumer_identity.synchronize(
  account uuid, issuer text, subject text, email_address text, display text, avatar text,
  initialize_preferences boolean, initialize_credits boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $function$
DECLARE existing record; active_policy boolean := false;
BEGIN
  IF account IS NULL OR nullif(issuer,'') IS NULL OR nullif(subject,'') IS NULL
     OR account IS DISTINCT FROM nullif(current_setting('app.account_id', true),'')::uuid
     OR issuer IS DISTINCT FROM current_setting('app.identity_issuer',true)
     OR subject IS DISTINCT FROM current_setting('app.identity_subject',true)
  THEN RAISE EXCEPTION 'Consumer identity binding mismatch' USING ERRCODE='28000'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('identity-profile:account:'||account::text,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('identity-profile:identity:['||to_json(issuer)::text||','||to_json(subject)::text||']',0));
  SELECT p.account_domain,p.account_status,p.identity_issuer,p.identity_subject INTO existing
    FROM public.profiles p WHERE p.id=account;
  IF FOUND THEN
    IF existing.account_domain IS DISTINCT FROM 'consumer' THEN RAISE EXCEPTION 'Consumer identity conflict' USING ERRCODE='28000'; END IF;
    IF existing.account_status NOT IN ('active','deletion_scheduled') THEN RETURN false; END IF;
    IF existing.identity_issuer IS DISTINCT FROM issuer OR existing.identity_subject IS DISTINCT FROM subject
    THEN RAISE EXCEPTION 'Consumer identity conflict' USING ERRCODE='28000'; END IF;
  END IF;
  IF EXISTS(SELECT 1 FROM public.profiles p WHERE p.identity_issuer=issuer AND p.identity_subject=subject AND p.id<>account)
  THEN RAISE EXCEPTION 'Consumer identity conflict' USING ERRCODE='28000'; END IF;
  IF initialize_credits AND to_regnamespace('ai_experience_runtime') IS NOT NULL THEN
    SELECT EXISTS(SELECT 1 FROM ai_experience_policy.releases
      WHERE cancelled_at IS NULL AND effective_at<=clock_timestamp()) INTO active_policy;
  END IF;
  IF initialize_credits AND existing.account_domain IS NOT NULL THEN
    -- Acquire or create the credit row before taking a pre-existing profile lock, as in the lifecycle worker.
    IF active_policy THEN
      INSERT INTO public.ai_credit_accounts(user_id,available_credits) VALUES(account,0) ON CONFLICT(user_id) DO NOTHING;
    ELSE
      INSERT INTO public.ai_credit_accounts(user_id) VALUES(account) ON CONFLICT(user_id) DO NOTHING;
    END IF;
  END IF;
  INSERT INTO public.profiles AS p(id,identity_issuer,identity_subject,email,display_name,avatar_url)
    VALUES(account,issuer,subject,email_address,display,avatar)
    ON CONFLICT(id) DO UPDATE SET email=coalesce(excluded.email,p.email),
        display_name=CASE WHEN p.display_name='' THEN excluded.display_name ELSE p.display_name END,
        avatar_url=coalesce(p.avatar_url,excluded.avatar_url),updated_at=now()
    WHERE p.account_domain='consumer' AND p.identity_issuer=issuer AND p.identity_subject=subject
      AND p.account_status IN ('active','deletion_scheduled');
  IF NOT FOUND THEN RAISE EXCEPTION 'Consumer identity changed during synchronization' USING ERRCODE='40001'; END IF;
  IF initialize_preferences THEN
    INSERT INTO public.account_preferences(user_id) VALUES(account) ON CONFLICT(user_id) DO NOTHING;
  END IF;
  INSERT INTO public.account_roles AS r(user_id,role,active,source)
    VALUES(account,'consumer',true,'identity_provider') ON CONFLICT(user_id,role)
    DO UPDATE SET active=true,updated_at=now() WHERE NOT r.active;
  IF initialize_credits AND existing.account_domain IS NULL THEN
    IF active_policy THEN
      INSERT INTO public.ai_credit_accounts(user_id,available_credits) VALUES(account,0) ON CONFLICT(user_id) DO NOTHING;
    ELSE
      INSERT INTO public.ai_credit_accounts(user_id) VALUES(account) ON CONFLICT(user_id) DO NOTHING;
    END IF;
  END IF;
  RETURN true;
END
$function$;
ALTER FUNCTION ido_consumer_identity.synchronize(uuid,text,text,text,text,text,boolean,boolean) OWNER TO ido_consumer_sync_owner;
-- The original login gate admits a new identity so it can be provisioned. Return only that decision.
CREATE OR REPLACE FUNCTION ido_consumer_identity.login_allowed() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $access$
  SELECT nullif(current_setting('app.account_id',true),'')::uuid IS NOT NULL AND NOT EXISTS(
    SELECT FROM public.profiles p WHERE p.id=nullif(current_setting('app.account_id',true),'')::uuid
      AND (p.account_domain IS DISTINCT FROM 'consumer' OR p.account_status IN ('suspended','deletion_executing','deleted'))
  );
$access$;
ALTER FUNCTION ido_consumer_identity.login_allowed() OWNER TO ido_consumer_sync_owner;
REVOKE ALL ON FUNCTION ido_consumer_identity.login_allowed() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_consumer_identity.login_allowed() TO :"web_role";
REVOKE CREATE ON SCHEMA ido_consumer_identity FROM ido_consumer_sync_owner;
REVOKE ALL ON FUNCTION ido_consumer_identity.synchronize(uuid,text,text,text,text,text,boolean,boolean) FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_consumer_identity TO :"web_role";
GRANT EXECUTE ON FUNCTION ido_consumer_identity.synchronize(uuid,text,text,text,text,text,boolean,boolean) TO :"web_role";
DO $assert$
DECLARE target text := current_setting('ido.install_web_role');
BEGIN
  IF has_any_column_privilege(target,'public.account_roles','INSERT,UPDATE')
     OR has_table_privilege(target,'public.account_roles','DELETE,TRUNCATE,TRIGGER')
     OR has_any_column_privilege(target,'public.profiles','INSERT,UPDATE')
     OR has_table_privilege(target,'public.profiles','DELETE,TRUNCATE,TRIGGER')
     OR has_any_column_privilege(target,'public.ai_credit_accounts','INSERT,UPDATE')
  THEN RAISE EXCEPTION 'Existing grants permit identity or balance mutation'; END IF;
END
$assert$;
COMMIT;
