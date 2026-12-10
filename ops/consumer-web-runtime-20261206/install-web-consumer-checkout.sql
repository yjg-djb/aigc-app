\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.checkout_role',:'web_role',true),set_config('ido.checkout_db',:'expected_db',true) \gset
DO $setup$
DECLARE target text:=current_setting('ido.checkout_role'); owner_id oid;
BEGIN
  IF current_database()<>current_setting('ido.checkout_db') OR NOT has_function_privilege(target,'ido_consumer_actions.interact(text,uuid,boolean,text,text)','EXECUTE')
     OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=target AND rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
     OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname=target)) THEN RAISE EXCEPTION 'Invalid checkout Web login'; END IF;
  SELECT oid INTO owner_id FROM pg_roles WHERE rolname='ido_consumer_checkout_owner';
  -- Frozen order triggers use unqualified names. Only a protected public schema may
  -- occur in the definer search path for those triggers.
  IF EXISTS(SELECT 1 FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
    WHERE n.nspname='public' AND a.privilege_type='CREATE' AND a.grantee<>n.nspowner
      AND a.grantee<>(SELECT datdba FROM pg_database WHERE datname=current_database())
      AND NOT EXISTS(SELECT 1 FROM pg_roles r WHERE r.oid=a.grantee AND r.rolsuper))
  THEN RAISE EXCEPTION 'Existing triggers require a protected public schema'; END IF;
  IF owner_id IS NULL THEN
    IF to_regnamespace('ido_consumer_checkout') IS NOT NULL THEN RAISE EXCEPTION 'Checkout schema collision'; END IF;
    CREATE ROLE ido_consumer_checkout_owner NOLOGIN NOINHERIT NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
  ELSIF NOT EXISTS(SELECT 1 FROM pg_roles r JOIN pg_namespace n ON n.nspname='ido_consumer_checkout'
    WHERE r.oid=owner_id AND NOT (r.rolcanlogin OR r.rolinherit OR r.rolbypassrls OR r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
    AND NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=owner_id OR roleid=owner_id)
    AND n.nspowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND obj_description(n.oid,'pg_namespace')='ido-consumer-checkout-v1')
  THEN RAISE EXCEPTION 'Checkout owner collision'; END IF;
  IF EXISTS(SELECT 1 FROM unnest(ARRAY['public.orders','public.addresses','public.cart_items','public.commerce_cart_states',
    'public.inventory_movements','public.order_lifecycle_events','public.checkout_order_submission_intents','public.checkout_order_submission_intent_events']) targets(relation)
    LEFT JOIN pg_class c ON c.oid=to_regclass(relation) WHERE c.oid IS NULL OR NOT c.relrowsecurity OR pg_get_userbyid(c.relowner)=target) THEN RAISE EXCEPTION 'Checkout row policies unavailable'; END IF;
END
$setup$;
CREATE SCHEMA IF NOT EXISTS ido_consumer_checkout;
COMMENT ON SCHEMA ido_consumer_checkout IS 'ido-consumer-checkout-v1';
REVOKE ALL ON SCHEMA ido_consumer_checkout FROM PUBLIC;
GRANT USAGE,CREATE ON SCHEMA ido_consumer_checkout TO ido_consumer_checkout_owner;
GRANT USAGE ON SCHEMA public TO ido_consumer_checkout_owner;
DO $exp_policy_usage$
BEGIN
  -- Allow the existing SECURITY INVOKER experience_purchase trigger on public.orders to resolve ai_experience_policy.releases%ROWTYPE
  -- before its unpaid-order early return (same narrow schema-only USAGE grant as accounting-order-expiry.sql; zero table/data privileges).
  IF to_regnamespace('ai_experience_policy') IS NOT NULL THEN
    GRANT USAGE ON SCHEMA ai_experience_policy TO ido_consumer_checkout_owner;
  END IF;
END $exp_policy_usage$;
GRANT SELECT(id,status,store_id,name,cover_url,sku,base_price,price_version,shipping_fee,category_id,brand_rights_current,ip_rights_current),UPDATE(id) ON public.products TO ido_consumer_checkout_owner;
GRANT SELECT(id,status,allows_products) ON public.product_categories TO ido_consumer_checkout_owner;
GRANT SELECT(id,name,status,qualification_expires_at,owner_id),UPDATE(id) ON public.stores TO ido_consumer_checkout_owner;
GRANT SELECT(id,product_id,stock,price_version,image_url,sku,price,manufacturing_spec),UPDATE(stock,updated_at) ON public.product_variants TO ido_consumer_checkout_owner;
GRANT SELECT(user_id,product_id,variant_id,quantity,customization),DELETE ON public.cart_items TO ido_consumer_checkout_owner;
GRANT SELECT(user_id,version),INSERT(user_id),UPDATE(version,updated_at) ON public.commerce_cart_states TO ido_consumer_checkout_owner;
GRANT SELECT(id,user_id,recipient,phone,province,city,district,detail),UPDATE(id) ON public.addresses TO ido_consumer_checkout_owner;
GRANT SELECT(id,account_domain,account_status),UPDATE(updated_at) ON public.profiles TO ido_consumer_checkout_owner;
GRANT SELECT(id,address_id,user_id,order_no,address_snapshot,subtotal,shipping_fee,discount,total,currency,note,status,payment_status,
  idempotency_key,checkout_request_fingerprint,version,tracking_no,tracking_carrier,created_at,updated_at,paid_at,processing_at,shipped_at,
  completed_at,cancelled_at,refunded_at,payment_due_at,expired_at,payment_anomaly,admin_note),
  INSERT(order_no,user_id,address_id,address_snapshot,subtotal,shipping_fee,total,note,idempotency_key,checkout_request_fingerprint,checkout_cart_version,payment_due_at),
  UPDATE(status,version,status_updated_by,updated_at,cancelled_at,expired_at,admin_note) ON public.orders TO ido_consumer_checkout_owner;
