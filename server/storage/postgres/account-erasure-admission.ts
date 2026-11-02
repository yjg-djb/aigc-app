import {createHash} from 'node:crypto';
import type {Database,QueryExecutor} from '../../core/database.ts';
import {accountError} from '../../context/account.ts';
import {AccountErasureError} from '../../context/account-erasure.ts';
import {canonicalErasurePrivilegeSql} from './account-erasure-privilege-sql.ts';
const revision='ido-account-erasure-20261102-r2',operator='ido_account_erasure_admission_operator';
export const accountErasureAvailabilityBody=`select coalesce((select ((test_owner=owner and test_until>clock_timestamp()) or (enabled and revision='${revision}' and legal_receipt_sha256~'^[a-f0-9]{64}$' and acceptance_receipt_sha256~'^[a-f0-9]{64}$' and last_worker_revision=revision and last_worker_ok_at<=clock_timestamp() and last_worker_ok_at>clock_timestamp()-interval '15 minutes')) from account_erasure.admission where singleton),false)`;
const sql=`
create table account_erasure.admission_schema(version integer primary key check(version=1),checksum text not null,authority text not null);
create table account_erasure.admission(singleton boolean primary key check(singleton),enabled boolean not null default false,revision text not null,legal_receipt_sha256 text,acceptance_receipt_sha256 text,test_request uuid,test_owner uuid,test_until timestamptz,test_approval_sha256 text,activated_at timestamptz,last_worker_revision text,last_worker_ok_at timestamptz);
insert into account_erasure.admission(singleton,revision) values(true,'${revision}');
revoke all on account_erasure.admission_schema,account_erasure.admission from public;
create function public.account_erasure_available(owner uuid) returns boolean language sql stable security definer set search_path=pg_catalog as $body$${accountErasureAvailabilityBody}$body$;
-- Break the acceptance/admission cycle with ONE explicitly approved, controlled
-- account. Every other user remains closed. This is not a public enrolment API.
create function account_erasure.admission_prepare_acceptance(owner uuid,approval_receipt text) returns void language plpgsql security definer set search_path=pg_catalog,public as $$begin
 if current_setting('role',true)<>'${operator}' or approval_receipt is null or approval_receipt !~ '^[a-f0-9]{64}$' then raise exception 'ACCOUNT_ERASURE_ADMISSION_EVIDENCE_REQUIRED';end if;
 perform 1 from public.profiles where id=owner and account_domain='consumer' and account_status='active' for update;
 if not found or exists(select 1 from public.account_roles where user_id=owner and active and role<>'consumer') or exists(select 1 from public.stores where owner_id=owner) then raise exception 'ACCOUNT_ERASURE_ADMISSION_CONTROLLED_ACCOUNT_REQUIRED';end if;
 if not exists(select 1 from account_erasure.proof_schema where authority<>'pending') then raise exception 'ACCOUNT_ERASURE_ADMISSION_INSTALLATION_REQUIRED';end if;
 update account_erasure.admission set test_owner=owner,test_until=clock_timestamp()+interval '10 days',test_approval_sha256=approval_receipt where singleton and not enabled;
 if not found then raise exception 'ACCOUNT_ERASURE_ADMISSION_CLOSE_BEFORE_ACCEPTANCE';end if;
end $$;
create function account_erasure.admission_activate(owner uuid,request uuid,plan text,legal_receipt text,acceptance_receipt text) returns void language plpgsql security definer set search_path=pg_catalog,public as $$begin
 if current_setting('role',true)<>'${operator}' or plan !~ '^[a-f0-9]{64}$' or legal_receipt !~ '^[a-f0-9]{64}$' or acceptance_receipt !~ '^[a-f0-9]{64}$' or plan is null or legal_receipt is null or acceptance_receipt is null then raise exception 'ACCOUNT_ERASURE_ADMISSION_EVIDENCE_REQUIRED';end if;
 -- Read-only proof of a real finished acceptance account, not a client callback or flag.
 if not account_erasure.coordinator_completion_proven(owner,request,plan) then raise exception 'ACCOUNT_ERASURE_ADMISSION_COMPLETION_REQUIRED';end if;
 if not exists(select 1 from account_erasure.coordinator_completions where request_id=request and owner_id=owner and completed_at>clock_timestamp()-interval '7 days') then raise exception 'ACCOUNT_ERASURE_ADMISSION_FRESH_ACCEPTANCE_REQUIRED';end if;
 update account_erasure.admission set enabled=true,revision='${revision}',legal_receipt_sha256=legal_receipt,acceptance_receipt_sha256=acceptance_receipt,test_request=null,test_owner=null,test_until=null,test_approval_sha256=null,activated_at=clock_timestamp(),last_worker_revision=null,last_worker_ok_at=null where singleton;
end $$;
create function account_erasure.admission_close() returns void language plpgsql security definer set search_path=pg_catalog as $$begin
 if current_setting('role',true)<>'${operator}' then raise exception 'ACCOUNT_ERASURE_ADMISSION_AUTHORITY_REQUIRED';end if;
 update account_erasure.admission set enabled=false,last_worker_ok_at=null,test_owner=null,test_until=null,test_approval_sha256=null where singleton;
end $$;
create function account_erasure.admission_pulse() returns void language plpgsql security definer set search_path=pg_catalog as $$begin
 if current_setting('role',true)<>'ido_account_erasure_coordinator' then raise exception 'ACCOUNT_ERASURE_ADMISSION_AUTHORITY_REQUIRED';end if;
 update account_erasure.admission set last_worker_ok_at=clock_timestamp(),last_worker_revision='${revision}' where singleton and revision='${revision}';
end $$;
revoke all on function account_erasure.admission_prepare_acceptance(uuid,text),account_erasure.admission_activate(uuid,uuid,text,text,text),account_erasure.admission_close(),account_erasure.admission_pulse() from public;
grant usage on schema account_erasure,public to ${operator};grant select on account_erasure.admission_schema to ido_account_erasure_coordinator;
grant execute on function account_erasure.admission_prepare_acceptance(uuid,text),account_erasure.admission_activate(uuid,uuid,text,text,text),account_erasure.admission_close() to ${operator};
grant execute on function account_erasure.admission_pulse() to ido_account_erasure_coordinator;
`;
const checksum=createHash('sha256').update(sql).digest('hex');
async function authority(tx:QueryExecutor){return (await tx.query<{sha:string}>(canonicalErasurePrivilegeSql(`select encode(sha256(convert_to(jsonb_build_object(
 'functions',(select jsonb_agg(jsonb_build_array(pg_get_functiondef(p.oid),p.proowner,p.proacl) order by p.oid::regprocedure::text) from pg_proc p where p.pronamespace='account_erasure'::regnamespace and p.proname like 'admission_%' or p.oid=to_regprocedure('public.account_erasure_available(uuid)')),
 'tables',(select jsonb_agg(jsonb_build_array(c.relname,c.relowner,c.relacl,(select jsonb_agg(jsonb_build_array(a.attnum,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attacl,pg_get_expr(d.adbin,d.adrelid)) order by a.attnum) from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped)) order by c.relname) from pg_class c where c.oid in('account_erasure.admission'::regclass,'account_erasure.admission_schema'::regclass)),
 'operator',(select jsonb_build_array(rolcanlogin,rolsuper,rolinherit,rolbypassrls,rolcreatedb,rolcreaterole,rolreplication,(select jsonb_agg(pg_get_userbyid(roleid) order by roleid) from pg_auth_members where member=r.oid)) from pg_roles r where rolname='${operator}')
 )::text,'UTF8')),'hex') sha`))).rows[0]?.sha;}
