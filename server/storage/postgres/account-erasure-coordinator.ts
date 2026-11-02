import {canonicalErasurePrivilegeSql} from "./account-erasure-privilege-sql.ts";
import { createHash } from "node:crypto";
import type { Database,QueryExecutor } from "../../core/database.ts";
import { AccountErasureError,type AccountErasureClaim,type AccountErasureRepository } from "../../context/account-erasure.ts";
import { privateResultId } from "../../context/ai-private-result.ts";
import { verifyAccountFullSchemaShape } from "./account-full-erasure-shape.ts";
import { accountCoordinatorScopeSql } from "./account-erasure-coordinator-scope.ts";

export const accountErasureCoordinatorRole="ido_account_erasure_coordinator";
const role=accountErasureCoordinatorRole,fail=(s:string)=>new AccountErasureError("ACCOUNT_ERASURE_COORDINATOR_"+s);
const sql=`
create table account_erasure.coordinator_schema(version integer primary key check(version=1),checksum text not null,authority text not null);
create table account_erasure.coordinator_completions(request_id uuid primary key references account_erasure.jobs(request_id),owner_id uuid not null references public.profiles(id),plan_sha256 text not null check(plan_sha256~'^[a-f0-9]{64}$'),completed_at timestamptz not null default clock_timestamp());
create table account_erasure.coordinator_reviews(request_id uuid not null references account_erasure.jobs(request_id),reviewed_at timestamptz not null default clock_timestamp(),prior_error text not null,review_sha256 text not null check(review_sha256~'^[a-f0-9]{64}$'),primary key(request_id,reviewed_at));
revoke all on account_erasure.coordinator_schema,account_erasure.coordinator_reviews,account_erasure.coordinator_completions from public;
create function account_erasure.coordinator_context(owner uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select current_setting('role',true)='${role}' and owner=nullif(current_setting('app.account_id',true),'')::uuid and exists(
 select 1 from account_erasure.jobs j join public.account_deletion_requests d on d.id=j.request_id and d.user_id=j.user_id join public.profiles p on p.id=j.user_id
 where p.id=owner and p.account_domain='consumer' and p.account_status='deletion_executing' and p.identity_issuer=current_setting('app.erasure_issuer',true) and p.identity_subject=current_setting('app.erasure_subject',true)
 and d.status='executing' and j.next_step=current_setting('app.erasure_step',true) and j.next_step in('private_data','identity','database') and j.state='leased'
 and j.lease_until>clock_timestamp() and j.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and j.token=nullif(current_setting('app.erasure_token',true),'')::uuid)
$$;
${accountCoordinatorScopeSql}
create function account_erasure.coordinator_claim(target uuid default null) returns table(request_id uuid,user_id uuid,token uuid,next_step text,identity_issuer text,identity_subject text) language plpgsql security definer set search_path=pg_catalog,public as $$
declare candidate record;p public.profiles;d public.account_deletion_requests;j account_erasure.jobs;t uuid;begin
 if current_setting('role',true)<>'${role}' then raise exception 'ACCOUNT_ERASURE_COORDINATOR_AUTHORITY_REQUIRED';end if;
 for candidate in select q.id,q.user_id from public.account_deletion_requests q left join account_erasure.jobs x on x.request_id=q.id
  where (target is null or q.id=target) and q.user_id is not null and q.scheduled_for<=clock_timestamp() and (q.status='scheduled' and x.request_id is null or q.status='executing' and (x.state='ready' and x.next_at<=clock_timestamp() or x.state='leased' and x.lease_until<=clock_timestamp())) order by q.scheduled_for,q.id limit 20 loop
  select * into p from public.profiles where id=candidate.user_id for update skip locked;if not found then continue;end if;
  select * into d from public.account_deletion_requests where id=candidate.id and scheduled_for<=clock_timestamp() for update;
  if not found or d.user_id is distinct from p.id or d.status not in('scheduled','executing') then continue;end if;
  if p.account_domain<>'consumer' or p.identity_issuer is null or p.identity_subject is null or p.account_status<>(case when d.status='scheduled' then 'deletion_scheduled' else 'deletion_executing' end) then raise exception 'ACCOUNT_ERASURE_COORDINATOR_IDENTITY_UNCONFIRMED';end if;
  -- Privileged accounts require ownership transfer, not consumer deletion. Record a hold so
  -- one ineligible request cannot repeatedly starve other due consumers.
  insert into account_erasure.jobs(request_id,user_id,next_step,state) values(d.id,p.id,'private_data','ready') on conflict do nothing;
  select * into j from account_erasure.jobs where account_erasure.jobs.request_id=d.id for update;
  if not(j.state='ready' and j.next_at<=clock_timestamp() or j.state='leased' and j.lease_until<=clock_timestamp()) then continue;end if;
  update public.profiles set account_status='deletion_executing',updated_at=clock_timestamp() where id=p.id;
  update public.account_deletion_requests set status='executing',version=version+1,updated_at=clock_timestamp() where id=d.id and status='scheduled';
  if exists(select 1 from public.account_roles where public.account_roles.user_id=p.id and active and public.account_roles.role<>'consumer') or exists(select 1 from public.stores where owner_id=p.id) then
   update account_erasure.jobs set state='attention_required',token=null,lease_until=null,error_code='ACCOUNT_ERASURE_MANAGEMENT_TRANSFER_REQUIRED',updated_at=clock_timestamp() where account_erasure.jobs.request_id=d.id;continue;
  end if;
  t:=gen_random_uuid();
  update account_erasure.jobs set state='leased',token=t,lease_until=clock_timestamp()+interval '2 minutes',error_code=null,updated_at=clock_timestamp() where account_erasure.jobs.request_id=d.id;
  request_id:=d.id;user_id:=p.id;token:=t;next_step:=j.next_step;identity_issuer:=p.identity_issuer;identity_subject:=p.identity_subject;return next;return;
 end loop;
end $$;
create function account_erasure.coordinator_assert(owner uuid,request uuid,lease uuid,phase text,issuer text,subject text) returns void language plpgsql security definer set search_path=pg_catalog,public as $$begin
 if current_setting('role',true)<>'${role}' or phase not in('private_data','identity','database') then raise exception 'ACCOUNT_ERASURE_COORDINATOR_CLAIM_INVALID';end if;
 perform 1 from public.profiles where id=owner and account_domain='consumer' and account_status='deletion_executing' and identity_issuer=issuer and identity_subject=subject for update;if not found then raise exception 'ACCOUNT_ERASURE_COORDINATOR_CLAIM_INVALID';end if;
 perform 1 from public.account_deletion_requests where id=request and user_id=owner and status='executing' for update;if not found then raise exception 'ACCOUNT_ERASURE_COORDINATOR_CLAIM_INVALID';end if;
 perform 1 from account_erasure.jobs where request_id=request and user_id=owner and next_step=phase and state='leased' and token=lease and lease_until>clock_timestamp() for update;if not found then raise exception 'ACCOUNT_ERASURE_COORDINATOR_CLAIM_INVALID';end if;
 perform set_config('app.account_id',owner::text,true),set_config('app.erasure_request',request::text,true),set_config('app.erasure_token',lease::text,true),set_config('app.erasure_step',phase,true),set_config('app.erasure_issuer',issuer,true),set_config('app.erasure_subject',subject,true);
end $$;
create function account_erasure.coordinator_advance(owner uuid,request uuid,lease uuid,phase text,issuer text,subject text) returns void language plpgsql security definer set search_path=pg_catalog,public as $$declare next text;begin
 perform account_erasure.coordinator_assert(owner,request,lease,phase,issuer,subject);
 if phase='private_data' then perform account_erasure.coordinator_private_closed(owner,request);next:='identity';
 elsif phase='identity' then perform account_erasure.coordinator_private_closed(owner,request);next:='database';
 else
  -- The final closure is repeated under the SAME profile/request/job locks as completion.
  perform account_erasure.coordinator_database_closed(owner,request);next:='completed';
  insert into account_erasure.coordinator_completions(request_id,owner_id,plan_sha256) select request,owner,plan_sha256 from account_erasure.purchase_independent_plans where request_id=request and owner_id=owner;
  update public.profiles set account_status='deleted',display_name='',bio=null,avatar_url=null,email=null,identity_issuer=null,identity_subject=null,profile_version=profile_version+1,updated_at=clock_timestamp() where id=owner;
  update public.account_deletion_requests set status='completed',version=version+1,updated_at=clock_timestamp() where id=request;
 end if;
 update account_erasure.jobs set next_step=next,state=case when next='completed' then 'completed' else 'ready' end,token=null,lease_until=null,next_at=clock_timestamp(),updated_at=clock_timestamp() where request_id=request;
end $$;
create function account_erasure.coordinator_defer(owner uuid,request uuid,lease uuid,phase text,issuer text,subject text,check_at timestamptz) returns void language plpgsql security definer set search_path=pg_catalog,public as $$begin
 perform account_erasure.coordinator_assert(owner,request,lease,phase,issuer,subject);
 if check_at is null or not isfinite(check_at) or check_at>clock_timestamp()+interval '1 day' then raise exception 'ACCOUNT_ERASURE_COORDINATOR_NEXT_CHECK_INVALID';end if;
 update account_erasure.jobs set state='ready',token=null,lease_until=null,next_at=greatest(check_at,clock_timestamp()+interval '1 second'),updated_at=clock_timestamp() where request_id=request;
end $$;
create function account_erasure.coordinator_fail(owner uuid,request uuid,lease uuid,phase text,issuer text,subject text,code text) returns void language plpgsql security definer set search_path=pg_catalog,public as $$begin
 perform account_erasure.coordinator_assert(owner,request,lease,phase,issuer,subject);
 if code is null or code !~ '^ACCOUNT_ERASURE_[A-Z_]{1,100}$' then raise exception 'ACCOUNT_ERASURE_COORDINATOR_CODE_INVALID';end if;
 update account_erasure.jobs set state='attention_required',token=null,lease_until=null,error_code=code,updated_at=clock_timestamp() where request_id=request;
end $$;
create function account_erasure.coordinator_requeue(request uuid,expected_error text,review_digest text) returns void language plpgsql security definer set search_path=pg_catalog,public as $$declare owner uuid;begin
 if current_setting('role',true)<>'${role}' or review_digest is null or review_digest !~ '^[a-f0-9]{64}$' then raise exception 'ACCOUNT_ERASURE_COORDINATOR_REVIEW_REQUIRED';end if;
 select user_id into owner from account_erasure.jobs where request_id=request;
 perform 1 from public.profiles where id=owner and account_status='deletion_executing' for update;if not found then raise exception 'ACCOUNT_ERASURE_COORDINATOR_REVIEW_REQUIRED';end if;
 perform 1 from public.account_deletion_requests where id=request and user_id=owner and status='executing' for update;if not found then raise exception 'ACCOUNT_ERASURE_COORDINATOR_REVIEW_REQUIRED';end if;
 perform 1 from account_erasure.jobs where request_id=request and state='attention_required' and error_code=expected_error for update;if not found then raise exception 'ACCOUNT_ERASURE_COORDINATOR_REVIEW_REQUIRED';end if;
 insert into account_erasure.coordinator_reviews(request_id,prior_error,review_sha256) values(request,expected_error,review_digest);
 update account_erasure.jobs set state='ready',token=null,lease_until=null,error_code=null,next_at=clock_timestamp(),updated_at=clock_timestamp() where request_id=request;
end $$;
create function account_erasure.coordinator_status() returns table(state text,phase text,code text,requests bigint,next_check timestamptz) language plpgsql stable security definer set search_path=pg_catalog,public as $$begin
 if current_setting('role',true)<>'${role}' then raise exception 'ACCOUNT_ERASURE_COORDINATOR_AUTHORITY_REQUIRED';end if;
 return query select j.state,j.next_step,j.error_code,count(*),min(case when j.state='leased' then j.lease_until when j.state='ready' then j.next_at end) from account_erasure.jobs j group by j.state,j.next_step,j.error_code order by j.state,j.next_step,j.error_code;
end $$;
create function account_erasure.coordinator_completion_proven(owner uuid,request uuid,digest text) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select current_setting('role',true) in('${role}','ido_account_proof_retention_worker','ido_account_erasure_admission_operator') and exists(select 1 from account_erasure.coordinator_completions c join account_erasure.jobs j on j.request_id=c.request_id and j.user_id=c.owner_id join public.account_deletion_requests d on d.id=c.request_id and d.user_id=c.owner_id join public.profiles p on p.id=c.owner_id
 where c.request_id=request and c.owner_id=owner and c.plan_sha256=digest and j.state='completed' and j.next_step='completed' and d.status='completed' and p.account_status='deleted' and p.identity_issuer is null and p.identity_subject is null
 and account_erasure.history_remaining(owner)=0 and account_erasure.personal_remaining(owner)=0 and account_erasure.content_remaining(owner)=0 and account_erasure.database_remaining(owner)=0
 and not exists(select 1 from public.ai_personal_try_on_media where owner_id=owner) and not exists(select 1 from public.creative_materials where owner_id=owner) and not exists(select 1 from public.designer_purchase_versions where user_id=owner))
$$;
do $$declare f record;begin for f in select oid::regprocedure signature from pg_proc where pronamespace='account_erasure'::regnamespace and proname like 'coordinator_%' loop execute format('revoke all on function %s from public',f.signature);execute format('grant execute on function %s to ${role}',f.signature);end loop;end $$;
grant usage on schema account_erasure,public to ${role};grant select on account_erasure.coordinator_schema to ${role};
`;
const checksum=createHash("sha256").update(sql).digest("hex");
async function authority(tx:QueryExecutor){await tx.query("set local search_path=pg_catalog");try{const r=(await tx.query<{sha:string}>(canonicalErasurePrivilegeSql(`select encode(sha256(convert_to(jsonb_build_object(
 'functions',(select jsonb_agg(jsonb_build_array(pg_get_functiondef(p.oid),p.proowner,p.proacl) order by p.oid::regprocedure::text) from pg_proc p where p.pronamespace='account_erasure'::regnamespace and p.proname not like 'object_plan_%'),
 'private',(select jsonb_agg(jsonb_build_array(c.relname,c.relowner,c.relacl,(select jsonb_agg(jsonb_build_array(a.attnum,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attacl,pg_get_expr(d.adbin,d.adrelid)) order by a.attnum) from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped),(select jsonb_agg(pg_get_constraintdef(k.oid,true) order by k.conname) from pg_constraint k where k.conrelid=c.oid)) order by c.relname) from pg_class c where c.oid in('account_erasure.coordinator_schema'::regclass,'account_erasure.coordinator_reviews'::regclass,'account_erasure.coordinator_completions'::regclass,'account_erasure.jobs'::regclass)),
 'relations',(select jsonb_agg(jsonb_build_array(c.oid::regclass::text,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity,case when c.relkind='v' then pg_get_viewdef(c.oid,true) end,
   (select jsonb_agg(jsonb_build_array(a.attnum,a.attacl) order by a.attnum) from pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped),
   (select jsonb_agg(jsonb_build_array(t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,true),pg_get_functiondef(t.tgfoid)) order by t.tgname) from pg_trigger t where t.tgrelid=c.oid and not t.tgisinternal),
   (select jsonb_agg(jsonb_build_array(p.polname,p.polcmd,p.polroles,p.polpermissive,pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) order by p.polname) from pg_policy p where p.polrelid=c.oid)) order by c.oid::regclass::text)
   from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in('r','p','v') and n.nspname not in('pg_catalog','information_schema') and n.nspname not like 'pg_toast%' and n.nspname not like 'pg_temp_%' and not(n.nspname='account_erasure' and c.relname='object_plan_schema')),
 'role',(select jsonb_build_array(rolcanlogin,rolsuper,rolinherit,rolbypassrls,rolcreatedb,rolcreaterole,rolreplication) from pg_roles where rolname=$1),
 'parents',(select jsonb_agg(rolname order by rolname) from pg_auth_members m join pg_roles r on r.oid=m.roleid where m.member=(select oid from pg_roles where rolname=$1))
 )::text,'UTF8')),'hex') sha`),[role])).rows[0];if(!r?.sha)throw fail('SCHEMA_REQUIRED');return r.sha;}finally{await tx.query('set local search_path=public,pg_catalog');}}