GRANT USAGE ON SEQUENCE public.order_number_sequence TO ido_consumer_checkout_owner;
GRANT SELECT(id,order_id,fulfillment_id,product_id,variant_id,store_id,product_name,product_image,sku,unit_price,quantity,customization,line_total,price_version,created_at,inventory_restored_at),
  INSERT(order_id,fulfillment_id,product_id,variant_id,store_id,product_name,product_image,sku,unit_price,quantity,customization,line_total,price_version),
  UPDATE(inventory_restored_at,inventory_restore_reason) ON public.order_items TO ido_consumer_checkout_owner;
GRANT SELECT(id,order_id,store_id,store_name,status,subtotal,tracking_carrier,tracking_no,created_at,updated_at,processing_at,shipped_at,completed_at,cancelled_at,refunded_at,version),
  INSERT(order_id,store_id,store_name,subtotal),UPDATE(status,version,status_updated_by,updated_at,cancelled_at) ON public.order_fulfillments TO ido_consumer_checkout_owner;
GRANT SELECT(actor_id,scope,target_id,idempotency_key,request_fingerprint,response_payload),
  INSERT(actor_id,scope,target_id,idempotency_key,request_fingerprint,response_payload) ON public.commerce_action_idempotency TO ido_consumer_checkout_owner;
GRANT SELECT(id,order_id,status),UPDATE(updated_at) ON public.payments TO ido_consumer_checkout_owner;
GRANT INSERT(store_id,product_id,variant_id,event_type,previous_stock,new_stock,delta,source,reason,reference_type,reference_id,created_by,metadata)
  ON public.inventory_movements TO ido_consumer_checkout_owner;
GRANT INSERT(order_id,user_id,event_type,from_status,to_status,source_event_key,metadata),SELECT(source_event_key) ON public.order_lifecycle_events TO ido_consumer_checkout_owner;
GRANT INSERT(event_key,event_type,aggregate_type,aggregate_id,user_id,payload),SELECT(event_key) ON public.commerce_outbox TO ido_consumer_checkout_owner;
GRANT INSERT(deployment_scope,event_name,route_group,source_group,quantity,trusted,source_event_key),SELECT(source_event_key) ON public.conversion_funnel_events TO ido_consumer_checkout_owner;
GRANT SELECT(deployment_scope,bucket_started_on,event_name,trusted,quantity),
  INSERT(deployment_scope,bucket_started_on,event_name,trusted,quantity),UPDATE(quantity) ON public.conversion_funnel_daily_rollups TO ido_consumer_checkout_owner;
