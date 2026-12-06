\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.actions_role',:'web_role',true),set_config('ido.actions_db',:'expected_db',true) \gset
DO $setup$
DECLARE target name:=current_setting('ido.actions_role'); definer oid;
BEGIN
  IF current_database()<>current_setting('ido.actions_db') OR NOT has_function_privilege(target,
      'ido_consumer_identity.synchronize(uuid,text,text,text,text,text,boolean,boolean)','EXECUTE')
      OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=target AND rolcanlogin AND NOT (
        rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
  THEN RAISE EXCEPTION 'Invalid consumer Web installation'; END IF;
  SELECT oid INTO definer FROM pg_roles WHERE rolname='ido_consumer_action_owner';
  IF definer IS NULL THEN
    IF to_regnamespace('ido_consumer_actions') IS NOT NULL THEN RAISE EXCEPTION 'Action schema collision'; END IF;
    CREATE ROLE ido_consumer_action_owner NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION;
  ELSIF NOT EXISTS(SELECT 1 FROM pg_roles r JOIN pg_namespace n ON n.nspname='ido_consumer_actions'
    WHERE r.oid=definer AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolinherit OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
      AND NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=definer OR roleid=definer)
      AND n.nspowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)
      AND obj_description(n.oid,'pg_namespace')='ido-consumer-actions-v1') THEN
      RAISE EXCEPTION 'Action owner collision';
  END IF;
  IF EXISTS(SELECT 1 FROM unnest(ARRAY['public.cart_items','public.commerce_cart_states','public.content_reactions',
     'public.content_follows','public.content_blocked_authors','public.content_hidden_creations','public.creation_projects']) AS t(relation)
     LEFT JOIN pg_class c ON c.oid=to_regclass(relation) WHERE c.oid IS NULL OR NOT c.relrowsecurity OR pg_get_userbyid(c.relowner)=target)
  THEN RAISE EXCEPTION 'Existing owner RLS unavailable'; END IF;
END
$setup$;
CREATE SCHEMA IF NOT EXISTS ido_consumer_actions;
COMMENT ON SCHEMA ido_consumer_actions IS 'ido-consumer-actions-v1';
REVOKE ALL ON SCHEMA ido_consumer_actions FROM PUBLIC;
GRANT USAGE,CREATE ON SCHEMA ido_consumer_actions TO ido_consumer_action_owner;
GRANT USAGE ON SCHEMA public TO ido_consumer_action_owner;
GRANT SELECT(actor_id,scope,target_id,idempotency_key,request_fingerprint,response_payload),
      INSERT(actor_id,scope,target_id,idempotency_key,request_fingerprint,response_payload)
  ON public.commerce_action_idempotency TO ido_consumer_action_owner;
-- Existing v2 cart receives the same historical receipts, with current account and three permitted operations enforced on reads and writes.
CREATE OR REPLACE VIEW ido_consumer_actions.cart_receipts WITH (security_barrier=true) AS
  SELECT actor_id,scope,target_id,idempotency_key,request_fingerprint,response_payload FROM public.commerce_action_idempotency
  WHERE actor_id=nullif(current_setting('app.account_id',true),'')::uuid
    AND scope IN ('consumer_cart_add','consumer_cart_update','consumer_cart_delete','consumer_cart_product_delete') WITH CASCADED CHECK OPTION;
ALTER VIEW ido_consumer_actions.cart_receipts OWNER TO ido_consumer_action_owner;
GRANT USAGE ON SCHEMA ido_consumer_actions TO :"web_role";
GRANT SELECT,INSERT ON ido_consumer_actions.cart_receipts TO :"web_role";
CREATE OR REPLACE VIEW ido_consumer_actions.address_receipts WITH (security_barrier=true) AS
  SELECT actor_id,scope,target_id,idempotency_key,request_fingerprint,response_payload FROM public.commerce_action_idempotency
  WHERE actor_id=nullif(current_setting('app.account_id',true),'')::uuid
    AND scope IN ('consumer_address_create','consumer_address_update','consumer_address_delete') WITH CASCADED CHECK OPTION;
ALTER VIEW ido_consumer_actions.address_receipts OWNER TO ido_consumer_action_owner;
GRANT SELECT,INSERT ON ido_consumer_actions.address_receipts TO :"web_role";
GRANT INSERT(user_id,recipient,phone,province,city,district,detail,is_default),
  UPDATE(recipient,phone,province,city,district,detail,is_default,updated_at),DELETE ON public.addresses TO :"web_role";