async function verify(tx:QueryExecutor){const rows=(await tx.query<{checksum:string;authority:string}>('select checksum,authority from account_erasure.coordinator_schema where version=1')).rows;if(rows.length!==1||rows[0]?.checksum!==checksum||rows[0]?.authority!==await authority(tx))throw fail('SCHEMA_CHANGED');}
/** Explicit offline installation AFTER every owning eraser/security module and BEFORE object-plan.
 * No API startup migration, broad source grants or caller-supplied coverage callback. */
export async function installAccountErasureCoordinator(db:Database){await db.run(async tx=>{
 await tx.query("set local search_path=public,pg_catalog;set local lock_timeout='3s';set local statement_timeout='30s'");await tx.query("select pg_advisory_xact_lock(hashtextextended('account-erasure-coordinator-v1',0))");
 if((await tx.query<{present:boolean}>("select to_regclass('account_erasure.coordinator_schema') is not null present")).rows[0]?.present){await verify(tx);return;}
 await verifyAccountFullSchemaShape(tx);
 const rows=(await tx.query<{safe:boolean}>("select not(rolcanlogin or rolsuper or rolinherit or rolbypassrls or rolcreatedb or rolcreaterole or rolreplication) and not exists(select 1 from pg_auth_members where member=r.oid) safe from pg_roles r where rolname=$1",[role])).rows;
 if(rows.length!==1||rows[0]?.safe!==true)throw fail('ROLE_UNSAFE');
 for(const table of ['photo_schema','artifact_schema','personal_schema','purchase_schema','history_schema','content_schema','database_schema','auxiliary_schema','security_schema','operational_schema','restore_schema','case_schema','proof_schema','admission_schema'])if(!(await tx.query<{present:boolean}>('select to_regclass($1) is not null present',['account_erasure.'+table])).rows[0]?.present)throw fail('COMPONENT_REQUIRED');
 await tx.query(sql);await tx.query('insert into account_erasure.coordinator_schema values(1,$1,$2)',[checksum,await authority(tx)]);await verify(tx);
 });}