GRANT SELECT(order_id) ON public.designer_order_deliveries TO ido_consumer_checkout_owner;
DO $movements$
DECLARE rec record;
BEGIN
  -- Ensure order_lifecycle_events allows buyer_cancelled on existing databases even before app migration runs.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.order_lifecycle_events'::regclass AND contype='c'
      AND pg_get_constraintdef(oid) LIKE '%buyer_cancelled%'
  ) THEN
    FOR rec IN
      SELECT conname FROM pg_constraint
      WHERE conrelid='public.order_lifecycle_events'::regclass AND contype='c'
        AND pg_get_constraintdef(oid) LIKE '%event_type%'
    LOOP
      EXECUTE format('ALTER TABLE public.order_lifecycle_events DROP CONSTRAINT %I', rec.conname);
    END LOOP;
    ALTER TABLE public.order_lifecycle_events
      ADD CONSTRAINT order_lifecycle_events_event_type_check
      CHECK (event_type IN ('pending_payment_expired','buyer_cancelled'));
  END IF;
  DROP POLICY IF EXISTS ido_buyer_checkout_movement ON public.inventory_movements;
  CREATE POLICY ido_buyer_checkout_movement ON public.inventory_movements FOR INSERT TO ido_consumer_checkout_owner
  WITH CHECK(reference_type='order' AND (
      (source='checkout' AND event_type='decrease' AND delta<0)
      OR (source IN ('order_expiry','order_restore') AND event_type='increase' AND delta>0)
    )
    AND EXISTS(SELECT 1 FROM public.orders o WHERE o.id::text=reference_id AND o.user_id=nullif(current_setting('app.account_id',true),'')::uuid));
  IF NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='public.designer_order_deliveries'::regclass AND polname='ido_buyer_checkout_designer_guard') THEN
    CREATE POLICY ido_buyer_checkout_designer_guard ON public.designer_order_deliveries FOR SELECT TO ido_consumer_checkout_owner
      USING(EXISTS(SELECT 1 FROM public.orders o WHERE o.id=order_id AND o.user_id=nullif(current_setting('app.account_id',true),'')::uuid));
  END IF;
  IF (to_regclass('public.crowdfunding_campaigns') IS NULL)<>(to_regclass('public.crowdfunding_reservations') IS NULL) THEN RAISE EXCEPTION 'Incomplete crowdfunding schema'; END IF;
  IF to_regclass('public.crowdfunding_campaigns') IS NOT NULL THEN
    GRANT SELECT(id,product_id,status,priority_until) ON public.crowdfunding_campaigns TO ido_consumer_checkout_owner;
    GRANT SELECT(campaign_id,user_id,quantity) ON public.crowdfunding_reservations TO ido_consumer_checkout_owner;
    IF NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='public.crowdfunding_campaigns'::regclass AND polname='ido_checkout_active_priority') THEN
      CREATE POLICY ido_checkout_active_priority ON public.crowdfunding_campaigns FOR SELECT TO ido_consumer_checkout_owner
        USING(status='priced' AND priority_until>statement_timestamp());
    END IF;
    IF NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='public.crowdfunding_reservations'::regclass AND polname='ido_checkout_own_reservation') THEN
      CREATE POLICY ido_checkout_own_reservation ON public.crowdfunding_reservations FOR SELECT TO ido_consumer_checkout_owner
        USING(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
    END IF;
  END IF;
END
$movements$;
CREATE OR REPLACE VIEW ido_consumer_checkout.orders WITH (security_barrier=true) AS
 SELECT id,user_id,order_no,address_id,address_snapshot,subtotal,shipping_fee,discount,total,currency,note,status,payment_status,idempotency_key,
  tracking_no,tracking_carrier,created_at,updated_at,paid_at,processing_at,shipped_at,completed_at,cancelled_at,refunded_at,payment_due_at,expired_at
 FROM public.orders WHERE user_id=nullif(current_setting('app.account_id',true),'')::uuid;
CREATE OR REPLACE VIEW ido_consumer_checkout.order_items WITH (security_barrier=true) AS
 SELECT i.id,i.order_id,i.fulfillment_id,i.product_id,i.variant_id,i.store_id,i.product_name,i.product_image,i.sku,i.unit_price,i.quantity,i.customization,i.line_total,i.price_version,i.created_at
 FROM public.order_items i JOIN public.orders o ON o.id=i.order_id WHERE o.user_id=nullif(current_setting('app.account_id',true),'')::uuid;
CREATE OR REPLACE VIEW ido_consumer_checkout.order_fulfillments WITH (security_barrier=true) AS
 SELECT f.id,f.order_id,f.store_id,f.store_name,f.status,f.subtotal,f.tracking_carrier,f.tracking_no,f.created_at,f.updated_at,f.processing_at,f.shipped_at,f.completed_at,f.cancelled_at,f.refunded_at
 FROM public.order_fulfillments f JOIN public.orders o ON o.id=f.order_id WHERE o.user_id=nullif(current_setting('app.account_id',true),'')::uuid;
ALTER VIEW ido_consumer_checkout.orders OWNER TO ido_consumer_checkout_owner;
ALTER VIEW ido_consumer_checkout.order_items OWNER TO ido_consumer_checkout_owner;
ALTER VIEW ido_consumer_checkout.order_fulfillments OWNER TO ido_consumer_checkout_owner;
GRANT USAGE ON SCHEMA ido_consumer_checkout TO :"web_role";
GRANT SELECT ON ido_consumer_checkout.orders,ido_consumer_checkout.order_items,ido_consumer_checkout.order_fulfillments TO :"web_role";
-- The existing application uses these RLS-protected session records for recoverable submission.
GRANT SELECT,INSERT(user_id,idempotency_key,session_binding_id,checkout_payload,request_fingerprint),
    UPDATE(status,order_id,checkout_payload,failure_code,expires_at,updated_at) ON public.checkout_order_submission_intents TO :"web_role";
GRANT INSERT(user_id,idempotency_key,event_type,order_id,failure_code),
    SELECT(user_id,idempotency_key,event_type) ON public.checkout_order_submission_intent_events TO :"web_role";
GRANT UPDATE(updated_at) ON public.addresses TO :"web_role";
CREATE OR REPLACE FUNCTION ido_consumer_checkout.priority_check(ids uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
DECLARE actor uuid:=nullif(current_setting('app.account_id',true),'')::uuid; product uuid;
BEGIN
  IF actor IS NULL OR ids IS NULL OR cardinality(ids) NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Invalid purchase priority request' USING ERRCODE='22023'; END IF;
  FOR product IN SELECT DISTINCT v FROM unnest(ids) v ORDER BY v LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('crowdfunding-purchase:'||product::text,0));
  END LOOP;
  IF to_regclass('public.crowdfunding_campaigns') IS NULL AND to_regclass('public.crowdfunding_reservations') IS NULL THEN RETURN; END IF;
  IF to_regclass('public.crowdfunding_campaigns') IS NULL OR to_regclass('public.crowdfunding_reservations') IS NULL THEN RAISE EXCEPTION 'Partial crowdfunding installation' USING ERRCODE='P4211'; END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='public.crowdfunding_campaigns'::regclass AND polname='ido_checkout_active_priority'
       AND (SELECT oid FROM pg_roles WHERE rolname=current_user)=ANY(polroles))
     OR NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='public.crowdfunding_reservations'::regclass AND polname='ido_checkout_own_reservation'
       AND (SELECT oid FROM pg_roles WHERE rolname=current_user)=ANY(polroles))
  THEN RAISE EXCEPTION 'Missing checkout priority contract' USING ERRCODE='P4211'; END IF;
  IF EXISTS(WITH c AS MATERIALIZED (SELECT id,product_id FROM public.crowdfunding_campaigns WHERE product_id=ANY(ids) AND status='priced' AND priority_until>clock_timestamp())
    SELECT 1 FROM c WHERE NOT EXISTS(SELECT 1 FROM c eligible JOIN public.crowdfunding_reservations r ON r.campaign_id=eligible.id
      WHERE eligible.product_id=c.product_id AND r.user_id=actor AND r.quantity>0)) THEN RAISE EXCEPTION 'Priority reservation required' USING ERRCODE='P4210'; END IF;
