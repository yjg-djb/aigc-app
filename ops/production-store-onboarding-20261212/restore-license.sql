-- One-time repair. Bind the single authenticated upload to an untouched draft.
-- Caller pins the intended owner subject, issuer, shop and legal entity in this transaction.
DO $recover$
DECLARE
  target public.stores%ROWTYPE;
  lic uuid;
BEGIN
  IF current_database() <> 'ido_production' AND current_database() !~ '^ido_verify_[a-z0-9_]+$' THEN
    RAISE EXCEPTION 'wrong database';
  END IF;
  SELECT s.* INTO STRICT target FROM public.stores s
    JOIN public.management_accounts m ON m.store_id=s.id AND m.id=s.owner_id
    JOIN public.profiles p ON p.id=m.id
    WHERE m.account_domain='store' AND m.status='active' AND p.account_domain='store' AND p.account_status='active'
    AND (m.identity_issuer,m.identity_subject)=(p.identity_issuer,p.identity_subject)
    AND m.identity_subject=current_setting('repair.subject') AND m.identity_issuer=current_setting('repair.issuer')
    AND s.name=current_setting('repair.shop') AND s.application->>'entity_type'='company'
    AND s.application->>'entity_name'=current_setting('repair.company')
    AND s.status='draft' AND s.submitted_at IS NULL AND NOT s.application ? '_onboarding'
    FOR UPDATE OF s;
  SELECT f.id INTO STRICT lic FROM public.trust_private_files f
    WHERE f.owner_id=target.owner_id AND f.store_id=target.id AND f.purpose='business_license' FOR SHARE;
  IF target.application ? 'license_file_id' THEN
    IF target.application->>'license_file_id' IS DISTINCT FROM lic::text THEN RAISE EXCEPTION 'draft changed'; END IF;
    RETURN;
  END IF;
  UPDATE public.stores SET application=jsonb_set(application,'{license_file_id}',to_jsonb(lic)),updated_at=clock_timestamp()
    WHERE id=target.id AND owner_id=target.owner_id AND status='draft' AND submitted_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'stale draft'; END IF;
END $recover$;