GRANT INSERT(user_id,product_id,variant_id,quantity,customization),UPDATE(quantity,customization,updated_at),DELETE ON public.cart_items TO :"web_role";
GRANT UPDATE(version,updated_at) ON public.commerce_cart_states TO :"web_role";
GRANT SELECT(sku) ON public.products TO :"web_role";
GRANT SELECT(sku) ON public.product_variants TO :"web_role";
GRANT SELECT(id) ON public.profiles TO ido_consumer_action_owner;
GRANT SELECT(id,like_count),UPDATE(like_count) ON public.creation_projects TO ido_consumer_action_owner;
DO $policies$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='public.creation_projects'::regclass AND polname='ido_consumer_action_counter_read') THEN
    CREATE POLICY ido_consumer_action_counter_read ON public.creation_projects FOR SELECT TO ido_consumer_action_owner USING(true);
    CREATE POLICY ido_consumer_action_counter_write ON public.creation_projects FOR UPDATE TO ido_consumer_action_owner USING(true) WITH CHECK(true);
  END IF;
END
$policies$;
GRANT EXECUTE ON FUNCTION public.read_public_interaction_author_id(text,uuid) TO ido_consumer_action_owner;
GRANT SELECT(user_id,creation_id,reaction_kind),INSERT(user_id,creation_id,reaction_kind),DELETE ON public.content_reactions TO ido_consumer_action_owner;
GRANT SELECT(follower_id,creator_id),INSERT(follower_id,creator_id),DELETE ON public.content_follows TO ido_consumer_action_owner;
GRANT SELECT(user_id,author_id),INSERT(user_id,author_id),DELETE ON public.content_blocked_authors TO ido_consumer_action_owner;
GRANT SELECT(user_id,creation_id),INSERT(user_id,creation_id),DELETE ON public.content_hidden_creations TO ido_consumer_action_owner;
GRANT SELECT(user_id,source_event_key,request_fingerprint,response_payload,action,created_at),
      INSERT(user_id,creation_id,target_user_id,action,request_fingerprint,source_event_key,response_payload)
  ON public.content_interaction_events TO ido_consumer_action_owner;
GRANT INSERT(event_key,event_type,aggregate_type,aggregate_id,user_id,payload),SELECT(event_key)
  ON public.commerce_outbox TO ido_consumer_action_owner;
CREATE OR REPLACE FUNCTION ido_consumer_actions.interact(
  operation text, target uuid, enabled boolean, key text, fingerprint text)