END
$body$;
CREATE OR REPLACE FUNCTION ido_consumer_checkout.place(request jsonb, idem uuid, fingerprint text)
RETURNS TABLE(order_id uuid,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $body$
DECLARE actor uuid:=nullif(current_setting('app.account_id',true),'')::uuid;
  addr uuid:=(request->>'addressId')::uuid; cart_version uuid:=(request->>'expectedCartVersion')::uuid;
  direct boolean:=coalesce(request->>'source'='direct',false); prior record; item record; product record; variant record;
  line jsonb; resolved jsonb:='[]'; address_snapshot jsonb; order_num text; active_version uuid; store_fulfillment uuid; store record;
  cost numeric; effective_price uuid; title text; image text; sku_code text; quantity integer; store_id uuid; changed_stock integer;
  subtotal numeric; shipping numeric; ordered uuid; ordered_no text;
BEGIN
  IF actor IS NULL OR idem IS NULL OR fingerprint IS NULL OR length(fingerprint) NOT BETWEEN 1 AND 160 OR request IS NULL OR jsonb_typeof(request)<>'object'
     OR jsonb_typeof(request->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(request->'items') NOT BETWEEN 1 AND 50
     OR octet_length(request::text)>1000000 OR length(coalesce(request->>'note',''))>500 THEN RAISE EXCEPTION 'Invalid checkout request' USING ERRCODE='22023'; END IF;
  IF (request ? 'source' AND NOT direct) OR (direct AND (cart_version IS NOT NULL OR addr IS NULL OR jsonb_array_length(request->'items')<>1)) OR (NOT direct AND cart_version IS NULL) THEN
    RAISE EXCEPTION 'Invalid checkout source' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('order:'||actor::text||':'||idem::text,0));
  SELECT o.id,o.checkout_request_fingerprint INTO prior FROM public.orders o WHERE o.user_id=actor AND o.idempotency_key=idem;
  IF FOUND THEN
    IF prior.checkout_request_fingerprint IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION 'Order key conflict' USING ERRCODE='P4201'; END IF;
    order_id:=prior.id; replayed:=true; RETURN NEXT; RETURN;
  END IF;
  PERFORM p.id FROM public.profiles p WHERE p.id=actor AND p.account_domain='consumer'
    AND p.account_status IN ('active','deletion_scheduled') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inactive consumer' USING ERRCODE='P4212'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(request->'items') entry GROUP BY (entry->>'product_id')::uuid,(entry->>'variant_id')::uuid HAVING count(*)>1) THEN
    RAISE EXCEPTION 'Duplicate checkout line' USING ERRCODE='22023'; END IF;
  IF NOT direct THEN
    INSERT INTO public.commerce_cart_states(user_id) VALUES(actor) ON CONFLICT(user_id) DO NOTHING;
    SELECT version INTO active_version FROM public.commerce_cart_states WHERE user_id=actor FOR UPDATE;
    IF active_version IS DISTINCT FROM cart_version THEN RAISE EXCEPTION 'Cart version changed' USING ERRCODE='P4202'; END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('checkout-user:'||actor::text,0));
  PERFORM ido_consumer_checkout.priority_check(ARRAY(SELECT (value->>'product_id')::uuid FROM jsonb_array_elements(request->'items')));
  IF to_regprocedure('ido_trust.evaluate_checkout_risk(uuid[])') IS NOT NULL THEN
    PERFORM ido_trust.evaluate_checkout_risk(ARRAY(SELECT (value->>'product_id')::uuid FROM jsonb_array_elements(request->'items')));
  END IF;
  IF addr IS NOT NULL THEN
    SELECT jsonb_build_object('recipient',a.recipient,'phone',a.phone,'province',a.province,'city',a.city,'district',a.district,'detail',a.detail)
      INTO address_snapshot FROM public.addresses a WHERE a.id=addr AND a.user_id=actor FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Address missing' USING ERRCODE='P4209'; END IF;
  END IF;
  FOR line IN SELECT value FROM jsonb_array_elements(request->'items') ORDER BY (value->>'product_id')::uuid,(value->>'variant_id')::uuid NULLS FIRST LOOP
    quantity:=(line->>'quantity')::integer;
    IF quantity IS NULL OR quantity NOT BETWEEN 1 AND 99 OR (line->>'product_id') IS NULL OR (line->>'expected_price_version') IS NULL
       OR jsonb_typeof(line->'customization') IS DISTINCT FROM 'object' OR octet_length((line->'customization')::text)>80000 OR (direct AND line->'customization'<>'{}'::jsonb) THEN
      RAISE EXCEPTION 'Invalid checkout line' USING ERRCODE='22023'; END IF;
    IF NOT direct AND NOT EXISTS(SELECT 1 FROM public.cart_items c WHERE c.user_id=actor AND c.product_id=(line->>'product_id')::uuid
      AND c.variant_id IS NOT DISTINCT FROM (line->>'variant_id')::uuid AND c.quantity=(line->>'quantity')::integer AND c.customization=line->'customization') THEN
      RAISE EXCEPTION 'Cart line changed' USING ERRCODE='P4203'; END IF;
    SELECT p.id,p.store_id,p.name,p.cover_url,p.sku,p.base_price,p.price_version,p.shipping_fee,p.status,p.category_id,p.brand_rights_current,p.ip_rights_current,s.name store_name,s.status store_status,s.qualification_expires_at
      INTO product FROM public.products p JOIN public.stores s ON s.id=p.store_id WHERE p.id=(line->>'product_id')::uuid FOR UPDATE OF p,s;
    IF NOT FOUND OR product.status<>'active' OR NOT product.brand_rights_current OR NOT product.ip_rights_current
       OR (product.category_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.product_categories c WHERE c.id=product.category_id AND c.status='active' AND c.allows_products=true))
       OR product.store_status<>'active' OR product.qualification_expires_at IS NULL OR product.qualification_expires_at<=clock_timestamp() THEN
      RAISE EXCEPTION 'Unavailable product or store' USING ERRCODE='P4204'; END IF;
    cost:=product.base_price; effective_price:=product.price_version; image:=product.cover_url; sku_code:=product.sku;
    IF (line->>'variant_id') IS NULL THEN
      IF EXISTS(SELECT 1 FROM public.product_variants v WHERE v.product_id=product.id) THEN RAISE EXCEPTION 'Variant required' USING ERRCODE='P4205'; END IF;
    ELSE
      SELECT v.id,v.stock,v.price,v.price_version,v.image_url,v.sku,v.manufacturing_spec INTO variant FROM public.product_variants v WHERE v.id=(line->>'variant_id')::uuid AND v.product_id=product.id FOR UPDATE;
      IF NOT FOUND OR coalesce(variant.manufacturing_spec->>'sale_paused','false')='true' THEN RAISE EXCEPTION 'Variant unavailable' USING ERRCODE='P4206'; END IF;
      IF variant.stock<quantity THEN RAISE EXCEPTION 'Insufficient stock' USING ERRCODE='P4207'; END IF;
      cost:=variant.price; effective_price:=variant.price_version; image:=coalesce(variant.image_url,product.cover_url); sku_code:=coalesce(variant.sku,product.sku);
    END IF;
    IF effective_price IS DISTINCT FROM (line->>'expected_price_version')::uuid THEN RAISE EXCEPTION 'Price changed' USING ERRCODE='P4208'; END IF;
    resolved:=resolved||jsonb_build_array(line||jsonb_build_object('store',product.store_id,'store_name',product.store_name,'name',product.name,
      'image',image,'sku',sku_code,'unit_price',cost,'shipping',product.shipping_fee,'line_total',cost*quantity));
  END LOOP;
  SELECT sum((e->>'line_total')::numeric),sum((e->>'shipping')::numeric) INTO subtotal,shipping FROM jsonb_array_elements(resolved) e;
  ordered_no:='OD'||to_char(clock_timestamp(),'YYYYMMDD')||lpad(nextval('public.order_number_sequence')::text,10,'0');
  INSERT INTO public.orders(order_no,user_id,address_id,address_snapshot,subtotal,shipping_fee,total,note,idempotency_key,checkout_request_fingerprint,checkout_cart_version,payment_due_at)
    VALUES(ordered_no,actor,addr,address_snapshot,subtotal,shipping,subtotal+shipping,coalesce(request->>'note',''),idem,fingerprint,cart_version,now()+interval '30 minutes') RETURNING id INTO ordered;
  FOR store IN SELECT (e->>'store')::uuid id,e->>'store_name' name,sum((e->>'line_total')::numeric) subtotal FROM jsonb_array_elements(resolved) e GROUP BY 1,2 ORDER BY 1 LOOP
    INSERT INTO public.order_fulfillments(order_id,store_id,store_name,subtotal) VALUES(ordered,store.id,store.name,store.subtotal) RETURNING id INTO store_fulfillment;
    FOR line IN SELECT value FROM jsonb_array_elements(resolved) WHERE (value->>'store')::uuid=store.id LOOP
      INSERT INTO public.order_items(order_id,fulfillment_id,product_id,variant_id,store_id,product_name,product_image,sku,unit_price,quantity,customization,line_total,price_version)
        VALUES(ordered,store_fulfillment,(line->>'product_id')::uuid,(line->>'variant_id')::uuid,store.id,line->>'name',line->>'image',line->>'sku',
          (line->>'unit_price')::numeric,(line->>'quantity')::integer,line->'customization',(line->>'line_total')::numeric,(line->>'expected_price_version')::uuid);
      IF (line->>'variant_id') IS NOT NULL THEN
        UPDATE public.product_variants v SET stock=v.stock-(line->>'quantity')::integer,updated_at=now()
          WHERE v.id=(line->>'variant_id')::uuid AND coalesce(v.manufacturing_spec->>'sale_paused','false')<>'true' AND v.stock>=(line->>'quantity')::integer RETURNING v.stock INTO changed_stock;
        IF NOT FOUND THEN RAISE EXCEPTION 'Insufficient stock' USING ERRCODE='P4207'; END IF;
        INSERT INTO public.inventory_movements(store_id,product_id,variant_id,event_type,previous_stock,new_stock,delta,source,reason,reference_type,reference_id,created_by,metadata)
          VALUES(store.id,(line->>'product_id')::uuid,(line->>'variant_id')::uuid,'decrease',changed_stock+(line->>'quantity')::integer,changed_stock,
            -(line->>'quantity')::integer,'checkout','订单创建扣减','order',ordered::text,actor,jsonb_build_object('order_no',ordered_no));
      END IF;
      IF NOT direct THEN DELETE FROM public.cart_items c WHERE c.user_id=actor AND c.product_id=(line->>'product_id')::uuid AND c.variant_id IS NOT DISTINCT FROM (line->>'variant_id')::uuid; END IF;
    END LOOP;
  END LOOP;
  INSERT INTO public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload) VALUES('order.created:'||ordered::text,'notification.order.created',
    'order',ordered,actor,jsonb_build_object('type','order','title','订单已创建','body','请完成支付以继续处理订单','data',jsonb_build_object('order_id',ordered))) ON CONFLICT(event_key) DO NOTHING;
  order_id:=ordered; replayed:=false; RETURN NEXT;
