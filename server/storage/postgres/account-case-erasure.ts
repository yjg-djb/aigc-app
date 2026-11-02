import type {Database,QueryExecutor} from '../../core/database.ts';
import {AccountErasureError,type AccountErasureClaim} from '../../context/account-erasure.ts';
import {caseAuthoritySql,caseChecksum,caseMetadataSql,caseRelations,verifiedCaseBridge} from './account-case-erasure-metadata.ts';
import {accountCaseSql} from './account-case-erasure-sql.ts';
import {accountCaseSourceCatalog,accountCaseRelations} from './account-case-erasure-spec.ts';
import {erasureCatalogDigest,readErasureCatalog} from './account-erasure-catalog.ts';
const fail=(s:string)=>new AccountErasureError('ACCOUNT_ERASURE_CASE_'+s);
async function source(tx:QueryExecutor){if(await readErasureCatalog(tx,{relations:accountCaseRelations,referenceTargets:accountCaseRelations})!==erasureCatalogDigest(accountCaseSourceCatalog))throw fail('CATALOG_CHANGED');}
async function verify(tx:QueryExecutor){if(!await verifiedCaseBridge(tx))throw fail('INSTALLATION_REQUIRED');await source(tx);}
export async function installAccountCaseErasure(db:Database){await db.run(async tx=>{
 await tx.query("set local search_path=public,pg_catalog;set local timezone='UTC';set local lock_timeout='3s';set local statement_timeout='30s'");
 await tx.query("select pg_advisory_xact_lock(hashtextextended('account-case-erasure-v1',0))");
 if((await tx.query<{yes:boolean}>("select to_regclass('account_erasure.case_schema') is not null yes")).rows[0]?.yes){await verify(tx);return;}
 await tx.query('lock table '+caseRelations.map(t=>'public.'+t).sort().join(',')+' in share row exclusive mode');await source(tx);
 for(const name of ['ido_account_case_retention_worker','ido_account_erasure_coordinator','ido_account_content_erasure_worker']){
  const r=(await tx.query<{safe:boolean}>('select not(rolcanlogin or rolsuper or rolinherit or rolbypassrls or rolcreatedb or rolcreaterole or rolreplication) and not exists(select 1 from pg_auth_members where member=r.oid) safe from pg_roles r where rolname=$1',[name])).rows;
  if(r.length&&r[0]?.safe!==true)throw fail('ROLE_UNSAFE');if(!r.length)await tx.query(`create role ${name} nologin noinherit`);
 }
 await tx.query(accountCaseSql);await tx.query('set local search_path=pg_catalog');
 const authority=(await tx.query<{sha:string}>(caseAuthoritySql)).rows[0]?.sha;if(!authority)throw fail('AUTHORITY_REQUIRED');
 await tx.query('insert into account_erasure.case_schema values(1,$1,$2)',[caseChecksum,authority]);await tx.query(caseMetadataSql);await verify(tx);
});}
export function createPostgresAccountCaseErasure(db:Database){
 async function run<T>(c:AccountErasureClaim|null,work:(tx:QueryExecutor)=>Promise<T>,s:AbortSignal){try{return await db.run(async tx=>{
  s.throwIfAborted();await tx.query(`set local role ${c?'ido_account_erasure_coordinator':'ido_account_case_retention_worker'};set local search_path=public,pg_catalog;set local timezone='UTC';set local lock_timeout='2s';set local statement_timeout='15s'`);
  await verify(tx);if(c)await tx.query('select account_erasure.coordinator_assert($1::uuid,$2::uuid,$3::uuid,$4,$5,$6)',[c.userId,c.requestId,c.token,c.nextStep,c.identity.issuer,c.identity.subject]);
  const result=await work(tx);s.throwIfAborted();return result;
 });}catch(e){if(e instanceof AccountErasureError)throw e;if(e instanceof Error&&/^ACCOUNT_ERASURE_[A-Z_]{1,100}$/u.test(e.message))throw new AccountErasureError(e.message);throw fail('STEP_UNCONFIRMED');}}
 return {
  async capture(c:AccountErasureClaim,s:AbortSignal){if(c.nextStep!=='private_data')throw fail('PHASE_INVALID');await run(c,async tx=>{await tx.query('select account_erasure.case_capture($1::uuid)',[c.userId]);},s);},
  async runBatch(c:AccountErasureClaim,s:AbortSignal){if(c.nextStep!=='database')throw fail('PHASE_INVALID');return run(c,async tx=>{const n=Number((await tx.query<{n:string}>('select account_erasure.case_minimize($1::uuid) n',[c.userId])).rows[0]?.n);if(!Number.isSafeInteger(n)||n<0)throw fail('COUNT_INVALID');return {complete:n===0};},s);},
  async prune(s:AbortSignal){return run(null,async tx=>{const n=Number((await tx.query<{n:string}>('select account_erasure.case_prune() n')).rows[0]?.n);if(!Number.isSafeInteger(n)||n<0||n>100)throw fail('COUNT_INVALID');return {removed:n};},s);},
 };
}
