\set ON_ERROR_STOP on
-- Idempotent in-place upgrade for account_deletion_runtime.erase(uuid,uuid)
-- Syncs isolated deletion worker erasure with trust_private_files, user_identity_verifications,
-- creator_certifications, after_sale_staged_evidence, user_risk_controls, and store_product_link_authorizations.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SELECT set_config('ido.deletion_upgrade.db', :'expected_db', true) \gset
DO $guard$
BEGIN
  IF current_database() <> current_setting('ido.deletion_upgrade.db') THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_WRONG_DATABASE';
  END IF;
END $guard$;
DO $upgrade$
DECLARE
  has_runtime boolean := to_regnamespace('account_deletion_runtime') IS NOT NULL
    AND to_regclass('account_deletion_runtime.binding') IS NOT NULL
    AND to_regclass('account_deletion_runtime.expected_functions') IS NOT NULL
    AND to_regprocedure('account_deletion_runtime.erase(uuid,uuid)') IS NOT NULL;
  owner_ok boolean;
BEGIN
  IF NOT has_runtime THEN
    RETURN;
  END IF;
  SELECT nspowner = current_user::regrole INTO owner_ok
    FROM pg_namespace WHERE oid = 'account_deletion_runtime'::regnamespace;
  IF owner_ok IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_RUNTIME_PRIVILEGES';
  END IF;
create or replace function account_deletion_runtime.erase(p_request uuid,p_id uuid) returns jsonb language plpgsql security definer
    set search_path=pg_catalog,pg_temp set row_security=off set lock_timeout='3s' set statement_timeout='60s' as $procedure$declare affected integer; counts jsonb:='{}'; step jsonb; begin
    perform account_deletion_runtime.ready();
    perform 1 from public.account_deletion_requests r join public.profiles p on p.id=r.user_id
      join account_deletion_runtime.claims cl on cl.request=r.id and cl.owner_id=r.user_id
      where r.id=p_request and p.id=p_id and r.scheduled_for>=r.requested_at+interval '168 hours' and r.scheduled_for<=clock_timestamp() and cl.identity_confirmed is not null and cl.issuer is not distinct from p.identity_issuer and cl.subject is not distinct from p.identity_subject and r.status='executing' and p.account_status='deletion_executing' for update of r,p,cl;
    if not found then raise exception 'ACCOUNT_DELETION_STATE_CHANGED'; end if;
    if (select display_installed from account_deletion_runtime.binding) then
      -- These historical operations use their own restricted definer and row policies.
      perform set_config('row_security','on',true);
      step:=public.erase_display_payloads_v1(p_request,p_id)||public.erase_display_sources_v1(p_request,p_id);
      perform set_config('row_security','off',true);
      if step is null then raise exception 'ACCOUNT_DELETION_DISPLAY_COVERAGE_REQUIRED'; end if;
      select coalesce(jsonb_object_agg('display.'||k,v),'{}') into counts from jsonb_each(step) x(k,v);
    end if;
    update public.ai_private_results set state='revoked' where user_id=p_id and state='active'; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('privateResultsRevoked',affected);
    update public.creation_projects set publication_status='deleted',visibility='private',publication_version=publication_version+1,published_at=null,deleted_at=coalesce(deleted_at,now()),updated_at=now() where user_id=p_id and publication_status<>'deleted'; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('worksWithdrawn',affected);
    update public.creation_projects set title=null,public_title='',public_body='',payload='{}',cover_asset_ref=null,video_asset_ref=null where user_id=p_id and (title is not null or public_title<>'' or public_body<>'' or payload<>'{}'::jsonb or cover_asset_ref is not null or video_asset_ref is not null); get diagnostics affected=row_count; counts:=counts||jsonb_build_object('workContentCleared',affected);
    delete from public.creation_assets a using public.creation_projects c where a.project_id=c.id and c.user_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('workAssetLinksCleared',affected);
    update public.creative_materials set state='revoked' where owner_id=p_id and state<>'revoked'; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('materialsRevoked',affected);
    delete from public.addresses where user_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.addresses',affected);