END
$body$;
CREATE OR REPLACE FUNCTION ido_consumer_checkout.expire_due(batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $body$
DECLARE actor uuid:=nullif(current_setting('app.account_id',true),'')::uuid; o record; line record;
  total_attempts integer; locked_attempts integer; can_close boolean; now_at timestamptz; stock_now integer; completed integer:=0;
BEGIN
  IF actor IS NULL OR batch IS NULL OR batch NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Invalid expiry request' USING ERRCODE='22023'; END IF;
  FOR o IN SELECT so.id,so.order_no FROM public.orders so WHERE so.user_id=actor
    AND so.status='pending_payment' AND so.payment_status='unpaid' AND so.payment_due_at<=now() AND so.payment_anomaly IS NULL
    AND NOT EXISTS(SELECT 1 FROM public.payments p WHERE p.order_id=so.id AND p.status NOT IN ('pending','failed'))
    ORDER BY so.payment_due_at,so.id LIMIT batch FOR UPDATE SKIP LOCKED LOOP
    SELECT count(*) INTO total_attempts FROM public.payments p WHERE p.order_id=o.id;
    SELECT count(*),coalesce(bool_and(s.status IN ('pending','failed')),true) INTO locked_attempts,can_close
      FROM (SELECT p.status FROM public.payments p WHERE p.order_id=o.id FOR UPDATE SKIP LOCKED) s;
    IF locked_attempts<>total_attempts OR NOT can_close THEN CONTINUE; END IF;
    now_at:=clock_timestamp();
    FOR line IN SELECT i.id,i.store_id,i.product_id,i.variant_id,i.quantity FROM public.order_items i
      WHERE i.order_id=o.id AND i.variant_id IS NOT NULL AND i.inventory_restored_at IS NULL ORDER BY i.variant_id,i.id FOR UPDATE LOOP
      UPDATE public.product_variants v SET stock=v.stock+line.quantity,updated_at=now() WHERE v.id=line.variant_id RETURNING v.stock INTO stock_now;
      IF FOUND THEN
        INSERT INTO public.inventory_movements(store_id,product_id,variant_id,event_type,previous_stock,new_stock,delta,source,reason,reference_type,reference_id,created_by,metadata)
          VALUES(line.store_id,line.product_id,line.variant_id,'increase',stock_now-line.quantity,stock_now,line.quantity,'order_expiry','待支付订单超时释放库存',
            'order',o.id::text,NULL,jsonb_build_object('order_no',o.order_no));
        UPDATE public.order_items SET inventory_restored_at=now_at,inventory_restore_reason='pending_payment_expired' WHERE id=line.id AND inventory_restored_at IS NULL;
      END IF;
    END LOOP;
    UPDATE public.orders SET status='cancelled',version=version+1,updated_at=now_at,cancelled_at=coalesce(cancelled_at,now_at),
      expired_at=coalesce(expired_at,now_at),admin_note=CASE WHEN admin_note='' THEN 'pending_payment_expired' ELSE admin_note END
      WHERE id=o.id AND user_id=actor AND status='pending_payment' AND payment_status='unpaid';
    IF NOT FOUND THEN RAISE EXCEPTION 'Pending order changed during expiry' USING ERRCODE='40001'; END IF;
    UPDATE public.order_fulfillments SET status='cancelled',version=version+1,updated_at=now_at,cancelled_at=coalesce(cancelled_at,now_at)
      WHERE order_id=o.id AND status='pending_payment';
    INSERT INTO public.order_lifecycle_events(order_id,user_id,event_type,from_status,to_status,source_event_key,metadata)
      VALUES(o.id,actor,'pending_payment_expired','pending_payment','cancelled','order.expired:'||o.id::text,jsonb_build_object('order_no',o.order_no))
      ON CONFLICT(source_event_key) DO NOTHING;
    INSERT INTO public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload) VALUES('order.expired:'||o.id::text,'notification.order.expired','order',o.id,actor,
      jsonb_build_object('type','order_status','title','订单超时已关闭','body','订单超过支付时限已自动关闭，如需购买可重新下单','data',jsonb_build_object('order_id',o.id,'order_no',o.order_no,'status','cancelled','reason','pending_payment_expired')))
      ON CONFLICT(event_key) DO NOTHING;
    completed:=completed+1;
  END LOOP;
  RETURN completed;
