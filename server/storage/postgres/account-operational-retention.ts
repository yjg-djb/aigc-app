import {canonicalErasurePrivilegeSql} from "./account-erasure-privilege-sql.ts";
import {createHash} from "node:crypto";
import type {Database,QueryExecutor} from "../../core/database.ts";
import {AccountErasureError,type AccountErasureClaim} from "../../context/account-erasure.ts";
import {readErasureCatalog} from "./account-erasure-catalog.ts";
const role='ido_account_operational_retention_worker',coordinator='ido_account_erasure_coordinator';
const fail=(s:string)=>new AccountErasureError('ACCOUNT_ERASURE_OPERATIONAL_'+s);
const relations=['ai_operations.calls','public.ai_agent_safety_budgets','public.ai_agent_safety_reviews'];
const expected='712e2450c4fbb40640f89f239a0c3c511cfb5c8fe30b78da6d0c2a1d738ae249';
const guards=[{relation:'public.ai_agent_safety_reviews',name:'agent_safety_review_guard',function:'public.guard_agent_safety_review()',sha256:'7b497f4a582be59b74364ef33f5acab085bd7ab89d59613a65912d3233b5e755'},{relation:'ai_operations.calls',name:'immutable_call',function:'ai_operations.immutable_call()',sha256:'7893b611447cd6350f3c42dca7c7c73610d5e47bf997944475af99e1e8c15cf6'}] as const;
const countBody=`select coalesce((select retired_calls from account_erasure.operational_safety_spend where scope_hash=$1),0::bigint)`;
const sql=`
create function account_erasure.operational_intent_digest(text) returns text language sql immutable set search_path=pg_catalog as $$select encode(sha256(convert_to($1,'UTF8')),'hex')$$;
create table account_erasure.operational_schema(version integer primary key check(version=1),checksum text not null,authority text not null);
create table account_erasure.operational_batches(request_id uuid primary key references account_erasure.jobs(request_id),owner_id uuid not null references public.profiles(id),completed_at timestamptz);
create table account_erasure.operational_calls(request_id uuid not null references account_erasure.jobs(request_id),owner_id uuid not null references public.profiles(id),capability text not null check(capability in('dialogue','image','vision','review')),intent_sha256 text not null check(intent_sha256~'^[a-f0-9]{64}$'),source_sha256 text not null check(source_sha256~'^[a-f0-9]{64}$'),primary key(request_id,capability,intent_sha256));
create table account_erasure.operational_reviews(request_id uuid not null references account_erasure.jobs(request_id),owner_id uuid not null references public.profiles(id),data_id text not null check(data_id~'^[a-f0-9]{64}$'),source_sha256 text not null check(source_sha256~'^[a-f0-9]{64}$'),primary key(request_id,data_id));
-- Provider configuration scope + accumulated number only; no image, identity or review ID.
create table account_erasure.operational_safety_spend(scope_hash text primary key check(scope_hash~'^[a-f0-9]{64}$'),retired_calls bigint not null check(retired_calls>=0));
create index account_operational_call_digest on ai_operations.calls(capability,(account_erasure.operational_intent_digest(intent)));
create index account_operational_review_expiry on public.ai_agent_safety_reviews(completed_at,data_id) where state='completed';
create index account_operational_call_sources on account_erasure.operational_calls(capability,intent_sha256);
create index account_operational_review_sources on account_erasure.operational_reviews(data_id);
revoke all on account_erasure.operational_schema,account_erasure.operational_batches,account_erasure.operational_calls,account_erasure.operational_reviews,account_erasure.operational_safety_spend from public;
create function public.account_safety_retired_calls(text) returns bigint language sql stable security definer set search_path=pg_catalog,account_erasure as $body$${countBody}$body$;
create function account_erasure.operational_context(owner uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select current_setting('role',true)='${coordinator}' and owner=nullif(current_setting('app.account_id',true),'')::uuid and exists(select 1 from account_erasure.jobs j join public.profiles p on p.id=j.user_id join public.account_deletion_requests d on d.id=j.request_id and d.user_id=j.user_id
 where j.user_id=owner and j.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and j.token=nullif(current_setting('app.erasure_token',true),'')::uuid and j.state='leased' and j.next_step='private_data' and j.lease_until>clock_timestamp() and d.status='executing' and p.account_domain='consumer' and p.account_status='deletion_executing' and p.identity_issuer=current_setting('app.erasure_issuer',true) and p.identity_subject=current_setting('app.erasure_subject',true))
$$;
create function account_erasure.operational_call_hash(c ai_operations.calls) returns text language sql immutable set search_path=pg_catalog set timezone='UTC' as $$select encode(sha256(convert_to(to_jsonb(c)::text,'UTF8')),'hex')$$;
create function account_erasure.operational_review_hash(r public.ai_agent_safety_reviews) returns text language sql immutable set search_path=pg_catalog set timezone='UTC' as $$select encode(sha256(convert_to((to_jsonb(r)-array['state','decision','review_id','completed_at'])::text,'UTF8')),'hex')$$;
-- Same ordered JSON identity as outputReviewIdentity(). A matching file digest alone
-- is never ownership evidence: different people can upload identical bytes.
create function account_erasure.operational_review_data_id(scope text,generation text,artifact text) returns text language sql immutable set search_path=pg_catalog as $$
 select encode(sha256(convert_to(format('{"scopeHash":%s,"generationId":%s,"artifactId":%s}',to_jsonb(scope),to_jsonb(generation),to_jsonb(artifact)),'UTF8')),'hex')
$$;
create function account_erasure.operational_owned_calls(owner uuid) returns setof ai_operations.calls language sql stable security definer set search_path=pg_catalog,public as $$
 select c.* from ai_operations.calls c where
 (c.capability='dialogue' and exists(select 1 from public.ai_designer_turns t where t.user_id=owner and c.intent=t.id::text and c.scope=t.allowance_id and c.fingerprint=t.fingerprint))
 or(c.capability in('image','vision') and exists(select 1 from public.agent_model_invocations i where i.user_id=owner and i.allowance_id=c.scope and i.capability=c.capability and i.invocation_sha256=c.intent and i.request_sha256=c.fingerprint))
 or(c.capability='review' and exists(select 1 from account_erasure.operational_reviews q join public.ai_agent_safety_reviews r on r.data_id=q.data_id where q.owner_id=owner and q.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and r.data_id=c.intent and r.scope_hash=c.scope and r.scope_hash=c.policy_sha256 and r.input_sha256=c.fingerprint))
$$;
create function account_erasure.operational_owned_reviews(owner uuid) returns setof public.ai_agent_safety_reviews language sql stable security definer set search_path=pg_catalog,public as $$
 select r.* from public.ai_agent_safety_reviews r where exists(select 1 from public.ai_personal_try_on_media m where m.owner_id=owner and m.review_data_id=r.data_id)
 or exists(select 1 from public.ai_agent_company_assets m where m.user_id=owner and m.review_data_id=r.data_id)
 or(r.purpose='asset' and exists(select 1 from public.ai_agent_private_receipts a where a.user_id=owner and a.receipt->>'userId'=owner::text and a.receipt->>'generationId'=a.generation_id::text
  and r.data_id=account_erasure.operational_review_data_id(r.scope_hash,a.generation_id::text,a.receipt->>'artifactId')
  and r.sha256=a.receipt->>'sha256' and r.review_id=a.receipt->>'reviewId' and r.policy_version=a.receipt->>'reviewPolicy'))
 or(r.purpose='asset' and exists(select 1 from public.ai_display_publications d cross join lateral jsonb_array_elements(d.manifest_json::jsonb->'assets') a where d.user_id=owner and a->>'userId'=owner::text and a->>'generationId'=d.generation_id::text
  and r.data_id=account_erasure.operational_review_data_id(r.scope_hash,d.generation_id::text,a->>'assetId')
  and r.sha256=a->>'sha256' and r.review_id=a->>'safetyReviewId' and r.policy_version=a->>'safetyPolicy'))
 or(r.purpose='asset' and exists(select 1 from public.ai_agent_app_failures f where f.user_id=owner and f.reason in('content_rejected','review_unavailable')
  and r.data_id=account_erasure.operational_review_data_id(r.scope_hash,f.generation_id::text,f.proof_json::jsonb->>'artifactId')
  and r.sha256=f.proof_json::jsonb->>'sha256' and r.review_id=f.proof_json::jsonb->>'reviewId' and r.policy_version=f.proof_json::jsonb->>'reviewPolicy'
  and (f.reason='content_rejected' and r.decision='block' or f.reason='review_unavailable' and r.decision='review' and r.input_sha256=f.proof_json::jsonb->>'inputSha256' and r.scope_hash=f.proof_json::jsonb->>'reviewScopeHash')))
$$;
create function account_erasure.operational_capture(owner uuid) returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$declare request uuid:=nullif(current_setting('app.erasure_request',true),'')::uuid;begin
 if not account_erasure.operational_context(owner) then raise exception 'ACCOUNT_ERASURE_OPERATIONAL_AUTHORITY_REQUIRED';end if;
 if exists(select 1 from public.ai_designer_turns t join ai_operations.calls c on c.capability='dialogue' and c.intent=t.id::text where t.user_id=owner and (c.fingerprint is distinct from t.fingerprint or c.scope is distinct from t.allowance_id))
 or exists(select 1 from public.agent_model_invocations i join ai_operations.calls c on c.capability=i.capability and c.intent=i.invocation_sha256 where i.user_id=owner and (c.scope is distinct from i.allowance_id or c.fingerprint is distinct from i.request_sha256))
 or exists(select 1 from account_erasure.operational_owned_reviews(owner) r join ai_operations.calls c on c.capability='review' and c.intent=r.data_id where c.scope is distinct from r.scope_hash or c.policy_sha256 is distinct from r.scope_hash or c.fingerprint is distinct from r.input_sha256)
 then raise exception 'ACCOUNT_ERASURE_OPERATIONAL_CALL_BINDING_CHANGED';end if;
 insert into account_erasure.operational_batches(request_id,owner_id) values(request,owner) on conflict do nothing;
 insert into account_erasure.operational_reviews select request,owner,r.data_id,account_erasure.operational_review_hash(r) from account_erasure.operational_owned_reviews(owner) r where not exists(select 1 from account_erasure.operational_reviews p where p.request_id=request and p.data_id=r.data_id) order by r.data_id limit 100;
 insert into account_erasure.operational_calls select request,owner,c.capability,account_erasure.operational_intent_digest(c.intent),account_erasure.operational_call_hash(c) from account_erasure.operational_owned_calls(owner) c where not exists(select 1 from account_erasure.operational_calls p where p.request_id=request and p.capability=c.capability and p.intent_sha256=account_erasure.operational_intent_digest(c.intent)) order by c.capability,c.intent limit 100;
 if exists(select 1 from account_erasure.operational_owned_reviews(owner) r where not exists(select 1 from account_erasure.operational_reviews p where p.request_id=request and p.data_id=r.data_id and p.source_sha256=account_erasure.operational_review_hash(r)))
 or exists(select 1 from account_erasure.operational_owned_calls(owner) c where not exists(select 1 from account_erasure.operational_calls p where p.request_id=request and p.capability=c.capability and p.intent_sha256=account_erasure.operational_intent_digest(c.intent) and p.source_sha256=account_erasure.operational_call_hash(c))) then return false;end if;
 update account_erasure.operational_batches set completed_at=coalesce(completed_at,clock_timestamp()) where request_id=request and owner_id=owner;return true;
end $$;
create function account_erasure.operational_review_expirable(r public.ai_agent_safety_reviews) returns boolean language sql stable security definer set search_path=pg_catalog,public set timezone='UTC' as $$
 select current_setting('role',true)='${role}' and r.state='completed' and r.completed_at+interval '6 months'<=clock_timestamp()
 and exists(select 1 from account_erasure.operational_reviews q join public.profiles p on p.id=q.owner_id join account_erasure.jobs j on j.request_id=q.request_id and j.user_id=q.owner_id where q.data_id=r.data_id and q.source_sha256=account_erasure.operational_review_hash(r) and p.account_status='deleted' and j.state='completed')
 and not exists(select 1 from public.ai_personal_try_on_media where review_data_id=r.data_id or sha256=r.sha256)
 and not exists(select 1 from public.ai_agent_company_assets where review_data_id=r.data_id or sha256=r.sha256)
 and not exists(select 1 from public.ai_private_results where sha256=r.sha256) and not exists(select 1 from public.creative_materials where sha256=r.sha256)
 and not exists(select 1 from ai_operations.bindings where acceptance_data_id=r.data_id)
$$;
create function account_erasure.operational_call_expirable(c ai_operations.calls) returns boolean language sql stable security definer set search_path=pg_catalog,public set timezone='UTC' as $$
 select current_setting('role',true)='${role}' and c.reserved_at+interval '6 months'<=clock_timestamp() and c.month<date_trunc('month',clock_timestamp())::date
 and exists(select 1 from account_erasure.operational_calls q join public.profiles p on p.id=q.owner_id join account_erasure.jobs j on j.request_id=q.request_id and j.user_id=q.owner_id where q.capability=c.capability and q.intent_sha256=account_erasure.operational_intent_digest(c.intent) and q.source_sha256=account_erasure.operational_call_hash(c) and p.account_status='deleted' and j.state='completed')
 and case c.capability
 when 'dialogue' then c.intent ~ '^[a-f0-9-]{36}$' and not exists(select 1 from public.ai_designer_turns where id::text=c.intent)
 when 'image' then c.intent ~ '^[a-f0-9]{64}$' and not exists(select 1 from public.agent_model_invocations where allowance_id=c.scope and invocation_sha256=c.intent)
 when 'vision' then c.intent ~ '^[a-f0-9]{64}$' and not exists(select 1 from public.agent_model_invocations where allowance_id=c.scope and invocation_sha256=c.intent)
 when 'review' then c.intent ~ '^[a-f0-9]{64}$' and not exists(select 1 from public.ai_agent_safety_reviews where data_id=c.intent) and not exists(select 1 from ai_operations.bindings where acceptance_data_id=c.intent)
 else false end
$$;
${guards.map(g=>`do $bridge$declare definition text;begin definition:=pg_get_functiondef('${g.function}'::regprocedure);if encode(sha256(convert_to(definition,'UTF8')),'hex')<>'${g.sha256}' then raise exception 'ACCOUNT_ERASURE_OPERATIONAL_GUARD_BASELINE_REQUIRED';end if;
 execute regexp_replace(definition,'\\mbegin\\M','begin'||chr(10)||' if TG_OP=''DELETE'' and current_setting(''role'',true)=''${role}'' and current_setting(''app.operational_pruning'',true)=''1'' and account_erasure.${g.relation==='ai_operations.calls'?'operational_call_expirable':'operational_review_expirable'}(OLD) then return OLD;end if;','i');end $bridge$;`).join('\n')}
create function account_erasure.operational_prune() returns table(reviews_removed bigint,calls_removed bigint,held_due bigint) language plpgsql security definer set search_path=pg_catalog,public as $$declare work_record public.ai_agent_safety_reviews;begin
 if current_setting('role',true)<>'${role}' then raise exception 'ACCOUNT_ERASURE_OPERATIONAL_AUTHORITY_REQUIRED';end if;
 perform set_config('app.operational_pruning','1',true);reviews_removed:=0;
 for work_record in select x.* from public.ai_agent_safety_reviews x where x.data_id in(select q.data_id from account_erasure.operational_reviews q join public.profiles p on p.id=q.owner_id join account_erasure.jobs j on j.request_id=q.request_id where p.account_status='deleted' and j.state='completed') and x.state='completed' and x.completed_at+interval '6 months'<=clock_timestamp() and account_erasure.operational_review_expirable(x) order by x.scope_hash,x.data_id limit 100 for update skip locked loop
  perform pg_advisory_xact_lock(hashtextextended('agent-safety:'||work_record.scope_hash,0));
  if not account_erasure.operational_review_expirable(work_record) then continue;end if;
  insert into account_erasure.operational_safety_spend(scope_hash,retired_calls) values(work_record.scope_hash,1) on conflict(scope_hash) do update set retired_calls=account_erasure.operational_safety_spend.retired_calls+1;
  delete from public.ai_agent_safety_reviews where data_id=work_record.data_id;reviews_removed:=reviews_removed+1;
 end loop;
 -- Reserve() takes this same settings lock before its idempotency/monthly count checks.
 perform 1 from ai_operations.settings where singleton for update;
 with expired as(select c.capability,c.intent from ai_operations.calls c where (c.capability,account_erasure.operational_intent_digest(c.intent)) in(select q.capability,q.intent_sha256 from account_erasure.operational_calls q join public.profiles p on p.id=q.owner_id join account_erasure.jobs j on j.request_id=q.request_id where p.account_status='deleted' and j.state='completed') and account_erasure.operational_call_expirable(c) order by c.reserved_at,c.capability,c.intent limit 500 for update skip locked),purged as(delete from ai_operations.calls c using expired e where c.capability=e.capability and c.intent=e.intent returning 1) select count(*) into calls_removed from purged;
 select count(*) into held_due from(select 1 from account_erasure.operational_reviews q join public.ai_agent_safety_reviews r on r.data_id=q.data_id join public.profiles p on p.id=q.owner_id where p.account_status='deleted' and r.created_at+interval '6 months'<=clock_timestamp() and not account_erasure.operational_review_expirable(r) union all select 1 from account_erasure.operational_calls q join ai_operations.calls c on c.capability=q.capability and account_erasure.operational_intent_digest(c.intent)=q.intent_sha256 join public.profiles p on p.id=q.owner_id where p.account_status='deleted' and c.reserved_at+interval '6 months'<=clock_timestamp() and not account_erasure.operational_call_expirable(c) limit 501) held;
 -- Remove the linkage rows after the actual source is gone, rather than keeping its hashes.
 delete from account_erasure.operational_reviews q where ctid in(select x.ctid from account_erasure.operational_reviews x join public.profiles p on p.id=x.owner_id join account_erasure.jobs j on j.request_id=x.request_id where p.account_status='deleted' and j.state='completed' and not exists(select 1 from public.ai_agent_safety_reviews where data_id=x.data_id) order by x.request_id,x.data_id limit 100);
 delete from account_erasure.operational_calls q where ctid in(select x.ctid from account_erasure.operational_calls x join public.profiles p on p.id=x.owner_id join account_erasure.jobs j on j.request_id=x.request_id where p.account_status='deleted' and j.state='completed' and not exists(select 1 from ai_operations.calls c where c.capability=x.capability and account_erasure.operational_intent_digest(c.intent)=x.intent_sha256) order by x.request_id,x.capability,x.intent_sha256 limit 500);
 return next;
end $$;
do $$declare f record;begin for f in select oid::regprocedure signature from pg_proc where pronamespace='account_erasure'::regnamespace and proname like 'operational_%' loop execute format('revoke all on function %s from public',f.signature);end loop;end $$;
grant usage on schema account_erasure,public,ai_operations to ${role},${coordinator};grant select on account_erasure.operational_schema to ${role},${coordinator};
grant execute on function account_erasure.operational_prune() to ${role};grant execute on function account_erasure.operational_capture(uuid) to ${coordinator};
-- Bound index expressions invoke this non-secret pure digest; it grants no schema/table read.
grant execute on function account_erasure.operational_intent_digest(text) to public;
`;
const checksum=createHash('sha256').update(sql).digest('hex');
async function source(tx:QueryExecutor,installed:boolean){if(await readErasureCatalog(tx,{relations,referenceTargets:relations,restoredTriggerFunctions:installed?guards.map(({relation,name,sha256})=>({relation,name,sha256})):[]})!==expected)throw fail('SOURCE_CHANGED');}
async function authority(tx:QueryExecutor){await tx.query('set local search_path=pg_catalog');try{const r=(await tx.query<{sha:string}>(canonicalErasurePrivilegeSql(`select encode(sha256(convert_to(jsonb_build_object(
 'functions',(select jsonb_agg(jsonb_build_array(pg_get_functiondef(p.oid),p.proowner,p.proacl) order by p.oid::regprocedure::text) from pg_proc p where (p.pronamespace='account_erasure'::regnamespace and p.proname like 'operational_%') or p.oid=any(array['public.guard_agent_safety_review()'::regprocedure,'ai_operations.immutable_call()'::regprocedure,'public.account_safety_retired_calls(text)'::regprocedure])),
 'private',(select jsonb_agg(jsonb_build_array(c.relname,c.relowner,c.relacl,(select jsonb_agg(jsonb_build_array(a.attnum,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attacl,pg_get_expr(d.adbin,d.adrelid)) order by a.attnum) from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped),(select jsonb_agg(pg_get_constraintdef(k.oid,true) order by k.conname) from pg_constraint k where k.conrelid=c.oid)) order by c.relname) from pg_class c where c.relnamespace='account_erasure'::regnamespace and c.relname like 'operational_%'),
 'role',(select jsonb_build_array(rolcanlogin,rolsuper,rolinherit,rolbypassrls,rolcreatedb,rolcreaterole,rolreplication) from pg_roles where rolname=$1),
 'parents',(select jsonb_agg(r.rolname order by r.rolname) from pg_auth_members m join pg_roles r on r.oid=m.roleid where m.member=(select oid from pg_roles where rolname=$1)),
 'access',(select jsonb_agg(jsonb_build_array(c.oid::regclass::text,has_table_privilege($1,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),has_any_column_privilege($1,c.oid,'INSERT,UPDATE,REFERENCES')) order by c.oid::regclass::text) from pg_class c where c.oid=any(array['public.ai_agent_safety_reviews'::regclass,'public.ai_agent_safety_budgets'::regclass,'ai_operations.calls'::regclass]))
 )::text,'UTF8')),'hex') sha`),[role])).rows[0];if(!r?.sha)throw fail('SCHEMA_REQUIRED');return r.sha;}finally{await tx.query('set local search_path=public,pg_catalog');}}