delete from public.account_preferences where user_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.account_preferences',affected);
delete from public.notification_preferences where user_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.notification_preferences',affected);
delete from public.notifications where user_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.notifications',affected);
delete from public.account_data_export_jobs where user_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.account_data_export_jobs',affected);
delete from public.account_action_idempotency where user_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.account_action_idempotency',affected);
delete from public.cart_items where user_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.cart_items',affected);
delete from public.commerce_cart_states where user_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.commerce_cart_states',affected);
delete from public.product_favorites where user_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.product_favorites',affected);
delete from public.content_follows where follower_id=p_id or creator_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.content_follows',affected);
delete from public.content_reactions where user_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.content_reactions',affected);
delete from public.content_comments where user_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.content_comments',affected);
delete from public.content_share_events where user_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.content_share_events',affected);
delete from public.content_interaction_events where user_id=p_id or target_user_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.content_interaction_events',affected);
delete from public.content_recommendation_sessions where viewer_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.content_recommendation_sessions',affected);
delete from public.content_recommendation_dismissals where user_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.content_recommendation_dismissals',affected);
delete from public.viewing_history where user_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.viewing_history',affected);
delete from public.creative_user_profiles where user_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.creative_user_profiles',affected);
    if to_regclass('public.after_sale_staged_evidence') is not null then
      delete from public.after_sale_staged_evidence where owner_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.after_sale_staged_evidence',affected);
    end if;
    if to_regclass('public.user_identity_verifications') is not null then
      delete from public.user_identity_verifications where user_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.user_identity_verifications',affected);
    end if;
    if to_regclass('public.trust_private_files') is not null then
      delete from public.trust_private_files where owner_id=p_id and purpose in ('id_front','id_back'); get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.trust_private_files',affected);
    end if;
    if to_regclass('public.creator_certifications') is not null then
      delete from public.creator_certifications where user_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.creator_certifications',affected);
    end if;
    if to_regclass('public.user_risk_controls') is not null then
      delete from public.user_risk_controls where user_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.user_risk_controls',affected);
    end if;
    if to_regclass('public.store_product_link_authorizations') is not null then
      delete from public.store_product_link_authorizations where creator_user_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.store_product_link_authorizations',affected);
    end if;
    update public.product_reviews pr set reviewer_name='已注销用户' from public.order_item_reviews oir join public.orders o on o.id=oir.order_id
      where pr.id=oir.review_id and (oir.user_id=p_id or o.user_id=p_id) and pr.reviewer_name not in ('已注销用户','匿名买家'); get diagnostics affected=row_count; counts:=counts||jsonb_build_object('productReviewsAnonymized',affected);
    delete from public.content_blocked_authors where user_id=p_id or author_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.content_blocked_authors',affected);
    delete from public.content_hidden_creations where user_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.content_hidden_creations',affected);
    update public.profiles set display_name='已注销用户',bio=null,avatar_url=null,email=null,identity_issuer=null,identity_subject=null,
      account_status='deleted',profile_version=profile_version+1,updated_at=now() where id=p_id;
    update public.account_deletion_requests set status='completed',version=version+1,updated_at=now() where id=p_request;
    insert into account_deletion_runtime.erasure_permits values(pg_current_xact_id(),p_request,p_id);
    perform set_config('app.content_erasure_request',p_request::text,true);
    delete from public.content_creation_events where user_id=p_id; get diagnostics affected=row_count; counts:=counts||jsonb_build_object('public.content_creation_events',affected);
    delete from public.content_publication_events e using public.creation_projects c where e.creation_id=c.id and c.user_id=p_id
      and e.actor_id=p_id and e.actor_role='consumer' and e.action in ('draft_update','publish','delete'); get diagnostics affected=row_count; counts:=counts||jsonb_build_object('consumerPublicationEventsCleared',affected);
    delete from account_deletion_runtime.erasure_permits where xid=pg_current_xact_id();
    delete from account_deletion_runtime.claims where request=p_request and owner_id=p_id;
    insert into public.account_security_events(user_id,subject_hash,event_type,summary)
    values(p_id,encode(sha256(convert_to(p_id::text,'UTF8')),'hex'),'deletion.completed',jsonb_build_object('request_id',p_request,'counts',counts));
    return counts; end;$procedure$;
  UPDATE account_deletion_runtime.expected_functions e SET digest = encode(sha256(convert_to(concat_ws('|',p.prosrc,p.proowner::text,p.prolang::text,p.prosecdef::text,p.proconfig::text,p.prorettype::oid::text,p.proargtypes::text,p.prokind::text,p.provolatile::text,p.proacl::text),'UTF8')),'hex')
    FROM pg_proc p WHERE p.oid = e.proc_id AND p.oid = 'account_deletion_runtime.erase(uuid,uuid)'::regprocedure;
  UPDATE account_deletion_runtime.binding SET manifest = 'acb002f1a17a8004aebd08a9a589551189b7147e6ddc34b1cb2474c176fa5d84' WHERE singleton;
END $upgrade$;
COMMIT;