END
$body$;
CREATE OR REPLACE FUNCTION ido_consumer_checkout.cancel_pending(target uuid,idem uuid,fp text,note text DEFAULT '')
RETURNS TABLE(order_id uuid,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $body$
DECLARE actor uuid:=nullif(current_setting('app.account_id',true),'')::uuid;
  prior record; current record; line record;
  now_at timestamptz:=clock_timestamp(); stock_now integer; reason_text text:=coalesce(nullif(btrim(note),''),'buyer_cancelled');
BEGIN
  IF actor IS NULL OR target IS NULL OR idem IS NULL OR fp IS NULL OR fp !~ '^[0-9a-f]{64}$' OR length(coalesce(note,''))>200 THEN
    RAISE EXCEPTION 'Invalid cancel request' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('commerce:'||actor::text||':consumer_order_cancel:'||idem::text,0));
  SELECT r.target_id,r.request_fingerprint INTO prior FROM public.commerce_action_idempotency r WHERE r.actor_id=actor AND r.scope='consumer_order_cancel' AND r.idempotency_key=idem;
  IF FOUND THEN
    IF prior.target_id IS DISTINCT FROM target OR prior.request_fingerprint IS DISTINCT FROM fp THEN
      RAISE EXCEPTION 'Order cancel idempotency conflict' USING ERRCODE='P4216';
    END IF;
    order_id:=target; replayed:=true; RETURN NEXT; RETURN;
  END IF;
  SELECT o.id,o.order_no,o.status,o.payment_status,o.payment_anomaly INTO current FROM public.orders o WHERE o.id=target AND o.user_id=actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found' USING ERRCODE='P4213'; END IF;
  IF current.status<>'pending_payment' OR current.payment_status<>'unpaid' OR current.payment_anomaly IS NOT NULL THEN
    RAISE EXCEPTION 'Order cannot be cancelled' USING ERRCODE='P4214';
  END IF;
  PERFORM 1 FROM public.payments p WHERE p.order_id=target FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.payments p WHERE p.order_id=target AND p.status<>'failed') THEN
    RAISE EXCEPTION 'Order has active or completed payment' USING ERRCODE='P4215';
  END IF;
  FOR line IN SELECT i.id,i.store_id,i.product_id,i.variant_id,i.quantity FROM public.order_items i
    WHERE i.order_id=target AND i.variant_id IS NOT NULL AND i.inventory_restored_at IS NULL ORDER BY i.variant_id,i.id FOR UPDATE LOOP
    UPDATE public.product_variants v SET stock=v.stock+line.quantity,updated_at=now_at WHERE v.id=line.variant_id RETURNING v.stock INTO stock_now;
    IF FOUND THEN
      INSERT INTO public.inventory_movements(store_id,product_id,variant_id,event_type,previous_stock,new_stock,delta,source,reason,reference_type,reference_id,created_by,metadata)
        VALUES(line.store_id,line.product_id,line.variant_id,'increase',stock_now-line.quantity,stock_now,line.quantity,'order_restore','买家取消待支付订单释放库存',
          'order',target::text,actor,jsonb_build_object('order_no',current.order_no,'reason',reason_text));
      UPDATE public.order_items oi SET inventory_restored_at=now_at,inventory_restore_reason='buyer_cancelled' WHERE oi.id=line.id AND oi.inventory_restored_at IS NULL;
    END IF;
  END LOOP;
  UPDATE public.orders o SET status='cancelled',version=o.version+1,status_updated_by=actor,updated_at=now_at,cancelled_at=coalesce(o.cancelled_at,now_at)
    WHERE o.id=target AND o.user_id=actor AND o.status='pending_payment' AND o.payment_status='unpaid';
  IF NOT FOUND THEN RAISE EXCEPTION 'Order changed during cancel' USING ERRCODE='P4214'; END IF;
  UPDATE public.order_fulfillments f SET status='cancelled',version=f.version+1,status_updated_by=actor,updated_at=now_at,cancelled_at=coalesce(f.cancelled_at,now_at)
    WHERE f.order_id=target AND f.status='pending_payment';
  INSERT INTO public.order_lifecycle_events(order_id,user_id,event_type,from_status,to_status,source_event_key,metadata)
    VALUES(target,actor,'buyer_cancelled','pending_payment','cancelled','order.buyer_cancelled:'||target::text,jsonb_build_object('order_no',current.order_no,'reason',reason_text))
    ON CONFLICT(source_event_key) DO NOTHING;
  INSERT INTO public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
    VALUES('order.buyer_cancelled:'||target::text,'notification.order.status','order',target,actor,
      jsonb_build_object('type','order_status','title','订单已取消','body','您的订单已取消，如需购买可重新下单','data',jsonb_build_object('order_id',target,'order_no',current.order_no,'status','cancelled','reason','buyer_cancelled')))
    ON CONFLICT(event_key) DO NOTHING;
  INSERT INTO public.commerce_action_idempotency(actor_id,scope,target_id,idempotency_key,request_fingerprint,response_payload)
    VALUES(actor,'consumer_order_cancel',target,idem,fp,jsonb_build_object('order_id',target,'status','cancelled'));
  order_id:=target; replayed:=false; RETURN NEXT;