async function verify(tx:QueryExecutor){if((await tx.query<{server_encoding:string}>('show server_encoding')).rows[0]?.server_encoding!=='UTF8')throw fail('ENCODING_REQUIRED');const rows=(await tx.query<{checksum:string;authority:string}>('select checksum,authority from account_erasure.operational_schema where version=1')).rows;if(rows.length!==1||rows[0]?.checksum!==checksum||rows[0]?.authority!==await authority(tx))throw fail('SCHEMA_CHANGED');await source(tx,true);}
export async function installAccountOperationalRetention(db:Database){await db.run(async tx=>{await tx.query("set local search_path=public,pg_catalog;set local lock_timeout='3s';set local statement_timeout='30s'");await tx.query("select pg_advisory_xact_lock(hashtextextended('account-operational-retention-v1',0))");
 if((await tx.query<{present:boolean}>("select to_regclass('account_erasure.operational_schema') is not null present")).rows[0]?.present){await verify(tx);return;}
 await source(tx,false);const rows=(await tx.query<{safe:boolean}>('select not(rolcanlogin or rolsuper or rolinherit or rolbypassrls or rolcreatedb or rolcreaterole or rolreplication) and not exists(select 1 from pg_auth_members where member=r.oid) safe from pg_roles r where rolname=$1',[role])).rows;if(rows.length&&rows[0]?.safe!==true)throw fail('ROLE_UNSAFE');if(!rows.length)await tx.query(`create role ${role} nologin noinherit`);
 if((await tx.query<{unsafe:boolean}>(`select exists(select 1 from pg_class c where c.oid=any(array['public.ai_agent_safety_reviews'::regclass,'public.ai_agent_safety_budgets'::regclass,'ai_operations.calls'::regclass]) and (has_table_privilege($1,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege($1,c.oid,'INSERT,UPDATE,REFERENCES'))) unsafe`,[role])).rows[0]?.unsafe!==false)throw fail('ROLE_UNSAFE');
 if((await tx.query<{server_encoding:string}>("show server_encoding")).rows[0]?.server_encoding!=='UTF8')throw fail('ENCODING_REQUIRED');
 await tx.query(sql);await tx.query('insert into account_erasure.operational_schema values(1,$1,$2)',[checksum,await authority(tx)]);await verify(tx);
 });}
