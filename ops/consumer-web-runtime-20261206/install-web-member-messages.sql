\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.messages_db', :'expected_db', true),set_config('ido.messages_web', :'web_role', true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.messages_db')
 OR NOT EXISTS(SELECT FROM pg_roles r WHERE rolname=current_setting('ido.messages_web') AND rolcanlogin
   AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication)
   AND NOT EXISTS(SELECT FROM pg_auth_members WHERE member=r.oid))
 OR has_schema_privilege(current_setting('ido.messages_web'),'public','CREATE')
 OR NOT has_function_privilege(current_setting('ido.messages_web'),'ido_consumer_identity.synchronize(uuid,text,text,text,text,text,boolean,boolean)','EXECUTE')
 OR has_database_privilege(current_setting('ido.messages_web'),current_database(),'CREATE')
 OR (to_regnamespace('ido_consumer_messages') IS NOT NULL AND NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_consumer_messages'
    AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')='ido-consumer-members-v1'))
 THEN RAISE EXCEPTION 'Message runtime target mismatch'; END IF;
 IF NOT EXISTS(SELECT FROM message_center.version WHERE id=1 AND checksum='2ea7059b0355c15f90e2f259d8f40930b55b2b5823fb01c3834413e009757d8d')
 OR (SELECT count(*) FROM pg_class WHERE relnamespace='message_center'::regnamespace AND relname IN('conversations','participants','messages','receipts') AND relrowsecurity)<>4
 OR (SELECT count(*) FROM pg_trigger WHERE ((tgrelid='public.profiles'::regclass AND tgname='message_center_profile_erasure') OR
     (tgrelid='public.ai_generation_jobs'::regclass AND tgname='message_center_generation_notice')) AND NOT tgisinternal AND tgenabled='O')<>2
 THEN RAISE EXCEPTION 'Verify the original message center extension before installing member access'; END IF;
END $guard$;
CREATE SCHEMA IF NOT EXISTS ido_consumer_messages;
COMMENT ON SCHEMA ido_consumer_messages IS 'ido-consumer-members-v1';
REVOKE ALL ON SCHEMA ido_consumer_messages FROM PUBLIC;
CREATE OR REPLACE FUNCTION ido_consumer_messages.actor() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $q$
 SELECT p.id FROM public.profiles p WHERE p.id=nullif(current_setting('app.account_id',true),'')::uuid AND p.account_status='active' AND p.account_domain='consumer'
$q$;
CREATE OR REPLACE FUNCTION ido_consumer_messages.start_session() RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $q$
DECLARE checksum_value text;
BEGIN
 IF (SELECT count(*) FROM pg_class WHERE relnamespace='message_center'::regnamespace AND relname IN('conversations','participants','messages','receipts') AND relrowsecurity)<>4
 OR (SELECT count(*) FROM pg_trigger WHERE ((tgrelid='public.profiles'::regclass AND tgname='message_center_profile_erasure') OR
     (tgrelid='public.ai_generation_jobs'::regclass AND tgname='message_center_generation_notice')) AND NOT tgisinternal AND tgenabled='O')<>2
 THEN RETURN NULL; END IF;
 SELECT checksum INTO checksum_value FROM message_center.version WHERE id=1;
 PERFORM p.id FROM public.profiles p WHERE p.id=ido_consumer_messages.actor() AND p.account_status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'MESSAGE_ACCOUNT_UNAVAILABLE'; END IF;
 RETURN checksum_value;
END $q$;
CREATE OR REPLACE VIEW ido_consumer_messages.conversations WITH(security_barrier=true) AS
 SELECT c.id,c.a,c.b,c.a_role,c.b_role,c.context_type,c.context_id,c.next_sequence,c.created_at,c.updated_at FROM message_center.conversations c WHERE ido_consumer_messages.actor() IN(c.a,c.b)
 AND EXISTS(SELECT FROM message_center.participants p WHERE p.conversation_id=c.id AND p.user_id=ido_consumer_messages.actor());
CREATE OR REPLACE VIEW ido_consumer_messages.participants WITH(security_barrier=true) AS
 SELECT p.conversation_id,p.user_id,p.read_sequence FROM message_center.participants p JOIN ido_consumer_messages.conversations c ON c.id=p.conversation_id
 WHERE p.user_id=ido_consumer_messages.actor();
CREATE OR REPLACE VIEW ido_consumer_messages.messages WITH(security_barrier=true) AS
 SELECT m.id,m.conversation_id,m.sequence,m.sender_id,m.body,m.created_at FROM message_center.messages m JOIN ido_consumer_messages.conversations c ON c.id=m.conversation_id;
CREATE OR REPLACE VIEW ido_consumer_messages.profiles WITH(security_barrier=true) AS
 SELECT p.id,p.display_name,p.account_status FROM public.profiles p WHERE EXISTS(SELECT FROM ido_consumer_messages.conversations c
 WHERE p.id=CASE WHEN c.a=ido_consumer_messages.actor() THEN c.b ELSE c.a END);
CREATE OR REPLACE VIEW ido_consumer_messages.notifications WITH(security_barrier=true) AS
 SELECT n.id,n.user_id,n.type,n.title,n.body,n.data,n.is_read,n.created_at FROM public.notifications n WHERE n.user_id=ido_consumer_messages.actor();
CREATE OR REPLACE VIEW ido_consumer_messages.notification_preferences WITH(security_barrier=true) AS
 SELECT n.user_id,n.include_message_preview FROM public.notification_preferences n WHERE n.user_id=ido_consumer_messages.actor();

-- Fixed projections mirror the existing message target rules. A display name never selects a recipient.
CREATE OR REPLACE FUNCTION ido_consumer_messages.context(kind text,target uuid,comment_id uuid,notice_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $q$
DECLARE self uuid:=ido_consumer_messages.actor(); title text; image text; peer uuid; peer_role text;
 order_owner uuid; order_id_text text;
 contacts jsonb:='[]'; comment_data jsonb; notice record; source_id text;
 valid constant text:='^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
BEGIN
 IF NOT EXISTS(SELECT FROM public.profiles p WHERE p.id=self AND p.account_status='active') THEN RETURN NULL; END IF;
 CASE kind WHEN 'content' THEN
   SELECT coalesce(nullif(c.public_title,''),'创作作品'),c.cover_asset_ref,c.user_id INTO title,image,peer FROM public.creation_projects c
    WHERE c.id=target AND c.publication_status<>'deleted' AND (c.user_id=self OR (c.publication_status='published' AND c.moderation_status='active' AND c.visibility='public'));
   IF NOT FOUND THEN RETURN NULL; END IF;
   peer_role:='creator';
   IF comment_id IS NOT NULL THEN
     SELECT jsonb_build_object('id',c.id,'body',c.body,'authorName',coalesce(nullif(p.display_name,''),'用户'),'status',c.moderation_status)
      INTO comment_data FROM public.content_comments c JOIN public.profiles p ON p.id=c.user_id WHERE c.id=comment_id AND c.creation_id=target
      AND c.status='published' AND (c.moderation_status='active' OR (c.moderation_status='reviewing' AND c.user_id=self));
     IF NOT FOUND THEN RETURN NULL; END IF;
   END IF;
 WHEN 'product' THEN
   SELECT p.name,p.cover_url,s.owner_id INTO title,image,peer FROM public.products p JOIN public.stores s ON p.store_id=s.id
    WHERE p.id=target AND p.status='active' AND s.status='active';
   IF NOT FOUND THEN RETURN NULL; END IF;
   peer_role:='merchant';
 WHEN 'order' THEN
   SELECT '订单 '||o.order_no,
     (SELECT oi.product_image FROM public.order_items oi WHERE oi.order_id=o.id ORDER BY oi.created_at,oi.id LIMIT 1),
     o.user_id
    INTO title,image,order_owner
    FROM public.orders o
    WHERE o.id=target AND (o.user_id=self OR EXISTS(SELECT 1 FROM public.order_fulfillments f JOIN public.stores s ON s.id=f.store_id WHERE f.order_id=o.id AND s.owner_id=self));
   IF NOT FOUND THEN RETURN NULL; END IF;
   IF order_owner=self THEN
     SELECT coalesce(jsonb_agg(jsonb_build_object('id',owner_row.id,'name',coalesce(nullif(owner_row.display_name,''),'用户'),'role','merchant') ORDER BY owner_row.id),'[]') INTO contacts
     FROM (
       SELECT DISTINCT p.id,p.display_name
       FROM public.order_fulfillments f JOIN public.stores s ON s.id=f.store_id JOIN public.profiles p ON p.id=s.owner_id
       WHERE f.order_id=target AND p.id<>self AND p.account_status='active'
     ) owner_row;
   ELSE
     SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',coalesce(nullif(p.display_name,''),'用户'),'role','customer')),'[]') INTO contacts
     FROM public.profiles p WHERE p.id=order_owner AND p.id<>self AND p.account_status='active';
   END IF;
 WHEN 'after-sale' THEN
   SELECT '售后 '||r.request_no,r.order_id::text,
     (SELECT oi.product_image FROM public.order_items oi WHERE oi.fulfillment_id=r.fulfillment_id ORDER BY oi.created_at,oi.id LIMIT 1)
    INTO title,order_id_text,image
    FROM public.after_sale_requests r
    WHERE r.id=target AND (r.user_id=self OR EXISTS(SELECT 1 FROM public.stores s WHERE s.id=r.store_id AND s.owner_id=self));
   IF NOT FOUND THEN RETURN NULL; END IF;
 WHEN 'generation' THEN
   PERFORM 1 FROM public.ai_generation_jobs j WHERE j.id=target AND j.user_id=self;
   IF NOT FOUND THEN RETURN NULL; END IF;
   title:='我的创作';
 ELSE RETURN NULL; END CASE;
 IF peer_role IS NOT NULL AND peer<>self THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',coalesce(nullif(p.display_name,''),'用户'),'role',peer_role)),'[]') INTO contacts
   FROM public.profiles p WHERE p.id=peer AND p.account_status='active';
 END IF;
 IF kind='content' AND notice_id IS NOT NULL THEN
   SELECT n.type,n.data INTO notice FROM public.notifications n WHERE n.id=notice_id AND n.user_id=self;
   IF NOT FOUND OR (notice.type='after_sale' AND (notice.data->>'after_sale_id')~*valid)
      OR (notice.data->>'order_id')~*valid OR (notice.data->>'creation_id') IS DISTINCT FROM target::text THEN RETURN NULL; END IF;
   source_id:=notice.data->>'actor_id';
   IF source_id~*valid AND NOT contacts @> jsonb_build_array(jsonb_build_object('id',lower(source_id))) THEN
     SELECT contacts||coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',coalesce(nullif(p.display_name,''),'用户'),'role','customer')),'[]') INTO contacts
     FROM public.profiles p WHERE p.id=source_id::uuid AND p.id<>self AND p.account_status='active';
   END IF;
 END IF;
 RETURN jsonb_build_object('title',title,'imageUrl',image,'contacts',contacts)||
  CASE WHEN order_id_text IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('orderId',order_id_text) END||
  CASE WHEN comment_data IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('comment',comment_data) END;
END $q$;
CREATE OR REPLACE FUNCTION ido_consumer_messages.mutate(operation_name text, key_id uuid, fingerprint_value text,
 target uuid, kind text, peer_id uuid, notice_id uuid, comment_id uuid, message_body text, through_sequence bigint)
RETURNS TABLE(item jsonb,replayed boolean) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $q$
DECLARE self uuid:=ido_consumer_messages.actor(); context_data jsonb; peer_role text; my_role text; previous record;
 result jsonb; conv message_center.conversations%rowtype; saved message_center.messages%rowtype; seq bigint; receiver uuid; link uuid;
BEGIN
 PERFORM p.id FROM public.profiles p WHERE p.id=self AND p.account_status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'MESSAGE_ACCOUNT_UNAVAILABLE'; END IF;
 IF operation_name IS NULL OR operation_name NOT IN('open','send','conversation-read') OR
    key_id IS NULL OR fingerprint_value IS NULL OR fingerprint_value !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'MESSAGE_INVALID_INPUT'; END IF;
 IF operation_name='open' THEN
    IF kind IS NULL OR kind NOT IN('content','product','order') THEN RAISE EXCEPTION 'MESSAGE_CONTEXT_NOT_CHAT'; END IF;
    context_data:=ido_consumer_messages.context(kind,target,comment_id,notice_id);
    IF context_data IS NULL THEN RAISE EXCEPTION 'MESSAGE_TARGET_UNAVAILABLE'; END IF;
    SELECT c->>'role' INTO peer_role FROM jsonb_array_elements(context_data->'contacts') c WHERE c->>'id'=peer_id::text;
    IF peer_role IS NULL THEN RAISE EXCEPTION 'MESSAGE_RECIPIENT_NOT_ALLOWED'; END IF;
    PERFORM p.id FROM public.profiles p WHERE p.id=peer_id AND p.account_status='active' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MESSAGE_PEER_UNAVAILABLE'; END IF;
 ELSIF operation_name IN('send','conversation-read') THEN
    SELECT c.* INTO conv FROM message_center.conversations c JOIN message_center.participants p ON p.conversation_id=c.id AND p.user_id=self
      WHERE c.id=target AND self IN(c.a,c.b);
    IF NOT FOUND THEN RAISE EXCEPTION 'MESSAGE_NOT_FOUND'; END IF;
    IF operation_name='conversation-read' AND (through_sequence IS NULL OR through_sequence<0 OR through_sequence>conv.next_sequence) THEN RAISE EXCEPTION 'MESSAGE_INVALID_INPUT'; END IF;
    IF operation_name='send' AND (message_body IS NULL OR char_length(btrim(message_body)) NOT BETWEEN 1 AND 1000) THEN RAISE EXCEPTION 'MESSAGE_INVALID_INPUT'; END IF;
    link:=target;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('message-command:'||self::text||':'||key_id::text,0));
 SELECT r.fingerprint,r.result INTO previous FROM message_center.receipts r WHERE r.user_id=self AND r.key=key_id;
 IF FOUND THEN
    IF previous.fingerprint<>fingerprint_value THEN RAISE EXCEPTION 'MESSAGE_IDEMPOTENCY_CONFLICT'; END IF;
    RETURN QUERY SELECT previous.result::jsonb,true; RETURN;
 END IF;
 CASE operation_name WHEN 'open' THEN
   my_role:=CASE WHEN peer_role='customer' THEN CASE WHEN kind='content' THEN 'creator' ELSE 'merchant' END ELSE 'customer' END;
   INSERT INTO message_center.conversations(a,b,a_role,b_role,context_type,context_id)
   VALUES(least(self,peer_id),greatest(self,peer_id),CASE WHEN self<peer_id THEN my_role ELSE peer_role END,
       CASE WHEN self<peer_id THEN peer_role ELSE my_role END,kind,target)
   ON CONFLICT(a,b,context_type,context_id) DO UPDATE SET context_id=excluded.context_id RETURNING id INTO link;
   INSERT INTO message_center.participants(conversation_id,user_id) VALUES(link,self),(link,peer_id) ON CONFLICT DO NOTHING;
   result:=jsonb_build_object('id',link);
 WHEN 'send' THEN
   PERFORM pg_advisory_xact_lock(hashtextextended('message-send-rate:'||self::text,0));
   SELECT c.* INTO conv FROM message_center.conversations c JOIN message_center.participants p ON p.conversation_id=c.id AND p.user_id=self
     WHERE c.id=target AND self IN(c.a,c.b) FOR UPDATE OF c;
   IF NOT FOUND THEN RAISE EXCEPTION 'MESSAGE_NOT_FOUND'; END IF;
   receiver:=CASE WHEN self=conv.a THEN conv.b ELSE conv.a END;
   PERFORM p.id FROM public.profiles p WHERE p.id=receiver AND p.account_status='active' FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'MESSAGE_PEER_UNAVAILABLE'; END IF;
   IF (SELECT count(*) FROM message_center.messages m WHERE m.sender_id=self AND m.created_at>clock_timestamp()-interval '1 minute')>=60 THEN RAISE EXCEPTION 'MESSAGE_RATE_LIMITED'; END IF;
   UPDATE message_center.conversations c SET next_sequence=c.next_sequence+1,updated_at=clock_timestamp() WHERE c.id=target RETURNING c.next_sequence INTO seq;
   INSERT INTO message_center.messages(conversation_id,sequence,sender_id,body) VALUES(target,seq,self,message_body) RETURNING * INTO saved;
   result:=jsonb_build_object('id',saved.id,'conversationId',target,'sequence',seq,'mine',true,'body',saved.body,
     'createdAt',to_char(saved.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
 WHEN 'conversation-read' THEN
   UPDATE message_center.participants p SET read_sequence=greatest(p.read_sequence,through_sequence) WHERE p.conversation_id=target AND p.user_id=self;
   result:=jsonb_build_object('id',target,'throughSequence',through_sequence);
 END CASE;
 INSERT INTO message_center.receipts(user_id,key,conversation_id,operation,fingerprint,result) VALUES(self,key_id,link,operation_name,fingerprint_value,result);
 RETURN QUERY SELECT result,false;
END $q$;
REVOKE ALL ON FUNCTION ido_consumer_messages.actor(),ido_consumer_messages.start_session(),
 ido_consumer_messages.context(text,uuid,uuid,uuid),ido_consumer_messages.mutate(text,uuid,text,uuid,text,uuid,uuid,uuid,text,bigint) FROM PUBLIC;
REVOKE ALL ON ido_consumer_messages.conversations,ido_consumer_messages.participants,ido_consumer_messages.messages,
 ido_consumer_messages.profiles,ido_consumer_messages.notifications,ido_consumer_messages.notification_preferences FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_consumer_messages TO :"web_role";
GRANT SELECT ON ido_consumer_messages.conversations,ido_consumer_messages.participants,ido_consumer_messages.messages,
 ido_consumer_messages.profiles,ido_consumer_messages.notifications,ido_consumer_messages.notification_preferences TO :"web_role";
GRANT EXECUTE ON FUNCTION ido_consumer_messages.actor(),ido_consumer_messages.start_session(),
 ido_consumer_messages.context(text,uuid,uuid,uuid),ido_consumer_messages.mutate(text,uuid,text,uuid,text,uuid,uuid,uuid,text,bigint) TO :"web_role";
COMMIT;
