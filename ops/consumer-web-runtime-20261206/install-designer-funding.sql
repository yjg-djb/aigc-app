\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SELECT set_config('ido.designer_target',:'expected_db',true),set_config('ido.designer_worker',:'ai_worker_role',true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.designer_target') OR NOT EXISTS (
    SELECT FROM ido_agent_runtime.binding b JOIN pg_namespace n ON n.nspname='ido_agent_runtime'
    WHERE b.worker_role=current_setting('ido.designer_worker') AND n.nspowner=current_user::regrole
    AND obj_description(n.oid,'pg_namespace')='IDO 0149 independent AI scheduler v1')
 THEN RAISE EXCEPTION 'Wrong designer funding installation target'; END IF;
END $guard$;

-- Called inside the owner's admission transaction after the user, intent and quote have been checked.
-- A successful reservation precedes the original job INSERT so the unchanged 0149 trigger can verify it.
CREATE OR REPLACE FUNCTION ido_agent_runtime.reserve_generation_funding(actor uuid,generation uuid,price_credits integer,feature_kind text)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE account public.ai_credit_accounts%ROWTYPE; instant timestamptz; start_ts timestamptz; end_ts timestamptz;
 prior_end timestamptz; prior_start timestamptz; revision integer; p jsonb; policy_zone text; policy_hour integer;
 active_count integer; used integer; recent integer; earliest timestamptz; latest timestamptz; cooldown_until timestamptz;
 retry_at timestamptz; purchase_id uuid; source_name text; failure text; dimension record;
