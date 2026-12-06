CREATE TABLE IF NOT EXISTS ido_order_maintenance.settings(
 singleton boolean PRIMARY KEY CHECK(singleton),web_role name NOT NULL,worker_role name NOT NULL,
 receipt_days integer NOT NULL CHECK(receipt_days BETWEEN 7 AND 30),stale_hours integer NOT NULL CHECK(stale_hours>=0)
);
CREATE TABLE IF NOT EXISTS ido_order_maintenance.state(
 singleton boolean PRIMARY KEY CHECK(singleton), release_sha text NOT NULL, backend_pid integer NOT NULL, ready boolean NOT NULL,
 checked_at timestamptz NOT NULL, last_stale_sweep timestamptz, last_receipt_sweep timestamptz
);
CREATE OR REPLACE FUNCTION ido_order_maintenance.leader(pid integer) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $f$
 SELECT EXISTS(SELECT FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database())
   AND classid=6296 AND objid=14903 AND objsubid=2 AND granted AND mode='ExclusiveLock' AND pg_locks.pid=$1)
$f$;

CREATE OR REPLACE FUNCTION ido_order_maintenance.remind(days integer) RETURNS integer
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $f$
DECLARE affected integer;
BEGIN
 INSERT INTO public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
 SELECT 'fulfillment.receipt_reminder:'||f.id,'notification.fulfillment.receipt_reminder','fulfillment',f.id,o.user_id,
  jsonb_build_object('type','store_fulfillment','title','即将自动确认收货',
  'body','订单 '||o.order_no||' 将在 2 天后自动确认收货。如果还没有收到商品或商品有问题，请在此之前申请售后。',
  'data',jsonb_build_object('order_id',o.id,'fulfillment_id',f.id,'store_id',f.store_id,'status','shipped','reason','auto_receipt_reminder'))
 FROM public.order_fulfillments f JOIN public.orders o ON o.id=f.order_id
 WHERE f.status='shipped' AND f.shipped_at<=now()-make_interval(days=>days-2) AND f.shipped_at>now()-make_interval(days=>days)
 AND o.status NOT IN('refunded','cancelled') AND o.payment_status<>'refunded'
 AND NOT EXISTS(SELECT FROM public.after_sale_requests r WHERE r.fulfillment_id=f.id AND r.status IN (__OPEN_CASES__))
 AND NOT EXISTS(SELECT FROM public.commerce_outbox x WHERE x.event_key='fulfillment.receipt_reminder:'||f.id)
 ORDER BY f.shipped_at,f.id LIMIT 100 ON CONFLICT(event_key) DO NOTHING;
 GET DIAGNOSTICS affected=ROW_COUNT;
 RETURN affected;
END $f$;

CREATE OR REPLACE FUNCTION ido_order_maintenance.confirm_due(days integer) RETURNS integer
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $f$
DECLARE pick record; parent record; shipment record; rolled text; affected integer:=0; stamp timestamptz;
BEGIN
 FOR pick IN
  SELECT f.id,f.order_id FROM public.order_fulfillments f JOIN public.orders o ON o.id=f.order_id
  WHERE f.status='shipped' AND f.shipped_at<=now()-make_interval(days=>days)
  AND o.status NOT IN('refunded','cancelled') AND o.payment_status<>'refunded'
  AND NOT EXISTS(SELECT FROM public.after_sale_requests r WHERE r.fulfillment_id=f.id AND r.status IN (__OPEN_CASES__))
  ORDER BY f.shipped_at,f.id LIMIT 100
 LOOP
  SELECT o.id,o.order_no,o.user_id,o.status INTO parent FROM public.orders o WHERE o.id=pick.order_id
   AND o.status NOT IN('refunded','cancelled') AND o.payment_status<>'refunded' FOR NO KEY UPDATE SKIP LOCKED;
  IF NOT FOUND THEN CONTINUE; END IF;
  SELECT f.id,f.store_id INTO shipment FROM public.order_fulfillments f WHERE f.id=pick.id AND f.order_id=parent.id
   AND f.status='shipped' AND f.shipped_at<=now()-make_interval(days=>days) FOR NO KEY UPDATE SKIP LOCKED;
  IF NOT FOUND THEN CONTINUE; END IF;
  IF EXISTS(SELECT FROM public.after_sale_requests r WHERE r.fulfillment_id=pick.id AND r.status IN (__OPEN_CASES__)) THEN CONTINUE; END IF;
  stamp:=clock_timestamp();
  UPDATE public.order_fulfillments SET status='completed',version=version+1,status_updated_by=NULL,updated_at=stamp,completed_at=stamp
   WHERE id=shipment.id AND status='shipped';
  SELECT CASE WHEN bool_and(status='completed') THEN 'completed' WHEN bool_and(status IN('shipped','completed')) THEN 'shipped'
   WHEN bool_or(status IN('processing','shipped','completed')) THEN 'processing' WHEN bool_or(status='paid') THEN 'paid'
   ELSE parent.status END INTO rolled FROM public.order_fulfillments WHERE order_id=parent.id AND status NOT IN('refunded','cancelled');
  UPDATE public.orders SET status=rolled,version=version+1,updated_at=stamp,
   completed_at=CASE WHEN rolled='completed' THEN coalesce(completed_at,stamp) ELSE completed_at END WHERE id=parent.id;
  INSERT INTO public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
   VALUES('fulfillment.status:'||shipment.id||':completed','notification.fulfillment.status','fulfillment',shipment.id,parent.user_id,
    jsonb_build_object('type','store_fulfillment','title','订单已自动确认收货',
     'body','订单 '||parent.order_no||' 发货已满 '||days||' 天，系统已自动确认收货',
     'data',jsonb_build_object('order_id',parent.id,'fulfillment_id',shipment.id,'store_id',shipment.store_id,'status','completed','reason','auto_confirmed')))
   ON CONFLICT(event_key) DO NOTHING;
  affected:=affected+1;
 END LOOP;
 RETURN affected;