RETURNS TABLE(item jsonb,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
DECLARE actor uuid:=nullif(current_setting('app.account_id',true),'')::uuid;
  evt_key text; event_action text; event_work uuid; event_user uuid;
  recipient uuid; notice_type text; notice_title text; notice_body text:=''; notice_pref text:='interaction_enabled';
  notice_data jsonb; changed integer:=0; previous record;
BEGIN
  IF actor IS NULL OR target IS NULL OR enabled IS NULL OR operation IS NULL
      OR operation NOT IN ('save','like','block_author','hide_creation','follow')
      OR key IS NULL OR length(key) NOT BETWEEN 1 AND 128
      OR fingerprint IS NULL OR length(fingerprint) NOT BETWEEN 1 AND 160 THEN
    RAISE EXCEPTION 'Invalid consumer interaction' USING ERRCODE='22023';
  END IF;
  evt_key:='content-interaction:'||actor::text||':'||key;
  PERFORM pg_advisory_xact_lock(hashtextextended(evt_key,0));
  SELECT e.request_fingerprint,e.response_payload INTO previous FROM public.content_interaction_events e
    WHERE e.source_event_key=evt_key AND e.user_id=actor;
  IF FOUND THEN
    IF previous.request_fingerprint IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION 'Interaction receipt conflict' USING ERRCODE='P4101'; END IF;
    item:=previous.response_payload; replayed:=true; RETURN NEXT; RETURN;
  END IF;
  IF operation IN ('save','like') THEN
    event_work:=target;
    event_action:=CASE WHEN enabled THEN operation ELSE 'un'||operation END;
    IF enabled THEN
      recipient:=public.read_public_interaction_author_id('creation',target);
      IF recipient IS NULL THEN RAISE EXCEPTION 'Public work unavailable' USING ERRCODE='P4102'; END IF;
      INSERT INTO public.content_reactions(user_id,creation_id,reaction_kind) VALUES(actor,target,operation) ON CONFLICT DO NOTHING;
      GET DIAGNOSTICS changed=ROW_COUNT;
    ELSE
      DELETE FROM public.content_reactions WHERE user_id=actor AND creation_id=target AND reaction_kind=operation;
      GET DIAGNOSTICS changed=ROW_COUNT;
      IF changed=0 AND public.read_public_interaction_author_id('creation',target) IS NULL THEN
        RAISE EXCEPTION 'Public work unavailable' USING ERRCODE='P4102'; END IF;
    END IF;
    IF operation='like' AND changed=1 THEN
      UPDATE public.creation_projects SET like_count=greatest(0,like_count+CASE WHEN enabled THEN 1 ELSE -1 END) WHERE id=target;
      IF NOT FOUND THEN RAISE EXCEPTION 'Like counter unavailable'; END IF;
    END IF;
    IF enabled AND changed=1 THEN
      notice_type:='content_'||operation;
      notice_title:=CASE WHEN operation='like' THEN '你的作品获得了点赞' ELSE '你的作品被收藏' END;
      notice_data:=jsonb_build_object('actor_id',actor,'creation_id',target);
    END IF;
    item:=jsonb_build_object('kind',operation,'active',enabled);
  ELSIF operation='hide_creation' THEN
    event_work:=target; event_action:=CASE WHEN enabled THEN 'hide_creation' ELSE 'unhide_creation' END;
    IF enabled THEN
      IF NOT EXISTS(SELECT 1 FROM public.content_hidden_creations WHERE user_id=actor AND creation_id=target)
        AND public.read_public_interaction_author_id('creation',target) IS NULL THEN
        RAISE EXCEPTION 'Public work unavailable' USING ERRCODE='P4102'; END IF;
      INSERT INTO public.content_hidden_creations(user_id,creation_id) VALUES(actor,target) ON CONFLICT DO NOTHING;
    ELSE
      DELETE FROM public.content_hidden_creations WHERE user_id=actor AND creation_id=target;
    END IF;
    item:=jsonb_build_object('creation_id',target,'active',enabled);
  ELSE
    event_user:=target;
    IF actor=target THEN RAISE EXCEPTION 'Cannot target self' USING ERRCODE='P4103'; END IF;
    IF (enabled OR operation='follow') AND NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=target) THEN
      RAISE EXCEPTION 'Creator missing' USING ERRCODE='P4104'; END IF;
    IF operation='block_author' THEN
      event_action:=CASE WHEN enabled THEN 'block_author' ELSE 'unblock_author' END;
      IF enabled THEN
        INSERT INTO public.content_blocked_authors(user_id,author_id) VALUES(actor,target) ON CONFLICT DO NOTHING;
        DELETE FROM public.content_follows WHERE follower_id=actor AND creator_id=target;
      ELSE
        DELETE FROM public.content_blocked_authors WHERE user_id=actor AND author_id=target;
      END IF;
      item:=jsonb_build_object('author_id',target,'active',enabled);
    ELSE
      event_action:=CASE WHEN enabled THEN 'follow' ELSE 'unfollow' END;
      IF enabled THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('content-follow:'||actor::text,0));
        IF (SELECT count(*) FROM public.content_interaction_events WHERE user_id=actor AND action='follow' AND created_at>now()-interval '1 hour')>=30
          THEN RAISE EXCEPTION 'Follow limit' USING ERRCODE='P4105'; END IF;
        INSERT INTO public.content_follows(follower_id,creator_id) VALUES(actor,target) ON CONFLICT DO NOTHING;
        recipient:=target; notice_type:='content_follow'; notice_title:='有用户关注了你'; notice_body:='你的创作获得了新的关注';
        notice_data:=jsonb_build_object('actor_id',actor); notice_pref:='follow_enabled';
      ELSE
        DELETE FROM public.content_follows WHERE follower_id=actor AND creator_id=target;
      END IF;
      item:=jsonb_build_object('active',enabled);
    END IF;
  END IF;
  INSERT INTO public.content_interaction_events(user_id,creation_id,target_user_id,action,request_fingerprint,source_event_key,response_payload)
    VALUES(actor,event_work,event_user,event_action,fingerprint,evt_key,item);
  IF notice_type IS NOT NULL AND recipient IS DISTINCT FROM actor THEN
    INSERT INTO public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
    VALUES(evt_key||':notification','notification.content','content',gen_random_uuid(),recipient,
      jsonb_build_object('type',notice_type,'title',notice_title,'body',notice_body,'data',notice_data,'preference',notice_pref))
    ON CONFLICT(event_key) DO NOTHING;
  END IF;
  replayed:=false; RETURN NEXT;
END
$body$;
ALTER FUNCTION ido_consumer_actions.interact(text,uuid,boolean,text,text) OWNER TO ido_consumer_action_owner;
REVOKE CREATE ON SCHEMA ido_consumer_actions FROM ido_consumer_action_owner;
REVOKE ALL ON FUNCTION ido_consumer_actions.interact(text,uuid,boolean,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_consumer_actions.interact(text,uuid,boolean,text,text) TO :"web_role";
COMMIT;