/** Retired counts keep the original short allowance consumed after private audit removal. */
export async function retiredSafetyCalls(tx:QueryExecutor,scope:string):Promise<number>{
 const present=(await tx.query<{present:boolean}>("select exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='account_erasure' and c.relname='operational_schema') present")).rows[0]?.present;if(present===false)return 0;if(present!==true)throw fail('COUNT_GUARD_CHANGED');
 const proof=(await tx.query<{safe:boolean;body:string}>(`select p.prosecdef and p.provolatile='s' and p.proconfig=array['search_path=pg_catalog, account_erasure'] and p.proowner=(select c.relowner from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='account_erasure' and c.relname='operational_safety_spend') and l.lanname='sql' safe,p.prosrc body from pg_proc p join pg_language l on l.oid=p.prolang where p.oid=to_regprocedure('public.account_safety_retired_calls(text)')`)).rows;
 if(proof.length!==1||proof[0]?.safe!==true||proof[0]?.body!==countBody)throw fail('COUNT_GUARD_CHANGED');
 const n=Number((await tx.query<{n:string}>('select public.account_safety_retired_calls($1) n',[scope])).rows[0]?.n);if(!Number.isSafeInteger(n)||n<0)throw fail('COUNT_INVALID');return n;
}
export function createPostgresAccountOperationalRetention(db:Database){
 async function run<T>(name:string,c:AccountErasureClaim|null,s:AbortSignal,fn:(tx:QueryExecutor)=>Promise<T>){try{return await db.run(async tx=>{s.throwIfAborted();await tx.query(`set local role ${name};set local search_path=public,pg_catalog;set local timezone='UTC';set local lock_timeout='2s';set local statement_timeout='10s'`);await verify(tx);if(c)await tx.query("select set_config('app.account_id',$1,true),set_config('app.erasure_request',$2,true),set_config('app.erasure_token',$3,true),set_config('app.erasure_issuer',$4,true),set_config('app.erasure_subject',$5,true)",[c.userId,c.requestId,c.token,c.identity.issuer,c.identity.subject]);const r=await fn(tx);s.throwIfAborted();return r;});}catch(e){if(e instanceof AccountErasureError)throw e;if(e instanceof Error&&/^ACCOUNT_ERASURE_OPERATIONAL_[A-Z_]{1,100}$/u.test(e.message))throw new AccountErasureError(e.message);throw fail('STEP_UNCONFIRMED');}}
 return {capture(c:AccountErasureClaim,s:AbortSignal){if(c.nextStep!=='private_data')throw fail('PHASE_INVALID');return run(coordinator,c,s,async tx=>{const complete=(await tx.query<{complete:boolean}>('select account_erasure.operational_capture($1::uuid) complete',[c.userId])).rows[0]?.complete;if(typeof complete!=='boolean')throw fail('PROGRESS_INVALID');return {complete};});},prune(s:AbortSignal){return run(role,null,s,async tx=>{const r=(await tx.query<{reviews_removed:string;calls_removed:string;held_due:string}>('select * from account_erasure.operational_prune()')).rows[0];const reviews=Number(r?.reviews_removed),calls=Number(r?.calls_removed),held=Number(r?.held_due);if(![reviews,calls,held].every(n=>Number.isSafeInteger(n)&&n>=0)||reviews>100||calls>500||held>501)throw fail('COUNT_INVALID');return {reviewsRemoved:reviews,callsRemoved:calls,heldDueAtLeast:held,reviewRequired:held>0};});}};
}