export function createPostgresAccountErasureCoordinator(db:Database,onlyRequestId?:string):AccountErasureRepository&{
 preflight(c:AccountErasureClaim,s:AbortSignal):Promise<void>;verifyPrivate(c:AccountErasureClaim,s:AbortSignal):Promise<void>;verifyClosed(c:AccountErasureClaim,s:AbortSignal):Promise<void>;
 recordObjectPlan(c:AccountErasureClaim,plan:{pageCount:number;sha256:string},s:AbortSignal):Promise<void>;
 completionProven(work:{userId:string;requestId:string},planSha256:string,s:AbortSignal):Promise<boolean>;
 requeue(requestId:string,expectedCode:string,reviewSha256:string):Promise<void>;status():Promise<readonly {state:string;phase:string;code:string|null;requests:number;nextCheckAt:string|null}[]>;
}{
 if(onlyRequestId!==undefined)privateResultId(onlyRequestId);
 const args=(c:AccountErasureClaim)=>{[c.userId,c.requestId,c.token].forEach(privateResultId);if(!['private_data','identity','database'].includes(c.nextStep)||!c.identity?.issuer||!c.identity.subject)throw fail('CLAIM_INVALID');return [c.userId,c.requestId,c.token,c.nextStep,c.identity.issuer,c.identity.subject];};
 async function run<T>(c:AccountErasureClaim|null,fn:(tx:QueryExecutor)=>Promise<T>,s?:AbortSignal){try{return await db.run(async tx=>{s?.throwIfAborted();await tx.query(`set local role ${role};set local search_path=public,pg_catalog;set local timezone='UTC';set local lock_timeout='2s';set local statement_timeout='15s'`);await verify(tx);await verifyAccountFullSchemaShape(tx);if(c)await tx.query('select account_erasure.coordinator_assert($1::uuid,$2::uuid,$3::uuid,$4,$5,$6)',args(c));const r=await fn(tx);s?.throwIfAborted();return r;});}catch(e){if(e instanceof AccountErasureError)throw e;if(e instanceof Error&&/^ACCOUNT_ERASURE_[A-Z_]{1,100}$/u.test(e.message))throw new AccountErasureError(e.message);throw fail('STEP_UNCONFIRMED');}}
 return {
 claim(){return run(null,async tx=>{const rows=(await tx.query<{request_id:string;user_id:string;token:string;next_step:AccountErasureClaim['nextStep'];identity_issuer:string;identity_subject:string}>('select * from account_erasure.coordinator_claim($1::uuid)',[onlyRequestId??null])).rows;if(rows.length>1)throw fail('CLAIM_INVALID');const r=rows[0];if(!r)return null;const c={requestId:r.request_id,userId:r.user_id,token:r.token,nextStep:r.next_step,identity:{issuer:r.identity_issuer,subject:r.identity_subject}};args(c);return c;});},
 async assertClaim(c){await run(c,async()=>{});},
 async advance(c){await run(c,async tx=>{await tx.query('select account_erasure.coordinator_advance($1::uuid,$2::uuid,$3::uuid,$4,$5,$6)',args(c));});},
 async defer(c,at){if(!Number.isFinite(Date.parse(at)))throw fail('NEXT_CHECK_INVALID');await run(c,async tx=>{await tx.query('select account_erasure.coordinator_defer($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7::timestamptz)',[...args(c),at]);});},
 async fail(c,code){await run(c,async tx=>{await tx.query('select account_erasure.coordinator_fail($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7)',[...args(c),code]);});},
 async preflight(c,s){await run(c,async tx=>{await tx.query('select account_erasure.coordinator_scope_preflight($1::uuid)',[c.userId]);},s);},
 async verifyPrivate(c,s){await run(c,async tx=>{await tx.query('select account_erasure.coordinator_private_closed($1::uuid,$2::uuid)',[c.userId,c.requestId]);},s);},
 async verifyClosed(c,s){await run(c,async tx=>{await tx.query('select account_erasure.coordinator_database_closed($1::uuid,$2::uuid)',[c.userId,c.requestId]);},s);},
 async recordObjectPlan(c,plan,s){if(!Number.isInteger(plan.pageCount)||plan.pageCount<0||plan.pageCount>4096||!/^[a-f0-9]{64}$/u.test(plan.sha256))throw fail('PLAN_INVALID');await run(c,async tx=>{await tx.query('select account_erasure.purchase_record_independent_plan($1::uuid,$2::uuid,$3,$4)',[c.userId,c.requestId,plan.sha256,plan.pageCount]);},s);},
  completionProven(work,digest,s){privateResultId(work.userId);privateResultId(work.requestId);if(!/^[a-f0-9]{64}$/u.test(digest))throw fail('PLAN_INVALID');return run(null,async tx=>{const r=(await tx.query<{proven:boolean}>('select account_erasure.coordinator_completion_proven($1::uuid,$2::uuid,$3) proven',[work.userId,work.requestId,digest])).rows[0];if(typeof r?.proven!=='boolean')throw fail('COMPLETION_UNCONFIRMED');return r.proven;},s);},
 async requeue(id,code,digest){privateResultId(id);await run(null,async tx=>{await tx.query('select account_erasure.coordinator_requeue($1::uuid,$2,$3)',[id,code,digest]);});},
 status(){return run(null,async tx=>(await tx.query<{state:string;phase:string;code:string|null;requests:string;next_check:Date|null}>('select * from account_erasure.coordinator_status()')).rows.map(r=>{const n=Number(r.requests);if(!Number.isSafeInteger(n)||n<0)throw fail('COUNT_INVALID');return {state:r.state,phase:r.phase,code:r.code,requests:n,nextCheckAt:r.next_check?.toISOString()??null};}));},
 };
}