BEGIN
 IF actor IS NULL OR generation IS NULL OR price_credits IS NULL OR price_credits<=0 OR feature_kind IS NULL OR feature_kind NOT IN ('creation','display')
 THEN RAISE EXCEPTION 'AI_FUNDING_ARGUMENT_INVALID'; END IF;
 SELECT * INTO STRICT account FROM public.ai_credit_accounts WHERE user_id=actor FOR UPDATE;
 PERFORM FROM public.profiles WHERE id=actor AND account_status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_ACCESS_DISABLED'; END IF;
 IF EXISTS(SELECT FROM public.ai_generation_jobs WHERE id=generation) THEN RAISE EXCEPTION 'AI_GENERATION_RECEIPT_ALREADY_EXISTS'; END IF;
 instant:=clock_timestamp();
 SELECT count(*) INTO active_count FROM public.ai_generation_jobs WHERE user_id=actor AND status IN ('queued','processing','cancel_requested');
 IF to_regnamespace('ai_experience_runtime') IS NOT NULL THEN
   IF (SELECT count(*)<>1 OR count(*) FILTER (WHERE version=1 AND checksum='f991db14aca334cacf6b7c626bb9e26c82bcf7aa72d6b07bbd1760cc45d44c99')<>1
       FROM ai_experience_runtime.schema_version) THEN RAISE EXCEPTION 'EXPERIENCE_RUNTIME_SCHEMA_MISMATCH'; END IF;
   SELECT r.version,r.policy INTO revision,p FROM ai_experience_policy.releases r WHERE r.cancelled_at IS NULL AND r.effective_at<=instant
     ORDER BY r.effective_at DESC,r.version DESC LIMIT 1;
 END IF;
 IF revision IS NULL THEN
   IF account.cycle_ends_at<=instant THEN RAISE EXCEPTION 'AI_CREDITS_EXPIRED'; END IF;
   IF account.available_credits<price_credits THEN RAISE EXCEPTION 'AI_CREDITS_INSUFFICIENT'; END IF;
   IF active_count>=account.active_limit THEN RAISE EXCEPTION 'AI_ACTIVE_LIMIT_EXCEEDED'; END IF;
   SELECT count(*) INTO used FROM public.ai_generation_jobs WHERE user_id=actor AND created_at>=date_trunc('day',instant);
   IF used>=account.daily_limit THEN RAISE EXCEPTION 'AI_DAILY_QUOTA_EXCEEDED'; END IF;
   RETURN 'legacy';
 END IF;

 -- Existing policy revisions may predate the single daily allowance.
 IF NOT (p ? 'daily') AND jsonb_typeof(p->'creation')='object' AND jsonb_typeof(p->'display')='object' THEN
   IF jsonb_typeof(p#>'{creation,daily}') IS DISTINCT FROM 'number' OR jsonb_typeof(p#>'{display,daily}') IS DISTINCT FROM 'number'
   THEN RAISE EXCEPTION 'EXPERIENCE_RUNTIME_POLICY_INVALID'; END IF;
   p:=(p-'creation'-'display')||jsonb_build_object('daily',jsonb_build_object('total',(p#>>'{creation,daily}')::numeric+(p#>>'{display,daily}')::numeric));
 END IF;
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p-ARRAY['daily','reset','protection','purchase']<>'{}'::jsonb
 OR (p->'daily')-ARRAY['total']<>'{}'::jsonb OR (p->'reset')-ARRAY['hour','timezone']<>'{}'::jsonb
 OR (p->'protection')-ARRAY['concurrent','requestsPerMinute','cooldownSeconds']<>'{}'::jsonb
 OR (p->'purchase')-ARRAY['enabled','minimumPaidFen','creation','display','monthlyOrderCap','expiresDays']<>'{}'::jsonb
 OR jsonb_typeof(p#>'{purchase,enabled}') IS DISTINCT FROM 'boolean'
 OR COALESCE(p#>>'{reset,timezone}','') NOT IN ('Asia/Shanghai','UTC') THEN RAISE EXCEPTION 'EXPERIENCE_RUNTIME_POLICY_INVALID'; END IF;
 FOR dimension IN SELECT * FROM (VALUES (p#>'{daily,total}',0,1000),(p#>'{reset,hour}',0,23),
   (p#>'{protection,concurrent}',1,10),(p#>'{protection,requestsPerMinute}',1,60),(p#>'{protection,cooldownSeconds}',0,3600),
   (p#>'{purchase,minimumPaidFen}',1,100000000),(p#>'{purchase,creation}',0,1000),(p#>'{purchase,display}',0,1000),
   (p#>'{purchase,monthlyOrderCap}',1,100),(p#>'{purchase,expiresDays}',1,365)) d(v,lo,hi) LOOP
   IF jsonb_typeof(dimension.v) IS DISTINCT FROM 'number' OR (dimension.v::numeric<>trunc(dimension.v::numeric))
    OR dimension.v::numeric NOT BETWEEN dimension.lo AND dimension.hi THEN RAISE EXCEPTION 'EXPERIENCE_RUNTIME_POLICY_INVALID'; END IF;
 END LOOP;
 IF (p#>'{purchase,enabled}')='true'::jsonb AND (p#>'{purchase,creation}')::numeric+(p#>'{purchase,display}')::numeric=0
 THEN RAISE EXCEPTION 'EXPERIENCE_RUNTIME_POLICY_INVALID'; END IF;
 policy_zone:=p#>>'{reset,timezone}'; policy_hour:=(p#>'{reset,hour}')::integer;
 -- The previous JS policy uses fixed UTC+08:00 for Shanghai, including on a server in a different zone.
 start_ts:=date_bin(interval '24 hours',instant,timestamptz '1970-01-01 00:00:00+00'+
   make_interval(hours=>policy_hour-CASE WHEN policy_zone='Asia/Shanghai' THEN 8 ELSE 0 END));
 end_ts:=start_ts+interval '24 hours';
 SELECT starts_at,ends_at INTO prior_start,prior_end FROM ai_experience_runtime.cycles WHERE user_id=actor;
 IF prior_end>instant THEN start_ts:=prior_start;end_ts:=prior_end;
 ELSIF prior_end>start_ts THEN start_ts:=prior_end; END IF;
 SELECT count(*) FILTER(WHERE admitted_at>instant-interval '1 minute'),min(admitted_at) FILTER(WHERE admitted_at>instant-interval '1 minute'),
   max(admitted_at),count(*) FILTER(WHERE source='daily' AND state<>'released' AND admitted_at>=start_ts)
   INTO recent,earliest,latest,used FROM ai_experience_runtime.reservations WHERE user_id=actor;
 cooldown_until:=latest+make_interval(secs=>(p#>'{protection,cooldownSeconds}')::integer);
 IF active_count>=least(account.active_limit,(p#>'{protection,concurrent}')::integer) THEN failure:='AI_ACTIVE_LIMIT_EXCEEDED';
 ELSIF recent>=(p#>'{protection,requestsPerMinute}')::integer OR cooldown_until>instant THEN
   failure:='AI_EXPERIENCE_RATE_LIMIT';
   retry_at:=greatest(cooldown_until,CASE WHEN recent>=(p#>'{protection,requestsPerMinute}')::integer THEN earliest+interval '1 minute' END);
 ELSIF used<(p#>'{daily,total}')::integer THEN source_name:='daily';
 ELSE
   SELECT g.order_id INTO purchase_id FROM ai_experience_runtime.grants g WHERE g.user_id=actor AND g.expires_at>instant
   AND (CASE WHEN feature_kind='creation' THEN g.creation ELSE g.display END)>
     (SELECT count(*) FROM ai_experience_runtime.reservations r WHERE r.order_id=g.order_id AND r.feature=feature_kind AND r.state<>'released')
   ORDER BY g.expires_at,g.order_id LIMIT 1;
   IF purchase_id IS NOT NULL THEN source_name:='purchase';
   ELSIF account.available_credits>=price_credits AND account.cycle_ends_at>instant THEN source_name:='credits';
   ELSE failure:='AI_EXPERIENCE_LIMIT'; IF (p#>'{daily,total}')::integer>0 THEN retry_at:=end_ts; END IF; END IF;
 END IF;
 IF failure IS NOT NULL THEN RAISE EXCEPTION USING MESSAGE=failure,DETAIL=jsonb_build_object('retryAt',retry_at,'resetsAt',end_ts)::text; END IF;
 INSERT INTO ai_experience_runtime.cycles(user_id,starts_at,ends_at) VALUES(actor,start_ts,end_ts)
 ON CONFLICT(user_id) DO UPDATE SET starts_at=excluded.starts_at,ends_at=excluded.ends_at;
 INSERT INTO ai_experience_runtime.reservations(generation_id,attempt,user_id,feature,source,order_id,policy_version,cycle_start,cycle_end,admitted_at)
 VALUES(generation,1,actor,feature_kind,source_name,purchase_id,revision,start_ts,end_ts,instant);
 RETURN source_name;
END $fn$;
CREATE OR REPLACE FUNCTION ido_agent_runtime.designer_reserve_funding(actor uuid,generation uuid,price_credits integer)
RETURNS text LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $fn$
 SELECT ido_agent_runtime.reserve_generation_funding(actor,generation,price_credits,'creation')
$fn$;
REVOKE ALL ON FUNCTION ido_agent_runtime.designer_reserve_funding(uuid,uuid,integer),ido_agent_runtime.reserve_generation_funding(uuid,uuid,integer,text) FROM PUBLIC;
DO $acl$
BEGIN
 IF EXISTS(SELECT FROM pg_proc f CROSS JOIN LATERAL aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) acl
  WHERE f.oid IN ('ido_agent_runtime.designer_reserve_funding(uuid,uuid,integer)'::regprocedure,
    'ido_agent_runtime.reserve_generation_funding(uuid,uuid,integer,text)'::regprocedure) AND acl.grantee<>f.proowner)
 THEN RAISE EXCEPTION 'Internal funding function must be owner-only'; END IF;
END $acl$;
COMMIT;
