-- Production management-book overlay. Install after the frozen 20261210 chain.
-- Preserve owner, grants, identity checks, row locks, version checks and review.
DO $upgrade$
DECLARE
  fn regprocedure := 'ido_management_ops.submit_application(text,jsonb,text,uuid,text)'::regprocedure;
  old_guard constant text := $old$IF EXISTS(SELECT FROM public.management_accounts m WHERE m.id=actor) THEN RETURN QUERY SELECT 'bound'::text,NULL::jsonb;RETURN;END IF;$old$;
  new_guard constant text := $new$IF EXISTS(SELECT FROM public.management_accounts m WHERE m.id=actor) THEN
   IF shop.owner_id IS DISTINCT FROM actor OR shop.id IS NULL OR NOT EXISTS (
      SELECT FROM public.management_accounts m JOIN public.profiles p ON p.id=m.id
      WHERE m.id=actor AND m.account_domain='store' AND m.status='active' AND m.store_id=shop.id
        AND p.account_domain='store' AND p.account_status='active'
        AND (m.identity_issuer,m.identity_subject)=(p.identity_issuer,p.identity_subject)
   ) OR NOT (shop.status IN ('draft','rejected') OR
       (shop.status='pending' AND coalesce(shop.application#>>'{_onboarding,key}','')=request_key::text)) THEN
     RETURN QUERY SELECT 'bound'::text,NULL::jsonb;RETURN;
   END IF;
   IF shop.status IN ('draft','rejected') AND nullif(btrim(input#>>'{application,license_file_id}'),'') IS NOT NULL
     AND NOT EXISTS (SELECT FROM public.trust_private_files f
       WHERE f.id::text=input#>>'{application,license_file_id}' AND f.purpose='business_license'
         AND f.owner_id=actor AND f.store_id=shop.id) THEN
     RAISE EXCEPTION 'TRUST_FILE_NOT_FOUND' USING ERRCODE='P4243';
   END IF;
 END IF;$new$;
  src text;
  ddl text;
BEGIN
  IF current_database() <> 'ido_production' AND current_database() !~ '^ido_verify_[a-z0-9_]+$' THEN
    RAISE EXCEPTION 'wrong database';
  END IF;
  SELECT prosrc, pg_get_functiondef(oid) INTO STRICT src, ddl FROM pg_proc WHERE oid=fn AND prosecdef;
  -- Replaying the installation must preserve the subsequent commit-audit.sql fix.
  IF encode(sha256(convert_to(src,'UTF8')),'hex') =
       '4b6106a0df449f344566f4fc9d407f8374ccd11001be8604f7796b48cf1d076e' THEN
    RETURN;
  END IF;
  IF encode(sha256(convert_to(replace(replace(src,chr(13),''),new_guard,old_guard),'UTF8')),'hex')
       <> '0057b7652b405dd1377221c3ef99e63d0cc0db40f72ee586b415c951ba739616' THEN
    RAISE EXCEPTION 'unexpected onboarding version';
  END IF;
  IF strpos(src,old_guard)>0 THEN
    EXECUTE replace(ddl,old_guard,new_guard);
  END IF;
  IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=fn AND replace(prosrc,chr(13),'')=replace(replace(src,chr(13),''),old_guard,new_guard)) THEN
    RAISE EXCEPTION 'unexpected installed onboarding body';
  END IF;
END $upgrade$;