async function verify(tx:QueryExecutor){const r=(await tx.query<{checksum:string;authority:string}>('select checksum,authority from account_erasure.admission_schema where version=1')).rows;if(r.length!==1||r[0]?.checksum!==checksum||r[0].authority!==await authority(tx))throw new AccountErasureError('ACCOUNT_ERASURE_ADMISSION_SCHEMA_CHANGED');}
export async function installAccountErasureAdmission(db:Database){await db.run(async tx=>{
 await tx.query("set local search_path=pg_catalog;set local lock_timeout='3s';set local statement_timeout='30s';select pg_advisory_xact_lock(hashtextextended('account-erasure-admission-v1',0))");
 if((await tx.query<{yes:boolean}>("select to_regclass('account_erasure.admission_schema') is not null yes")).rows[0]?.yes){await verify(tx);return;}
 const r=(await tx.query<{safe:boolean}>(`select not(rolcanlogin or rolsuper or rolinherit or rolbypassrls or rolcreatedb or rolcreaterole or rolreplication) and not exists(select 1 from pg_auth_members where member=r.oid) safe from pg_roles r where rolname='${operator}'`)).rows;
 if(r.length&&r[0]?.safe!==true)throw new AccountErasureError('ACCOUNT_ERASURE_ADMISSION_ROLE_UNSAFE');if(!r.length)await tx.query(`create role ${operator} nologin noinherit`);
 await tx.query(sql);await tx.query('insert into account_erasure.admission_schema values(1,$1,$2)',[checksum,await authority(tx)]);await verify(tx);
});}
/** Older deployments have no facade and are explicitly unavailable. A modified facade
 * is a protocol/configuration failure, never silently treated as enabled. */
export async function readAccountErasureAvailability(db:QueryExecutor,owner?:string):Promise<boolean>{
 const p=(await db.query<{body:string;safe:boolean}>(`select p.prosrc body,p.prosecdef and p.proconfig=array['search_path=pg_catalog']::text[] and p.proowner=n.nspowner safe from pg_proc p join pg_namespace n on n.nspname='account_erasure' where p.oid=to_regprocedure('public.account_erasure_available(uuid)')`)).rows[0];
 if(!p)return false;if(p.safe!==true||p.body!==accountErasureAvailabilityBody)throw accountError('注销服务状态尚未核实，请稍后重试或联系人工处理。',503,'ACCOUNT_DELETION_UNAVAILABLE');
 const r=(await db.query<{ready:boolean}>('select public.account_erasure_available($1::uuid) ready',[owner??null])).rows[0];if(typeof r?.ready!=='boolean')throw accountError('注销服务状态无效，请稍后重试。',503,'ACCOUNT_DELETION_UNAVAILABLE');return r.ready;
}
export function createAccountErasureAdmissionPulse(db:Database){return {async pulse(s:AbortSignal){await db.run(async tx=>{s.throwIfAborted();await tx.query('set local role ido_account_erasure_coordinator;set local search_path=pg_catalog');await verify(tx);await tx.query('select account_erasure.admission_pulse()');s.throwIfAborted();});}};}