END $f$;

CREATE OR REPLACE FUNCTION ido_order_maintenance.maintain(release text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE policy ido_order_maintenance.settings%ROWTYPE; prev ido_order_maintenance.state%ROWTYPE;
 worker text:='commerce-maintenance-'||pg_backend_pid(); problems jsonb:='[]'; can_deliver boolean:=true;
 retired integer:=0; sent integer:=0; content integer:=0; reminded integer:=0; confirmed integer:=0;
BEGIN
 SELECT * INTO STRICT policy FROM ido_order_maintenance.settings WHERE singleton;
 IF session_user<>policy.worker_role OR release IS NULL OR release!~'^[a-f0-9]{40}$' OR NOT ido_order_maintenance.leader(pg_backend_pid())
 THEN RAISE EXCEPTION 'Expected registered order-maintenance leader'; END IF;
 SELECT * INTO prev FROM ido_order_maintenance.state WHERE singleton FOR UPDATE;
 IF policy.stale_hours>0 AND (prev.last_stale_sweep IS NULL OR prev.last_stale_sweep<=now()-interval '5 minutes') THEN
  BEGIN
   UPDATE public.commerce_outbox SET status='dead',delivery_outcome='dead_letter',delivery_worker=worker,dead_at=now(),last_error='NOTIFICATION_OUTBOX_STALE'
    WHERE status IN('pending','failed') AND created_at<now()-make_interval(hours=>policy.stale_hours);
   GET DIAGNOSTICS retired=ROW_COUNT; prev.last_stale_sweep:=now();
  EXCEPTION WHEN OTHERS THEN can_deliver:=false;problems:=problems||jsonb_build_object('stage','retire','code',SQLSTATE); END;
 END IF;
 IF can_deliver THEN
  BEGIN SELECT claimed INTO sent FROM ido_order_maintenance.dispatch_transactional(100,worker);
  EXCEPTION WHEN OTHERS THEN problems:=problems||jsonb_build_object('stage','transactional','code',SQLSTATE); END;
 END IF;
 BEGIN SELECT claimed INTO content FROM ido_order_maintenance.dispatch_content(100,worker);
 EXCEPTION WHEN OTHERS THEN problems:=problems||jsonb_build_object('stage','content','code',SQLSTATE); END;
 IF prev.last_receipt_sweep IS NULL OR prev.last_receipt_sweep<=now()-interval '5 minutes' THEN
  BEGIN reminded:=ido_order_maintenance.remind(policy.receipt_days);
  EXCEPTION WHEN OTHERS THEN problems:=problems||jsonb_build_object('stage','remind','code',SQLSTATE); END;
  BEGIN confirmed:=ido_order_maintenance.confirm_due(policy.receipt_days);
  EXCEPTION WHEN OTHERS THEN problems:=problems||jsonb_build_object('stage','confirm','code',SQLSTATE); END;
  IF NOT EXISTS(SELECT FROM jsonb_array_elements(problems) e WHERE e->>'stage' IN ('remind','confirm')) THEN prev.last_receipt_sweep:=now(); END IF;
 END IF;
 INSERT INTO ido_order_maintenance.state VALUES(true,release,pg_backend_pid(),problems='[]'::jsonb,clock_timestamp(),prev.last_stale_sweep,prev.last_receipt_sweep)
  ON CONFLICT(singleton) DO UPDATE SET release_sha=excluded.release_sha,backend_pid=excluded.backend_pid,ready=excluded.ready,
  checked_at=excluded.checked_at,last_stale_sweep=excluded.last_stale_sweep,last_receipt_sweep=excluded.last_receipt_sweep;
 RETURN jsonb_build_object('ready',problems='[]'::jsonb,'retired',retired,'transactional',sent,'content',content,'reminded',reminded,'confirmed',confirmed,'errors',problems);
END $f$;

CREATE OR REPLACE FUNCTION ido_order_maintenance.stopped(release text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 UPDATE ido_order_maintenance.state SET ready=false,checked_at=clock_timestamp()
 WHERE singleton AND release_sha=$1 AND backend_pid=pg_backend_pid() AND ido_order_maintenance.leader(pg_backend_pid())
$f$;
CREATE OR REPLACE FUNCTION ido_order_maintenance.health() RETURNS TABLE(release_sha text,ready boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT s.release_sha,s.ready AND s.checked_at BETWEEN now()-interval '45 seconds' AND clock_timestamp() AND ido_order_maintenance.leader(s.backend_pid)
 AND EXISTS(SELECT FROM pg_stat_activity a JOIN ido_order_maintenance.settings p ON p.worker_role=a.usename
  WHERE a.pid=s.backend_pid AND a.datname=current_database() AND a.backend_start<=s.checked_at)
 FROM ido_order_maintenance.state s WHERE s.singleton
$f$;
