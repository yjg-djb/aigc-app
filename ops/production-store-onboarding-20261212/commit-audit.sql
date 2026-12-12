-- Run inside submit_application, before the restricted caller's search_path is restored.
-- Only the status trigger is queued by the draft -> pending UPDATE.
DO $patch$
DECLARE
  fn regprocedure := 'ido_management_ops.submit_application(text,jsonb,text,uuid,text)'::regprocedure;
  old_sha constant text := '8c4118b56e70cc41377a2c04d28297215a49338ac280ba1dfc94bf95bed91b12';
  new_sha constant text := '4b6106a0df449f344566f4fc9d407f8374ccd11001be8604f7796b48cf1d076e';
  anchor constant text := ' RETURN QUERY SELECT * FROM ido_management_ops.onboarding();' || chr(10) || 'END ';
  checks constant text := $checks$ -- Resolve deferred audit relations under the function's fixed search_path, as in review_store.
 SET CONSTRAINTS public.store_status_governance_event_required IMMEDIATE;
 SET CONSTRAINTS public.store_status_governance_event_required DEFERRED;
$checks$;
  ddl text;
  digest text;
BEGIN
  IF current_database() <> 'ido_production' AND current_database() !~ '^ido_verify_[a-z0-9_]+$' THEN
    RAISE EXCEPTION 'wrong database';
  END IF;
  SELECT pg_get_functiondef(oid), encode(sha256(convert_to(prosrc,'UTF8')),'hex')
    INTO STRICT ddl,digest FROM pg_proc WHERE oid=fn AND prosecdef
    AND proconfig=ARRAY['search_path=pg_catalog, public, pg_temp'];
  IF digest=new_sha THEN RETURN; END IF;
  IF digest<>old_sha OR NOT EXISTS (
    SELECT FROM pg_trigger WHERE tgrelid='public.stores'::regclass
    AND tgname='store_status_governance_event_required' AND tgdeferrable AND tginitdeferred
    AND tgenabled='O' AND tgfoid='public.require_store_status_governance_event()'::regprocedure
  ) THEN RAISE EXCEPTION 'unexpected onboarding or status trigger'; END IF;
  EXECUTE replace(ddl,anchor,checks||anchor);
  IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=fn AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=new_sha) THEN
    RAISE EXCEPTION 'unexpected installed onboarding function';
  END IF;
END $patch$;