END
$body$;
ALTER FUNCTION ido_consumer_checkout.priority_check(uuid[]) OWNER TO ido_consumer_checkout_owner;
ALTER FUNCTION ido_consumer_checkout.place(jsonb,uuid,text) OWNER TO ido_consumer_checkout_owner;
ALTER FUNCTION ido_consumer_checkout.expire_due(integer) OWNER TO ido_consumer_checkout_owner;
ALTER FUNCTION ido_consumer_checkout.cancel_pending(uuid,uuid,text,text) OWNER TO ido_consumer_checkout_owner;
REVOKE CREATE ON SCHEMA ido_consumer_checkout FROM ido_consumer_checkout_owner;
REVOKE ALL ON FUNCTION ido_consumer_checkout.priority_check(uuid[]),ido_consumer_checkout.place(jsonb,uuid,text),ido_consumer_checkout.expire_due(integer),ido_consumer_checkout.cancel_pending(uuid,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_consumer_checkout.priority_check(uuid[]),ido_consumer_checkout.place(jsonb,uuid,text),ido_consumer_checkout.expire_due(integer),ido_consumer_checkout.cancel_pending(uuid,uuid,text,text) TO :"web_role";
DO $trust_checkout_grants$
BEGIN
  IF to_regnamespace('ido_trust') IS NOT NULL AND to_regprocedure('ido_trust.evaluate_checkout_risk(uuid[])') IS NOT NULL THEN
    GRANT USAGE ON SCHEMA ido_trust TO ido_consumer_checkout_owner;
    GRANT EXECUTE ON FUNCTION ido_trust.evaluate_checkout_risk(uuid[]) TO ido_consumer_checkout_owner;
  END IF;
END $trust_checkout_grants$;
COMMIT;
